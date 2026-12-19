import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { resetBuckets, setCacheAdapter, type CacheRow } from '@/lib/cache';
import { setGenerator } from '@/lib/llm/vertex';
import { classifyNewsBatch, classifyNewsItem, classifyWebsite, newsSchema, websiteSchema } from '@/lib/llm/classify';
import { narrate } from '@/lib/llm/narrator';
import type { NewsItem } from '@/lib/types';

const goodSite = {
  actualCategory: 'skincare', matchesDeclared: 'yes', prohibitedItems: [],
  hasRefundPolicy: true, hasTerms: true, hasPrivacyPolicy: true, hasContactInfo: false,
  isPlaceholder: false, riskTier: 'low', quotes: ['Shop now'],
};
const item: NewsItem = { query: 'q', title: 'Scam alert', url: 'https://x.com/a', snippet: 's', source: 'crustdata' };
const biz = { name: 'Acme', domain: 'acme.com' };

let calls = 0;
beforeEach(() => {
  process.env.USE_FIXTURES = '0';
  const rows = new Map<string, CacheRow>();
  setCacheAdapter({ get: async (k) => rows.get(k) ?? null, set: async (r) => void rows.set(r.key, r) });
  resetBuckets();
  calls = 0;
  setGenerator(null);
});

describe('classifyWebsite', () => {
  it('parses valid output and maps flat policies to nested', async () => {
    setGenerator(async () => goodSite);
    const r = await classifyWebsite('page text', 'beauty');
    expect(r?.policiesPresent).toEqual({ refund: true, terms: true, privacy: true, contact: false });
    expect(r?.riskTier).toBe('low');
  });
  it('retries once on invalid output', async () => {
    setGenerator(async () => (++calls === 1 ? { nope: 1 } : goodSite));
    expect((await classifyWebsite('retry text', 'beauty'))?.actualCategory).toBe('skincare');
    expect(calls).toBe(2);
  });
  it('returns null after two invalid outputs', async () => {
    setGenerator(async () => (calls++, { bad: true }));
    expect(await classifyWebsite('bad text', 'beauty')).toBeNull();
    expect(calls).toBe(2);
  });
  it('returns null when the generator throws', async () => {
    setGenerator(async () => { throw new Error('boom'); });
    expect(await classifyWebsite('throw text', 'beauty')).toBeNull();
  });
  it('returns null for empty text without calling the model', async () => {
    setGenerator(async () => (calls++, goodSite));
    expect(await classifyWebsite('  ', 'beauty')).toBeNull();
    expect(calls).toBe(0);
  });
  it('second identical call hits the cache', async () => {
    setGenerator(async () => (calls++, goodSite));
    await classifyWebsite('same text', 'beauty');
    await classifyWebsite('same text', 'beauty');
    expect(calls).toBe(1);
    await classifyWebsite('other text', 'beauty');
    expect(calls).toBe(2);
  });
});

describe('news', () => {
  it('classifies one item and carries the url', async () => {
    setGenerator(async () => ({ aboutThisBusiness: true, adverse: true, severity: 'minor', quote: 'Scam alert' }));
    expect(await classifyNewsItem(item, biz)).toEqual({ url: item.url, aboutThisBusiness: true, adverse: true, severity: 'minor', quote: 'Scam alert' });
  });
  it('batch drops nulls', async () => {
    setGenerator(async ({ prompt }) => {
      if (prompt.includes('bad-one')) throw new Error('x');
      return { aboutThisBusiness: false, adverse: false, severity: 'none', quote: '' };
    });
    const out = await classifyNewsBatch([item, { ...item, title: 'bad-one', url: 'https://x.com/b' }], biz);
    expect(out).toHaveLength(1);
  });
});

describe('narrate', () => {
  const c = {
    application: { legalName: 'Acme Pvt Ltd', website: 'https://acme.com', contactEmail: 'a@acme.com', declaredCategory: 'beauty', founders: [] },
    signals: [
      { id: 'B1', group: 'B' as const, status: 'FAIL' as const, severity: 'H' as const, reason: 'Sells crypto', evidence: [] },
      { id: 'E1', group: 'E' as const, status: 'PASS' as const, severity: 'M' as const, reason: 'ok', evidence: [] },
    ],
    decision: 'REJECT' as const, trustScore: 22, humanChecklist: ['Check site'],
  };
  it('uses model summary', async () => {
    setGenerator(async () => ({ summary: 'Rejected because B1 failed.' }));
    expect(await narrate(c as never)).toBe('Rejected because B1 failed.');
  });
  it('falls back deterministically when the model fails', async () => {
    setGenerator(async () => { throw new Error('down'); });
    const s = await narrate(c as never);
    expect(s).toContain('REJECT');
    expect(s).toContain('B1 FAIL (Sells crypto)');
    expect(s.length).toBeGreaterThan(20);
  });
});

describe('schemas are flat', () => {
  const isFlat = (s: z.ZodObject<z.ZodRawShape>) =>
    Object.values(s.shape).every((f) => {
      const inner = f instanceof z.ZodArray ? (f.element as z.ZodType) : (f as z.ZodType);
      return !(inner instanceof z.ZodObject);
    });
  it('has no nested objects', () => {
    expect(isFlat(websiteSchema)).toBe(true);
    expect(isFlat(newsSchema)).toBe(true);
  });
});
