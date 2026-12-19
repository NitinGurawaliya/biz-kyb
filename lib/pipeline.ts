// TrustGate pipeline (owner: orchestrator). DESIGN 3, 5, 7, 9.
// normalise → identify → collectors in parallel → classify → signals → rules → (agent → signals → rules) → narrate → persist.
// Emits StreamEvents; never throws for a single failing source (CLAUDE.md rule 5).
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  ActivityItem,
  ActivitySource,
  AgentFinding,
  AgentStep,
  Application,
  CaseFile,
  CompanyProfile,
  Decision,
  EntityMatch,
  EvidenceBundle,
  FounderHistoryItem,
  FounderSource,
  NetworkLink,
  NewsClassification,
  NewsItem,
  NormalisedApplication,
  PersonMatch,
  Provider,
  Signal,
  Stage,
  StreamEvent,
  WebsiteClassification,
  WebsiteEvidence,
} from '@/lib/types';
import { normaliseApplication, rootDomain, slugify } from '@/lib/normalize';
import { discoverFounders, identifyCompany, enrichCompany, searchFounders, searchNews } from '@/lib/collectors/crust';
import { companyNewsFromFounderSearch, founderSearchGaps, founderHistory } from '@/lib/collectors/founders';
import {
  type ActivityDone,
  companyDone,
  founderHistoryDone,
  foundersDone,
  identifyDone,
  networkDone,
  newsClassDone,
  newsDone,
  sanctionsDone,
  websiteClassDone,
  websiteDone,
} from '@/lib/activity';
import { businessQueryNames, screenFounderNames } from '@/lib/collectors/sanctions';
import { FOUNDERS_MAX } from '@/lib/config/thresholds';
import { collectWebsite } from '@/lib/collectors/website';
import { classifyWebsite, classifyNewsBatch } from '@/lib/llm/classify';
import { narrate } from '@/lib/llm/narrator';
import { SIGNALS } from '@/lib/signals/index';
import { decide } from '@/lib/rules';
import { creditMeter } from '@/lib/cache';
import { prisma, hasDatabase } from '@/lib/db';
import { networkHooks } from '@/lib/collectors/network';
import { sanctionsHook } from '@/lib/collectors/sanctions';
import { agentHooks } from '@/lib/agent/investigate';
import { monitorHooks } from '@/lib/monitor/snapshot';

// ---------------------------------------------------------------- extension hooks
// Later tasks plug in here (sanctions T15, network T14, agent T16) without editing collectors.

export interface PipelineHooks {
  /** T15: sanctions screening. */
  sanctions?: (app: NormalisedApplication) => Promise<EvidenceBundle['sanctions']>;
  /** T14: look up fingerprints of this application against past ones (before persisting). */
  network?: (app: NormalisedApplication, ev: EvidenceBundle, caseId: string) => Promise<EvidenceBundle['links'] | null>;
  /** T14: store fingerprints after the case is persisted. */
  storeFingerprints?: (applicationId: string, app: NormalisedApplication, ev: EvidenceBundle) => Promise<void>;
  /** T16: investigation agent; returns new findings + timeline. */
  investigate?: (
    app: NormalisedApplication,
    ev: EvidenceBundle,
    signals: Signal[],
    emit: (e: StreamEvent) => void,
    caseId: string,
  ) => Promise<{ findings: NonNullable<EvidenceBundle['agentFindings']>; steps: NonNullable<CaseFile['investigation']> }>;
  /** T17: snapshot on approval. */
  onDecided?: (caseFile: CaseFile) => Promise<void>;
}

const g = globalThis as unknown as { __tgHooks?: PipelineHooks; __tgRuns?: Map<string, RunState> };
const hooks: PipelineHooks = (g.__tgHooks ??= {});
// Built-in hooks (registered here so every entry point — API, smoke, MCP, test-set runner — gets them).
Object.assign(hooks, networkHooks, sanctionsHook, agentHooks, monitorHooks);

export function registerHooks(h: Partial<PipelineHooks>): void {
  Object.assign(hooks, h);
}

// ---------------------------------------------------------------- run registry (for SSE)

interface RunState {
  caseId: string;
  events: StreamEvent[];
  listeners: Set<(e: StreamEvent) => void>;
  done: boolean;
  caseFile?: CaseFile;
  startedAt: number;
}

const runs: Map<string, RunState> = (g.__tgRuns ??= new Map());

function getRun(caseId: string): RunState {
  let r = runs.get(caseId);
  if (!r) {
    r = { caseId, events: [], listeners: new Set(), done: false, startedAt: Date.now() };
    runs.set(caseId, r);
  }
  return r;
}

/** Subscribe to a case's events; buffered events are replayed first. Returns an unsubscribe function. */
export function subscribe(caseId: string, fn: (e: StreamEvent) => void): () => void {
  const r = runs.get(caseId);
  if (!r) return () => {};
  for (const e of r.events) fn(e);
  if (r.done) return () => {};
  r.listeners.add(fn);
  return () => r.listeners.delete(fn);
}

export function getRunState(caseId: string): { known: boolean; done: boolean; caseFile?: CaseFile } {
  const r = runs.get(caseId);
  return r ? { known: true, done: r.done, caseFile: r.caseFile } : { known: false, done: false };
}

/** Start a case in the background; returns its id immediately (used by the streaming UI). */
export function startCase(app: Application, opts: RunOptions = {}): { caseId: string } {
  const caseId = opts.caseId ?? newCaseId();
  getRun(caseId);
  void runPipeline(app, { ...opts, caseId }).catch((err) => {
    emitTo(caseId, { type: 'error', caseId, message: String(err?.message ?? err), at: Date.now() });
    finish(caseId);
  });
  return { caseId };
}

function emitTo(caseId: string, e: StreamEvent): void {
  const r = getRun(caseId);
  r.events.push(e);
  for (const l of r.listeners) {
    try {
      l(e);
    } catch {
      /* listener errors never break the pipeline */
    }
  }
}

function finish(caseId: string, caseFile?: CaseFile): void {
  const r = getRun(caseId);
  r.done = true;
  r.caseFile = caseFile;
  r.listeners.clear();
  // keep finished runs for 30 minutes for late subscribers
  setTimeout(() => runs.delete(caseId), 30 * 60 * 1000).unref?.();
}

export function newCaseId(): string {
  return 'case_' + randomUUID().replace(/-/g, '').slice(0, 16);
}

// ---------------------------------------------------------------- pipeline

export interface RunOptions {
  caseId?: string;
  refresh?: boolean;
  /** Persist Application + CaseFile to Neon (default: true when DATABASE_URL is set). */
  persist?: boolean;
  /** Run the investigation agent on REFER / low-confidence (default true). */
  agent?: boolean;
  emit?: (e: StreamEvent) => void;
}

const settle = async <T>(p: Promise<T>): Promise<T | undefined> => {
  try {
    return await p;
  } catch {
    return undefined;
  }
};

/** Build the text the website classifier reads: home page first, then short excerpts of the policy pages. */
export function classifierText(w: WebsiteEvidence | undefined): string {
  if (!w || !w.pages.length) return '';
  const home = w.pages.find((p) => p.kind === 'home') ?? w.pages[0];
  const parts = [`[PAGE home] ${home.url}\n${home.text.slice(0, 14_000)}`];
  for (const p of w.pages) {
    if (p === home) continue;
    parts.push(`[PAGE ${p.kind}] ${p.url}\n${p.text.slice(0, p.kind === 'about' ? 8_000 : 3_000)}`);
  }
  return parts.join('\n\n');
}

export function runSignals(app: NormalisedApplication, ev: EvidenceBundle): Signal[] {
  const out: Signal[] = [];
  for (const { id, fn } of SIGNALS) {
    try {
      out.push(fn(app, ev));
    } catch (err) {
      out.push({
        id,
        group: id[0] as Signal['group'],
        status: 'UNKNOWN',
        severity: 'M',
        reason: `Signal could not be computed: ${(err as Error)?.message ?? 'error'}`,
        evidence: [],
      });
    }
  }
  return out;
}


// ---------------------------------------------------------------- simulated scenarios (.example domains)
// Reserved test domains (RFC 2606) never hit live APIs. If fixtures/scenarios/*.json has a scenario for the
// domain (T13 dead-company takeover), its synthetic evidence is used; it is always labelled SIMULATED.

interface Scenario {
  _label?: string;
  case?: number;
  company?: CompanyProfile;
  website?: WebsiteEvidence;
  websiteClass?: EvidenceBundle['websiteClass'];
  founders?: EvidenceBundle['founders'];
  news?: EvidenceBundle['news'];
}

/**
 * Items for the AI news reader: a balanced mix so complaint-search results (where articles such as
 * "How GoMechanic's accounting fraud…" often surface) are read too, not crowded out by news (T21 fix).
 */
function classifierItems(news: NewsItem[], complaints: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  const pick = (xs: NewsItem[], n: number) => xs.filter((x) => !seen.has(x.url) && seen.add(x.url)).slice(0, n);
  const c = pick(complaints, 6);
  const n = pick(news, 15 - c.length);
  return [...n, ...c];
}

/** Same person despite spelling noise ("Ghajal alagh" vs "Ghazal Alagh"): same surname, first names share 3 letters. */
export function sameFounderName(a: string, b: string): boolean {
  const x = nameWords(a);
  const y = nameWords(b);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  return x.length >= 2 && y.length >= 2 && x.at(-1) === y.at(-1) && x[0].slice(0, 3) === y[0].slice(0, 3);
}

function nameWords(s: string): string[] {
  return s.toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1 && !/^(mr|mrs|ms|dr|shri|smt)$/.test(t));
}

/** Merge founder names from several sources, keeping who named each person; applicant/website-named first. */
export function mergeFounderNames(lists: [FounderSource, string[]][]): { name: string; sources: FounderSource[] }[] {
  const out: { name: string; sources: FounderSource[] }[] = [];
  for (const [source, names] of lists) {
    for (const raw of names) {
      const name = raw.trim();
      // Crustdata profile names can carry an initial as surname ("Ashwin S"); the profile is already tied
      // to the company, so keep it. Names typed on a form need two real words.
      const initialSurname = source === 'crustdata' && /^\S{2,}\s+\S\.?$/.test(name);
      if (nameWords(name).length < 2 && !initialSurname) continue;
      const hit = out.find((o) => sameFounderName(o.name, name));
      if (hit) {
        if (!hit.sources.includes(source)) hit.sources.push(source);
      } else out.push({ name, sources: [source] });
    }
  }
  return out;
}

/**
 * Earlier applications we REJECTED that named this person as a founder (C6). The same business
 * re-applying on its own domain is its own history, not a founder red flag (same rule as N1).
 */
async function priorRejectedWithFounder(name: string, excludeId: string, domain: string) {
  const pattern = '%' + name.replace(/[%_\\]/g, '') + '%';
  const rows = await prisma.$queryRaw<{ id: string; legalName: string; brand: string | null; domain: string }[]>`
    SELECT id, "legalName", brand, domain FROM "Application"
    WHERE decision = 'REJECT' AND id <> ${excludeId} AND founders::text ILIKE ${pattern}
    ORDER BY "createdAt" DESC LIMIT 10`;
  const mine = rootDomain(domain);
  return rows.filter((r) => rootDomain(r.domain) !== mine).slice(0, 3);
}

export function isReservedTestDomain(domain: string): boolean {
  return /\.(example|test|invalid|localhost)$/i.test(domain) || /^example\.(com|net|org)$/i.test(domain);
}

export function loadScenario(domain: string): Scenario | null {
  try {
    const dir = path.join(process.cwd(), 'fixtures', 'scenarios');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const j = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { scenarios?: Scenario[] } | Scenario;
      const list: Scenario[] = 'scenarios' in j && Array.isArray(j.scenarios) ? j.scenarios : [j as Scenario];
      const hit = list.find((sc) => sc.website?.finalDomain === domain || normDomain(sc.website?.requestedUrl) === domain);
      if (hit) return hit;
    }
  } catch {
    /* no scenarios */
  }
  return null;
}

function normDomain(u?: string): string {
  if (!u) return '';
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function reservedDomainWebsite(app: NormalisedApplication): WebsiteEvidence {
  return {
    requestedUrl: app.website,
    blocked: true, // UNKNOWN, never FAIL: a reserved test domain cannot be fetched
    reachable: false,
    pages: [],
    policyPages: {},
    contact: { emails: [], phones: [], addresses: [] },
    tracking: { ga: [], gtm: [], metaPixel: [] },
    shingles: [],
    error: 'reserved test domain (.example): not fetched',
  };
}

export async function runPipeline(input: Application, opts: RunOptions = {}): Promise<CaseFile> {
  const caseId = opts.caseId ?? newCaseId();
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const credits0 = creditMeter();
  const emit = (e: StreamEvent) => {
    emitTo(caseId, e);
    opts.emit?.(e);
  };
  // Activity feed: one plain-language line per step ("Read 5 pages from mamaearth.in"), live and saved.
  const activity: ActivityItem[] = [];
  const pushActivity = (item: ActivityItem) => {
    const i = activity.findIndex((a) => a.key === item.key);
    if (i >= 0) activity[i] = item;
    else activity.push(item);
    emit({ type: 'activity', caseId, item, at: Date.now() });
  };
  type Act = { source: ActivitySource; title: string; done: (r: never) => ActivityDone };
  let acts: Record<string, Act> = {};
  const stageAs = async <T>(s: Stage, key: string, fn: () => Promise<T>): Promise<T> => {
    emit({ type: 'stage_started', caseId, stage: s, at: Date.now() });
    const act = acts[key];
    if (act) pushActivity({ key, source: act.source, title: act.title, status: 'running' });
    const t = Date.now();
    try {
      const r = await fn();
      if (act) {
        let d: ActivityDone;
        try {
          d = (act.done as (r: T) => ActivityDone)(r);
        } catch {
          d = { title: act.title, status: 'failed' };
        }
        pushActivity({ key, source: act.source, status: 'done', ...d, ms: Date.now() - t });
      }
      return r;
    } catch (e) {
      if (act) pushActivity({ key, source: act.source, title: act.title, status: 'failed', ms: Date.now() - t });
      throw e;
    } finally {
      timings[s] = (timings[s] ?? 0) + (Date.now() - t);
    }
  };
  const stage = <T>(s: Stage, fn: () => Promise<T>): Promise<T> => stageAs(s, s, fn);

  // 1. intake
  const app = await stage('intake', async () => normaliseApplication(input));
  emit({ type: 'started', caseId, application: input, at: Date.now() });
  const fhPeople = () => (ev.founders ?? []).filter((p) => p.found && !p.ambiguous).length;
  acts = {
    sanctions: { source: 'sanctions', title: 'Screening OFAC and UN sanctions lists', done: (r: EvidenceBundle['sanctions']) => sanctionsDone(r, businessQueryNames(app).length + app.founders.length) },
    website: { source: 'website', title: `Opening ${app.domain}`, done: (r: WebsiteEvidence | undefined) => websiteDone(r, app.domain) },
    'read-site': { source: 'ai', title: 'AI is reading the website', done: (r: WebsiteClassification | null) => websiteClassDone(r, app.declaredCategory) },
    news: { source: 'news', title: 'Searching news, court and complaint coverage', done: (r: { news: NewsItem[]; complaints: NewsItem[] } | undefined) => newsDone(r) },
    'read-news': { source: 'ai', title: 'AI is reading the news', done: (r: NewsClassification[]) => newsClassDone(r, [...(newsSeen.news ?? []), ...(newsSeen.complaints ?? [])]) },
    identify: { source: 'crustdata', title: 'Looking up the company in Crustdata', done: (r: EntityMatch) => identifyDone(r) },
    company: { source: 'crustdata', title: 'Loading the company profile', done: (r: CompanyProfile | undefined) => companyDone(r) },
    founders: { source: 'crustdata', title: 'Finding the founders and directors', done: (r: PersonMatch[] | undefined) => foundersDone(r) },
    'founder-history': { source: 'news', title: 'Checking the founders’ track record', done: (r: FounderHistoryItem[] | undefined) => founderHistoryDone(r, fhPeople()) },
    network: { source: 'database', title: 'Comparing with earlier applications', done: (r: NetworkLink[] | undefined) => networkDone(r) },
    agent: {
      source: 'agent', title: 'AI investigator is following up on open questions',
      done: (r: { steps: AgentStep[]; findings: AgentFinding[] } | undefined) =>
        r ? { title: `AI investigator ran ${r.steps.length} follow-up search${r.steps.length === 1 ? '' : 'es'}`, detail: r.findings.filter((x) => x.resolves).length ? `cleared ${r.findings.filter((x) => x.resolves).length} open question(s) with evidence` : 'no open question could be cleared' } : { title: 'AI investigator unavailable', status: 'warn' },
    },
    narrate: { source: 'ai', title: 'Writing the summary', done: () => ({ title: 'Wrote the plain-English summary' }) },
  };
  const newsSeen: { news?: NewsItem[]; complaints?: NewsItem[] } = {};
  const slug = slugify(app.brand || app.legalName);

  // 2. Independent chains start at once (each runs and classifies as soon as its own data arrives):
  //    identify → enrich → founders  |  website → website classifier  |  news → news classifier  |  sanctions
  const reserved = isReservedTestDomain(app.domain);
  const scenario = reserved ? loadScenario(app.domain) : null;
  const scenarioEvidence = scenario
    ? [{ source: 'scenario', quote: scenario._label ?? 'SIMULATED SCENARIO (fixture-only)' }]
    : [];
  const business = {
    name: app.legalName,
    brand: app.brand,
    domain: app.domain,
    founders: app.founders.map((f) => f.name),
  };

  const sanctionsP = hooks.sanctions ? stage('sanctions', async () => settle(hooks.sanctions!(app))) : Promise.resolve(undefined);

  const websiteChain = (async () => {
    const website = await stage('website', async () =>
      reserved ? (scenario?.website ?? reservedDomainWebsite(app)) : settle(collectWebsite(app, { refresh: opts.refresh })),
    );
    // Early stop: a dead (not blocked) site skips the expensive website classifier.
    const siteDead = !!website && !website.reachable && !website.blocked;
    const websiteClass = await stageAs('classify', 'read-site', async () => {
      if (reserved) return scenario?.websiteClass ?? null;
      if (siteDead || !website || website.blocked) return null;
      const text = classifierText(website);
      if (!text) return null;
      return (await settle(classifyWebsite(text, app.declaredCategory, { fixtureSlug: slug }))) ?? null;
    });
    return { website, websiteClass };
  })();

  const newsChain = (async () => {
    const news = await stage('news', async () =>
      reserved ? { news: scenario?.news ?? [], complaints: [] } : settle(searchNews(app, app.founders[0]?.name)),
    );
    if (!news) return undefined;
    const newsClass = reserved
      ? []
      : await stageAs('classify', 'read-news', async () => {
          newsSeen.news = news.news;
          newsSeen.complaints = news.complaints;
          return (await settle(classifyNewsBatch(classifierItems(news.news, news.complaints), business))) ?? [];
        });
    return { ...news, newsClass };
  })();

  const entity: EntityMatch = await stage('identify', async () => {
    if (scenario?.company) {
      return {
        found: true,
        confidence: 'medium',
        companyId: scenario.company.companyId,
        name: scenario.company.name,
        domain: scenario.company.domain,
        matchedBy: 'name',
        nameCompanyId: scenario.company.companyId,
        evidence: [...scenarioEvidence, { source: 'scenario:company', quote: `Matched "${scenario.company.name}" by legal name` }],
      } satisfies EntityMatch;
    }
    if (reserved) return { found: false, confidence: 'none', evidence: [] } satisfies EntityMatch;
    return (await settle(identifyCompany(app))) ?? { found: false, confidence: 'none', evidence: [] };
  });

  const ev: EvidenceBundle = { entity };

  const company = (await stage('company', async () => {
    if (reserved) return scenario?.company;
    const key = entity.companyId ?? (entity.found ? entity.domain : undefined) ?? app.domain;
    return (await settle(enrichCompany(key as string | number, slug))) ?? undefined;
  })) as CompanyProfile | undefined;
  ev.company = company;

  // Founders/directors: named on the form, on the website, or listed by Crustdata. Each person keeps the
  // list of sources that named them (two independent sources + a matching profile = verified, C5).
  // Up to FOUNDERS_MAX, people named by the applicant or the website first.
  let foundersSource: EvidenceBundle['foundersSource'];
  const founderCandidates = async (): Promise<{ name: string; sources: FounderSource[] }[]> => {
    const site = (await websiteChain).websiteClass?.siteClaims?.founders ?? [];
    const lists: [FounderSource, string[]][] = [
      ['application', app.founders.map((f) => f.name)],
      ['website', site],
      ['crustdata', (company?.founders ?? []).map((f) => f.name)],
    ];
    // Nobody named anyone: look for people whose job history says founder at this company.
    if (!lists.some(([, n]) => n.length) && process.env.USE_FIXTURES !== '1') {
      const found = await settle(
        discoverFounders(app.brand || company?.name || app.legalName, slug, {
          names: [app.legalName, app.brand, entity.name, company?.name].filter(Boolean) as string[],
          domains: [app.domain, entity.domain, company?.domain].filter(Boolean) as string[],
          companyIds: [entity.companyId, entity.domainCompanyId, entity.nameCompanyId, company?.companyId].filter((x) => x !== undefined && x !== null) as (string | number)[],
        }),
      );
      if (found?.length) lists.push(['crustdata', found]);
    }
    foundersSource = lists.find(([, n]) => n.length)?.[0];
    return mergeFounderNames(lists).slice(0, FOUNDERS_MAX);
  };
  const foundersP = stage('founders', async () => {
    if (reserved) return scenario?.founders;
    const people = await founderCandidates();
    if (!people.length) return undefined;
    const companyName = company?.name ?? entity.name ?? app.legalName;
    const domains = [app.domain, entity.domain, company?.domain].filter(Boolean) as string[];
    const ids = [entity.companyId, entity.domainCompanyId, entity.nameCompanyId, company?.companyId].filter(
      (x) => x !== undefined && x !== null,
    ) as (string | number)[];
    const found = await settle(
      searchFounders(
        people.map((p) => p.name),
        companyName,
        app.domain,
        slug,
        { names: [app.legalName, app.brand, entity.name, company?.name].filter(Boolean) as string[], domains, companyIds: ids },
      ),
    );
    return found?.map((m, i) => ({ ...m, sources: people[i].sources }));
  });

  const [founders, web, news, sanctions] = await Promise.all([foundersP, websiteChain, newsChain, sanctionsP]);
  ev.founders = founders;
  ev.foundersSource = founders ? (reserved ? 'application' : foundersSource) : undefined;

  ev.website = web.website;
  ev.websiteClass = web.websiteClass;
  ev.sanctions = sanctions;
  if (news) {
    ev.news = news.news;
    ev.complaints = news.complaints;
    ev.newsClass = news.newsClass;
  }

  // Founder track record (C6) and sanctions screening of founders found on the website or Crustdata (S2).
  if (founders?.length && !reserved) {
    const fixtures = process.env.USE_FIXTURES === '1';
    const extraNames = founders.map((f) => f.queryName).filter((n) => !app.founders.some((a) => sameFounderName(a.name, n)));
    const [history, extraHits] = await Promise.all([
      fixtures
        ? Promise.resolve(undefined)
        : stage('founder-history', async () =>
            settle(
              founderHistory(founders, {
                brand: app.brand,
                legalName: app.legalName,
                domain: app.domain,
                priorRejected: hasDatabase() ? (name) => priorRejectedWithFounder(name, caseId, app.domain) : undefined,
              }),
            ),
          ),
      sanctions?.listsLoaded && extraNames.length ? settle(screenFounderNames(extraNames)) : Promise.resolve(undefined),
    ]);
    if (history) {
      ev.founderHistory = history;
      ev.founderHistoryChecked = true;
      ev.founderHistoryGaps = founderSearchGaps.get(history) ?? [];
      // Articles about the company itself found by the founder search go through the company news
      // reader and count in R1 like any other company news (founder-only findings stay in C6, refer-only).
      const known = new Set([...(ev.news ?? []), ...(ev.complaints ?? [])].map((i) => i.url));
      const extra = (companyNewsFromFounderSearch.get(history) ?? []).filter((i) => !known.has(i.url));
      if (extra.length && ev.news) {
        const rated = await stage('classify', async () => (await settle(classifyNewsBatch(extra, business))) ?? []);
        ev.news = [...ev.news, ...extra];
        ev.newsClass = [...(ev.newsClass ?? []), ...rated];
      }
    }
    if (sanctions && extraHits) sanctions.founders = [...sanctions.founders, ...extraHits];
    if (sanctions?.listsLoaded && extraNames.length) {
      const d = sanctionsDone({ ...sanctions, business: [] }, extraNames.length);
      pushActivity({ key: 'founder-sanctions', source: 'sanctions', status: 'done', ...d, title: d.status === 'warn' ? d.title : 'Founders are not on the sanctions lists' });
    }
    if (sanctions) sanctions.screenedFounders = [...new Set([...app.founders.map((f) => f.name), ...extraNames])];
  }

  if (hooks.network) {
    // null/undefined (DB down) leaves ev.links unset so N1–N3 go UNKNOWN, never PASS
    ev.links = (await stage('network', async () => settle(hooks.network!(app, ev, caseId)))) ?? undefined;
  }

  // 4. signals + rules
  let signals = await stage('signals', async () => runSignals(app, ev));
  for (const s of signals) emit({ type: 'signal', caseId, signal: s, at: Date.now() });
  let rules = await stage('rules', async () => decide(signals));

  // 5. investigation agent (REFER or low-confidence match) → signals and rules run again
  let investigation: CaseFile['investigation'];
  const wantAgent = opts.agent !== false && !!hooks.investigate && (rules.decision === 'REFER' || entity.confidence === 'low');
  if (wantAgent) {
    const res = await stage('agent', async () => settle(hooks.investigate!(app, ev, signals, emit, caseId)));
    if (res) {
      investigation = res.steps;
      if (res.findings.length) {
        ev.agentFindings = [...(ev.agentFindings ?? []), ...res.findings];
        const before = new Map(signals.map((s) => [s.id, s.status]));
        signals = runSignals(app, ev);
        for (const s of signals) if (before.get(s.id) !== s.status) emit({ type: 'signal', caseId, signal: s, at: Date.now() });
        rules = decide(signals);
      }
    }
  }
  {
    const c = { FAIL: 0, WARN: 0, PASS: 0, UNKNOWN: 0 };
    for (const x of signals) if (!x.notApplicable) c[x.status]++;
    pushActivity({
      key: 'decision', source: 'rules', status: rules.decision === 'APPROVE' ? 'done' : 'warn',
      title: `Decision rules: ${rules.decision === 'APPROVE' ? 'approve' : rules.decision === 'REFER' ? 'refer to a human' : 'reject'}`,
      detail: `${signals.length} checks: ${c.PASS} passed, ${c.WARN} warnings, ${c.FAIL} failed, ${c.UNKNOWN} could not be checked · trust score ${rules.trustScore}/100`,
    });
  }
  emit({
    type: 'decision',
    caseId,
    decision: rules.decision,
    trustScore: rules.trustScore,
    humanChecklist: rules.humanChecklist,
    at: Date.now(),
  });

  // 6. narrate
  const summary = await stage('narrate', async () =>
    narrate({ application: input, signals, decision: rules.decision, trustScore: rules.trustScore, humanChecklist: rules.humanChecklist }),
  );
  emit({ type: 'summary', caseId, summary, at: Date.now() });

  const credits1 = creditMeter();
  const creditsByProvider: Partial<Record<Provider, number>> = {};
  let creditsUsed = 0;
  for (const p of Object.keys(credits1) as Provider[]) {
    const d = Math.max(0, credits1[p] - (credits0[p] ?? 0));
    creditsByProvider[p] = Math.round(d * 100) / 100;
    if (p !== 'gemini') creditsUsed += d; // Gemini is billed by tokens, not credits
  }
  timings.total = Date.now() - t0;

  const caseFile: CaseFile = {
    id: caseId,
    application: { ...input, id: caseId },
    entity,
    signals,
    decision: rules.decision,
    trustScore: rules.trustScore,
    summary,
    humanChecklist: rules.humanChecklist,
    reasons: rules.reasons,
    investigation,
    links: ev.links,
    creditsUsed: Math.round(creditsUsed * 100) / 100,
    creditsByProvider,
    timingsMs: timings,
    createdAt: new Date().toISOString(),
    activity,
  };

  // 7. persist (never fatal)
  // Fixture runs are fake data: never write them to the real database unless explicitly asked (PERSIST_FIXTURES=1).
  const persist = opts.persist ?? (hasDatabase() && (process.env.USE_FIXTURES !== '1' || process.env.PERSIST_FIXTURES === '1'));
  if (persist) {
    await stage('persist', async () => {
      try {
        await persistCase(caseFile, app, ev);
      } catch (err) {
        console.warn('[pipeline] persist failed:', (err as Error)?.message);
      }
    });
  }
  if (hooks.onDecided) await settle(hooks.onDecided(caseFile));

  emit({ type: 'done', caseId, caseFile, at: Date.now() });
  finish(caseId, caseFile);
  return caseFile;
}

function websiteTextOf(ev: EvidenceBundle): string | null {
  const t = ev.website?.pages.map((p) => p.text).join('\n').replace(/\u0000/g, '').slice(0, 50_000);
  return t && t.trim() ? t : null;
}

export async function persistCase(input: CaseFile, app: NormalisedApplication, ev: EvidenceBundle): Promise<void> {
  // Postgres JSON/text cannot hold U+0000 (scraped pages sometimes contain it).
  const caseFile = JSON.parse(JSON.stringify(input).replace(/(?<!\\)\\u0000/g, '')) as CaseFile;
  const a = caseFile.application;
  await prisma.application.upsert({
    where: { id: caseFile.id },
    create: {
      id: caseFile.id,
      legalName: a.legalName,
      brand: a.brand ?? null,
      website: a.website,
      domain: app.domain,
      contactEmail: a.contactEmail,
      contactPhone: a.contactPhone ?? null,
      declaredCategory: a.declaredCategory,
      claimedEmployees: a.claimedEmployees ?? null,
      claimedFounded: a.claimedFoundedYear ?? null,
      claimedVolumeInr: a.claimedMonthlyVolumeInr ?? null,
      hqCity: a.hqCity ?? null,
      hqCountry: a.hqCountry ?? null,
      address: a.address ?? null,
      founders: a.founders as unknown as object,
      websiteText: websiteTextOf(ev),
      decision: caseFile.decision,
      status: 'DONE',
    },
    update: { decision: caseFile.decision, status: 'DONE', websiteText: websiteTextOf(ev) },
  });
  await prisma.caseFile.create({
    data: {
      id: caseFile.id,
      applicationId: caseFile.id,
      decision: caseFile.decision,
      trustScore: caseFile.trustScore,
      summary: caseFile.summary,
      signals: caseFile.signals as unknown as object,
      entity: caseFile.entity as unknown as object,
      humanChecklist: caseFile.humanChecklist as unknown as object,
      investigation: (caseFile.investigation ?? undefined) as unknown as object | undefined,
      links: (caseFile.links ?? undefined) as unknown as object | undefined,
      creditsUsed: caseFile.creditsUsed,
      timingsMs: caseFile.timingsMs as unknown as object,
      full: caseFile as unknown as object,
    },
  });
  if (hooks.storeFingerprints) await hooks.storeFingerprints(caseFile.id, app, ev);
}

/** Load a stored CaseFile (latest for an application id or case id). */
export async function loadCase(id: string): Promise<CaseFile | null> {
  const live = runs.get(id)?.caseFile;
  if (live) return live;
  if (!hasDatabase()) return null;
  try {
    const row =
      (await prisma.caseFile.findUnique({ where: { id } })) ??
      (await prisma.caseFile.findFirst({ where: { applicationId: id }, orderBy: { createdAt: 'desc' } }));
    return row ? (row.full as unknown as CaseFile) : null;
  } catch {
    return null;
  }
}

export type { Decision };
