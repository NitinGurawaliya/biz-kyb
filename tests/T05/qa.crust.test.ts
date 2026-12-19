/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const calls: { provider: string; endpoint: string; params: any; ttlSeconds: number }[] = [];
vi.mock('@/lib/cache', async (orig) => {
  const m = await orig<typeof import('@/lib/cache')>();
  return {
    ...m,
    cachedCall: (o: any) => {
      calls.push({ provider: o.provider, endpoint: o.endpoint, params: o.params, ttlSeconds: o.ttlSeconds });
      return m.cachedCall(o);
    },
  };
});

import { enrichCompany, identifyCompany, searchFounders, searchNews } from '@/lib/collectors/crust';
import { applicationFromCase, normaliseApplication } from '@/lib/normalize';
import { TTL_SECONDS } from '@/lib/config/thresholds';

const cases = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'testset/cases.json'), 'utf8'));
const fromCase = (id: number) => normaliseApplication(applicationFromCase(cases.find((c: any) => c.id === id)));
const base = () => fromCase(1);

describe('QA T05 identifyCompany', () => {
  for (const id of [1, 8]) {
    it(`case ${id} found/high/companyId/evidence`, async () => {
      const r = await identifyCompany(fromCase(id));
      expect(r.found).toBe(true);
      expect(r.confidence).toBe('high');
      expect(r.companyId).toBeTruthy();
      expect(r.evidence.length).toBeGreaterThan(0);
      for (const e of r.evidence) expect(e.url || e.quote).toBeTruthy();
    });
  }
  it('nonsense brand not found (fuzzy rows ignored)', async () => {
    const a = normaliseApplication({ ...applicationFromCase(cases[0]), legalName: 'Zxqv Nonsense Ltd', brand: 'Zxqv', website: 'https://zxqv-nonsense.example' });
    const r = await identifyCompany(a);
    expect(r.found).toBe(false);
    expect(r.evidence).toEqual([]);
  });
  it('fixture nomatch slug (fuzzy 0.6 rows) is not a match', async () => {
    const a = normaliseApplication({ ...applicationFromCase(cases[0]), legalName: 'Nomatch Pvt Ltd', brand: 'Nomatch', website: 'https://nomatch.example' });
    expect((await identifyCompany(a)).found).toBe(false);
  });
  it('provider unavailable does not throw', async () => {
    const a = normaliseApplication({ ...applicationFromCase(cases[0]), legalName: 'Qqq Ltd', brand: 'Qqqnofixture', website: 'https://qqq.example' });
    await expect(identifyCompany(a)).resolves.toMatchObject({ found: false });
  });
});

describe('QA T05 enrichCompany', () => {
  it('mamaearth profile', async () => {
    const p = await enrichCompany(5844, 'mamaearth');
    expect(p).not.toBeNull();
    expect(p!.headcount).toBeGreaterThan(0);
    const h = p!.headcountHistory!;
    expect(h.length).toBeGreaterThan(0);
    expect([...h].sort((a, b) => a.date.localeCompare(b.date))).toEqual(h);
    expect(p!.monthlyVisits).toBeGreaterThan(0);
    expect(p!.foundedYear).toBe(2016);
    expect(p!.hqCountry).toBe('India');
    expect(p!.description).toBeTruthy();
    expect(JSON.stringify(p!.raw ?? {}).length).toBeLessThan(50_000);
  });
  it('missing fixture -> null, no throw', async () => {
    await expect(enrichCompany(1, 'no-such-slug-xyz')).resolves.toBeNull();
  });
});

describe('QA T05 searchFounders', () => {
  it('Varun Alagh at Mamaearth', async () => {
    const r = await searchFounders(['Varun Alagh'], 'Mamaearth', 'mamaearth.in', 'mamaearth', {
      names: ['Honasa Consumer Limited', 'Mamaearth'], domains: ['mamaearth.in'], companyIds: [5844],
    });
    expect(r[0].found).toBe(true);
    expect(r[0].currentlyAtCompany).toBe(true);
    expect(r[0].evidence.length).toBeGreaterThan(0);
  });
  it('unavailable -> found false, no throw', async () => {
    const r = await searchFounders(['Nobody Here'], 'X', 'x.com', 'no-such-slug-xyz');
    expect(r[0]).toMatchObject({ found: false, currentlyAtCompany: false });
  });
});

describe('QA T05 searchNews', () => {
  it('uses the 4 fixed queries, correct TTLs, reddit flagged', async () => {
    calls.length = 0;
    const app = base();
    const res = await searchNews(app, 'Varun Alagh');
    const web = calls.filter((c) => c.endpoint === '/web/search/live').map((c) => c.params.query);
    expect(web).toContain(`"${app.legalName}" fraud OR scam`);
    expect(web).toContain(`"${app.brand}" complaint OR "refund not received"`);
    expect(web).toContain(`"${app.legalName}" lawsuit OR court OR penalty OR regulator`);
    expect(web.some((q) => q.includes('"Varun Alagh"') && q.includes('Mamaearth'))).toBe(true);
    expect(web.some((q) => q.startsWith(`"${app.brand}" fraud`))).toBe(true); // brand differs from legal name
    expect(web.length).toBe(5);
    const fc = calls.filter((c) => c.provider === 'firecrawl');
    expect(fc.some((c) => /site:reddit\.com/.test(c.params.query))).toBe(true);
    for (const c of calls) {
      const want = c.endpoint === '/web/search/live' || c.provider === 'firecrawl' ? TTL_SECONDS.newsSearch : TTL_SECONDS.crustdataCompany;
      expect(c.ttlSeconds).toBe(want);
    }
    const urls = res.news.map((n) => n.url);
    expect(new Set(urls).size).toBe(urls.length);
    for (const c of res.complaints) expect(c.isReddit).toBe(true);
  });
  it('3 fixed queries + brand query without founder', async () => {
    calls.length = 0;
    await searchNews(base());
    expect(calls.filter((c) => c.endpoint === '/web/search/live').length).toBe(4);
  });
  it('never throws when everything unavailable', async () => {
    const a = normaliseApplication({ ...applicationFromCase(cases[0]), legalName: 'Ghost Ltd', brand: 'Ghostbrand', website: 'https://ghost.example' });
    const r = await searchNews(a, 'Some Founder');
    expect(r.news).toEqual([]);
    expect(r.complaints).toEqual([]);
  });
});

describe('QA T05 static rules', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'lib/collectors/crust.ts'), 'utf8');
  it('no direct fetch( and no console logging of secrets', () => {
    expect(/(^|[^.\w])fetch\(/.test(src)).toBe(false);
    expect(/console\.(log|warn|error)/.test(src)).toBe(false);
  });
  it('TTLs from config, no literal ttlSeconds numbers', () => {
    expect(/ttlSeconds:\s*\d/.test(src)).toBe(false);
  });
});
