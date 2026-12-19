// Reputation signals R1-R3 (DESIGN 4).
import type { Evidence, NormalisedApplication, NewsItem, SignalFn } from '@/lib/types';
import { R2_MIN_REVIEW_COUNT, R2_MIN_REVIEW_RATING, R1_SEVERE_MIN_LARGE, R3_COMPLAINT_REPEAT_MIN, REPUTATION_LARGE_COMPANY_HEADCOUNT } from '@/lib/config/thresholds';
import { makeSignal, unknown } from './entity';

const R = 'R' as const;
const SEARCH_SOURCE = 'crustdata:/web/search/live';

const NON_DELIVERY = /not delivered|non-?\s?delivery|never received/i;
const SCAM_WORDS = /scam|fraud|cheated|refund not received|didn'?t (get|receive) (my )?refund|no refund/i;

function brandOf(app: NormalisedApplication): string {
  return (app.brand || app.legalName).trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whole-word brand mention ("boAt" must not match "r/boating"). */
function mentionsBrand(app: NormalisedApplication, text: string): boolean {
  const t = text.toLowerCase();
  const names = [app.brand, app.legalName, app.domain.split('.')[0]]
    .filter((n): n is string => Boolean(n && n.trim().length >= 3))
    .map((n) => n.trim().toLowerCase());
  return names.some((n) => new RegExp(`(^|[^a-z0-9])${escapeRe(n)}($|[^a-z0-9])`).test(t));
}

/** Large, established businesses attract complaint noise in proportion to their customer base. */
function largeCompany(ev: Parameters<SignalFn>[1]): number | null {
  const hc = ev.company?.headcount;
  return hc != null && hc >= REPUTATION_LARGE_COMPANY_HEADCOUNT ? hc : null;
}

function itemText(i: NewsItem): string {
  return `${i.title} ${i.snippet ?? ''}`;
}

function searchEvidence(items: NewsItem[], fallbackQuery: string): Evidence[] {
  const queries = [...new Set(items.map((i) => i.query).filter(Boolean))];
  if (queries.length === 0) queries.push(fallbackQuery);
  return queries.map((q) => ({ source: SEARCH_SOURCE, quote: `search: ${q}` }));
}

export const R1: SignalFn = (app, ev) => {
  const label = 'Adverse media';
  const expected = 'No severe adverse coverage about this business';
  if (!ev.news) return unknown('R1', R, label, 'H', 'News search did not run', expected);
  const byUrl = new Map(ev.news.map((n) => [n.url, n]));
  const hits = (ev.newsClass ?? []).filter((c) => c.aboutThisBusiness && c.adverse && c.severity !== 'none');
  const toEv = (cs: typeof hits): Evidence[] =>
    cs.map((c) => ({ source: 'gemini:classifyNews', url: c.url, title: byUrl.get(c.url)?.title, quote: c.quote || byUrl.get(c.url)?.title }));
  const severe = hits.filter((c) => c.severity === 'severe');
  const regulatory = hits.filter((c) => c.severity === 'regulatory');
  const minor = hits.filter((c) => c.severity === 'minor');
  const observed = { severe: severe.length, regulatory: regulatory.length, minor: minor.length };
  const large = largeCompany(ev);
  if (severe.length > 0 && (large == null || severe.length >= R1_SEVERE_MIN_LARGE)) {
    return makeSignal({ id: 'R1', group: R, label, severity: 'H', status: 'FAIL', observed, expected, reason: `${severe.length} severe adverse article(s) about this business (fraud, insolvency, criminal or financial-regulator action)`, evidence: toEv(severe) });
  }
  if (severe.length > 0) {
    return makeSignal({ id: 'R1', group: R, label, severity: 'H', status: 'WARN', observed, expected, reason: `1 uncorroborated severe allegation about a business with about ${large} staff; needs a human to confirm`, evidence: toEv([...severe, ...regulatory]) });
  }
  if (regulatory.length > 0) {
    return makeSignal({ id: 'R1', group: R, label, severity: 'H', status: 'WARN', observed, expected, reason: `${regulatory.length} regulator notice(s) about its products or claims`, evidence: toEv(regulatory) });
  }
  if (minor.length > 0 && large == null) {
    return makeSignal({ id: 'R1', group: R, label, severity: 'H', status: 'WARN', observed, expected, reason: `${minor.length} minor adverse article(s) about this business`, evidence: toEv(minor) });
  }
  if (minor.length > 0) {
    return makeSignal({ id: 'R1', group: R, label, severity: 'H', status: 'PASS', observed, expected, reason: `No severe or regulator coverage; ${minor.length} minor complaint item(s), normal for a business with about ${large} staff`, evidence: toEv(minor) });
  }
  return makeSignal({ id: 'R1', group: R, label, severity: 'H', status: 'PASS', observed, expected, reason: 'No adverse coverage found', evidence: searchEvidence(ev.news, `${brandOf(app)} fraud scam`) });
};

export const R2: SignalFn = (app, ev) => {
  const label = 'Review sentiment';
  const expected = `Rating at least ${R2_MIN_REVIEW_RATING}/5 and no non-delivery complaints`;
  const c = ev.company;
  const complaintItems = [...(ev.complaints ?? []), ...(ev.news ?? []).filter((n) => n.isReddit)];
  const delivery = [...new Map(
    complaintItems.filter((i) => NON_DELIVERY.test(itemText(i)) && mentionsBrand(app, itemText(i))).map((i) => [i.url, i]),
  ).values()];
  const profileUrl = c?.sourceUrl || (c?.domain ? `https://${c.domain}` : undefined);
  const hasRating = c?.reviewRating != null && (c?.reviewCount ?? 0) >= R2_MIN_REVIEW_COUNT;
  const observed = { rating: c?.reviewRating ?? null, count: c?.reviewCount ?? null, nonDeliveryComplaints: delivery.length };

  if (delivery.length > 0) {
    return makeSignal({ id: 'R2', group: R, label, severity: 'L', status: 'WARN', observed, expected, reason: `${delivery.length} complaint(s) mention non-delivery`, evidence: delivery.map((i) => ({ source: SEARCH_SOURCE, url: i.url, quote: i.title })) });
  }
  if (hasRating && profileUrl) {
    const evidence = [{ source: 'crustdata:/company/enrich', url: profileUrl }];
    if (c!.reviewRating! < R2_MIN_REVIEW_RATING) {
      return makeSignal({ id: 'R2', group: R, label, severity: 'L', status: 'WARN', observed, expected, reason: `Average rating ${c!.reviewRating}/5 across ${c!.reviewCount} reviews`, evidence });
    }
    return makeSignal({ id: 'R2', group: R, label, severity: 'L', status: 'PASS', observed, expected, reason: `Average rating ${c!.reviewRating}/5 across ${c!.reviewCount} reviews`, evidence });
  }
  return unknown('R2', R, label, 'L', 'Not enough review data to judge sentiment', expected);
};

export const R3: SignalFn = (app, ev) => {
  const label = 'Complaint pattern';
  const expected = `Fewer than ${R3_COMPLAINT_REPEAT_MIN} scam complaints naming the brand`;
  if (!ev.complaints) return unknown('R3', R, label, 'M', 'Complaint search did not run', expected);
  // Items the AI news reader rated severe or regulatory are reported by R1, so they are not counted
  // here as customer complaints (and never waved through as "background noise" for large companies).
  const inR1 = new Set((ev.newsClass ?? []).filter((c) => c.aboutThisBusiness && c.adverse && (c.severity === 'severe' || c.severity === 'regulatory')).map((c) => c.url));
  const matches = [...new Map(
    ev.complaints.filter((i) => !inR1.has(i.url) && SCAM_WORDS.test(itemText(i)) && mentionsBrand(app, itemText(i))).map((i) => [i.url, i]),
  ).values()];
  const observed = { scamComplaints: matches.length, searched: ev.complaints.length };
  const large = largeCompany(ev);
  if (matches.length >= R3_COMPLAINT_REPEAT_MIN && large != null) {
    return makeSignal({ id: 'R3', group: R, label, severity: 'M', status: 'PASS', observed: { ...observed, headcount: large }, expected, reason: `${matches.length} complaint post(s) found, normal background for a business with about ${large} staff`, evidence: matches.map((i) => ({ source: SEARCH_SOURCE, url: i.url, quote: i.title })) });
  }
  if (matches.length >= R3_COMPLAINT_REPEAT_MIN) {
    return makeSignal({ id: 'R3', group: R, label, severity: 'M', status: 'WARN', observed, expected, reason: `${matches.length} separate complaints allege scam, fraud or non-refund`, evidence: matches.map((i) => ({ source: SEARCH_SOURCE, url: i.url, quote: i.title })) });
  }
  return makeSignal({ id: 'R3', group: R, label, severity: 'M', status: 'PASS', observed, expected, reason: matches.length ? 'Only an isolated complaint found' : 'No repeated scam complaints found', evidence: searchEvidence(ev.complaints, `${brandOf(app)} scam complaints reddit`) });
};

export const REPUTATION_SIGNALS: SignalFn[] = [R1, R2, R3];
