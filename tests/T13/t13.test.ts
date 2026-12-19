import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { A6, dormantStretch } from '@/lib/signals/takeover';
import { B6 } from '@/lib/signals/industry';
import type { CompanyProfile, EvidenceBundle, NormalisedApplication, WebsiteClassification } from '@/lib/types';

const scen = JSON.parse(readFileSync('fixtures/scenarios/dormant-takeover.json', 'utf8')).scenarios;

function app(over: Partial<NormalisedApplication> = {}): NormalisedApplication {
  return { legalName: 'X', website: 'https://x.example', contactEmail: 'a@x.example', declaredCategory: 'Stationery', founders: [], domain: 'x.example', emailDomain: 'x.example', isFreeEmail: false, ...over };
}
function bundle(n: number): { a: NormalisedApplication; ev: EvidenceBundle } {
  const s = scen.find((x: { case: number }) => x.case === n);
  return { a: app({ declaredCategory: s.declaredCategory, domain: s.website.finalDomain }), ev: { company: s.company as CompanyProfile, website: s.website, websiteClass: s.websiteClass } };
}

describe('A6', () => {
  it('dormant + new domain + category change -> FAIL(H)', () => {
    const { a, ev } = bundle(12);
    const s = A6(a, ev);
    expect(s.status).toBe('FAIL');
    expect(s.severity).toBe('H');
    expect(s.evidence.some((e) => /Headcount ≤2 from/.test(e.quote ?? ''))).toBe(true);
    expect(s.evidence.some((e) => e.source === 'rdap')).toBe(true);
  });
  it('dormant + new domain, same category -> WARN', () => {
    const { a, ev } = bundle(13);
    expect(A6(a, ev).status).toBe('WARN');
  });
  it('dormant, old domain, same story -> PASS', () => {
    const { a, ev } = bundle(13);
    ev.website!.domainAgeDays = 4000;
    ev.website!.pages[0].text = 'Handmade stationery, notebooks and paper crafts studio in Pune.';
    expect(A6(a, ev).status).toBe('PASS');
  });
  it('dormant but nothing to compare -> UNKNOWN', () => {
    const { a, ev } = bundle(13);
    ev.website = undefined;
    expect(A6(a, ev).status).toBe('UNKNOWN');
  });
  it('healthy growing company -> PASS', () => {
    const company: CompanyProfile = {
      name: 'Mamaearth', foundedYear: 2016, description: 'Beauty and skincare', industry: 'Personal care', founders: [], trafficHistory: [],
      headcountHistory: [{ date: '2024-01-01', count: 700 }, { date: '2025-01-01', count: 900 }],
    };
    expect(A6(app(), { company }).status).toBe('PASS');
  });
  it('young company -> PASS; missing history/year/company -> UNKNOWN', () => {
    const hist = [{ date: '2025-01-01', count: 1 }];
    const base: CompanyProfile = { founders: [], trafficHistory: [], headcountHistory: hist, foundedYear: new Date().getUTCFullYear() };
    expect(A6(app(), { company: base }).status).toBe('PASS');
    expect(A6(app(), { company: { ...base, headcountHistory: [] } }).status).toBe('UNKNOWN');
    expect(A6(app(), { company: { ...base, foundedYear: undefined } }).status).toBe('UNKNOWN');
    expect(A6(app(), {}).status).toBe('UNKNOWN');
  });
  it('dormantStretch uses the most recent stretch only', () => {
    const r = dormantStretch([{ date: '2020-01-01', count: 1 }, { date: '2021-01-01', count: 50 }, { date: '2024-01-01', count: 2 }, { date: '2025-01-01', count: 1 }]);
    expect(r?.from).toBe('2024-01-01');
    expect(r?.months).toBe(13);
  });
});

function wc(actualCategory: string, riskTier: WebsiteClassification['riskTier']): WebsiteClassification {
  return { actualCategory, matchesDeclared: 'yes', prohibitedItems: [], policiesPresent: { refund: true, terms: true, privacy: true, contact: true }, isPlaceholder: false, riskTier, quotes: ['We sell things'] };
}

describe('B6', () => {
  it('skincare low -> PASS', () => {
    const s = B6(app({ declaredCategory: 'Skincare' }), { websiteClass: wc('skincare', 'low') });
    expect(s.status).toBe('PASS');
    expect((s.observed as { riskTier: string }).riskTier).toBe('low');
  });
  it('medium -> PASS with note', () => {
    const s = B6(app({ declaredCategory: 'Subscriptions box' }), { websiteClass: wc('subscription boxes', 'medium') });
    expect(s.status).toBe('PASS');
    expect(s.reason).toMatch(/medium-risk category/);
  });
  it('crypto exchange -> WARN high', () => {
    const s = B6(app({ declaredCategory: 'crypto exchange' }), { websiteClass: wc('crypto exchange', 'low') });
    expect(s.status).toBe('WARN');
    expect(s.observed).toMatchObject({ riskTier: 'high' });
  });
  it('classifier high tier alone -> WARN', () => {
    expect(B6(app(), { websiteClass: wc('online casino', 'high') }).status).toBe('WARN');
  });
  it('classifier unavailable: keyword fallback, else UNKNOWN', () => {
    expect(B6(app({ declaredCategory: 'Forex trading' }), { websiteClass: null }).status).toBe('WARN');
    expect(B6(app({ declaredCategory: 'Stationery' }), { websiteClass: null }).status).toBe('UNKNOWN');
    expect(B6(app({ declaredCategory: '' }), {}).status).toBe('UNKNOWN');
  });
});

// TODO: lib/rules.ts did not exist when T13 was built (T10 concurrent). Enable when it lands.
describe.skipIf(!existsSync('lib/rules.ts'))('rules integration (needs T10)', () => {
  it('B6 high forces REFER', async () => {
    const mod = await import(/* @vite-ignore */ `${process.cwd().replace(/\\/g, '/')}/lib/rules.ts`);
    const sig = B6(app({ declaredCategory: 'crypto exchange' }), { websiteClass: wc('crypto exchange', 'high') });
    const r = mod.decide([sig]);
    expect(r.decision).toBe('REFER');
  });
});
