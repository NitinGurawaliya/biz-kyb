import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { A6 } from '@/lib/signals/takeover';
import { B6 } from '@/lib/signals/industry';
import { decide } from '@/lib/rules';
import { makeSignal } from '@/lib/signals/entity';
import * as T from '@/lib/config/thresholds';
import type { CompanyProfile, EvidenceBundle, NormalisedApplication, Signal, WebsiteClassification, WebsiteEvidence } from '@/lib/types';

function app(over: Partial<NormalisedApplication> = {}): NormalisedApplication {
  return { legalName: 'Q', website: 'https://q.example', contactEmail: 'a@q.example', declaredCategory: 'Stationery', founders: [], domain: 'q.example', emailDomain: 'q.example', isFreeEmail: false, ...over };
}
const mk = (n: number, count: (i: number) => number): { date: string; count: number }[] =>
  Array.from({ length: n }, (_, i) => ({ date: `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`, count: count(i) }));
function company(over: Partial<CompanyProfile> = {}): CompanyProfile {
  return {
    name: 'Old Co', foundedYear: 2015, description: 'Handmade stationery notebooks paper crafts studio', industry: 'Paper products',
    founders: [], trafficHistory: [], headcountHistory: mk(24, () => 1), ...over,
  };
}
function site(text: string, ageDays: number | undefined): WebsiteEvidence {
  return {
    requestedUrl: 'https://q.example', finalUrl: 'https://q.example/', finalDomain: 'q.example', blocked: false, reachable: true,
    pages: [{ url: 'https://q.example/', kind: 'home', text } as never], policyPages: {}, contact: {} as never, tracking: {} as never, shingles: [],
    domainAgeDays: ageDays, domainRegisteredAt: '2026-10-01T00:00:00Z',
  };
}
function wc(actualCategory: string, riskTier: WebsiteClassification['riskTier'] = 'low'): WebsiteClassification {
  return { actualCategory, matchesDeclared: 'yes', prohibitedItems: [], policiesPresent: { refund: true, terms: true, privacy: true, contact: true }, isPlaceholder: false, riskTier, quotes: ['We sell things'] };
}
const SAME = 'Handmade stationery notebooks paper crafts studio';
const OTHER = 'Buy wireless gadgets chargers electronics earphones speakers';

describe('QA A6', () => {
  it('dormant + young domain, same category -> WARN, with evidence; alone not REJECT', () => {
    const ev: EvidenceBundle = { company: company(), website: site(SAME, 40), websiteClass: wc('stationery') };
    const s = A6(app(), ev);
    expect(s.status).toBe('WARN');
    expect(s.severity).toBe('H');
    expect(s.evidence.length).toBeGreaterThan(0);
    expect(['REJECT']).not.toContain(decide([s]).decision);
  });
  it('same + category change -> FAIL severity H -> REJECT', () => {
    const ev: EvidenceBundle = { company: company(), website: site(OTHER, 40), websiteClass: wc('consumer electronics') };
    const s = A6(app({ declaredCategory: 'Electronics' }), ev);
    expect(s.status).toBe('FAIL');
    expect(s.severity).toBe('H');
    expect(s.evidence.length).toBeGreaterThan(0);
    expect(decide([s]).decision).toBe('REJECT');
  });
  it('healthy Mamaearth-like -> PASS with evidence', () => {
    const c = company({ name: 'Mamaearth', foundedYear: 2016, headcountHistory: mk(24, (i) => 500 + i * 10) });
    const s = A6(app(), { company: c, website: site('x', 3000) });
    expect(s.status).toBe('PASS');
    expect(s.evidence.length).toBeGreaterThan(0);
  });
  it('young company -> PASS', () => {
    const c = company({ foundedYear: new Date().getUTCFullYear() - 1 });
    expect(A6(app(), { company: c, website: site(SAME, 40) }).status).toBe('PASS');
  });
  it('missing history or founded year -> UNKNOWN with no fabricated PASS', () => {
    expect(A6(app(), { company: company({ headcountHistory: [] }) }).status).toBe('UNKNOWN');
    expect(A6(app(), { company: company({ foundedYear: undefined }) }).status).toBe('UNKNOWN');
    expect(A6(app(), {}).status).toBe('UNKNOWN');
  });
  it('dormant only 11 months -> PASS (boundary), 12 months -> pattern fires', () => {
    const h11 = mk(24, (i) => (i < 13 ? 20 : 1)); // last 11 points low
    const h12 = mk(24, (i) => (i < 12 ? 20 : 1)); // last 12 low
    const ev = (h: CompanyProfile['headcountHistory']): EvidenceBundle => ({ company: company({ headcountHistory: h }), website: site(SAME, 40), websiteClass: wc('stationery') });
    expect(A6(app(), ev(h11)).status).toBe('PASS');
    expect(A6(app(), ev(h12)).status).toBe('WARN');
  });
  it('thresholds are read from config', () => {
    expect(T.A6_MIN_COMPANY_AGE_YEARS).toBe(3);
    expect(T.A6_DORMANT_MAX_HEADCOUNT).toBe(2);
    expect(T.A6_DORMANT_MIN_MONTHS).toBe(12);
    const src = readFileSync('lib/signals/takeover.ts', 'utf8') + readFileSync('lib/signals/industry.ts', 'utf8');
    expect(src).toMatch(/from '@\/lib\/config\/thresholds'/);
    expect(src).not.toMatch(/fetch\(|generateObject|firecrawl\.dev|crustdata\.com/i);
  });
});

function allPass(): Signal[] {
  return ['E1', 'A3', 'B1', 'A2', 'R1'].map((id) => makeSignal({ id, group: 'A', label: id, severity: 'M', status: 'PASS', observed: 1, expected: 1, reason: 'ok', evidence: [{ source: 'test', quote: 'ok' }] }));
}
describe('QA B6', () => {
  for (const cat of ['crypto exchange', 'online betting', 'forex']) {
    it(`${cat} -> WARN high -> REFER even when everything else passes`, () => {
      const s = B6(app({ declaredCategory: cat }), { websiteClass: wc(cat, 'low') });
      expect(s.status).toBe('WARN');
      expect(s.observed).toMatchObject({ riskTier: 'high' });
      expect(s.evidence.length).toBeGreaterThan(0);
      expect(decide([...allPass(), s]).decision).toBe('REFER');
      // also without classifier, declared only
      const s2 = B6(app({ declaredCategory: cat }), { websiteClass: null });
      expect(decide([...allPass(), s2]).decision).toBe('REFER');
    });
  }
  it('skincare -> PASS; baseline approves', () => {
    const s = B6(app({ declaredCategory: 'skincare' }), { websiteClass: wc('skincare') });
    expect(s.status).toBe('PASS');
    expect(decide([...allPass(), s]).decision).toBe('APPROVE');
  });
  it('supplements -> PASS with medium note', () => {
    const s = B6(app({ declaredCategory: 'supplements' }), { websiteClass: wc('supplements') });
    expect(s.status).toBe('PASS');
    expect(s.observed).toMatchObject({ riskTier: 'medium' });
    expect(s.reason.toLowerCase()).toContain('medium');
    expect(decide([...allPass(), s]).decision).toBe('APPROVE');
  });
  it('no classifier + unmatched declared category -> UNKNOWN', () => {
    expect(B6(app({ declaredCategory: 'Stationery' }), { websiteClass: null }).status).toBe('UNKNOWN');
  });
  it('config lists drive matching', () => {
    expect(T.B6_HIGH_RISK_CATEGORIES).toContain('crypto');
    expect(T.B6_MEDIUM_RISK_CATEGORIES).toContain('supplements');
  });
});

describe('QA scenario fixtures', () => {
  const raw = readFileSync('fixtures/scenarios/dormant-takeover.json', 'utf8');
  it('simulated label and only .example domains', () => {
    const j = JSON.parse(raw);
    for (const s of j.scenarios) expect(s._label).toMatch(/SIMULATED/);
    const hosts = [...raw.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]).concat([...raw.matchAll(/"(?:domain|finalDomain)":\s*"([^"]+)"/g)].map((m) => m[1]));
    expect(hosts.length).toBeGreaterThan(0);
    for (const h of hosts) expect(h).toMatch(/\.example$/);
  });
});
