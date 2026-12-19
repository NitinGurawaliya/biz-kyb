// B6 industry risk tier (DESIGN 4). Pure function. High tier -> WARN with observed.riskTier 'high'
// (rules.ts forces REFER on that). Medium tier is a PASS with a note.
import type { Evidence, SignalFn } from '@/lib/types';
import { B6_HIGH_RISK_CATEGORIES, B6_MEDIUM_RISK_CATEGORIES } from '@/lib/config/thresholds';
import { makeSignal, unknown } from './entity';

const B = 'B' as const;
const LABEL = 'Industry risk tier';
const expected = 'Low-risk category';
type Tier = 'low' | 'medium' | 'high';
const RANK: Record<Tier, number> = { low: 0, medium: 1, high: 2 };

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** First configured keyword found at a word start (so "crypto" matches "cryptocurrency"). */
export function matchKeyword(text: string, keywords: readonly string[]): string | undefined {
  const t = (text || '').toLowerCase();
  return keywords.find((k) => new RegExp(`\\b${escapeRe(k)}`).test(t));
}

export const B6: SignalFn = (app, ev) => {
  const wc = ev.websiteClass;
  const declared = (app.declaredCategory || '').trim();
  const actual = (wc?.actualCategory || '').trim();
  const evidence: Evidence[] = [];
  if (declared) evidence.push({ source: 'application', quote: `Declared category: ${declared}` });
  if (wc) {
    evidence.push({ source: 'gemini:classifyWebsite', quote: `Website category: ${actual || 'unclassified'} (risk tier ${wc.riskTier})` });
    if (wc.quotes[0]) evidence.push({ source: 'website', url: ev.website?.finalUrl ?? ev.website?.requestedUrl, quote: wc.quotes[0] });
  }

  const text = `${actual} ${declared}`;
  const highKw = matchKeyword(text, B6_HIGH_RISK_CATEGORIES);
  const medKw = matchKeyword(text, B6_MEDIUM_RISK_CATEGORIES);
  let tier: Tier | null = wc ? wc.riskTier : null;
  let keyword: string | undefined;
  if (highKw && (!tier || RANK[tier] < RANK.high)) { tier = 'high'; keyword = highKw; }
  else if (medKw && (!tier || RANK[tier] < RANK.medium)) { tier = 'medium'; keyword = medKw; }
  else if (tier && tier !== 'low') keyword = tier === 'high' ? highKw : medKw;

  if (!tier) {
    return unknown('B6', B, LABEL, 'M', wc === null || wc === undefined
      ? 'Website classifier unavailable and the declared category matches no known risk keyword'
      : 'No category information to tier', expected, evidence);
  }
  const category = actual || declared || 'unknown';
  const via = wc ? 'website classifier' : 'declared category only (classifier unavailable)';

  if (tier === 'high') {
    return makeSignal({
      id: 'B6', group: B, label: LABEL, severity: 'M', status: 'WARN', expected,
      observed: { riskTier: 'high', category, keyword: keyword ?? null },
      reason: `High-risk category: ${keyword ?? category}. Needs a human review (via ${via})`, evidence,
    });
  }
  if (tier === 'medium') {
    return makeSignal({
      id: 'B6', group: B, label: LABEL, severity: 'M', status: 'PASS', expected,
      observed: { riskTier: 'medium', category, keyword: keyword ?? null },
      reason: `Note: medium-risk category: ${keyword ?? category} (via ${via})`, evidence,
    });
  }
  return makeSignal({
    id: 'B6', group: B, label: LABEL, severity: 'M', status: 'PASS', expected,
    observed: { riskTier: 'low', category }, reason: `Low-risk category: ${category}`, evidence,
  });
};

export const INDUSTRY_SIGNALS: { id: string; fn: SignalFn }[] = [{ id: 'B6', fn: B6 }];
