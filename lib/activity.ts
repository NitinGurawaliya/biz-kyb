// Plain-language lines for the agent activity feed: what each pipeline step looked at and found.
// Pure functions of the step results; no decisions are made here.
import type {
  ActivityItem,
  CompanyProfile,
  EntityMatch,
  EvidenceBundle,
  FounderHistoryItem,
  NetworkLink,
  NewsClassification,
  NewsItem,
  PersonMatch,
  WebsiteClassification,
  WebsiteEvidence,
} from '@/lib/types';
import { plainError } from '@/lib/signals/alive';

export type ActivityDone = Pick<ActivityItem, 'title'> & Partial<Pick<ActivityItem, 'detail' | 'status' | 'links'>>;

const num = (x: number) => x.toLocaleString('en-IN');
const s = (k: number, one = '', many = 's') => (k === 1 ? one : many);
const join = (xs: (string | null | undefined | false)[]) => xs.filter(Boolean).join(' · ');
const hostOf = (u?: string) => {
  try {
    return u ? new URL(u).hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
};

export function identifyDone(e: EntityMatch): ActivityDone {
  if (!e.found) return { title: 'No Crustdata record found for this business', status: 'warn' };
  const how = e.matchedBy === 'both' ? 'name and website point to the same record' : e.matchedBy === 'domain' ? 'matched by website' : 'matched by company name';
  return { title: `Found “${e.name}” in Crustdata`, detail: `${how} · ${e.confidence} confidence`, status: e.confidence === 'low' ? 'warn' : 'done' };
}

export function companyDone(c?: CompanyProfile): ActivityDone {
  if (!c) return { title: 'No company profile available', status: 'warn' };
  return {
    title: 'Loaded the company profile',
    detail: join([
      c.headcount ? `${num(c.headcount)} employees` : null,
      c.foundedYear ? `founded ${c.foundedYear}` : null,
      c.hqCountry,
      c.monthlyVisits !== undefined ? `${num(c.monthlyVisits)} website visits a month` : null,
      c.founders?.length ? `${c.founders.length} founder${s(c.founders.length)} listed` : null,
    ]),
  };
}

export function websiteDone(w: WebsiteEvidence | undefined | null, domain: string): ActivityDone {
  if (!w) return { title: `Could not open ${domain}`, status: 'failed' };
  if (w.blocked) return { title: `${domain} blocked automated access`, detail: 'Could not read the site, so website checks need a human', status: 'warn' };
  if (!w.reachable) return { title: `${domain} is not reachable`, detail: plainError(w.error ?? 'no response'), status: 'failed' };
  const years = w.domainAgeDays !== undefined ? Math.floor(w.domainAgeDays / 365) : undefined;
  return {
    title: `Read ${w.pages.length} page${s(w.pages.length)} from ${hostOf(w.finalUrl) || domain}`,
    detail: join([
      w.pages.map((p) => p.kind).join(', '),
      years !== undefined ? (years >= 1 ? `domain registered ${years} year${s(years)} ago` : `domain registered ${w.domainAgeDays} days ago`) : null,
    ]),
    links: w.pages.map((p) => ({ label: p.kind, url: p.url })),
  };
}

export function websiteClassDone(c: WebsiteClassification | null | undefined, declared: string): ActivityDone {
  if (!c) return { title: 'AI could not read the website', status: 'warn' };
  const claims = c.siteClaims;
  const said = join([
    claims?.foundedYear ? `founded ${claims.foundedYear}` : null,
    claims?.employees ? `team of ${num(claims.employees)}` : null,
    claims?.founders.length ? `founders: ${claims.founders.join(', ')}` : null,
  ]);
  const match = c.matchesDeclared === 'yes' ? 'matches' : c.matchesDeclared === 'partial' ? 'partly matches' : 'does not match';
  return {
    title: `AI read the site: it sells ${c.actualCategory}`,
    detail: join([
      `${match} the declared “${declared}”`,
      c.prohibitedItems.length ? `prohibited items: ${c.prohibitedItems.join(', ')}` : null,
      said ? `the site says: ${said}` : null,
    ]),
    status: c.matchesDeclared === 'no' || c.prohibitedItems.length > 0 || c.isPlaceholder ? 'warn' : 'done',
  };
}

export function newsDone(r?: { news: NewsItem[]; complaints: NewsItem[] }): ActivityDone {
  if (!r) return { title: 'News search unavailable', status: 'warn' };
  return { title: `Found ${r.news.length} news result${s(r.news.length)} and ${r.complaints.length} complaint post${s(r.complaints.length)}` };
}

export function newsClassDone(cls: NewsClassification[], items: NewsItem[]): ActivityDone {
  const about = cls.filter((c) => c.aboutThisBusiness);
  const severe = about.filter((c) => c.adverse && c.severity === 'severe');
  const minor = about.filter((c) => c.adverse && (c.severity === 'minor' || c.severity === 'regulatory'));
  const title = (u: string) => items.find((i) => i.url === u)?.title ?? 'article';
  return {
    title: severe.length ? `AI flagged ${severe.length} serious article${s(severe.length)}` : `AI read ${cls.length} article${s(cls.length)}: nothing serious`,
    detail: `${about.length} about this business · ${severe.length} serious · ${minor.length} minor`,
    status: severe.length ? 'warn' : 'done',
    links: severe.slice(0, 3).map((c) => ({ label: title(c.url), url: c.url })),
  };
}

export function foundersDone(f: PersonMatch[] | undefined): ActivityDone {
  if (!f?.length) return { title: 'No founders or directors found to check' };
  const word = (p: PersonMatch) =>
    p.ambiguous
      ? 'name shared by several people'
      : !p.found
        ? 'no profile found'
        : p.currentlyAtCompany
          ? (p.title ?? 'at the company')
          : p.leftAt
            ? `left in ${p.leftAt.slice(0, 4)}${p.currentCompany ? `, now at ${p.currentCompany}` : ''}`
            : `now at ${p.currentCompany ?? 'another company'}`;
  return {
    title: `Looked up ${f.length} founder${s(f.length)} on Crustdata`,
    detail: f.map((p) => `${p.queryName}: ${word(p)}`).join(' · '),
    status: f.some((p) => p.found && !p.ambiguous && !p.currentlyAtCompany) ? 'warn' : 'done',
    links: f.filter((p) => p.profileUrl).map((p) => ({ label: p.queryName, url: p.profileUrl! })),
  };
}

export function founderHistoryDone(h: FounderHistoryItem[] | undefined, people: number): ActivityDone {
  if (!h) return { title: 'Founder history search unavailable', status: 'warn' };
  const serious = h.filter((x) => x.severity === 'severe' || x.severity === 'regulatory');
  const urls = new Set(serious.map((x) => x.evidence.at(-1)?.url ?? x.summary));
  const closed = h.filter((x) => x.kind === 'past_company_closed').length;
  if (serious.length) {
    return {
      title: `Found ${urls.size} serious item${s(urls.size)} in the founders’ history`,
      detail: serious[0].summary,
      status: 'warn',
      links: serious
        .filter((x, i, a) => a.findIndex((y) => y.evidence.at(-1)?.url === x.evidence.at(-1)?.url) === i)
        .slice(0, 3)
        .flatMap((x) => {
          const e = x.evidence.at(-1);
          return e?.url ? [{ label: e.title ?? x.summary, url: e.url }] : [];
        }),
    };
  }
  return {
    title: `No fraud or enforcement in the founders’ history`,
    detail: join([`news and past companies of ${people} founder${s(people)}`, closed ? `${closed} past compan${closed === 1 ? 'y' : 'ies'} closed (common for founders)` : null]),
  };
}

export function sanctionsDone(sx: EvidenceBundle['sanctions'] | undefined, names: number, total?: number): ActivityDone {
  if (!sx?.listsLoaded) return { title: 'Sanctions lists unavailable', status: 'warn' };
  const hits = [...sx.business, ...sx.founders].sort((a, b) => b.score - a.score);
  if (hits.length && hits[0].score >= 0.7) {
    return { title: `Possible sanctions match: ${hits[0].matchedName}`, detail: `${hits[0].listName}, similarity ${hits[0].score.toFixed(2)} to “${hits[0].queryName}”`, status: 'warn' };
  }
  return { title: 'Not on the OFAC or UN sanctions lists', detail: `screened ${names} name${s(names)}${total ? ` against ${num(total)} listed names` : ''}` };
}

export function networkDone(links: NetworkLink[] | undefined): ActivityDone {
  if (links === undefined) return { title: 'Could not compare with earlier applications', status: 'warn' };
  if (!links.length) return { title: 'Not linked to any earlier application', detail: 'no shared phone, email, founder, address, website text or tracking IDs' };
  const others = new Set(links.map((l) => l.otherApplicationId));
  return {
    title: `Linked to ${others.size} earlier application${s(others.size)}`,
    detail: [...new Set(links.map((l) => `${l.otherName ?? 'another applicant'} (shared ${l.sharedType.replace(/_/g, ' ')})`))].slice(0, 3).join(' · '),
    status: 'warn',
  };
}
