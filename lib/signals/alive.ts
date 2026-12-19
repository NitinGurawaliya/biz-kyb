// Alive signals A1-A5 (DESIGN 4). A6 lives in T13.
import type { Evidence, EvidenceBundle, SignalFn } from '@/lib/types';
import { rootDomain } from '@/lib/normalize';
import {
  A2_DOMAIN_AGE_PASS_DAYS,
  A2_DOMAIN_AGE_WARN_DAYS,
  A3_HEADCOUNT_DROP_WARN,
  A3_HEADCOUNT_DROP_WINDOW_MONTHS,
  A4_MIN_MONTHLY_VISITS,
  A5_RECENT_ACTIVITY_MONTHS,
} from '@/lib/config/thresholds';
import { makeSignal, unknown } from './entity';

const A = 'A' as const;
const HTTP_ERROR_MIN = 400;
const HTTP_SERVER_ERROR_MIN = 500;
const HTTP_BLOCKED = [401, 403, 429];
const TRANSIENT_ERROR = /timeout|timed out|abort|429|rate.?limit|blocked|forbidden|EAI_AGAIN|ECONNRESET|socket hang up|ProviderUnavailable/i;

function companyEvidence(ev: EvidenceBundle): Evidence[] {
  const c = ev.company;
  if (!c) return [];
  const url = c.sourceUrl || (c.domain ? `https://${c.domain}` : undefined);
  return url ? [{ source: 'crustdata:/company/enrich', url }] : [];
}

function monthsAgo(months: number, now = new Date()): Date {
  const d = new Date(now);
  d.setMonth(d.getMonth() - months);
  return d;
}

/** Plain-words version of a fetch error (the raw text stays in observed.error). */
export function plainError(e: string): string {
  if (/dns|ENOTFOUND|EAI_NONAME|could not be translated|name not resolved/i.test(e)) return 'the domain no longer exists (DNS lookup failed)';
  if (/timed? ?out|ETIMEDOUT|deadline/i.test(e)) return 'the site did not respond (timed out)';
  if (/ECONNREFUSED|connection refused/i.test(e)) return 'the server refused the connection';
  if (/ssl|certificate|CERT_|tls/i.test(e)) return 'its security certificate is invalid';
  if (/ECONNRESET|socket hang up/i.test(e)) return 'the connection was dropped';
  const first = e.split(/(?<=\.)\s/)[0].trim();
  return first.length > 100 ? `${first.slice(0, 97)}…` : first;
}

export const A1: SignalFn = (app, ev) => {
  const label = 'Website live';
  const expected = 'HTTP 200, valid SSL, no off-site redirect';
  const w = ev.website;
  if (!w) return unknown('A1', A, label, 'H', 'Website was not fetched', expected);
  const evidence: Evidence[] = [{ source: 'website', url: w.finalUrl || w.requestedUrl }];
  const observed = { statusCode: w.statusCode ?? null, finalUrl: w.finalUrl ?? null, sslValid: w.sslValid ?? null, offsiteRedirect: w.offsiteRedirect ?? false };
  if (w.blocked || (w.statusCode !== undefined && HTTP_BLOCKED.includes(w.statusCode))) {
    return unknown('A1', A, label, 'H', `Website refused automated access (HTTP ${w.statusCode ?? 'blocked'}), cannot tell if it is live`, expected, evidence);
  }
  if (!w.reachable || (w.statusCode !== undefined && w.statusCode >= HTTP_ERROR_MIN)) {
    if (!w.reachable && w.error && TRANSIENT_ERROR.test(w.error)) {
      return unknown('A1', A, label, 'H', `Website check failed transiently (${w.error})`, expected, evidence);
    }
    const why = w.statusCode !== undefined && w.statusCode >= HTTP_SERVER_ERROR_MIN
      ? `server error HTTP ${w.statusCode}`
      : w.statusCode !== undefined && w.statusCode >= HTTP_ERROR_MIN
        ? `HTTP ${w.statusCode}`
        : `unreachable${w.error ? `: ${plainError(w.error)}` : ''}`;
    return makeSignal({ id: 'A1', group: A, label, severity: 'H', status: 'FAIL', expected, observed: { ...observed, error: w.error ?? null }, reason: `Website is down: ${why}`, evidence });
  }
  const offsite = w.offsiteRedirect || (w.finalDomain ? rootDomain(w.finalDomain) !== rootDomain(app.domain) : false);
  if (offsite) {
    // Conservative: a redirect to another root domain is suspicious but the site is up, so WARN, not FAIL.
    return makeSignal({ id: 'A1', group: A, label, severity: 'H', status: 'WARN', expected, observed, reason: `Website is up but redirects off-site to ${w.finalDomain ?? w.finalUrl ?? 'another domain'}`, evidence });
  }
  if (w.sslValid === false) {
    return makeSignal({ id: 'A1', group: A, label, severity: 'H', status: 'WARN', expected, observed, reason: 'Website is up but its SSL certificate is not valid', evidence });
  }
  return makeSignal({ id: 'A1', group: A, label, severity: 'H', status: 'PASS', expected, observed, reason: `Website is live (HTTP ${w.statusCode ?? 200})${w.sslValid ? ' with valid SSL' : ''}`, evidence });
};

export const A2: SignalFn = (app, ev) => {
  const label = 'Domain age';
  const expected = `Older than ${A2_DOMAIN_AGE_PASS_DAYS} days`;
  const age = ev.website?.domainAgeDays;
  if (age === undefined || age === null) return unknown('A2', A, label, 'M', 'Domain registration date unavailable', expected);
  const evidence: Evidence[] = [{ source: 'rdap', url: `https://rdap.org/domain/${rootDomain(app.domain)}` }];
  const observed = { domainAgeDays: age, registeredAt: ev.website?.domainRegisteredAt ?? null };
  if (age < A2_DOMAIN_AGE_WARN_DAYS) {
    return makeSignal({ id: 'A2', group: A, label, severity: 'M', status: 'WARN', expected, observed, reason: `Domain registered only ${age} days ago (under ${A2_DOMAIN_AGE_WARN_DAYS})`, evidence });
  }
  const note = age > A2_DOMAIN_AGE_PASS_DAYS ? '' : ` (between ${A2_DOMAIN_AGE_WARN_DAYS} and ${A2_DOMAIN_AGE_PASS_DAYS} days, fairly new)`;
  return makeSignal({ id: 'A2', group: A, label, severity: 'M', status: 'PASS', expected, observed, reason: `Domain is ${age} days old${note}`, evidence });
};

export const A3: SignalFn = (_app, ev) => {
  const label = 'Real headcount';
  const expected = `Headcount above 0, no drop over ${A3_HEADCOUNT_DROP_WARN * 100}% in ${A3_HEADCOUNT_DROP_WINDOW_MONTHS} months`;
  const c = ev.company;
  if (!c) return unknown('A3', A, label, 'M', 'No company profile, headcount unknown', expected);
  if (c.headcount === undefined || c.headcount === null) return unknown('A3', A, label, 'M', 'Crustdata has no headcount for this company', expected, companyEvidence(ev));
  const evidence = companyEvidence(ev);
  if (c.headcount === 0) {
    return makeSignal({ id: 'A3', group: A, label, severity: 'M', status: 'WARN', expected, observed: { headcount: 0 }, reason: 'Crustdata shows 0 employees', evidence });
  }
  const cutoff = monthsAgo(A3_HEADCOUNT_DROP_WINDOW_MONTHS);
  const pts = [...c.headcountHistory].filter((p) => !Number.isNaN(Date.parse(p.date))).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const before = pts.filter((p) => Date.parse(p.date) <= cutoff.getTime());
  const inWindow = pts.filter((p) => Date.parse(p.date) > cutoff.getTime());
  const baseline = before.length ? before[before.length - 1] : inWindow[0];
  if (baseline && baseline.count > 0 && (before.length > 0 || inWindow.length > 1)) {
    const drop = (baseline.count - c.headcount) / baseline.count;
    if (drop > A3_HEADCOUNT_DROP_WARN) {
      return makeSignal({ id: 'A3', group: A, label, severity: 'M', status: 'WARN', expected, observed: { headcount: c.headcount, baseline: baseline.count, baselineDate: baseline.date, dropPct: Math.round(drop * 100) }, reason: `Headcount fell ${Math.round(drop * 100)}% (${baseline.count} on ${baseline.date} to ${c.headcount}) within ${A3_HEADCOUNT_DROP_WINDOW_MONTHS} months`, evidence });
    }
  }
  return makeSignal({ id: 'A3', group: A, label, severity: 'M', status: 'PASS', expected, observed: { headcount: c.headcount }, reason: `Crustdata shows ${c.headcount} employees with no collapse`, evidence });
};

export const A4: SignalFn = (app, ev) => {
  const label = 'Real web traffic';
  const expected = `At least ${A4_MIN_MONTHLY_VISITS} monthly visits`;
  const v = ev.company?.monthlyVisits;
  if (v === undefined || v === null) return unknown('A4', A, label, 'M', 'No web traffic data for this domain', expected, companyEvidence(ev));
  const evidence = companyEvidence(ev);
  if (v < A4_MIN_MONTHLY_VISITS) {
    return makeSignal({ id: 'A4', group: A, label, severity: 'M', status: 'WARN', expected, observed: { monthlyVisits: v }, reason: `Only ${v.toLocaleString('en-US')} monthly visits to ${app.domain}, near zero`, evidence });
  }
  return makeSignal({ id: 'A4', group: A, label, severity: 'M', status: 'PASS', expected, observed: { monthlyVisits: v }, reason: `${v.toLocaleString('en-US')} monthly visits`, evidence });
};

export const A5: SignalFn = (_app, ev) => {
  const label = 'Recent activity';
  const expected = `Jobs, news or posts in the last ${A5_RECENT_ACTIVITY_MONTHS} months`;
  const cutoff = monthsAgo(A5_RECENT_ACTIVITY_MONTHS).getTime();
  const last = ev.company?.lastActivityDate;
  const lastTs = last ? Date.parse(last) : NaN;
  const datedNews = (ev.news ?? []).filter((n) => n.publishedAt && !Number.isNaN(Date.parse(n.publishedAt)));
  const recentNews = datedNews.filter((n) => Date.parse(n.publishedAt as string) >= cutoff);
  if (!Number.isNaN(lastTs) && lastTs >= cutoff) {
    return makeSignal({ id: 'A5', group: A, label, severity: 'M', status: 'PASS', expected, observed: { lastActivityDate: last }, reason: `Last activity on ${last}`, evidence: companyEvidence(ev) });
  }
  if (recentNews.length > 0) {
    const n = recentNews[0];
    return makeSignal({ id: 'A5', group: A, label, severity: 'M', status: 'PASS', expected, observed: { recentNews: recentNews.length }, reason: `${recentNews.length} news item(s) in the window, latest "${n.title}" (${n.publishedAt})`, evidence: recentNews.slice(0, 3).map((x) => ({ source: x.source, url: x.url })) });
  }
  if (Number.isNaN(lastTs) && datedNews.length === 0) {
    return unknown('A5', A, label, 'M', 'No dated activity data (jobs, news or posts) available', expected, companyEvidence(ev));
  }
  const newest = Number.isNaN(lastTs) ? datedNews.map((n) => n.publishedAt as string).sort().pop() : last;
  const evidence = companyEvidence(ev);
  const ev2: Evidence[] = evidence.length ? evidence : datedNews.slice(0, 2).map((x) => ({ source: x.source, url: x.url }));
  return makeSignal({ id: 'A5', group: A, label, severity: 'M', status: 'WARN', expected, observed: { newestActivity: newest }, reason: `No activity in the last ${A5_RECENT_ACTIVITY_MONTHS} months (newest found: ${newest})`, evidence: ev2 });
};

export const ALIVE_SIGNALS: { id: string; fn: SignalFn }[] = [
  { id: 'A1', fn: A1 },
  { id: 'A2', fn: A2 },
  { id: 'A3', fn: A3 },
  { id: 'A4', fn: A4 },
  { id: 'A5', fn: A5 },
];
