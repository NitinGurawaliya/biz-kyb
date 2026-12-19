import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { decide } from '@/lib/rules';
import { B1, B2, B3, B4, B5 } from '@/lib/signals/business';
import { R1, R2, R3 } from '@/lib/signals/reputation';
import type { Signal, Status, Severity, EvidenceBundle, NormalisedApplication, WebsiteClassification, WebsiteEvidence } from '@/lib/types';

const sig = (id: string, status: Status, severity: Severity = 'M', extra: Partial<Signal> = {}): Signal => ({
  id, group: id[0] as Signal['group'], status, severity, reason: `${id} ${status}`,
  evidence: status === 'UNKNOWN' ? [] : [{ source: 't', quote: 'q' }], ...extra,
});
const PASSES = ['E1', 'E2', 'E3', 'A1', 'A3', 'B1', 'B2', 'R1', 'S1', 'S2', 'N1'].map((i) => sig(i, 'PASS', 'H'));
const base = (...over: Signal[]) => {
  const ids = new Set(over.map((s) => s.id));
  return [...PASSES.filter((p) => !ids.has(p.id)), ...over];
};

describe('rules REJECT', () => {
  for (const id of ['E2', 'E3', 'A1', 'A6', 'B1', 'B2', 'R1', 'S1', 'S2', 'N1', 'N2', 'N3']) {
    it(`${id} FAIL H -> REJECT`, () => {
      const r = decide(base(sig(id, 'FAIL', 'H')));
      expect(r.decision).toBe('REJECT');
      expect(r.reasons).toContain(id);
    });
  }
  it('two non-H FAILs -> REJECT', () => {
    expect(decide(base(sig('B5', 'FAIL', 'M'), sig('A2', 'FAIL', 'M'))).decision).toBe('REJECT');
  });
});

describe('rules REFER', () => {
  it('one non-H FAIL', () => expect(decide(base(sig('B5', 'FAIL', 'M'))).decision).toBe('REFER'));
  it('exactly 2 WARNs', () => expect(decide(base(sig('B3', 'WARN'), sig('B4', 'WARN'))).decision).toBe('REFER'));
  for (const id of ['E1', 'A3', 'B1']) {
    it(`UNKNOWN on ${id}`, () => expect(decide(base(sig(id, 'UNKNOWN', 'H'))).decision).toBe('REFER'));
  }
  it('B6 riskTier high', () => {
    const r = decide(base(sig('B6', 'PASS', 'M', { observed: { riskTier: 'high' } })));
    expect(r.decision).toBe('REFER');
    expect(r.reasons).toContain('B6');
  });
  it('S1 WARN', () => expect(decide(base(sig('S1', 'WARN', 'H'))).decision).toBe('REFER'));
  it('S2 WARN', () => expect(decide(base(sig('S2', 'WARN', 'H'))).decision).toBe('REFER'));
});

describe('rules APPROVE', () => {
  it('all PASS', () => expect(decide(base()).decision).toBe('APPROVE'));
  it('one WARN', () => expect(decide(base(sig('B3', 'WARN'))).decision).toBe('APPROVE'));
  it('UNKNOWN on non-core R2', () => expect(decide(base(sig('R2', 'UNKNOWN', 'L'))).decision).toBe('APPROVE'));
  it('empty signals', () => expect(decide([]).decision).toBe('APPROVE'));
});

describe('trust score', () => {
  it('formula', () => {
    const r = decide([sig('E2', 'FAIL', 'H'), sig('B5', 'FAIL', 'M'), sig('B3', 'WARN'), sig('B4', 'WARN'), sig('A1', 'PASS')]);
    expect(r.trustScore).toBe(100 - 25 - 15 - 10);
  });
  it('H fail only', () => expect(decide([sig('E2', 'FAIL', 'H')]).trustScore).toBe(75));
  it('floored at 0', () => {
    const r = decide(['E2', 'E3', 'A1', 'A6', 'B1'].map((i) => sig(i, 'FAIL', 'H')));
    expect(r.trustScore).toBe(0);
  });
  it('all pass = 100', () => expect(decide(base()).trustScore).toBe(100));
});

describe('determinism and output', () => {
  const input = [sig('B3', 'WARN'), sig('E2', 'FAIL', 'H'), sig('B5', 'FAIL', 'M'), sig('A3', 'UNKNOWN', 'M'), sig('S1', 'WARN', 'H')];
  it('same input twice deep-equal', () => {
    expect(decide(input)).toEqual(decide(input));
  });
  it('shuffled order -> same decision & score', () => {
    const a = decide(input);
    const b = decide([...input].reverse());
    const c = decide([input[3], input[0], input[4], input[2], input[1]]);
    for (const x of [b, c]) {
      expect(x.decision).toBe(a.decision);
      expect(x.trustScore).toBe(a.trustScore);
    }
  });
  it('checklist non-empty for REFER/REJECT and mentions driver ids', () => {
    const rej = decide(base(sig('E2', 'FAIL', 'H')));
    expect(rej.humanChecklist.length).toBeGreaterThan(0);
    expect(rej.humanChecklist.join('\n')).toContain('E2');
    const ref = decide(base(sig('A3', 'UNKNOWN', 'M')));
    expect(ref.humanChecklist.length).toBeGreaterThan(0);
    expect(ref.humanChecklist.join('\n')).toContain('A3');
    const ref2 = decide(base(sig('B3', 'WARN'), sig('B4', 'WARN')));
    const t = ref2.humanChecklist.join('\n');
    expect(t).toContain('B3');
    expect(t).toContain('B4');
  });
  it('reasons ordered H FAIL first', () => {
    const r = decide([sig('B3', 'WARN'), sig('B5', 'FAIL', 'M'), sig('E2', 'FAIL', 'H'), sig('A3', 'UNKNOWN', 'M')]);
    expect(r.reasons[0]).toBe('E2');
    expect(r.reasons.indexOf('E2')).toBeLessThan(r.reasons.indexOf('B5'));
    expect(r.reasons.indexOf('B5')).toBeLessThan(r.reasons.indexOf('B3'));
  });
  it('rules.ts imports no llm / network', () => {
    const src = readFileSync('lib/rules.ts', 'utf8');
    expect(src).not.toMatch(/lib\/llm|@ai-sdk|from 'ai'|fetch\(|lib\/cache/);
  });
});

// ---------- signals ----------
const app: NormalisedApplication = {
  legalName: 'Acme Pvt Ltd', brand: 'Acmeshop', website: 'https://acme.com', contactEmail: 'a@acme.com',
  declaredCategory: 'apparel', founders: [], domain: 'acme.com', emailDomain: 'acme.com', isFreeEmail: false,
};
const wc = (o: Partial<WebsiteClassification> = {}): WebsiteClassification => ({
  actualCategory: 'apparel', matchesDeclared: 'yes', prohibitedItems: [],
  policiesPresent: { refund: true, terms: true, privacy: true, contact: true }, isPlaceholder: false,
  riskTier: 'low', quotes: ['We sell shirts'], ...o,
});
const web = (o: Partial<WebsiteEvidence> = {}): WebsiteEvidence => ({
  requestedUrl: 'https://acme.com', finalUrl: 'https://acme.com', blocked: false, reachable: true, pages: [],
  policyPages: { refund: 'https://acme.com/refund', terms: 'https://acme.com/terms', privacy: 'https://acme.com/privacy', contact: 'https://acme.com/contact' },
  contact: { emails: ['a@acme.com'], phones: ['+911234'], addresses: ['1 Road, Pune'] },
  tracking: { ga: [], gtm: [], metaPixel: [] }, shingles: [], ...o,
});
const evB = (c: WebsiteClassification | null | undefined, w: WebsiteEvidence | undefined = web()): EvidenceBundle => ({ website: w, websiteClass: c });
const hasEv = (s: Signal) => s.status === 'UNKNOWN' || s.evidence.length > 0;

describe('B signals', () => {
  it('B1 yes/partial/no/null', () => {
    const y = B1(app, evB(wc()));
    expect(y.status).toBe('PASS');
    expect(y.evidence.some((e) => e.quote === 'We sell shirts')).toBe(true);
    const p = B1(app, evB(wc({ matchesDeclared: 'partial' })));
    expect(p.status).toBe('WARN');
    expect(p.evidence.some((e) => e.quote === 'We sell shirts')).toBe(true);
    const n = B1(app, evB(wc({ matchesDeclared: 'no', actualCategory: 'casino' })));
    expect(n.status).toBe('FAIL');
    expect(n.severity).toBe('H');
    expect(n.evidence.some((e) => e.quote === 'We sell shirts')).toBe(true);
    expect(B1(app, evB(null)).status).toBe('UNKNOWN');
  });
  it('B1 blocked site -> UNKNOWN not FAIL', () => {
    expect(B1(app, evB(null, web({ blocked: true, reachable: false }))).status).toBe('UNKNOWN');
  });
  it('B2 prohibited -> FAIL H, else PASS', () => {
    const f = B2(app, evB(wc({ prohibitedItems: ['firearms'] })));
    expect(f.status).toBe('FAIL');
    expect(f.severity).toBe('H');
    expect(f.reason).toContain('firearms');
    expect(hasEv(f)).toBe(true);
    expect(B2(app, evB(wc())).status).toBe('PASS');
    expect(B2(app, evB(null)).status).toBe('UNKNOWN');
  });
  it('B3 missing policy WARN naming it', () => {
    const s = B3(app, evB(wc({ policiesPresent: { refund: false, terms: true, privacy: true, contact: true } }),
      web({ policyPages: { terms: 'https://acme.com/terms', privacy: 'https://acme.com/p', contact: 'https://acme.com/c' } })));
    expect(s.status).toBe('WARN');
    expect(s.reason).toMatch(/refund/i);
    expect(hasEv(s)).toBe(true);
    expect(B3(app, evB(wc())).status).toBe('PASS');
  });
  it('B4', () => {
    expect(B4(app, evB(wc())).status).toBe('PASS');
    const w = B4(app, evB(wc(), web({ contact: { emails: [], phones: [], addresses: [] } })));
    expect(w.status).toBe('WARN');
    expect(hasEv(w)).toBe(true);
    expect(B4(app, { websiteClass: wc() }).status).toBe('UNKNOWN');
  });
  it('B5 placeholder -> FAIL non-H', () => {
    const f = B5(app, evB(wc({ isPlaceholder: true })));
    expect(f.status).toBe('FAIL');
    expect(f.severity).not.toBe('H');
    expect(hasEv(f)).toBe(true);
    expect(B5(app, evB(wc())).status).toBe('PASS');
  });
});

const item = (title: string, url: string, extra: object = {}) => ({ query: 'q', title, url, snippet: '', source: 'crustdata' as const, ...extra });
describe('R signals', () => {
  const news = [item('Acme news', 'https://n/1')];
  it('R1 severe -> FAIL H', () => {
    const s = R1(app, { news, newsClass: [{ url: 'https://n/1', aboutThisBusiness: true, adverse: true, severity: 'severe', quote: 'fraud charges' }] });
    expect(s.status).toBe('FAIL');
    expect(s.severity).toBe('H');
    expect(s.evidence.length).toBeGreaterThan(0);
  });
  it('R1 minor -> WARN', () => {
    const s = R1(app, { news, newsClass: [{ url: 'https://n/1', aboutThisBusiness: true, adverse: true, severity: 'minor', quote: 'late delivery' }] });
    expect(s.status).toBe('WARN');
    expect(s.evidence.length).toBeGreaterThan(0);
  });
  it('R1 not about business ignored; clean -> PASS with evidence', () => {
    const s = R1(app, { news, newsClass: [{ url: 'https://n/1', aboutThisBusiness: false, adverse: true, severity: 'severe', quote: 'x' }] });
    expect(s.status).toBe('PASS');
    expect(s.evidence.length).toBeGreaterThan(0);
    expect(R1(app, { news: [], newsClass: [] }).status).toBe('PASS');
  });
  it('R1 news undefined -> UNKNOWN', () => expect(R1(app, {}).status).toBe('UNKNOWN'));
  it('R2 no data -> UNKNOWN', () => {
    expect(R2(app, {}).status).toBe('UNKNOWN');
    expect(R2(app, { company: { headcountHistory: [], trafficHistory: [], founders: [] } }).status).toBe('UNKNOWN');
  });
  it('R3 >=2 distinct scam complaints -> WARN; 1 -> PASS; undefined -> UNKNOWN', () => {
    const c = [item('Acmeshop is a scam', 'https://r/1'), item('Acmeshop fraud, cheated me', 'https://r/2'), item('Acmeshop scam', 'https://r/2')];
    const s = R3(app, { complaints: c });
    expect(s.status).toBe('WARN');
    expect(s.evidence.length).toBeGreaterThanOrEqual(2);
    expect(R3(app, { complaints: [c[0], c[2], item('Other brand scam', 'https://r/9')] }).status).toBe('WARN'); // r/1 and r/2 distinct
    expect(R3(app, { complaints: [c[0], c[0]] }).status).toBe('PASS');
    expect(R3(app, { complaints: [item('Unrelated scam', 'https://r/8'), item('Unrelated fraud', 'https://r/7')] }).status).toBe('PASS');
    expect(R3(app, {}).status).toBe('UNKNOWN');
  });
  it('every non-UNKNOWN signal has evidence', () => {
    const outs = [
      B1(app, evB(wc())), B2(app, evB(wc())), B3(app, evB(wc())), B4(app, evB(wc())), B5(app, evB(wc())),
      R1(app, { news: [] }), R3(app, { complaints: [] }),
    ];
    for (const s of outs) expect(hasEv(s)).toBe(true);
  });
});
