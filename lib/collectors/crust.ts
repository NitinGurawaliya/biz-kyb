// Crustdata collector (T05): identify, enrich, founders, news. Every external call goes through cachedCall().
import { cachedCall, ProviderUnavailable } from '@/lib/cache';
import { fetchJson } from '@/lib/http';
import { TTL_SECONDS } from '@/lib/config/thresholds';
import { companyNameKey, normaliseDomain, slugify } from '@/lib/normalize';
import type {
  CompanyProfile, Evidence, EntityMatch, Founder, HeadcountPoint, NewsItem, NormalisedApplication,
  PastRole, PersonMatch, TrafficPoint,
} from '@/lib/types';

const CRUST_BASE = 'https://api.crustdata.com';
const CRUST_VERSION = '2025-11-01';
const FIRECRAWL_SEARCH = 'https://api.firecrawl.dev/v2/search';
/** /web/search/live takes ~6.6 s. */
const WEB_SEARCH_TIMEOUT_MS = 15_000;
const ENRICH_TIMEOUT_MS = 15_000;
/** Candidate profiles requested per founder. */
const PERSON_RESULT_LIMIT = 5;
const REDDIT_LIMIT = 5;
const MIN_NAME_KEY_LEN = 4;
/** Estimated credits when the response carries no x-credits-used header (API_NOTES 1). */
const EST = { identifyHit: 0.2, enrich: 2, person: 0.33, webPerSource: 1, firecrawlSearch: 2 } as const;

const ENRICH_FIELDS = [
  'basic_info', 'headcount', 'web_traffic', 'funding', 'people', 'employee_reviews', 'software_reviews', 'reviews',
  'locations', 'taxonomy', 'hiring', 'news', 'followers', 'social_profiles', 'metadata',
];

const ISO3_COUNTRY: Record<string, string> = {
  IND: 'India', USA: 'United States', GBR: 'United Kingdom', CAN: 'Canada', AUS: 'Australia', SGP: 'Singapore',
  ARE: 'United Arab Emirates', DEU: 'Germany', FRA: 'France', NLD: 'Netherlands', IRL: 'Ireland', CHN: 'China',
  HKG: 'Hong Kong', JPN: 'Japan', IDN: 'Indonesia', MYS: 'Malaysia', PHL: 'Philippines', THA: 'Thailand',
  VNM: 'Vietnam', PAK: 'Pakistan', BGD: 'Bangladesh', LKA: 'Sri Lanka', NPL: 'Nepal', SAU: 'Saudi Arabia',
  NGA: 'Nigeria', ZAF: 'South Africa', KEN: 'Kenya', BRA: 'Brazil', MEX: 'Mexico', RUS: 'Russia', ESP: 'Spain',
  ITA: 'Italy', CHE: 'Switzerland', SWE: 'Sweden', NZL: 'New Zealand',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function creditsFrom(headers: Headers, fallback: number): number {
  const n = Number(headers.get('x-credits-used'));
  return Number.isFinite(n) && headers.get('x-credits-used') !== null ? n : fallback;
}

function crustKey(endpoint: string): string {
  const k = process.env.CRUSTDATA_API_KEY;
  if (!k) throw new ProviderUnavailable('crustdata', endpoint, 'http_error', 401, 'missing key');
  return k;
}

function crustPost(endpoint: string, body: unknown, estimate: (data: Json) => number, timeoutMs?: number) {
  return async (signal: AbortSignal) => {
    const r = await fetchJson<Json>(`${CRUST_BASE}${endpoint}`, {
      method: 'POST',
      signal,
      timeoutMs,
      headers: {
        Authorization: `Bearer ${crustKey(endpoint)}`,
        'x-api-version': CRUST_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return { data: r.data, status: r.status, creditsUsed: creditsFrom(r.headers, estimate(r.data)) };
  };
}

// ---------------------------------------------------------------- identify

interface Candidate {
  id: string | number;
  name: string;
  domain: string | null;
  allDomains: string[];
  score: number;
}

function candidates(data: Json): Candidate[] {
  const matches: Json[] = Array.isArray(data) ? data[0]?.matches ?? [] : [];
  return matches
    .map((m): Candidate | null => {
      const cd = m?.company_data;
      const id = cd?.crustdata_company_id;
      if (id === undefined || id === null) return null;
      const bi = cd.basic_info ?? {};
      const domain = bi.primary_domain ? normaliseDomain(String(bi.primary_domain)) : null;
      const all: string[] = (Array.isArray(bi.all_domains) ? bi.all_domains : []).map((d: string) => normaliseDomain(String(d)));
      return { id, name: String(bi.name ?? ''), domain, allDomains: domain && !all.includes(domain) ? [domain, ...all] : all, score: Number(m.confidence_score) || 0 };
    })
    .filter((c): c is Candidate => c !== null);
}

async function identifyBy(kind: 'domains' | 'names', value: string, fixtureSlug: string): Promise<Candidate[] | 'unavailable'> {
  const endpoint = '/company/identify';
  const body = { [kind]: [value] };
  try {
    const r = await cachedCall<Json>({
      provider: 'crustdata',
      endpoint,
      params: body,
      ttlSeconds: TTL_SECONDS.crustdataCompany,
      fixtureSlug,
      fetcher: crustPost(endpoint, body, (d) => (candidates(d).length ? EST.identifyHit : 0)),
    });
    return candidates(r.data);
  } catch (e) {
    if (e instanceof ProviderUnavailable) return 'unavailable';
    throw e;
  }
}

function linked(a: Candidate, b: Candidate): boolean {
  if (String(a.id) === String(b.id)) return true;
  return (!!a.domain && b.allDomains.includes(a.domain)) || (!!b.domain && a.allDomains.includes(b.domain));
}

/** Name lookups are fuzzy (API_NOTES 1.1): accept only score 1 (or exact normalised name) with a real domain. */
function acceptName(c: Candidate, queryName: string, domainMatch?: Candidate): boolean {
  if (!c.domain) return false;
  if (c.score >= 1) return true;
  if (companyNameKey(c.name) === companyNameKey(queryName) && companyNameKey(queryName) !== '') return true;
  return !!domainMatch && !!c.domain && domainMatch.allDomains.includes(c.domain) && c.score >= 0.8;
}

function pickName(cands: Candidate[], queryName: string, domainMatch?: Candidate): Candidate | undefined {
  const ok = cands.filter((c) => acceptName(c, queryName, domainMatch));
  return (domainMatch && ok.find((c) => linked(c, domainMatch))) || ok[0];
}

function idEvidence(c: Candidate, how: string): Evidence {
  return {
    source: 'crustdata:/company/identify',
    quote: `${how} -> "${c.name}" (id ${c.id}, ${c.domain ?? 'no domain'}, confidence ${c.score})`,
  };
}

export async function identifyCompany(app: NormalisedApplication): Promise<EntityMatch> {
  const slug = slugify(app.brand || app.legalName);
  const none: EntityMatch = { found: false, confidence: 'none', evidence: [] };

  const domRes = await identifyBy('domains', app.domain, slug);
  const domCands = domRes === 'unavailable' ? [] : domRes;
  const domainMatch = domCands.find((c) => c.score >= 1 && (!c.domain || c.allDomains.includes(app.domain) || c.domain === app.domain)) ??
    domCands.find((c) => c.score >= 1);

  // Brand first (works best), legal name as fallback (poor key, API_NOTES 1.1).
  const queries: { name: string; slug: string; how: string }[] = [];
  if (app.brand) queries.push({ name: app.brand, slug: `${slug}-brand`, how: `brand "${app.brand}"` });
  queries.push({ name: app.legalName, slug: `${slug}-name`, how: `legal name "${app.legalName}"` });

  let nameMatch: Candidate | undefined;
  let nameHow = '';
  for (const q of queries) {
    const res = await identifyBy('names', q.name, q.slug);
    if (res === 'unavailable') continue;
    const pick = pickName(res, q.name, domainMatch);
    if (pick) {
      nameMatch = pick;
      nameHow = q.how;
      break;
    }
  }

  if (!domainMatch && !nameMatch) return none; // no match, or every lookup unavailable: caller maps to UNKNOWN

  const evidence: Evidence[] = [];
  if (domainMatch) evidence.push(idEvidence(domainMatch, `domain ${app.domain}`));
  if (nameMatch) evidence.push(idEvidence(nameMatch, nameHow));

  if (domainMatch && nameMatch) {
    const same = linked(domainMatch, nameMatch);
    return {
      found: true,
      confidence: same ? 'high' : 'low',
      companyId: domainMatch.id,
      name: domainMatch.name,
      domain: domainMatch.domain ?? app.domain,
      matchedBy: 'both',
      nameCompanyId: nameMatch.id,
      domainCompanyId: domainMatch.id,
      evidence,
    };
  }
  if (domainMatch) {
    return {
      found: true, confidence: 'high', companyId: domainMatch.id, name: domainMatch.name,
      domain: domainMatch.domain ?? app.domain, matchedBy: 'domain', domainCompanyId: domainMatch.id, evidence,
    };
  }
  const nm = nameMatch as Candidate;
  return {
    found: true, confidence: 'medium', companyId: nm.id, name: nm.name, domain: nm.domain ?? undefined,
    matchedBy: 'name', nameCompanyId: nm.id, evidence,
  };
}

// ---------------------------------------------------------------- enrich

function isoDate(s: unknown): string | undefined {
  if (typeof s !== 'string') return undefined;
  // "2023-02-01T00:00:00" has no timezone: take the calendar date as written (parsing it as local time
  // and converting to UTC shifted every date back a day in IST).
  const plain = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(s.trim());
  if (plain) return plain[1];
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString().slice(0, 10);
}

function person(p: Json): Founder | null {
  const name = p?.basic_profile?.name;
  if (!name) return null;
  const url = p?.social_handles?.professional_network_identifier?.profile_url;
  return { name: String(name), title: p?.basic_profile?.current_title ?? undefined, linkedinUrl: url ?? undefined };
}

export async function enrichCompany(companyIdOrDomain: string | number, slug: string): Promise<CompanyProfile | null> {
  const endpoint = '/company/enrich';
  const asText = String(companyIdOrDomain).trim();
  const isId = /^\d+$/.test(asText);
  const requestedDomain = isId ? undefined : normaliseDomain(asText);
  const body = {
    ...(isId ? { crustdata_company_ids: [Number(asText)] } : { domains: [requestedDomain] }),
    fields: ENRICH_FIELDS,
  };
  let data: Json;
  try {
    const r = await cachedCall<Json>({
      provider: 'crustdata', endpoint, params: body, ttlSeconds: TTL_SECONDS.crustdataCompany, fixtureSlug: slug,
      timeoutMs: ENRICH_TIMEOUT_MS,
      fetcher: crustPost(endpoint, body, (d) => (Array.isArray(d) && d[0]?.matches?.length ? EST.enrich : 0), ENRICH_TIMEOUT_MS),
    });
    data = r.data;
  } catch (e) {
    if (e instanceof ProviderUnavailable) return null;
    throw e;
  }
  const hit = Array.isArray(data) ? data[0]?.matches?.[0] : undefined;
  const R: Json = hit?.company_data;
  if (!R) return null;

  const bi = R.basic_info ?? {};
  const primary = bi.primary_domain ? normaliseDomain(String(bi.primary_domain)) : undefined;

  const headcountHistory: HeadcountPoint[] = (R.headcount?.timeseries ?? [])
    .filter((p: Json) => p?.date && typeof p.employee_count === 'number')
    .map((p: Json) => ({ date: String(p.date).slice(0, 10), count: p.employee_count as number }))
    .sort((a: HeadcountPoint, b: HeadcountPoint) => a.date.localeCompare(b.date));

  const dt: Json = R.web_traffic?.domain_traffic ?? {};
  const trafficKey = [requestedDomain, primary].find((k) => k && dt[k]);
  const tr: Json = trafficKey ? dt[trafficKey] : undefined;
  const trafficHistory: TrafficPoint[] = (tr?.monthly_visitors_timeseries ?? [])
    .filter((p: Json) => p?.date && typeof p.monthly_visitors === 'number')
    .map((p: Json) => ({ date: String(p.date).slice(0, 10), visits: p.monthly_visitors as number }))
    .sort((a: TrafficPoint, b: TrafficPoint) => a.date.localeCompare(b.date));

  const founders: Founder[] = (R.people?.founders ?? []).map(person).filter((f: Founder | null): f is Founder => !!f);
  const cxos: Founder[] = (R.people?.cxos ?? []).map(person).filter((f: Founder | null): f is Founder => !!f);

  const news: Json[] = Array.isArray(R.news) ? R.news : [];
  // Real activity only: dated news about the company. Follower/headcount timeseries dates are when
  // Crustdata last refreshed its data, not company activity (T21 fix: every company "active" on the same day).
  const dates = news.map((n) => isoDate(n?.article_publish_date)).filter((d): d is string => !!d);
  const lastActivityDate = dates.sort().at(-1);

  const iso3: string | undefined = R.locations?.country ? String(R.locations.country) : undefined;
  const fu = R.funding ?? {};
  const emp = R.employee_reviews?.overall_rating;

  return {
    companyId: R.crustdata_company_id,
    name: bi.name ?? undefined,
    domain: primary,
    description: bi.description ?? undefined,
    industry: R.taxonomy?.professional_network_industry ?? undefined,
    foundedYear: typeof bi.year_founded === 'number' ? bi.year_founded : undefined,
    hqCountry: iso3 ? ISO3_COUNTRY[iso3.toUpperCase()] ?? iso3 : undefined,
    hqCity: R.locations?.city ?? undefined,
    headcount: typeof R.headcount?.total === 'number' ? R.headcount.total : undefined,
    headcountHistory,
    monthlyVisits: typeof tr?.monthly_visitors === 'number' ? tr.monthly_visitors : undefined,
    trafficHistory,
    // Crustdata reports 0 for companies with many investors; do not trust a zero total.
    fundingTotalUsd: typeof fu.total_investment_usd === 'number' && fu.total_investment_usd > 0 ? fu.total_investment_usd : undefined,
    founders,
    lastActivityDate,
    sourceUrl: bi.website ?? undefined,
    raw: {
      confidence: hit.confidence_score,
      status: bi.status,
      hqCountryIso3: iso3,
      allDomains: bi.all_domains,
      trafficDomain: trafficKey,
      headcountGrowthPercent: R.headcount?.growth_percent,
      cxos,
      funding: {
        lastRoundType: fu.last_round_type, lastFundraiseDate: fu.last_fundraise_date,
        numRounds: fu.num_funding_rounds, investorCount: Array.isArray(fu.investors) ? fu.investors.length : 0,
      },
      employeeReviews: emp ? { rating: emp.rating, count: emp.total_count } : undefined, // employee sentiment only, not R2
      categories: R.taxonomy?.categories,
      twitter: R.social_profiles?.twitter_url,
      recentNews: news.slice(0, 5).map((n) => ({ title: n.article_title, url: n.article_url, date: n.article_publish_date })),
    },
  };
}

// ---------------------------------------------------------------- founders

export interface FounderCompanyContext {
  /** Extra names the company goes by (brand, legal name, Crustdata record name). */
  names?: string[];
  /** Extra domains (all_domains of the matched record, application domain). */
  domains?: string[];
  /** Crustdata company ids (domain-match id, name-match id, enrich id). */
  companyIds?: (string | number)[];
}

function hostOf(u: unknown): string | undefined {
  if (typeof u !== 'string' || !u) return undefined;
  const d = normaliseDomain(u);
  return d || undefined;
}

function nameOverlap(a: string, b: string): boolean {
  const ka = companyNameKey(a);
  const kb = companyNameKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  return short.length >= MIN_NAME_KEY_LEN && new RegExp(`(^|\\s)${short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(long);
}

function currentJobs(p: Json): Json[] {
  return p?.experience?.employment_details?.current ?? [];
}

const LEADERSHIP = /\b(co-?founder|founder|ceo|cto|coo|cfo|chief|director|owner|partner|proprietor|president|managing)\b/i;
/** Titles that contain a leadership word but are not leadership: "Founder's Office", "Assistant to the Director", "Founding Member". */
const NOT_LEADERSHIP = /founders?['’]?s?\s+office|office\s+of\s+the|assistant\s+to|associate\s+director|executive\s+assistant|founding\s+(member|team|engineer|designer|hire)|partner\s+(manager|success|relations)|channel\s+partner/i;
const isLeadership = (title: string) => LEADERSHIP.test(title) && !NOT_LEADERSHIP.test(title);

/** Past roles (plus other current roles), most recent first, without the role at this company. */
function pastRoles(p: Json, here?: Json): PastRole[] {
  const jobs: Json[] = [
    ...currentJobs(p).filter((j) => j !== here),
    ...(p?.experience?.employment_details?.past ?? []),
  ];
  const seen = new Set<string>();
  return jobs
    .filter((j) => j?.name)
    .map((j): PastRole => ({
      company: String(j.name),
      title: j.title || undefined,
      start: isoDate(j.start_date),
      end: isoDate(j.end_date),
      status: j.company_status || undefined,
      companyId: j.crustdata_company_id ?? undefined,
      website: j.company_website || undefined,
      headcount: typeof j.company_headcount_latest === 'number' ? j.company_headcount_latest : undefined,
      leadership: isLeadership(String(j.title ?? '')),
    }))
    .sort((a, b) => (b.end ?? '9999').localeCompare(a.end ?? '9999'))
    .filter((r) => {
      const k = companyNameKey(r.company) || r.company.toLowerCase();
      return seen.has(k) ? false : (seen.add(k), true);
    })
    .slice(0, 8);
}

export async function searchFounders(
  names: string[],
  companyName: string,
  companyDomain: string,
  slug: string,
  ctx: FounderCompanyContext = {},
): Promise<PersonMatch[]> {
  const endpoint = '/person/search';
  const domains = new Set([companyDomain, ...(ctx.domains ?? [])].map(hostOf).filter((d): d is string => !!d));
  const compNames = [companyName, ...(ctx.names ?? [])].filter(Boolean);
  const ids = new Set((ctx.companyIds ?? []).map(String));

  const one = async (queryName: string, idx: number): Promise<PersonMatch> => {
    const miss: PersonMatch = { queryName, found: false, currentlyAtCompany: false, evidence: [] };
    const body = {
      filters: { op: 'and', conditions: [{ field: 'basic_profile.name', type: '=', value: queryName }] },
      limit: PERSON_RESULT_LIMIT,
    };
    let data: Json;
    try {
      const r = await cachedCall<Json>({
        provider: 'crustdata', endpoint, params: body, ttlSeconds: TTL_SECONDS.crustdataPerson,
        fixtureSlug: idx === 0 ? slug : `${slug}-${slugify(queryName)}`,
        fetcher: crustPost(endpoint, body, (d) => (d?.profiles?.length ? EST.person : 0)),
      });
      data = r.data;
    } catch (e) {
      if (e instanceof ProviderUnavailable) return miss;
      throw e;
    }
    const profiles: Json[] = Array.isArray(data?.profiles) ? data.profiles : [];
    const nameKey = slugify(queryName);
    const sameName = profiles.filter((p) => slugify(p?.basic_profile?.name) === nameKey);
    const pool = sameName.length ? sameName : profiles;
    if (!pool.length) return miss;

    // Tie a profile to this company by Crustdata id, then website, then (weakest) company-name overlap.
    const tie = (j: Json): PersonMatch['matchedBy'] | undefined => {
      if (j?.crustdata_company_id !== undefined && ids.has(String(j.crustdata_company_id))) return 'company_id';
      const host = hostOf(j?.company_website);
      if (host && domains.has(host)) return 'domain';
      return compNames.some((n) => nameOverlap(n, String(j?.name ?? ''))) ? 'name' : undefined;
    };
    let best: { p: Json; job: Json; by: NonNullable<PersonMatch['matchedBy']> } | undefined;
    for (const p of pool) {
      for (const j of currentJobs(p)) {
        const by = tie(j);
        if (by && (!best || (by !== 'name' && best.by === 'name'))) best = { p, job: j, by };
      }
      if (best && best.by !== 'name') break;
    }
    // Nobody with this name works here now: the person whose PAST jobs include this company is the
    // founder, and they have left (GoMechanic, Dunzo founders after the collapse).
    let left: { p: Json; job: Json; by: NonNullable<PersonMatch['matchedBy']> } | undefined;
    if (!best) {
      for (const p of pool) {
        for (const j of (p?.experience?.employment_details?.past ?? []) as Json[]) {
          const by = tie(j);
          if (by && (!left || (by !== 'name' && left.by === 'name'))) left = { p, job: j, by };
        }
        if (left && left.by !== 'name') break;
      }
    }
    if (left) {
      const p = left.p;
      const now = currentJobs(p)[0];
      const profileUrl: string | undefined = p?.social_handles?.professional_network_identifier?.profile_url ?? undefined;
      const leftOn = isoDate(left.job?.end_date);
      return {
        queryName,
        found: true,
        currentlyAtCompany: false,
        matchedBy: left.by,
        leftAt: leftOn,
        title: left.job?.title ?? undefined,
        currentCompany: now?.name ?? undefined,
        profileUrl,
        startDate: isoDate(left.job?.start_date),
        pastRoles: pastRoles(p, left.job),
        evidence: [{
          source: 'crustdata:/person/search',
          url: profileUrl,
          quote: `${p?.basic_profile?.name ?? queryName}: was ${left.job?.title ?? 'at'} ${left.job?.name ?? 'this company'}${leftOn ? ` until ${leftOn.slice(0, 7)}` : ''}; now ${now ? `${now.title ?? 'at'} ${now.name}` : 'no current role listed'}`,
        }],
      };
    }
    // Several people share this name and none works or worked here: we cannot say which one is the
    // founder, so never report "works at another company" for a stranger with the same name (Wakefit).
    const ambiguous = !best && sameName.length > 1;
    const p = best?.p ?? pool[0];
    const job = best?.job ?? currentJobs(p)[0];
    const profileUrl: string | undefined = ambiguous ? undefined : (p?.social_handles?.professional_network_identifier?.profile_url ?? undefined);
    const title: string | undefined = ambiguous ? undefined : (job?.title ?? p?.basic_profile?.current_title ?? undefined);
    if (ambiguous) {
      return {
        queryName, found: true, currentlyAtCompany: false, ambiguous: true,
        evidence: [{ source: 'crustdata:/person/search', quote: `${sameName.length} people named "${queryName}" on Crustdata; none currently at this company, so the match is ambiguous` }],
      };
    }
    return {
      queryName,
      found: true,
      currentlyAtCompany: !!best,
      matchedBy: best?.by,
      currentCompany: job?.name ?? undefined,
      title,
      profileUrl,
      startDate: isoDate(job?.start_date),
      pastRoles: pastRoles(p, best?.job),
      evidence: [{
        source: 'crustdata:/person/search',
        url: profileUrl,
        quote: `${p?.basic_profile?.name ?? queryName}: ${title ?? 'no title'} at ${job?.name ?? 'unknown employer'}`,
      }],
    };
  };

  return Promise.all(names.map((n, i) => one(n, i)));
}

// ---------------------------------------------------------------- news

/** google.com/goto?url=<encoded real url> and google.com/url?q=... wrappers. Opaque tokens are left as is. */
export function unwrapUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && (u.pathname === '/goto' || u.pathname === '/url')) {
      const inner = u.searchParams.get('url') ?? u.searchParams.get('q');
      if (inner && /^https?:\/\//i.test(inner)) return inner;
    }
  } catch {
    /* not a URL */
  }
  return raw;
}

const FOUNDER_TITLE = /\b(co-?)?founders?\b/i;
const NOT_FOUNDER = /founders?['’]?s?\s+office|founding\s+(member|team|engineer|designer|hire)/i;

/**
 * Founders nobody named: people whose job history says "founder" at this company (Crustdata people
 * search by company and title). Used only when the application, website and company profile name
 * nobody (Mojocare: profile lists no founders, site is gone). A job counts only when it ties to this
 * company by Crustdata id, website, or the exact company name.
 */
export async function discoverFounders(
  company: string,
  slug: string,
  ctx: { names?: string[]; domains?: string[]; companyIds?: (string | number)[] } = {},
): Promise<string[]> {
  if (!companyNameKey(company)) return [];
  const endpoint = '/person/search';
  const body = {
    filters: { op: 'and', conditions: [
      { field: 'experience.employment_details.company_name', type: '(.)', value: company },
      { field: 'experience.employment_details.title', type: '(.)', value: 'founder' },
    ] },
    limit: 10,
  };
  let data: Json;
  try {
    const r = await cachedCall<Json>({
      provider: 'crustdata', endpoint, params: body, ttlSeconds: TTL_SECONDS.crustdataPerson, fixtureSlug: `${slug}-founders-by-company`,
      fetcher: crustPost(endpoint, body, (d) => (d?.profiles?.length ?? 0) * EST.person),
    });
    data = r.data;
  } catch {
    return [];
  }
  const ids = new Set((ctx.companyIds ?? []).map(String));
  const domains = new Set((ctx.domains ?? []).map(hostOf).filter(Boolean));
  const keys = new Set([company, ...(ctx.names ?? [])].map(companyNameKey).filter(Boolean));
  const ties = (j: Json) =>
    (j?.crustdata_company_id !== undefined && j?.crustdata_company_id !== null && ids.has(String(j.crustdata_company_id))) ||
    (!!hostOf(j?.company_website) && domains.has(hostOf(j?.company_website))) ||
    keys.has(companyNameKey(String(j?.name ?? '')));
  const out: { name: string; start: string }[] = [];
  for (const p of (data?.profiles ?? []) as Json[]) {
    const name = p?.basic_profile?.name;
    if (!name) continue;
    const jobs = [...(p?.experience?.employment_details?.current ?? []), ...(p?.experience?.employment_details?.past ?? [])] as Json[];
    const job = jobs.find((j) => ties(j) && FOUNDER_TITLE.test(String(j?.title ?? '')) && !NOT_FOUNDER.test(String(j?.title ?? '')));
    if (job && !out.some((o) => o.name === name)) out.push({ name, start: String(job.start_date ?? '9999') });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start)).map((o) => o.name);
}

export async function crustWebSearch(
  query: string, sources: string[], slug: string,
): Promise<NewsItem[] | 'unavailable'> {
  const endpoint = '/web/search/live';
  const body = { query, sources };
  try {
    const r = await cachedCall<Json>({
      provider: 'crustdata', endpoint, params: body, ttlSeconds: TTL_SECONDS.newsSearch, fixtureSlug: slug,
      timeoutMs: WEB_SEARCH_TIMEOUT_MS,
      fetcher: crustPost(endpoint, body, () => sources.length * EST.webPerSource, WEB_SEARCH_TIMEOUT_MS),
    });
    const results: Json[] = Array.isArray(r.data?.results) ? r.data.results : [];
    return results
      .filter((x) => x?.url && x?.title)
      .map((x) => ({
        query, title: String(x.title), url: unwrapUrl(String(x.url)), snippet: x.snippet ?? undefined, source: 'crustdata' as const,
      }));
  } catch (e) {
    if (e instanceof ProviderUnavailable) return 'unavailable';
    throw e;
  }
}

async function firecrawlSearch(query: string, slug: string, isReddit: boolean): Promise<NewsItem[]> {
  const endpoint = '/v2/search';
  const body = { query, limit: REDDIT_LIMIT };
  try {
    const r = await cachedCall<Json>({
      provider: 'firecrawl', endpoint, params: body, ttlSeconds: TTL_SECONDS.newsSearch, fixtureSlug: slug,
      fetcher: async (signal) => {
        const key = process.env.FIRECRAWL_API_KEY;
        if (!key) throw new ProviderUnavailable('firecrawl', endpoint, 'http_error', 401, 'missing key');
        const res = await fetchJson<Json>(FIRECRAWL_SEARCH, {
          method: 'POST', signal,
          headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const c = Number(res.data?.creditsUsed);
        return { data: res.data, status: res.status, creditsUsed: Number.isFinite(c) ? c : EST.firecrawlSearch };
      },
    });
    const web: Json[] = Array.isArray(r.data?.data?.web) ? r.data.data.web : [];
    return web
      .filter((x) => x?.url && x?.title)
      .map((x) => ({
        query, title: String(x.title), url: unwrapUrl(String(x.url)), snippet: x.description ?? undefined,
        source: 'firecrawl' as const, ...(isReddit ? { isReddit: true } : {}),
      }));
  } catch (e) {
    if (e instanceof ProviderUnavailable) return [];
    throw e;
  }
}

function dedupe(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true)));
}

export async function searchNews(
  app: NormalisedApplication,
  founderName?: string,
): Promise<{ news: NewsItem[]; complaints: NewsItem[] }> {
  const brand = app.brand || app.legalName;
  const slug = slugify(brand);
  const queries: { q: string; sources: string[] }[] = [
    { q: `"${app.legalName}" fraud OR scam`, sources: ['news', 'web'] },
    // News uses the brand ("Mojocare"), rarely the legal name ("Alpha Digital Health Private Limited").
    ...(app.brand && companyNameKey(app.brand) !== companyNameKey(app.legalName)
      ? [{ q: `"${app.brand}" fraud OR scam OR insolvency OR "financial irregularities" OR "shut down"`, sources: ['news', 'web'] }]
      : []),
    { q: `"${app.brand || app.domain}" complaint OR "refund not received"`, sources: ['news'] },
    { q: `"${app.legalName}" lawsuit OR court OR penalty OR regulator`, sources: ['news'] },
  ];
  if (founderName) queries.push({ q: `"${founderName}" "${brand}"`, sources: ['news'] });

  const redditQuery = `site:reddit.com "${brand}" scam OR fraud OR refund`;
  const [crust, reddit] = await Promise.all([
    Promise.all(queries.map((x) => crustWebSearch(x.q, x.sources, slug).catch((): 'unavailable' => 'unavailable'))),
    firecrawlSearch(redditQuery, slug, true).catch((): NewsItem[] => []),
  ]);

  let news = dedupe(crust.flatMap((r) => (r === 'unavailable' ? [] : r)));
  if (crust.every((r) => r === 'unavailable')) {
    news = dedupe(await firecrawlSearch(`"${app.legalName}" fraud OR scam OR lawsuit OR complaint`, `${slug}-news`, false).catch((): NewsItem[] => []));
  }
  const complaints = dedupe(reddit.map((r) => ({ ...r, isReddit: true })));
  return { news, complaints };
}
