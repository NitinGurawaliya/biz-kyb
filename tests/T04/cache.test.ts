import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  cachedCall, creditMeter, resetCreditMeter, setCacheAdapter, setClock, setFixturesDir, resetBuckets,
  makeKey, endpointSlug, ProviderUnavailable, type CacheRow,
} from '@/lib/cache';
import { HttpError } from '@/lib/http';

function memAdapter() {
  const rows = new Map<string, CacheRow>();
  return { rows, get: async (k: string) => rows.get(k) ?? null, set: async (r: CacheRow) => void rows.set(r.key, r) };
}

let now = 1_000_000;
let sleeps: number[] = [];
let mem: ReturnType<typeof memAdapter>;
const base = { provider: 'rdap' as const, endpoint: '/domain', params: { d: 'Example.com ' }, ttlSeconds: 100 };

beforeEach(() => {
  process.env.USE_FIXTURES = '0';
  now = 1_000_000;
  sleeps = [];
  setClock({ now: () => now, sleep: async (ms) => void (sleeps.push(ms), (now += ms)) });
  mem = memAdapter();
  setCacheAdapter(mem);
  resetCreditMeter();
  resetBuckets();
});
afterEach(() => {
  process.env.USE_FIXTURES = '1';
  setClock(null);
  setFixturesDir(null);
  setCacheAdapter(null);
});

describe('cache', () => {
  it('hits cache, normalises params', async () => {
    const f = vi.fn(async () => ({ data: { a: 1 }, status: 200 }));
    const r1 = await cachedCall({ ...base, fetcher: f });
    const r2 = await cachedCall({ ...base, params: { d: 'example.com' }, fetcher: f });
    expect(f).toHaveBeenCalledTimes(1);
    expect(r1.fromCache).toBe(false);
    expect(r2).toMatchObject({ fromCache: true, creditsUsed: 0, data: { a: 1 } });
    expect(r1.key).toBe(makeKey('rdap', '/domain', { d: 'example.com' }));
  });

  it('expires after ttl', async () => {
    const f = vi.fn(async () => ({ data: 1, status: 200 }));
    await cachedCall({ ...base, fetcher: f });
    now += 101_000;
    await cachedCall({ ...base, fetcher: f });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('refresh skips read but writes', async () => {
    let n = 0;
    const f = vi.fn(async () => ({ data: ++n, status: 200 }));
    await cachedCall({ ...base, fetcher: f });
    const r = await cachedCall({ ...base, refresh: true, fetcher: f });
    expect(r.data).toBe(2);
    expect((await cachedCall({ ...base, fetcher: f })).data).toBe(2);
  });

  it('strips secrets from stored params and key', async () => {
    await cachedCall({ ...base, params: { d: 'x', apiKey: 'SECRET', Authorization: 'Bearer z' }, fetcher: async () => ({ data: 1, status: 200 }) });
    const row = [...mem.rows.values()][0];
    expect(JSON.stringify(row.params)).not.toMatch(/secret|bearer/i);
    expect(row.key).toBe(makeKey('rdap', '/domain', { d: 'x' }));
  });

  it('429 then success waits Retry-After', async () => {
    let n = 0;
    const f = vi.fn(async () => {
      if (n++ === 0) throw new HttpError(429, 'rl', { retryAfterMs: 2000 });
      return { data: 'ok', status: 200 };
    });
    const r = await cachedCall({ ...base, fetcher: f });
    expect(r.data).toBe('ok');
    expect(sleeps).toContain(2000);
  });

  it('429 twice throws rate_limited and is not cached', async () => {
    const f = vi.fn(async () => { throw new HttpError(429); });
    await expect(cachedCall({ ...base, fetcher: f })).rejects.toMatchObject({ reason: 'rate_limited' });
    expect(f).toHaveBeenCalledTimes(2);
    expect(mem.rows.size).toBe(0);
  });

  it('timeout -> ProviderUnavailable(timeout), not cached', async () => {
    const f = (signal: AbortSignal) => new Promise<never>((_, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))));
    const p = cachedCall({ ...base, timeoutMs: 20, fetcher: f });
    await expect(p).rejects.toBeInstanceOf(ProviderUnavailable);
    await expect(cachedCall({ ...base, timeoutMs: 20, fetcher: f })).rejects.toMatchObject({ reason: 'timeout' });
    expect(mem.rows.size).toBe(0);
  });

  it('caches 404/403 failures for an hour without re-calling', async () => {
    const f = vi.fn(async () => { throw new HttpError(404); });
    await expect(cachedCall({ ...base, fetcher: f })).rejects.toMatchObject({ reason: 'http_error', status: 404 });
    await expect(cachedCall({ ...base, fetcher: f })).rejects.toMatchObject({ status: 404 });
    expect(f).toHaveBeenCalledTimes(1);
    expect([...mem.rows.values()][0].expiresAt.getTime() - 1_000_000).toBe(3_600_000);
    const g = vi.fn(async () => { throw new HttpError(403); });
    await expect(cachedCall({ ...base, params: 'z', fetcher: g })).rejects.toMatchObject({ reason: 'blocked' });
    now += 3_600_001;
    await expect(cachedCall({ ...base, fetcher: f })).rejects.toBeInstanceOf(ProviderUnavailable);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('meters credits only for real calls', async () => {
    const f = async () => ({ data: 1, status: 200, creditsUsed: 3 });
    const o = { ...base, provider: 'firecrawl' as const, endpoint: '/v2/scrape', fetcher: f };
    await cachedCall(o);
    await cachedCall(o);
    expect(creditMeter().firecrawl).toBe(3);
    resetCreditMeter();
    expect(creditMeter().firecrawl).toBe(0);
  });

  it('survives a throwing DB adapter', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setCacheAdapter({ get: async () => { throw new Error('db down'); }, set: async () => { throw new Error('db down'); } });
    const f = vi.fn(async () => ({ data: 7, status: 200 }));
    expect((await cachedCall({ ...base, fetcher: f })).data).toBe(7);
    expect((await cachedCall({ ...base, fetcher: f })).data).toBe(7);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('firecrawl token bucket sleeps instead of failing', async () => {
    const f = async () => ({ data: 1, status: 200 });
    for (let i = 0; i < 11; i++) {
      await cachedCall({ provider: 'firecrawl', endpoint: '/v2/map', params: { i }, ttlSeconds: 10, fetcher: f });
    }
    expect(sleeps.length).toBeGreaterThan(0);
    expect(sleeps[0]).toBeLessThanOrEqual(60_000);
  });

  it('crustdata endpoint without bucket never sleeps', async () => {
    const f = async () => ({ data: 1, status: 200 });
    for (let i = 0; i < 8; i++) await cachedCall({ provider: 'crustdata', endpoint: '/other', params: { i }, ttlSeconds: 10, fetcher: f });
    expect(sleeps).toEqual([]);
  });
});

describe('fixture mode', () => {
  let dir: string;
  const fetcher = vi.fn(async () => ({ data: 'LIVE', status: 200 }));
  const call = (slug?: string, params: unknown = { q: 'a' }) =>
    cachedCall({ provider: 'crustdata', endpoint: '/company/enrich', params, ttlSeconds: 1, fixtureSlug: slug, fetcher });
  const put = (name: string, v: unknown) => fs.writeFileSync(path.join(dir, name), JSON.stringify(v));

  beforeEach(() => {
    process.env.USE_FIXTURES = '1';
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-'));
    setFixturesDir(dir);
    fetcher.mockClear();
  });

  it('slug helper', () => {
    expect(endpointSlug('/company/enrich')).toBe('company-enrich');
    expect(endpointSlug('/v2/scrape')).toBe('v2-scrape');
    expect(endpointSlug('a:b/c')).toBe('a-b-c');
  });

  it('resolves hash > slug > default, never calls fetcher', async () => {
    put('crustdata.company-enrich.default.json', { v: 'default' });
    expect((await call()).data).toEqual({ v: 'default' });
    put('crustdata.company-enrich.mama.json', { v: 'slug' });
    expect((await call('mama')).data).toEqual({ v: 'slug' });
    const hash = makeKey('crustdata', '/company/enrich', { q: 'a' }).split(':').pop();
    put(`crustdata.company-enrich.${hash}.json`, { v: 'hash' });
    expect((await call('mama')).data).toEqual({ v: 'hash' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('supports wrapper form and strips _request', async () => {
    put('crustdata.company-enrich.w.json', { _status: 200, _response: { x: 1 } });
    expect((await call('w')).data).toEqual({ x: 1 });
    put('crustdata.company-enrich.r.json', { _request: { q: 1 }, y: 2 });
    expect((await call('r')).data).toEqual({ y: 2 });
  });

  it('wrapper with 404 status throws', async () => {
    put('crustdata.company-enrich.nf.json', { _status: 404, _response: {} });
    await expect(call('nf')).rejects.toMatchObject({ status: 404 });
  });

  it('supports T02 shape {_request,_meta,response}', async () => {
    put('crustdata.company-enrich.t2.json', { _request: {}, _meta: { status: 200 }, response: { z: 1 } });
    expect((await call('t2')).data).toEqual({ z: 1 });
  });

  it('loads real T02 fixtures', async () => {
    setFixturesDir(null);
    const r = await cachedCall({ provider: 'crustdata', endpoint: '/company/enrich', params: { x: 1 }, ttlSeconds: 1, fixtureSlug: 'mamaearth', fetcher });
    expect(r.data).toBeTruthy();
    expect((r.data as unknown as Record<string, unknown>)?._meta).toBeUndefined();
    const s = await cachedCall({ provider: 'firecrawl', endpoint: '/v2/scrape', params: {}, ttlSeconds: 1, fixtureSlug: 'mamaearth', fetcher });
    expect(s.data).toBeTruthy();
    const d = await cachedCall({ provider: 'rdap', endpoint: '/domain', params: {}, ttlSeconds: 1, fixtureSlug: 'mamaearth', fetcher });
    expect(d.data).toBeTruthy();
  });

  it('missing fixture -> no_fixture', async () => {
    await expect(call('nope')).rejects.toMatchObject({ reason: 'no_fixture' });
  });

  it('RECORD_FIXTURES writes wrapper after live call', async () => {
    process.env.USE_FIXTURES = '0';
    process.env.RECORD_FIXTURES = '1';
    try {
      await cachedCall({ provider: 'rdap', endpoint: '/domain', params: { d: 'x.com' }, ttlSeconds: 1, fixtureSlug: 'xcom', fetcher: async () => ({ data: { ok: 1 }, status: 200 }) });
    } finally {
      delete process.env.RECORD_FIXTURES;
    }
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'rdap.domain.xcom.json'), 'utf8'))._meta.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'rdap.domain.xcom.json'), 'utf8')).response).toEqual({ ok: 1 });
  });
});
