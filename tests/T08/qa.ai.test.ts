import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { setCacheAdapter, type CacheRow } from '@/lib/cache';
import { setGenerator, type GenerateArgs } from '@/lib/llm/vertex';
import { classifyNewsBatch, classifyNewsItem, classifyWebsite } from '@/lib/llm/classify';
import { narrate, type NarrateInput } from '@/lib/llm/narrator';
import type { NewsItem } from '@/lib/types';

const goodWebsite = {
  actualCategory: 'skincare',
  matchesDeclared: 'partial',
  prohibitedItems: ['gambling'],
  hasRefundPolicy: true,
  hasTerms: false,
  hasPrivacyPolicy: true,
  hasContactInfo: false,
  isPlaceholder: false,
  riskTier: 'medium',
  quotes: ['q1'],
};
const goodNews = { aboutThisBusiness: true, adverse: true, severity: 'severe', quote: 'fraud' };
const biz = { name: 'Acme Pvt Ltd', domain: 'acme.com' };
const item = (t = 'Acme scam', url = 'https://n.example/1'): NewsItem => ({ query: 'q', title: t, url, snippet: 's', source: 'firecrawl' });

let mem: Map<string, CacheRow>;
let calls: GenerateArgs[];
const savedFixtures = process.env.USE_FIXTURES;

function memAdapter() {
  mem = new Map();
  setCacheAdapter({
    async get(k) {
      return mem.get(k) ?? null;
    },
    async set(r) {
      mem.set(r.key, r);
    },
  });
}

beforeEach(() => {
  process.env.USE_FIXTURES = '0';
  calls = [];
  memAdapter();
});
afterEach(() => {
  setGenerator(null);
  setCacheAdapter(null);
  if (savedFixtures === undefined) delete process.env.USE_FIXTURES;
  else process.env.USE_FIXTURES = savedFixtures;
});

function mock(fn: (a: GenerateArgs, n: number) => unknown) {
  setGenerator(async (a) => {
    calls.push(a);
    return fn(a, calls.length);
  });
}

describe('classifyWebsite', () => {
  it('maps flat model output to nested WebsiteClassification', async () => {
    mock(() => goodWebsite);
    const r = await classifyWebsite('some page text', 'beauty');
    expect(r).toMatchObject({
      actualCategory: 'skincare',
      matchesDeclared: 'partial',
      prohibitedItems: ['gambling'],
      policiesPresent: { refund: true, terms: false, privacy: true, contact: false },
      isPlaceholder: false,
      riskTier: 'medium',
      quotes: ['q1'],
    });
  });

  it('invalid JSON then valid -> exactly one retry, success', async () => {
    mock((_, n) => (n === 1 ? 'not json {' : goodWebsite));
    expect(await classifyWebsite('t1', 'x')).not.toBeNull();
    expect(calls.length).toBe(2);
  });

  it('schema-violating twice -> null after exactly 2 attempts', async () => {
    mock(() => ({ ...goodWebsite, riskTier: 'extreme' }));
    expect(await classifyWebsite('t2', 'x')).toBeNull();
    expect(calls.length).toBe(2);
  });

  it('thrown error -> null, never throws; retried once', async () => {
    mock(() => {
      throw new Error('boom 429');
    });
    await expect(classifyWebsite('t3', 'x')).resolves.toBeNull();
    expect(calls.length).toBe(2);
  });

  it('empty text -> null without calling model', async () => {
    mock(() => goodWebsite);
    expect(await classifyWebsite('   ', 'x')).toBeNull();
    expect(calls.length).toBe(0);
  });

  it('identical input served from cache; different text -> new call', async () => {
    mock(() => goodWebsite);
    await classifyWebsite('same', 'cat');
    await classifyWebsite('same', 'cat');
    expect(calls.length).toBe(1);
    await classifyWebsite('different', 'cat');
    expect(calls.length).toBe(2);
    expect(mem.size).toBe(2);
    await classifyWebsite('same', 'other-declared');
    expect(calls.length).toBe(3);
  });

  it('failures are not cached', async () => {
    mock(() => {
      throw new Error('x');
    });
    await classifyWebsite('fail-me', 'c');
    expect(mem.size).toBe(0);
    setGenerator(async (a) => {
      calls.push(a);
      return goodWebsite;
    });
    const before = calls.length;
    expect(await classifyWebsite('fail-me', 'c')).not.toBeNull();
    expect(calls.length).toBe(before + 1);
  });

  it('model is flash', async () => {
    mock(() => goodWebsite);
    await classifyWebsite('flashcheck', 'c');
    expect(calls[0].model).toBe('flash');
  });
});

describe('news classification', () => {
  it('parses NewsClassification with url from item', async () => {
    mock(() => goodNews);
    expect(await classifyNewsItem(item(), biz)).toEqual({ url: 'https://n.example/1', ...goodNews });
  });
  it('bad output -> null, error -> null', async () => {
    mock(() => ({ adverse: 'yes' }));
    expect(await classifyNewsItem(item('a'), biz)).toBeNull();
    mock(() => {
      throw new Error('x');
    });
    expect(await classifyNewsItem(item('b'), biz)).toBeNull();
  });
  it('classifyNewsBatch drops nulls and keeps others', async () => {
    mock((a) => (a.prompt.includes('BAD-ITEM') ? { nope: 1 } : goodNews));
    const out = await classifyNewsBatch([item('ok1', 'https://a/1'), item('BAD-ITEM', 'https://a/2'), item('ok2', 'https://a/3')], biz);
    expect(out.map((o) => o.url)).toEqual(['https://a/1', 'https://a/3']);
  });
  it('different item text -> different cache key', async () => {
    mock(() => goodNews);
    await classifyNewsItem(item('one', 'https://z/1'), biz);
    await classifyNewsItem(item('two', 'https://z/2'), biz);
    expect(calls.length).toBe(2);
    await classifyNewsItem(item('one', 'https://z/1'), biz);
    expect(calls.length).toBe(2);
  });
});

describe('schema flatness and temperature', () => {
  function assertFlat(schema: z.ZodType<unknown>) {
    const js = JSON.stringify(z.toJSONSchema(schema));
    const j = z.toJSONSchema(schema) as { properties: Record<string, { type?: string; items?: { type?: string } }> };
    for (const [k, p] of Object.entries(j.properties)) {
      expect(p.type, `${k} must not be a nested object`).not.toBe('object');
      expect(p.items?.type, `${k} must not be array of objects`).not.toBe('object');
    }
    expect(js).not.toContain('$ref');
  }
  it('website, news and narrator schemas are flat', async () => {
    mock((a) => {
      if (a.schema.safeParse(goodWebsite).success) return goodWebsite;
      if (a.schema.safeParse(goodNews).success) return goodNews;
      return { summary: 'One. Two. Three.' };
    });
    await classifyWebsite('flat-w', 'c');
    await classifyNewsItem(item('flat-n'), biz);
    await narrate(caseInput());
    expect(calls.length).toBe(3);
    for (const c of calls) assertFlat(c.schema);
  });

  it('real generator passes temperature 0 to generateObject', async () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'lib/llm/vertex.ts'), 'utf8');
    expect(src).toMatch(/generateObject\(\{[\s\S]*?temperature:\s*0,/);
  });
});

function caseInput(over: Partial<NarrateInput> = {}): NarrateInput {
  return {
    application: {
      legalName: 'Acme Pvt Ltd',
      brand: 'Acme',
      website: 'https://www.acme.com',
      contactEmail: 'a@acme.com',
      declaredCategory: 'beauty',
      founders: [],
    },
    signals: [
      { id: 'B1', group: 'website', status: 'FAIL', severity: 'high', reason: 'No refund policy', evidence: [] } as never,
    ],
    decision: 'REFER',
    trustScore: 42,
    humanChecklist: ['Call the founder'],
    ...over,
  } as NarrateInput;
}

describe('narrate', () => {
  it('returns model summary of 3-5 sentences', async () => {
    const txt = 'Acme is referred. B1 failed. Score is 42. Check the founder.';
    mock(() => ({ summary: txt }));
    const s = await narrate(caseInput());
    expect(s).toBe(txt);
    const n = s.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(5);
  });
  it('fallback is non-empty and mentions decision when model throws', async () => {
    mock(() => {
      throw new Error('down');
    });
    const s = await narrate(caseInput());
    expect(s.length).toBeGreaterThan(0);
    expect(s).toContain('REFER');
  });
  it('fallback on invalid / empty model output', async () => {
    mock(() => ({ summary: '' }));
    const s = await narrate(caseInput({ decision: 'REJECT' }));
    expect(s).toContain('REJECT');
    mock(() => 'garbage');
    expect(await narrate(caseInput({ decision: 'APPROVE', signals: [] }))).toContain('APPROVE');
  });
  it('fallback is deterministic', async () => {
    mock(() => {
      throw new Error('down');
    });
    expect(await narrate(caseInput())).toBe(await narrate(caseInput()));
  });
});

describe('rule 2: AI never decides', () => {
  it('no Decision assignments/returns in lib/llm', () => {
    const dir = path.join(process.cwd(), 'lib/llm');
    const bad: string[] = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
      lines.forEach((l, i) => {
        if (/(decision\s*[:=]\s*['"`](APPROVE|REFER|REJECT)['"`])|(return\s+['"`](APPROVE|REFER|REJECT)['"`])/.test(l)) bad.push(`${f}:${i + 1}`);
        if (/:\s*Decision\b/.test(l) && /return|=/.test(l)) bad.push(`${f}:${i + 1} Decision typed`);
      });
    }
    expect(bad).toEqual([]);
  });
  it('no direct network use in lib/llm outside vertex generator (cachedCall wraps it)', () => {
    for (const f of ['classify.ts', 'narrator.ts']) {
      const src = fs.readFileSync(path.join(process.cwd(), 'lib/llm', f), 'utf8');
      expect(src).not.toMatch(/\bfetch\(|generateObject|createVertex/);
    }
  });
});

describe('fixture mode', () => {
  it('resolves recorded mamaearth fixtures without a generator call', async () => {
    process.env.USE_FIXTURES = '1';
    setCacheAdapter({
      async get() {
        throw new Error('cache must not be touched in fixture mode');
      },
      async set() {
        throw new Error('no');
      },
    });
    setGenerator(async () => {
      throw new Error('network/model must not be called');
    });
    const w = await classifyWebsite('anything at all', 'beauty', { fixtureSlug: 'mamaearth' });
    expect(w).not.toBeNull();
    expect(w!.policiesPresent).toEqual({ refund: false, terms: false, privacy: false, contact: true });
    const n = await classifyNewsItem(item('x', 'https://u/1'), { name: 'Honasa', domain: 'mamaearth.in' });
    expect(n).toMatchObject({ url: 'https://u/1', aboutThisBusiness: true, adverse: true, severity: 'minor' });
  });
});
