// Network signals N1-N3 (DESIGN 4). Pure: read ev.links (undefined/null = lookup unavailable -> UNKNOWN).
import type { Evidence, EvidenceBundle, FingerprintType, NetworkLink, SignalFn } from '@/lib/types';
import { makeSignal, unknown } from '@/lib/signals/entity';

const SOURCE = 'trustgate:network';
const N = 'N' as const;

function describe(l: NetworkLink): string {
  const who = `application ${l.otherApplicationId} (${l.otherName ?? 'unnamed'}, ${l.otherDecision ?? 'no decision'})`;
  return l.sharedType === 'text'
    ? `Website text matches ${who}: ${l.sharedValue}`
    : `Shares ${l.sharedType.replace('_', ' ')} ${l.sharedValue} with ${who}`;
}

function build(id: string, label: string, types: FingerprintType[], noneText: string): SignalFn {
  return (_app, ev: EvidenceBundle) => {
    if (!ev.links) return unknown(id, N, label, 'M', 'Network lookup unavailable', 'No shared identifiers with other applications');
    const hits = ev.links.filter((l) => types.includes(l.sharedType));
    const expected = 'No other application shares these identifiers';
    if (hits.length === 0) {
      return makeSignal({
        id, group: N, label, severity: 'M', status: 'PASS', expected, observed: 0,
        reason: noneText, evidence: [{ source: SOURCE, quote: noneText }],
      });
    }
    const rejected = hits.some((l) => l.otherDecision === 'REJECT');
    const evidence: Evidence[] = hits.map((l) => ({ source: SOURCE, url: `/cases/${l.otherApplicationId}`, quote: describe(l) }));
    return makeSignal({
      id, group: N, label,
      severity: rejected ? 'H' : 'M',
      status: rejected ? 'FAIL' : 'WARN',
      expected, observed: hits.length,
      reason: rejected
        ? `Linked to a previously rejected application (${hits.length} link${hits.length > 1 ? 's' : ''})`
        : `Linked to ${hits.length} other application${hits.length > 1 ? 's' : ''}`,
      evidence,
    });
  };
}

export const N1 = build('N1', 'Shared contact details', ['phone', 'email', 'founder', 'address', 'email_domain'],
  'No other application shares this phone, email, founder, address or email domain');
export const N2 = build('N2', 'Shared tracking IDs', ['ga', 'gtm', 'meta_pixel'],
  'No other application shares these analytics or pixel IDs');
export const N3 = build('N3', 'Copy-paste website', ['text'],
  'No other application shares this website text');

export const NETWORK_SIGNALS: SignalFn[] = [N1, N2, N3];
