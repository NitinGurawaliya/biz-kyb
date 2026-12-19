// Sanctions signals S1 (business) and S2 (founders). DESIGN 4.
import type { Evidence, NormalisedApplication, SanctionHit, SignalFn } from '@/lib/types';
import { S_POSSIBLE_MATCH, S_STRONG_MATCH } from '@/lib/config/thresholds';
import { companyNameKey } from '@/lib/normalize';
import { businessQueryNames, founderQueryNames } from '@/lib/collectors/sanctions';
import { makeSignal, unknown } from '@/lib/signals/entity';

const URLS = {
  OFAC_SDN: 'https://sanctionssearch.ofac.treas.gov/',
  UN: 'https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list',
} as const;

function countryKey(c?: string): string {
  return companyNameKey(c).replace(/[^a-z]/g, '');
}

function countryAgrees(hit: SanctionHit, app: NormalisedApplication): boolean {
  const h = countryKey(hit.country);
  const a = countryKey(app.hqCountry);
  if (!h || !a) return true;
  return h === a || h.includes(a) || a.includes(h);
}

function hitEvidence(h: SanctionHit): Evidence {
  const list = h.listName === 'UN' ? 'UN' : 'OFAC SDN';
  return {
    source: `sanctions:${h.listName}`,
    url: URLS[h.listName],
    quote: `${h.matchedName} (${list}, score ${h.score.toFixed(2)})`,
  };
}

/** Names as a reader would list them: one per spelling, ignoring case and legal suffixes, at most 6. */
function shown(names: string[]): string {
  const seen = new Set<string>();
  const out = names.filter((n) => {
    const k = n.toLowerCase().replace(/\b(private|pvt|limited|ltd|llp|inc)\b|[^a-z0-9]/g, '');
    return k && !seen.has(k) ? (seen.add(k), true) : false;
  });
  return out.slice(0, 6).join(', ') + (out.length > 6 ? ` and ${out.length - 6} more` : '');
}

function build(id: 'S1' | 'S2', label: string, pick: 'business' | 'founders'): SignalFn {
  return (app, ev) => {
    const s = ev.sanctions;
    const expected = `No match at or above ${S_POSSIBLE_MATCH} in OFAC SDN / UN lists`;
    if (!s || !s.listsLoaded) return unknown(id, 'S', label, 'H', 'Sanctions lists not loaded', expected);
    // Founders: every name found (form, website, Crustdata), not only the ones typed on the form.
    const names = pick === 'business' ? businessQueryNames(app) : (s.screenedFounders ?? founderQueryNames(app));
    if (pick === 'founders' && names.length === 0) {
      return { ...unknown(id, 'S', label, 'H', 'No founders or directors were found to screen', expected), notApplicable: true };
    }
    const hits = [...s[pick]].filter((h) => h.score >= S_POSSIBLE_MATCH).sort((a, b) => b.score - a.score);
    if (hits.length === 0) {
      return makeSignal({
        id, group: 'S', label, severity: 'H', status: 'PASS', expected, observed: 'no match',
        reason: `Not on the OFAC or UN sanctions lists. Checked: ${shown(names)}`,
        evidence: [{
          source: 'trustgate:sanctions',
          quote: `No match above ${S_POSSIBLE_MATCH} in OFAC SDN / UN lists (${names.length} names checked)`,
        }],
      });
    }
    const best = hits[0];
    const strong = best.score >= S_STRONG_MATCH && countryAgrees(best, app);
    const evidence = hits.slice(0, 3).map(hitEvidence);
    const observed = `${best.matchedName} (${best.listName}, ${best.score.toFixed(2)})`;
    if (strong) {
      return makeSignal({
        id, group: 'S', label, severity: 'H', status: 'FAIL', expected, observed,
        reason: `Strong sanctions match: "${best.queryName}" ~ "${best.matchedName}" (score ${best.score.toFixed(2)})`,
        evidence,
      });
    }
    const why = best.score >= S_STRONG_MATCH
      ? `strong name match but country differs (${best.country ?? 'n/a'} vs ${app.hqCountry ?? 'n/a'})`
      : 'possible match, needs human review';
    return makeSignal({
      id, group: 'S', label, severity: 'H', status: 'WARN', expected, observed,
      reason: `"${best.queryName}" ~ "${best.matchedName}" (score ${best.score.toFixed(2)}): ${why}`,
      evidence,
    });
  };
}

export const S1: SignalFn = build('S1', 'Business not on sanctions lists', 'business');
export const S2: SignalFn = build('S2', 'Founders not on sanctions lists', 'founders');

export const SANCTIONS_SIGNALS: { id: string; fn: SignalFn }[] = [
  { id: 'S1', fn: S1 },
  { id: 'S2', fn: S2 },
];
