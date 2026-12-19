// A6 dead-company takeover (DESIGN 4, headline feature). Pure function: (app, evidence) -> Signal.
//
// Pattern: company is old (A6_MIN_COMPANY_AGE_YEARS), has been dormant (headcount <= A6_DORMANT_MAX_HEADCOUNT)
// for the most recent A6_DORMANT_MIN_MONTHS+, AND is now showing signs of a new owner:
// a young domain OR a website story that differs from Crustdata's description. WARN.
// FAIL(H) when the website also shows a different business category from Crustdata's record.
import type { Evidence, EvidenceBundle, HeadcountPoint, SignalFn } from '@/lib/types';
import {
  A6_DORMANT_MAX_HEADCOUNT,
  A6_DORMANT_MIN_MONTHS,
  A6_MIN_COMPANY_AGE_YEARS,
  A6_NEW_DOMAIN_MAX_DAYS,
  A6_STORY_SIMILARITY_MIN,
} from '@/lib/config/thresholds';
import { makeSignal, unknown } from './entity';

const A = 'A' as const;
const LABEL = 'Dead-company takeover';
const QUOTE_MAX = 200;
const MONTHS_PER_YEAR = 12;

const STOPWORDS = new Set(
  ('the and for with from that this are was were our your you its their has have had into over under about more most ' +
    'all any can will not but out one two new best top get buy shop store online india indian company companies ' +
    'business businesses service services solution solutions product products private pvt ltd limited llp inc ' +
    'and other based provides provide offering offers offer leading quality premium customers customer ' +
    'general retail wholesale home page welcome').split(/\s+/),
);

/** Lowercase content words, light plural stripping, stopwords removed. */
export function contentWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of (text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3) continue;
    const w = raw.length > 4 && raw.endsWith('s') ? raw.slice(0, -1) : raw;
    if (!STOPWORDS.has(w) && !STOPWORDS.has(raw)) out.add(w);
  }
  return out;
}

/** Share of Crustdata-description content words that also appear on the website home text (0..1). */
export function storySimilarity(websiteText: string, description: string): number {
  const d = contentWords(description);
  if (d.size === 0) return 0;
  const w = contentWords(websiteText);
  let hit = 0;
  for (const x of d) if (w.has(x)) hit++;
  return hit / d.size;
}

/**
 * Category change: the website-side words (classifier's actualCategory + declared category) share
 * NO content word with Crustdata's industry + description. Deliberately simple and deterministic.
 */
export function categoryChanged(websiteSide: string, crustdataSide: string): boolean {
  const a = contentWords(websiteSide);
  const b = contentWords(crustdataSide);
  if (a.size === 0 || b.size === 0) return false;
  for (const x of a) if (b.has(x)) return false;
  return true;
}

function monthIndex(iso: string): number {
  const d = new Date(iso);
  return d.getUTCFullYear() * MONTHS_PER_YEAR + d.getUTCMonth();
}
const ym = (iso: string) => iso.slice(0, 7);

/** Most recent contiguous stretch of low headcount ending at the latest data point. */
export function dormantStretch(history: HeadcountPoint[]): { from: string; to: string; months: number; max: number } | null {
  const pts = history
    .filter((p) => p && p.date && Number.isFinite(p.count) && !Number.isNaN(new Date(p.date).getTime()))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (pts.length === 0) return null;
  let i = pts.length - 1;
  if (pts[i].count > A6_DORMANT_MAX_HEADCOUNT) return null;
  let max = 0;
  while (i >= 0 && pts[i].count <= A6_DORMANT_MAX_HEADCOUNT) {
    max = Math.max(max, pts[i].count);
    i--;
  }
  const first = pts[i + 1];
  const last = pts[pts.length - 1];
  return { from: first.date, to: last.date, months: monthIndex(last.date) - monthIndex(first.date) + 1, max };
}

const clip = (s: string) => (s.length > QUOTE_MAX ? `${s.slice(0, QUOTE_MAX).trim()}...` : s);

export const A6: SignalFn = (app, ev: EvidenceBundle) => {
  const expected = `Not (company ${A6_MIN_COMPANY_AGE_YEARS}+ years old, headcount <= ${A6_DORMANT_MAX_HEADCOUNT} for ${A6_DORMANT_MIN_MONTHS}+ months, then a new domain or new story)`;
  const c = ev.company;
  if (!c) return unknown('A6', A, LABEL, 'H', 'No company record, cannot check for a dormant-then-revived pattern', expected);
  if (!c.headcountHistory || c.headcountHistory.length === 0) {
    return unknown('A6', A, LABEL, 'H', 'No headcount history on the company record', expected);
  }
  if (!c.foundedYear) return unknown('A6', A, LABEL, 'H', 'Founding year missing from the company record', expected);

  const srcUrl = c.sourceUrl || (c.domain ? `https://${c.domain}` : undefined);
  const hcSource = { source: 'crustdata:/company/enrich', ...(srcUrl ? { url: srcUrl } : {}) };
  const age = new Date().getUTCFullYear() - c.foundedYear;
  const stretch = dormantStretch(c.headcountHistory);
  const dormant = !!stretch && stretch.months >= A6_DORMANT_MIN_MONTHS;
  const lastPt = [...c.headcountHistory].sort((a, b) => a.date.localeCompare(b.date)).at(-1)!;

  if (age < A6_MIN_COMPANY_AGE_YEARS || !dormant) {
    const why = age < A6_MIN_COMPANY_AGE_YEARS
      ? `Company is ${age} years old (founded ${c.foundedYear}), under the ${A6_MIN_COMPANY_AGE_YEARS}-year mark`
      : stretch
        ? `Headcount was low for only ${stretch.months} months (needs ${A6_DORMANT_MIN_MONTHS}+)`
        : `Headcount is ${lastPt.count} (${ym(lastPt.date)}), above ${A6_DORMANT_MAX_HEADCOUNT}`;
    return makeSignal({
      id: 'A6', group: A, label: LABEL, severity: 'H', status: 'PASS', expected,
      observed: { foundedYear: c.foundedYear, latestHeadcount: lastPt.count, dormantMonths: stretch?.months ?? 0 },
      reason: `No dormant-then-revived pattern. ${why}`,
      evidence: [{ ...hcSource, quote: `Headcount ${lastPt.count} at ${ym(lastPt.date)}; founded ${c.foundedYear}` }],
    });
  }

  const s = stretch!;
  const hcQuote = `Headcount \u2264${A6_DORMANT_MAX_HEADCOUNT} from ${ym(s.from)} to ${ym(s.to)} (${s.months} months)`;
  const evidence: Evidence[] = [{ ...hcSource, quote: hcQuote }];

  // Trigger 1: young domain.
  const domainAge = ev.website?.domainAgeDays;
  const newDomain = domainAge == null ? null : domainAge < A6_NEW_DOMAIN_MAX_DAYS;
  if (domainAge != null) {
    evidence.push({
      source: 'rdap',
      quote: `Domain ${app.domain} registered ${ev.website?.domainRegisteredAt?.slice(0, 10) ?? 'unknown date'} (${domainAge} days old)`,
    });
  }

  // Trigger 2: website story differs from Crustdata's description.
  const w = ev.website;
  const homeText = (w?.pages.find((p) => p.kind === 'home') ?? w?.pages[0])?.text?.trim() ?? '';
  let storyDiffers: boolean | null = null;
  let similarity: number | null = null;
  if (homeText && c.description) {
    similarity = storySimilarity(homeText, c.description);
    storyDiffers = similarity < A6_STORY_SIMILARITY_MIN;
    evidence.push({ source: 'crustdata:/company/enrich', quote: `Crustdata description: "${clip(c.description)}"` });
    evidence.push({ source: 'website', url: w?.finalUrl ?? w?.requestedUrl, quote: `Website says: "${clip(homeText)}"` });
  }

  const observed = {
    foundedYear: c.foundedYear, dormantMonths: s.months, domainAgeDays: domainAge ?? null,
    storySimilarity: similarity == null ? null : Number(similarity.toFixed(2)),
  };

  const pattern = newDomain === true || storyDiffers === true;
  if (!pattern) {
    if (newDomain === null || storyDiffers === null) {
      return makeSignal({
        id: 'A6', group: A, label: LABEL, severity: 'H', status: 'UNKNOWN', expected, observed, evidence,
        reason: `Company was dormant for ${s.months} months but we could not check domain age or website story, so a takeover cannot be ruled in or out`,
      });
    }
    return makeSignal({
      id: 'A6', group: A, label: LABEL, severity: 'H', status: 'PASS', expected, observed, evidence,
      reason: `Dormant for ${s.months} months, but the domain is established and the website story matches Crustdata's description`,
    });
  }

  const triggers = [
    newDomain === true ? `domain only ${domainAge} days old` : null,
    storyDiffers === true ? `website story differs from Crustdata's description (word overlap ${similarity!.toFixed(2)})` : null,
  ].filter(Boolean).join(' and ');

  // Category change check (FAIL path).
  const wc = ev.websiteClass;
  const crustSide = `${c.industry ?? ''} ${c.description ?? ''}`;
  const websiteSide = `${wc?.actualCategory ?? ''} ${app.declaredCategory ?? ''}`;
  const changed = !!wc && !!c.description && categoryChanged(websiteSide, crustSide);
  if (changed) {
    evidence.push({ source: 'gemini:classifyWebsite', quote: `Website category: ${wc!.actualCategory}; Crustdata industry: ${c.industry ?? 'n/a'}` });
    return makeSignal({
      id: 'A6', group: A, label: LABEL, severity: 'H', status: 'FAIL', expected,
      observed: { ...observed, categoryChange: true, websiteCategory: wc!.actualCategory, crustdataIndustry: c.industry ?? null },
      reason: `Likely dead-company takeover: dormant ${s.months} months, ${triggers}, and the business category changed from "${c.industry ?? 'its Crustdata category'}" to "${wc!.actualCategory}"`,
      evidence,
    });
  }
  return makeSignal({
    id: 'A6', group: A, label: LABEL, severity: 'H', status: 'WARN', expected,
    observed: { ...observed, categoryChange: false }, evidence,
    reason: `Possible revived dormant company: headcount \u2264${A6_DORMANT_MAX_HEADCOUNT} for ${s.months} months, ${triggers}; no clear category change`,
  });
};

export const TAKEOVER_SIGNALS: { id: string; fn: SignalFn }[] = [{ id: 'A6', fn: A6 }];
