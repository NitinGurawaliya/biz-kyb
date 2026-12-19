// Claims-vs-reality signals C1-C5 (DESIGN 4). FAILs here are severity M ("other FAILs").
import type { Evidence, EvidenceBundle, FounderHistoryItem, FounderSource, NormalisedApplication, PersonMatch, Signal, SignalFn } from '@/lib/types';
import { rootDomain } from '@/lib/normalize';
import {
  C1_EMPLOYEE_RATIO_FAIL,
  C1_EMPLOYEE_RATIO_WARN,
  C2_CLAIMED_AGE_FAIL_YEARS,
  C2_FOUNDING_YEAR_TOLERANCE,
  C2_NEW_DOMAIN_FAIL_DAYS,
  C4_FAIL_MULTIPLIER,
  C4_MAX_INR_PER_VISIT,
} from '@/lib/config/thresholds';
import { makeSignal, resolvingFinding, unknown } from './entity';

const C = 'C' as const;

/** Nothing to verify: no claim on the application or the website. Shown as "not applicable", not as a gap. */
function notClaimed(id: string, label: string, what: string, expected: string): Signal {
  return { ...unknown(id, C, label, 'M', `No ${what} was claimed on the application or the website`, expected), notApplicable: true };
}

type Claim<T> = { value: T; from: 'application' | 'website'; evidence: Evidence[]; phrase: string };

/** Page the website claims were read from: the About page if we read one, else the home page. */
function claimPage(ev: EvidenceBundle): string | undefined {
  const pages = ev.website?.pages ?? [];
  return (pages.find((p) => p.kind === 'about') ?? pages.find((p) => p.kind === 'home'))?.url ?? ev.website?.finalUrl;
}

/** The application's claim if given, else the website's (with the verbatim line it came from). */
function claimOf<T>(
  app: NormalisedApplication,
  ev: EvidenceBundle,
  fromApp: T | undefined | null,
  fromSite: T | undefined,
  match: (quote: string) => boolean,
): Claim<T> | null {
  if (fromApp !== undefined && fromApp !== null && fromApp !== '') {
    return { value: fromApp, from: 'application', phrase: 'Claimed', evidence: [{ source: 'application', quote: 'Stated on the application' }] };
  }
  if (fromSite === undefined || fromSite === null || fromSite === '') return null;
  const quotes = ev.websiteClass?.siteClaims?.quotes ?? [];
  const quote = quotes.find(match) ?? quotes[0];
  return {
    value: fromSite,
    from: 'website',
    phrase: 'Their website claims',
    evidence: [{ source: 'gemini:classifyWebsite', url: claimPage(ev) ?? `https://${app.domain}`, quote }],
  };
}

function companyEvidence(ev: EvidenceBundle): Evidence[] {
  const c = ev.company;
  if (!c) return [];
  const url = c.sourceUrl || (c.domain ? `https://${c.domain}` : undefined);
  return url ? [{ source: 'crustdata:/company/enrich', url }] : [];
}

const COUNTRY_ALIASES: Record<string, string> = {
  in: 'IN', ind: 'IN', india: 'IN', bharat: 'IN',
  us: 'US', usa: 'US', 'united states': 'US', 'united states of america': 'US', america: 'US',
  gb: 'GB', gbr: 'GB', uk: 'GB', 'united kingdom': 'GB', england: 'GB', 'great britain': 'GB',
  sg: 'SG', sgp: 'SG', singapore: 'SG',
  ae: 'AE', are: 'AE', uae: 'AE', 'united arab emirates': 'AE',
  ca: 'CA', can: 'CA', canada: 'CA',
  au: 'AU', aus: 'AU', australia: 'AU',
  de: 'DE', deu: 'DE', germany: 'DE',
  cn: 'CN', chn: 'CN', china: 'CN',
  hk: 'HK', hkg: 'HK', 'hong kong': 'HK',
  id: 'ID', idn: 'ID', indonesia: 'ID',
  pk: 'PK', pak: 'PK', pakistan: 'PK',
  bd: 'BD', bgd: 'BD', bangladesh: 'BD',
  lk: 'LK', lka: 'LK', 'sri lanka': 'LK',
  np: 'NP', npl: 'NP', nepal: 'NP',
  ng: 'NG', nga: 'NG', nigeria: 'NG',
};

export function normaliseCountry(c?: string): string {
  const k = (c || '').trim().toLowerCase().replace(/\./g, '');
  return COUNTRY_ALIASES[k] ?? k;
}

export const C1: SignalFn = (_app, ev) => {
  const label = 'Employees';
  const expected = `Claimed ÷ observed at most ${C1_EMPLOYEE_RATIO_WARN}×`;
  const app = _app;
  const site = ev.websiteClass?.siteClaims?.employees;
  const claim = claimOf(app, ev, app.claimedEmployees, site, (q) => site !== undefined && q.replace(/[,\s]/g, '').includes(String(site)));
  if (!claim) return notClaimed('C1', label, 'employee count', expected);
  const claimed = claim.value;
  const obs = ev.company?.headcount;
  if (!obs) return unknown('C1', C, label, 'M', `No observed headcount to compare with the claimed ${claimed.toLocaleString('en-US')}`, expected, [...claim.evidence, ...companyEvidence(ev)]);
  const evidence = [...claim.evidence, ...companyEvidence(ev)];
  const ratio = claimed / obs;
  const r = Math.round(ratio * 10) / 10;
  const text = `${claim.phrase} ${claimed.toLocaleString('en-US')} employees vs ${obs.toLocaleString('en-US')} observed on Crustdata (${r}×)`;
  const observed = { claimed, claimSource: claim.from, observed: obs, ratio: r };
  if (ratio > C1_EMPLOYEE_RATIO_FAIL) return makeSignal({ id: 'C1', group: C, label, severity: 'M', status: 'FAIL', expected, observed, reason: text, evidence });
  if (ratio > C1_EMPLOYEE_RATIO_WARN) return makeSignal({ id: 'C1', group: C, label, severity: 'M', status: 'WARN', expected, observed, reason: text, evidence });
  return makeSignal({ id: 'C1', group: C, label, severity: 'M', status: 'PASS', expected, observed, reason: text, evidence });
};

export const C2: SignalFn = (app, ev) => {
  const label = 'Founding year';
  const expected = `Claimed year within ${C2_FOUNDING_YEAR_TOLERANCE} years of observed`;
  const site = ev.websiteClass?.siteClaims?.foundedYear;
  const claim = claimOf(app, ev, app.claimedFoundedYear, site, (q) => site !== undefined && q.includes(String(site)));
  if (!claim) return notClaimed('C2', label, 'founding year', expected);
  const claimed = claim.value;
  const said = claim.from === 'website' ? 'Their website says founded' : 'Claims founded';
  const thisYear = new Date().getFullYear();
  const domAge = ev.website?.domainAgeDays;
  const rdap: Evidence[] = domAge !== undefined ? [{ source: 'rdap', url: `https://rdap.org/domain/${rootDomain(app.domain)}` }] : [];
  if (thisYear - claimed >= C2_CLAIMED_AGE_FAIL_YEARS && domAge !== undefined && domAge < C2_NEW_DOMAIN_FAIL_DAYS) {
    return makeSignal({ id: 'C2', group: C, label, severity: 'M', status: 'FAIL', expected, observed: { claimedYear: claimed, domainAgeDays: domAge }, reason: `${said} in ${claimed} but the domain was registered only ${domAge} days ago`, evidence: [...claim.evidence, ...rdap] });
  }
  const obs = ev.company?.foundedYear;
  if (!obs) return unknown('C2', C, label, 'M', 'No observed founding year on Crustdata to compare with', expected, [...claim.evidence, ...companyEvidence(ev)]);
  const diff = Math.abs(claimed - obs);
  const observed = { claimedYear: claimed, claimSource: claim.from, observedYear: obs, diffYears: diff };
  const text = `${said} ${claimed} vs ${obs} on Crustdata (${diff} year${diff === 1 ? '' : 's'} apart)`;
  const status = diff <= C2_FOUNDING_YEAR_TOLERANCE ? 'PASS' : 'WARN';
  return makeSignal({ id: 'C2', group: C, label, severity: 'M', status, expected, observed, reason: text, evidence: [...claim.evidence, ...companyEvidence(ev)] });
};

export const C3: SignalFn = (app, ev) => {
  const label = 'Location';
  const expected = 'Claimed HQ country equals observed';
  const site = ev.websiteClass?.siteClaims?.hqCountry;
  const claim = claimOf(app, ev, app.hqCountry, site, (q) => site !== undefined && q.toLowerCase().includes(site.toLowerCase()));
  if (!claim) return notClaimed('C3', label, 'head-office country', expected);
  const country = claim.value;
  const obs = ev.company?.hqCountry;
  if (!obs) return unknown('C3', C, label, 'M', 'No observed HQ country on Crustdata', expected, [...claim.evidence, ...companyEvidence(ev)]);
  const same = normaliseCountry(country) === normaliseCountry(obs);
  const who = claim.from === 'website' ? 'Website' : 'Application';
  return makeSignal({
    id: 'C3', group: C, label, severity: 'M', status: same ? 'PASS' : 'WARN', expected,
    observed: { claimed: country, claimSource: claim.from, observed: obs },
    reason: same ? `${who} HQ country ${country} matches Crustdata (${obs})` : `${who} says HQ country ${country} but Crustdata shows ${obs}`,
    evidence: [...claim.evidence, ...companyEvidence(ev)],
  });
};

export const C4: SignalFn = (app, ev) => {
  const label = 'Volume plausibility';
  const expected = `Claimed monthly volume ÷ monthly visits at most ₹${C4_MAX_INR_PER_VISIT.toLocaleString('en-IN')}`;
  const vol = app.claimedMonthlyVolumeInr;
  if (vol === undefined || vol === null) return notClaimed('C4', label, 'expected monthly volume', expected);
  const visits = ev.company?.monthlyVisits;
  if (!visits) return unknown('C4', C, label, 'M', 'No monthly web traffic data to test the claimed volume against', expected, companyEvidence(ev));
  const per = vol / visits;
  const rounded = Math.round(per);
  const text = `Claimed ₹${vol.toLocaleString('en-IN')}/month on ${visits.toLocaleString('en-US')} monthly visits is ₹${rounded.toLocaleString('en-IN')} per visit (cap ₹${C4_MAX_INR_PER_VISIT.toLocaleString('en-IN')})`;
  const observed = { claimedVolumeInr: vol, monthlyVisits: visits, inrPerVisit: rounded };
  const evidence = companyEvidence(ev);
  const status = per > C4_MAX_INR_PER_VISIT * C4_FAIL_MULTIPLIER ? 'FAIL' : per > C4_MAX_INR_PER_VISIT ? 'WARN' : 'PASS';
  return makeSignal({ id: 'C4', group: C, label, severity: 'M', status, expected, observed, reason: text, evidence });
};

const SOURCE_WORD: Record<FounderSource, string> = { application: 'the application', website: 'their website', crustdata: 'Crustdata' };
const namedBy = (f: PersonMatch) => (f.sources ?? []).map((x) => SOURCE_WORD[x]).join(' and ');
/** Named by the applicant or the website (Crustdata's own list cannot confirm a Crustdata profile). */
const independentlyNamed = (f: PersonMatch) => (f.sources ?? ['application']).some((x) => x !== 'crustdata');

function founderEvidence(founders: PersonMatch[]): Evidence[] {
  return founders.flatMap((f) => {
    const e = [...f.evidence];
    if (f.profileUrl && !e.some((x) => x.url === f.profileUrl)) e.push({ source: 'crustdata:/person/search', url: f.profileUrl });
    if (e.length === 0 && !f.found) e.push({ source: 'crustdata:/person/search', quote: `No profile found for "${f.queryName}"` });
    return e;
  });
}

export const C5: SignalFn = (_app, ev) => {
  const label = 'Founders real';
  const expected = 'Each founder named by the applicant or website, with a profile showing them at this company';
  const founders = ev.founders;
  if (!founders || founders.length === 0) {
    if (!ev.foundersSource) return notClaimed('C5', label, 'founder or director', expected);
    return unknown('C5', C, label, 'M', 'Person search unavailable', expected);
  }
  const finding = resolvingFinding(ev, 'C5');
  const evidence = founderEvidence(founders);
  const observed = {
    founders: founders.map((f) => ({
      name: f.queryName, namedBy: f.sources ?? ['application'], found: f.found, ambiguous: !!f.ambiguous,
      currentlyAtCompany: f.currentlyAtCompany, matchedBy: f.matchedBy ?? null, currentCompany: f.currentCompany ?? null,
      title: f.title ?? null, leftAt: f.leftAt ?? null, startDate: f.startDate ?? null, profileUrl: f.profileUrl ?? null,
    })),
  };
  const claimed = founders.filter(independentlyNamed);
  const verified = claimed.filter((f) => f.found && f.currentlyAtCompany);
  const elsewhere = claimed.filter((f) => f.found && !f.ambiguous && !f.currentlyAtCompany);
  const missing = claimed.filter((f) => !f.found);
  const ambiguous = claimed.filter((f) => f.ambiguous);
  const listedOnly = founders.filter((f) => !independentlyNamed(f));

  // Only Crustdata names the founders: its own profiles agreeing with it is one source, not proof.
  if (claimed.length === 0) {
    const atCo = listedOnly.filter((f) => f.found && f.currentlyAtCompany);
    // Every founder Crustdata knows of has left (tied to this company through past jobs): a real sign
    // the business is winding down or changed hands, whoever named them (Mojocare, 2024).
    const gone = listedOnly.filter((f) => f.found && !f.ambiguous && !f.currentlyAtCompany && (f.leftAt || f.matchedBy));
    if (atCo.length === 0 && gone.length > 0 && gone.length === listedOnly.filter((f) => f.found && !f.ambiguous).length) {
      const who = gone.map((f) => `${f.queryName} (left${f.leftAt ? ` in ${f.leftAt.slice(0, 7)}` : ''}${f.currentCompany ? `, now at ${f.currentCompany}` : ''})`);
      return makeSignal({
        id: 'C5', group: C, label, severity: 'M', status: 'WARN', expected, observed, evidence,
        reason: `No founder is still at the company. Crustdata shows ${who.join(', ')}. Nobody was named on the application or website`,
      });
    }
    const who = listedOnly.map((f) => `${f.queryName}${f.found && f.currentlyAtCompany ? ` (${f.title ?? 'at the company'})` : f.ambiguous ? ' (name ambiguous)' : !f.found ? ' (no profile)' : ` (now at ${f.currentCompany ?? 'another company'})`}`);
    return makeSignal({
      id: 'C5', group: C, label, severity: 'M', status: 'UNKNOWN', expected, observed, evidence,
      reason: `No founders named on the application or website. Crustdata lists ${who.join(', ')}; ${atCo.length} of ${listedOnly.length} still at the company. One source only, so not independently confirmed`,
    });
  }
  const issues = [...elsewhere, ...missing];
  if (issues.length && finding) {
    return makeSignal({ id: 'C5', group: C, label, severity: 'M', status: 'PASS', expected, observed, reason: `Investigation resolved this: ${finding.summary}`, evidence: finding.evidence });
  }
  if (issues.length) {
    const parts: string[] = [];
    if (missing.length) parts.push(`no profile found for ${missing.map((f) => `${f.queryName} (named by ${namedBy(f)})`).join(', ')}`);
    const leftCo = elsewhere.filter((f) => f.leftAt || f.matchedBy);
    const other = elsewhere.filter((f) => !(f.leftAt || f.matchedBy));
    if (leftCo.length) parts.push(`left this company: ${leftCo.map((f) => `${f.queryName}${f.leftAt ? ` (in ${f.leftAt.slice(0, 7)}` : ' ('}${f.currentCompany ? `${f.leftAt ? ', ' : ''}now at ${f.currentCompany}` : ''})`.replace(' ()', '')).join(', ')}`);
    if (other.length) parts.push(`profile shows another company for ${other.map((f) => `${f.queryName}${f.currentCompany ? ` (${f.currentCompany})` : ''}`).join(', ')}`);
    return makeSignal({ id: 'C5', group: C, label, severity: 'M', status: 'WARN', expected, observed, reason: `Founder check: ${parts.join('; ')}`, evidence });
  }
  if (verified.length === 0) {
    return makeSignal({
      id: 'C5', group: C, label, severity: 'M', status: 'UNKNOWN', expected, observed, evidence,
      reason: `Could not tell which person is meant: several people share the name ${ambiguous.map((f) => f.queryName).join(', ')}, none tied to this company`,
    });
  }
  const notes = [
    ambiguous.length ? `${ambiguous.map((f) => f.queryName).join(', ')}: name shared by several people, not matched` : '',
    listedOnly.length ? `also listed by Crustdata: ${listedOnly.map((f) => f.queryName).join(', ')}` : '',
  ].filter(Boolean);
  return makeSignal({
    id: 'C5', group: C, label, severity: 'M', status: 'PASS', expected, observed, evidence,
    reason: `Verified ${verified.map((f) => `${f.queryName} (named by ${namedBy(f)}; profile shows ${f.title ?? 'a role'} at this company)`).join(', ')}${notes.length ? `. ${notes.join('; ')}` : ''}`,
  });
};

/** One entry per article/finding even when it concerns several founders. */
function uniqueFindings<T extends { kind: string; summary: string; evidence: Evidence[] }>(xs: T[]): T[] {
  const seen = new Set<string>();
  return xs.filter((h) => {
    const k = `${h.kind}|${h.evidence.at(-1)?.url ?? h.summary}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

/** C6: founder track record. Findings only ever send the case to a human (REFER), never reject on their own. */
const titleKey = (t: string) => 'title:' + t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** URLs and titles of articles R1 counts against the company (severe or regulatory, about this business). */
function companyAdverseKeys(ev: EvidenceBundle): Set<string> {
  const keys = new Set<string>();
  const byUrl = new Map([...(ev.news ?? []), ...(ev.complaints ?? [])].map((i) => [i.url, i]));
  for (const c of ev.newsClass ?? []) {
    if (!c.aboutThisBusiness || !c.adverse || (c.severity !== 'severe' && c.severity !== 'regulatory')) continue;
    keys.add(c.url);
    const t = byUrl.get(c.url)?.title;
    if (t) keys.add(titleKey(t));
  }
  return keys;
}

export const C6: SignalFn = (_app, ev) => {
  const label = 'Founder track record';
  const expected = 'No fraud, enforcement or insolvency linked to the founders or companies they led, and no earlier rejected application';
  const founders = (ev.founders ?? []).filter((f) => f.found && !f.ambiguous);
  if (!ev.founders?.length) {
    if (!ev.foundersSource) return notClaimed('C6', label, 'founder or director', expected);
    return unknown('C6', C, label, 'M', 'No founder profiles to check', expected);
  }
  if (founders.length === 0) return unknown('C6', C, label, 'M', 'No founder could be tied to a single profile, so their history could not be checked', expected);
  if (!ev.founderHistoryChecked) return unknown('C6', C, label, 'M', 'Founder history search unavailable', expected);
  const items = ev.founderHistory ?? [];
  // Articles already counted against the company (R1) are not counted again as founder findings:
  // the same story would otherwise appear twice ("8 company articles" + "8 founder findings").
  const companyKeys = companyAdverseKeys(ev);
  const inCompanyNews = (h: FounderHistoryItem) =>
    h.kind === 'adverse_news' && h.evidence.some((e) => (e.url && companyKeys.has(e.url)) || (e.title && companyKeys.has(titleKey(e.title))));
  const shared = items.filter((h) => (h.severity === 'severe' || h.severity === 'regulatory') && inCompanyNews(h));
  const sharedCount = uniqueFindings(shared).length;
  const sharedPeople = [...new Set(shared.map((h) => h.person))];
  const sharedText = sharedCount ? `${sharedPeople.join(', ')} ${sharedPeople.length === 1 ? 'is' : 'are'} named in ${sharedCount} of the company's adverse articles (counted once, under Adverse media)` : '';
  const serious = items.filter((h) => (h.severity === 'severe' || h.severity === 'regulatory') && !inCompanyNews(h));
  const minor = items.filter((h) => h.severity === 'minor');
  const closed = items.filter((h) => h.kind === 'past_company_closed');
  const ledCount = founders.reduce((n, f) => n + (f.pastRoles ?? []).filter((r) => r.leadership).length, 0);
  const observed = {
    founders: founders.map((f) => f.queryName),
    serious: serious.length, minor: minor.length, closedPastCompanies: closed.length,
    findings: items.map((h) => ({ person: h.person, kind: h.kind, company: h.company ?? null, severity: h.severity, summary: h.summary, inCompanyNews: inCompanyNews(h) })),
    namedInCompanyArticles: sharedCount,
  };
  const checked = `Checked ${founders.map((f) => f.queryName).join(', ')}: news, ${ledCount} past compan${ledCount === 1 ? 'y' : 'ies'} they led, and earlier applications`;
  const finding = resolvingFinding(ev, 'C6');
  if ((serious.length || sharedCount) && finding) {
    return makeSignal({ id: 'C6', group: C, label, severity: 'M', status: 'PASS', expected, observed, reason: `Investigation resolved this: ${finding.summary}`, evidence: finding.evidence });
  }
  if (serious.length) {
    return makeSignal({
      id: 'C6', group: C, label, severity: 'M', status: 'WARN', expected, observed,
      reason: `${uniqueFindings(serious).length} serious finding${uniqueFindings(serious).length === 1 ? '' : 's'} about ${[...new Set(serious.map((h) => h.person))].join(', ')}, needs a human to confirm: ${uniqueFindings(serious).slice(0, 2).map((h) => h.summary).join('; ')}${sharedText ? `. Also, ${sharedText}` : ''}`,
      evidence: uniqueFindings(serious).flatMap((h) => h.evidence.filter((e) => e.source !== 'crustdata:/person/search')).slice(0, 6),
    });
  }
  // The founders appear only in the company's own bad news: one finding, pointing at R1.
  if (sharedCount) {
    return makeSignal({
      id: 'C6', group: C, label, severity: 'M', status: 'WARN', expected, observed,
      reason: `No separate findings, but ${sharedText}`,
      evidence: uniqueFindings(shared).flatMap((h) => h.evidence.filter((e) => e.source !== 'crustdata:/person/search')).slice(0, 3),
    });
  }
  // A failed search is not a clean result: say what could not be checked instead of passing.
  const gaps = (ev.founderHistoryGaps ?? []).filter((n) => founders.some((f) => f.queryName === n));
  if (gaps.length) {
    return unknown('C6', C, label, 'M', `Could not search the news for ${gaps.join(', ')} (search unavailable), so their track record is unchecked`, expected);
  }
  const extra = [
    closed.length ? `${closed.length} past compan${closed.length === 1 ? 'y' : 'ies'} they led ${closed.length === 1 ? 'is' : 'are'} closed (common for founders; no fraud or insolvency news found)` : '',
    minor.length ? `${minor.length} minor unproven item${minor.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const evidence: Evidence[] = [
    ...[...closed, ...minor].flatMap((h) => h.evidence),
    ...founders.filter((f) => f.profileUrl).map((f) => ({ source: 'crustdata:/person/search', url: f.profileUrl })),
  ].slice(0, 6);
  if (evidence.length === 0) evidence.push({ source: 'trustgate:founder-history', quote: checked });
  return makeSignal({
    id: 'C6', group: C, label, severity: 'M', status: 'PASS', expected, observed, evidence,
    reason: `No fraud, enforcement or insolvency found. ${checked}${extra.length ? `. ${extra.join('; ')}` : ''}`,
  });
};

export const CLAIMS_SIGNALS: { id: string; fn: SignalFn }[] = [
  { id: 'C1', fn: C1 },
  { id: 'C2', fn: C2 },
  { id: 'C3', fn: C3 },
  { id: 'C4', fn: C4 },
  { id: 'C5', fn: C5 },
  { id: 'C6', fn: C6 },
];
