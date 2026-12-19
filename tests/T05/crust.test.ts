import { describe, expect, it } from 'vitest';
import { enrichCompany, identifyCompany, searchFounders, searchNews, unwrapUrl } from '@/lib/collectors/crust';
import { normaliseApplication } from '@/lib/normalize';
import type { Application } from '@/lib/types';

function app(over: Partial<Application>) {
  return normaliseApplication({
    legalName: 'Honasa Consumer Limited', brand: 'Mamaearth', website: 'https://mamaearth.in',
    contactEmail: 'a@mamaearth.in', declaredCategory: 'ecommerce', founders: [{ name: 'Varun Alagh' }], ...over,
  });
}

describe('identifyCompany', () => {
  it('mamaearth: domain and brand resolve to the same record', async () => {
    const r = await identifyCompany(app({}));
    expect(r).toMatchObject({ found: true, confidence: 'high', matchedBy: 'both', companyId: 5844, domainCompanyId: 5844, nameCompanyId: 5844 });
    expect(r.evidence.length).toBe(2);
    expect(r.evidence[0].source).toBe('crustdata:/company/identify');
  });
  it('thewholetruth: found by domain and brand', async () => {
    const r = await identifyCompany(app({
      legalName: 'Fitshit Health Solutions Private Limited', brand: 'The Whole Truth', website: 'https://thewholetruthfoods.com',
    }));
    expect(r.found).toBe(true);
    expect(r.domainCompanyId).toBe(622950);
    expect(r.nameCompanyId).toBe(622950);
  });
  it('no match anywhere gives found false / none', async () => {
    const r = await identifyCompany(app({ legalName: 'Nomatch Pvt Ltd', brand: 'Nomatch', website: 'https://nomatch.example' }));
    expect(r).toEqual({ found: false, confidence: 'none', evidence: [] });
  });
  it('unavailable provider (no fixtures) degrades without throwing', async () => {
    const r = await identifyCompany(app({ legalName: 'Ghost Ltd', brand: 'Ghost', website: 'https://ghost.example' }));
    expect(r).toEqual({ found: false, confidence: 'none', evidence: [] });
  });
  it('unrelated confident name match exposes different ids for E2', async () => {
    const r = await identifyCompany(app({ legalName: 'Conflict Foods Pvt Ltd', brand: 'Conflict', website: 'https://conflict.com' }));
    expect(r.found).toBe(true);
    expect(r.confidence).toBe('low');
    expect(r.domainCompanyId).toBe(111);
    expect(r.nameCompanyId).toBe(222);
  });
});

describe('enrichCompany', () => {
  it('maps mamaearth fields', async () => {
    const p = await enrichCompany('mamaearth.in', 'mamaearth');
    expect(p).not.toBeNull();
    expect(p!.companyId).toBe(5844);
    expect(p!.name).toBe('Mamaearth');
    expect(p!.foundedYear).toBe(2016);
    expect(p!.headcount).toBe(921);
    expect(p!.monthlyVisits).toBe(1802006);
    expect(p!.hqCountry).toBe('India');
    expect((p!.raw as { hqCountryIso3: string }).hqCountryIso3).toBe('IND');
    expect(p!.headcountHistory.length).toBeGreaterThan(100);
    const d = p!.headcountHistory.map((h) => h.date);
    expect([...d].sort()).toEqual(d);
    expect(p!.trafficHistory.length).toBeGreaterThan(20);
    expect(p!.lastActivityDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p!.fundingTotalUsd).toBeUndefined(); // reported 0 despite investors
    expect(JSON.stringify(p!.raw).length).toBeLessThan(20_000);
  });
  it('maps thewholetruth', async () => {
    const p = await enrichCompany(622950, 'thewholetruth');
    expect(p?.headcount).toBe(335);
    expect(p?.foundedYear).toBe(2019);
  });
  it('unavailable gives null', async () => {
    expect(await enrichCompany('ghost.example', 'ghost')).toBeNull();
  });
});

describe('searchFounders', () => {
  it('Varun is currently at the company via the Honasa record (domain/name link)', async () => {
    const [m] = await searchFounders(['Varun Alagh'], 'Mamaearth', 'mamaearth.in', 'mamaearth', {
      names: ['Honasa Consumer Limited'], domains: ['honasa.in'], companyIds: [5844],
    });
    expect(m.found).toBe(true);
    expect(m.currentlyAtCompany).toBe(true);
    expect(m.currentCompany).toBe('Honasa Consumer Ltd.');
    expect(m.profileUrl).toContain('linkedin.com');
    expect(m.evidence.length).toBeGreaterThan(0);
  });
  it('legal-name overlap alone is enough', async () => {
    const [m] = await searchFounders(['Varun Alagh'], 'Honasa Consumer Limited', 'other.example', 'mamaearth');
    expect(m.currentlyAtCompany).toBe(true);
  });
  it('unrelated company: found but not at company', async () => {
    const [m] = await searchFounders(['Varun Alagh'], 'Totally Different Inc', 'other.example', 'mamaearth');
    expect(m.found).toBe(true);
    expect(m.currentlyAtCompany).toBe(false);
  });
  it('missing fixture degrades to found false with no evidence', async () => {
    const r = await searchFounders(['Varun Alagh', 'Nobody Here'], 'Mamaearth', 'mamaearth.in', 'mamaearth');
    expect(r[1]).toEqual({ queryName: 'Nobody Here', found: false, currentlyAtCompany: false, evidence: [] });
  });
});

describe('searchNews', () => {
  it('returns deduped news and reddit complaints', async () => {
    const { news, complaints } = await searchNews(app({}), 'Varun Alagh');
    expect(news.length).toBeGreaterThan(0);
    expect(new Set(news.map((n) => n.url)).size).toBe(news.length);
    expect(news.every((n) => n.source === 'crustdata' && n.title && n.query)).toBe(true);
    expect(complaints.length).toBeGreaterThan(0);
    expect(complaints.every((c) => c.isReddit && c.source === 'firecrawl')).toBe(true);
    expect(complaints.some((c) => c.url.includes('reddit.com'))).toBe(true);
  });
  it('never throws when nothing is available', async () => {
    const r = await searchNews(app({ legalName: 'Ghost Ltd', brand: 'Ghost', website: 'https://ghost.example' }));
    expect(r).toEqual({ news: [], complaints: [] });
  });
});

describe('unwrapUrl', () => {
  it('unwraps google goto redirects with a real target', () => {
    expect(unwrapUrl('https://www.google.com/goto?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1')).toBe('https://example.com/a?b=1');
    expect(unwrapUrl('https://www.google.com/url?q=https%3A%2F%2Fexample.org%2Fx')).toBe('https://example.org/x');
  });
  it('keeps opaque tokens and normal urls', () => {
    const opaque = 'https://www.google.com/goto?url=CAES1QEBxCJF1xXw';
    expect(unwrapUrl(opaque)).toBe(opaque);
    expect(unwrapUrl('https://reddit.com/r/x')).toBe('https://reddit.com/r/x');
    expect(unwrapUrl('not a url')).toBe('not a url');
  });
});
