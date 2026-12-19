// Founder track record (C6): adverse news about each founder, what happened to companies they led,
// and earlier applications we rejected that named them. Gathers evidence only; rules.ts decides.
// Every external call goes through cachedCall() (via crustWebSearch and the classifiers).
import pLimit from 'p-limit';
import { FOUNDER_PAST_COMPANIES_MAX } from '@/lib/config/thresholds';
import { companyNameKey, normaliseDomain, slugify } from '@/lib/normalize';
import { classifyNewsBatch, classifyPersonNewsBatch } from '@/lib/llm/classify';
import type { Evidence, FounderHistoryItem, NewsItem, PastRole, PersonMatch } from '@/lib/types';
import { crustWebSearch } from './crust';

const MAX_ITEMS_PER_QUERY = 6;

/** Results of the person searches that are about the applicant company itself (fed to R1). */
export const companyNewsFromFounderSearch: WeakMap<FounderHistoryItem[], NewsItem[]> = new WeakMap();
/** Founders whose personal news search failed, keyed by the history result. */
export const founderSearchGaps: WeakMap<FounderHistoryItem[], string[]> = new WeakMap();

export interface FounderHistoryContext {
  brand?: string;
  legalName: string;
  domain: string;
  /** Earlier applications we rejected that named this person (injected so tests need no database). */
  priorRejected?: (name: string) => Promise<{ id: string; legalName: string; brand?: string | null }[]>;
}

const words = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

/** True when every part of the person's name appears as a whole word ("Varun Alagh" in "...Alagh, Varun..."). */
export function mentionsPerson(text: string, name: string): boolean {
  const have = new Set(words(text));
  const parts = words(name).filter((w) => w.length >= 2);
  return parts.length >= 2 && parts.every((w) => have.has(w));
}

/** True when the company's distinctive name (without "Private Limited" etc.) appears in the text. */
export function mentionsCompany(text: string, company: string): boolean {
  const key = companyNameKey(company);
  if (!key || key.length < 3) return false;
  return ` ${words(text).join(' ')} `.includes(` ${words(key).join(' ')} `);
}

const itemText = (i: NewsItem) => `${i.title} ${i.snippet ?? ''}`;

function sameCompany(a: string, b?: string): boolean {
  if (!b) return false;
  const ka = companyNameKey(a);
  const kb = companyNameKey(b);
  return !!ka && !!kb && (ka === kb || ka.includes(kb) || kb.includes(ka));
}

/** Companies they led before (or alongside) this one, newest first. */
export function ledCompanies(f: PersonMatch, ctx: FounderHistoryContext): PastRole[] {
  const here = [ctx.brand, ctx.legalName, f.currentlyAtCompany ? f.currentCompany : undefined].filter(Boolean) as string[];
  return (f.pastRoles ?? []).filter((r) => r.leadership && !here.some((h) => sameCompany(r.company, h)));
}

const roleSpan = (r: PastRole) => [r.start?.slice(0, 4), r.end?.slice(0, 4) ?? 'now'].filter(Boolean).join('–');

/** A failed search is 'unavailable', never an empty list: "couldn't search" must not read as "nothing found". */
async function search(q: string, sources: string[], slug: string): Promise<NewsItem[] | 'unavailable'> {
  return crustWebSearch(q, sources, slug).catch((): 'unavailable' => 'unavailable');
}
const orEmpty = (r: NewsItem[] | 'unavailable') => (r === 'unavailable' ? [] : r);

const FOUNDERS_WORD = /\b(co-?founders?|founders?|promoters?|directors?|ceo)\b/i;

async function personNews(f: PersonMatch, ctx: FounderHistoryContext, companyNews: NewsItem[], gaps: string[]): Promise<FounderHistoryItem[]> {
  const name = f.queryName;
  const companies = [ctx.brand, ctx.legalName, f.currentCompany, ...(f.pastRoles ?? []).map((r) => r.company)]
    .filter((c): c is string => !!c && !!companyNameKey(c))
    .filter((c, i, a) => a.findIndex((x) => companyNameKey(x) === companyNameKey(c)) === i)
    .slice(0, 8);
  // Companies they founded or led: articles about "the founders of X" are about them too.
  const led = [ctx.brand, ctx.legalName, ...(f.pastRoles ?? []).filter((r) => r.leadership).map((r) => r.company)].filter(
    (c): c is string => !!c && !!companyNameKey(c),
  );
  // Short plain query: long OR lists return nothing from the search API (T21 live test).
  const q = `${name} ${ctx.brand || ctx.legalName} fraud`;
  const raw = await search(q, ['news'], `founder-${slugify(name)}`);
  if (raw === 'unavailable') gaps.push(name);
  const items = orEmpty(raw)
    // Wrong-person guard: the result must name this person with one of their companies, or talk about
    // the founders/directors of a company this person founded or led.
    .filter((i) => {
      const t = itemText(i);
      return (
        (mentionsPerson(t, name) && companies.some((c) => mentionsCompany(t, c))) ||
        (FOUNDERS_WORD.test(t) && led.some((c) => mentionsCompany(t, c)))
      );
    })
    .slice(0, MAX_ITEMS_PER_QUERY);
  // Articles naming the applicant company are company news too (GoMechanic: "accused of siphoning funds").
  companyNews.push(...items.filter((i) => [ctx.brand, ctx.legalName].some((c) => c && mentionsCompany(itemText(i), c))));
  if (!items.length) return [];
  const rated = await classifyPersonNewsBatch(items, { name, companies, ledCompanies: led });
  return rated
    .filter((r) => r.aboutThisPerson && r.adverse && r.severity !== 'none')
    .map((r): FounderHistoryItem => {
      const it = items.find((i) => i.url === r.url)!;
      return {
        person: name,
        kind: 'adverse_news',
        severity: r.severity as FounderHistoryItem['severity'],
        summary: `${it.title}`,
        evidence: [{ source: 'gemini:classifyPersonNews', url: r.url, title: it.title, quote: r.quote || it.title }],
      };
    });
}

async function pastCompanies(f: PersonMatch, ctx: FounderHistoryContext, budget: Set<string>): Promise<FounderHistoryItem[]> {
  // At most FOUNDER_PAST_COMPANIES_MAX searches per application (the search API allows 10 a minute).
  const led = ledCompanies(f, ctx).filter((r) => {
    const k = companyNameKey(r.company);
    if (budget.has(k)) return false;
    if (budget.size >= FOUNDER_PAST_COMPANIES_MAX) return false;
    budget.add(k);
    return true;
  });
  const profile: Evidence[] = f.profileUrl ? [{ source: 'crustdata:/person/search', url: f.profileUrl }] : [];
  const out: FounderHistoryItem[] = [];
  await Promise.all(
    led.map(async (r) => {
      const role = `${r.title ?? 'leader'}, ${roleSpan(r)}`;
      if (r.status && !/^(active|operating)$/i.test(r.status)) {
        out.push({
          person: f.queryName,
          kind: 'past_company_closed',
          company: r.company,
          severity: 'info',
          summary: `Previously ${role} at ${r.company}, which Crustdata lists as ${r.status}`,
          evidence: [...profile, { source: 'crustdata:/person/search', quote: `${r.company}: ${r.title ?? ''} (${roleSpan(r)}), company status ${r.status}` }],
        });
      }
      const q = `"${r.company}" fraud OR scam OR insolvency OR liquidation OR "financial irregularities"`;
      const items = orEmpty(await search(q, ['news'], `pastco-${slugify(r.company)}`))
        .filter((i) => mentionsCompany(itemText(i), r.company))
        .slice(0, MAX_ITEMS_PER_QUERY);
      if (!items.length) return;
      const domain = r.website ? normaliseDomain(r.website) : '';
      const rated = await classifyNewsBatch(items, { name: r.company, domain: domain || `${slugify(r.company)}.unknown` });
      for (const c of rated.filter((x) => x.aboutThisBusiness && x.adverse && (x.severity === 'severe' || x.severity === 'regulatory'))) {
        const it = items.find((i) => i.url === c.url);
        out.push({
          person: f.queryName,
          kind: 'past_company_adverse',
          company: r.company,
          severity: c.severity as FounderHistoryItem['severity'],
          summary: `${r.company} (where ${f.queryName} was ${role}): ${it?.title ?? 'adverse news'}`,
          evidence: [...profile, { source: 'gemini:classifyNews', url: c.url, title: it?.title, quote: c.quote || it?.title }],
        });
      }
    }),
  );
  return out;
}

async function priorApplications(f: PersonMatch, ctx: FounderHistoryContext): Promise<FounderHistoryItem[]> {
  if (!ctx.priorRejected) return [];
  const rows = await ctx.priorRejected(f.queryName).catch(() => []);
  return rows.map((a) => ({
    person: f.queryName,
    kind: 'prior_rejected_application' as const,
    company: a.brand || a.legalName,
    severity: 'regulatory' as const,
    summary: `${f.queryName} was named on an earlier application we rejected (${a.brand || a.legalName})`,
    evidence: [{ source: 'trustgate:application', url: `/cases/${a.id}`, quote: `Rejected application: ${a.legalName}` }],
  }));
}

/**
 * Track record for the founders we could tie to a real profile. Ambiguous names are skipped: we
 * cannot tell which person it is, and searching would only find strangers with the same name.
 */
export async function founderHistory(founders: PersonMatch[], ctx: FounderHistoryContext): Promise<FounderHistoryItem[]> {
  const limit = pLimit(3);
  const budget = new Set<string>();
  const companyNews: NewsItem[] = [];
  const gaps: string[] = [];
  const people = founders.filter((f) => f.found && !f.ambiguous);
  const all = await Promise.all(
    people.map((f) =>
      limit(async () => {
        const [news, past, prior] = await Promise.all([personNews(f, ctx, companyNews, gaps), pastCompanies(f, ctx, budget), priorApplications(f, ctx)]);
        return [...news, ...past, ...prior];
      }),
    ),
  );
  const seen = new Set<string>();
  const out = all.flat().filter((h) => {
    const k = `${h.kind}|${h.person}|${h.evidence[h.evidence.length - 1]?.url ?? h.summary}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  const urls = new Set<string>();
  founderSearchGaps.set(out, gaps);
  companyNewsFromFounderSearch.set(out, companyNews.filter((i) => (urls.has(i.url) ? false : (urls.add(i.url), true))));
  return out;
}
