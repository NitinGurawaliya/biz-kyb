import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cachedCall, creditMeter, resetCreditMeter, setCacheAdapter, setClock, setFixturesDir, resetBuckets,
  ProviderUnavailable, type CacheRow,
} from '@/lib/cache';
import { HttpError } from '@/lib/http';

function mem() {
  const rows = new Map<string, CacheRow>();
  return { rows, get: async (k: string) => rows.get(k) ?? null, set: async (r: CacheRow) => void rows.set(r.key, r) };
}
let now = 5_000_000;
let sleeps: number[] = [];
let m: ReturnType<typeof mem>;
const ok = (data: unknown, creditsUsed?: number) => async () => ({ data, status: 200, creditsUsed });
const base = { provider: 'rdap' as const, endpoint: '/qa', params: { d: 'a.com' }, ttlSeconds: 100 };
const reason = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e instanceof ProviderUnavailable ? e.reason : `other:${String(e)}`; }
  return 'resolved';
};

beforeEach(() => {
  process.env.USE_FIXTURES = '0';
  now = 5_000_000;
  sleeps = [];
  setClock({ now: () => now, sleep: async (ms) => void (sleeps.push(ms), (now += ms)) });
  m = mem();
  setCacheAdapter(m);
  setFixturesDir(null);
  resetCreditMeter();
  resetBuckets();
});
afterEach(() => {
  setClock(null);
  setCacheAdapter(null);
  setFixturesDir(null);
  delete process.env.USE_FIXTURES;
});

describe('T04 QA cachedCall', () => {
  it('cache hit does not refetch', async () => {
    const f = vi.fn(ok({ a: 1 }));
    const r1 = await cachedCall({ ...base, fetcher: f });
    const r2 = await cachedCall({ ...base, fetcher: f });
    expect(f).toHaveBeenCalledTimes(1);
    expect(r1.fromCache).toBe(false);
    expect(r2.fromCache).toBe(true);
    expect(r2.data).toEqual({ a: 1 });
  });

  it('TTL expiry refetches', async () => {
    const f = vi.fn(ok({ a: 1 }));
    await cachedCall({ ...base, fetcher: f });
    now += 99_000;
    await cachedCall({ ...base, fetcher: f });
    expect(f).toHaveBeenCalledTimes(1);
    now += 2_000;
    const r = await cachedCall({ ...base, fetcher: f });
    expect(f).toHaveBeenCalledTimes(2);
    expect(r.fromCache).toBe(false);
  });

  it('refresh skips read but writes', async () => {
    await cachedCall({ ...base, fetcher: ok({ v: 1 }) });
    const f = vi.fn(ok({ v: 2 }));
    const r = await cachedCall({ ...base, fetcher: f, refresh: true });
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.data).toEqual({ v: 2 });
    const r3 = await cachedCall({ ...base, fetcher: vi.fn(ok({ v: 3 })) });
    expect(r3.data).toEqual({ v: 2 });
    expect(r3.fromCache).toBe(true);
  });

  it('429 -> waits Retry-After -> retry -> success', async () => {
    let n = 0;
    const f = vi.fn(async () => {
      if (n++ === 0) throw new HttpError(429, 'x', { retryAfterMs: 7000 });
      return { data: { ok: true }, status: 200 };
    });
    const r = await cachedCall({ ...base, fetcher: f });
    expect(r.data).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
    expect(sleeps).toContain(7000);
  });

  it('429 without Retry-After waits default 3000ms', async () => {
    let n = 0;
    await cachedCall({ ...base, fetcher: async () => {
      if (n++ === 0) throw new HttpError(429);
      return { data: 1, status: 200 };
    } });
    expect(sleeps).toContain(3000);
  });

  it('429 twice -> rate_limited, not cached', async () => {
    const f = vi.fn(async () => { throw new HttpError(429, 'x', { retryAfterMs: 10 }); });
    expect(await reason(cachedCall({ ...base, fetcher: f }))).toBe('rate_limited');
    expect(f).toHaveBeenCalledTimes(2);
    expect(m.rows.size).toBe(0);
    expect(await reason(cachedCall({ ...base, fetcher: f }))).toBe('rate_limited');
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('timeout -> ProviderUnavailable timeout, signal aborted', async () => {
    let aborted = false;
    const f = (signal: AbortSignal) => new Promise<never>((_, rej) => {
      signal.addEventListener('abort', () => { aborted = true; const e = new Error('aborted'); e.name = 'AbortError'; rej(e); });
    });
    expect(await reason(cachedCall({ ...base, timeoutMs: 40, fetcher: f }))).toBe('timeout');
    expect(aborted).toBe(true);
    expect(m.rows.size).toBe(0);
  });

  it('timeout when fetcher ignores the signal entirely', async () => {
    expect(await reason(cachedCall({ ...base, timeoutMs: 40, fetcher: () => new Promise<never>(() => {}) }))).toBe('timeout');
  });

  describe('fixture mode', () => {
    beforeEach(() => { process.env.USE_FIXTURES = '1'; });
    const cases: [ 'crustdata' | 'firecrawl', string, string ][] = [
      ['crustdata', '/company/enrich', 'mamaearth'],
      ['crustdata', '/company/identify', 'mamaearth-brand'],
      ['firecrawl', '/v2/scrape', 'mamaearth'],
    ];
    for (const [provider, endpoint, slug] of cases) {
      it(`resolves ${provider} ${endpoint} ${slug}`, async () => {
        const f = vi.fn(ok('live'));
        const r = await cachedCall({ provider, endpoint, params: { q: 'zzz' }, ttlSeconds: 1, fetcher: f, fixtureSlug: slug });
        expect(f).not.toHaveBeenCalled();
        expect(r.data).toBeTruthy();
        expect(r.data).not.toBe('live');
        expect(r.fromCache).toBe(true);
        expect(r.creditsUsed).toBe(0);
        expect(m.rows.size).toBe(0);
      });
    }
    it('missing fixture -> no_fixture, fetcher never called', async () => {
      const f = vi.fn(ok('live'));
      const p = cachedCall({ provider: 'crustdata', endpoint: '/company/enrich', params: { q: 1 }, ttlSeconds: 1, fetcher: f, fixtureSlug: 'does-not-exist' });
      expect(await reason(p)).toBe('no_fixture');
      expect(f).not.toHaveBeenCalled();
    });
  });

  it('404 cached 1h, not retried; expires after 1h', async () => {
    const f = vi.fn(async () => { throw new HttpError(404); });
    expect(await reason(cachedCall({ ...base, fetcher: f }))).toBe('http_error');
    const row = [...m.rows.values()][0];
    expect(row.status).toBe(404);
    expect(row.expiresAt.getTime() - row.fetchedAt.getTime()).toBe(3600_000);
    expect(await reason(cachedCall({ ...base, fetcher: f }))).toBe('http_error');
    expect(f).toHaveBeenCalledTimes(1);
    now += 3600_000 + 1;
    await reason(cachedCall({ ...base, fetcher: f }));
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('403 -> blocked and cached', async () => {
    const f = vi.fn(async () => { throw new HttpError(403); });
    expect(await reason(cachedCall({ ...base, fetcher: f }))).toBe('blocked');
    expect(await reason(cachedCall({ ...base, fetcher: f }))).toBe('blocked');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('credit meter sums real calls only', async () => {
    await cachedCall({ ...base, provider: 'crustdata', endpoint: '/x', fetcher: ok(1, 3) });
    await cachedCall({ ...base, provider: 'crustdata', endpoint: '/x', fetcher: ok(1, 3) }); // hit
    await cachedCall({ ...base, provider: 'crustdata', endpoint: '/x', params: { d: 'b' }, fetcher: ok(1, 2) });
    expect(creditMeter().crustdata).toBe(5);
    expect(creditMeter().firecrawl).toBe(0);
  });

  it('throwing adapter still returns data', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setCacheAdapter({ get: async () => { throw new Error('db down'); }, set: async () => { throw new Error('db down'); } });
    const r = await cachedCall({ ...base, fetcher: ok({ z: 1 }) });
    expect(r.data).toEqual({ z: 1 });
    warn.mockRestore();
  });

  it('secret-looking params are not stored and do not affect key', async () => {
    const f = vi.fn(ok(1));
    await cachedCall({ ...base, params: { d: 'a.com', apiKey: 'SECRETVAL1', authorization: 'Bearer SECRETVAL2', x_token: 'SECRETVAL3' }, fetcher: f });
    const row = [...m.rows.values()][0];
    const s = JSON.stringify(row);
    expect(s).not.toMatch(/SECRETVAL|secretval/i);
    expect(s).not.toMatch(/apikey|authorization/i);
    await cachedCall({ ...base, params: { d: 'a.com', apiKey: 'different' }, fetcher: f });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('firecrawl never exceeds 2 concurrent fetchers', async () => {
    let cur = 0, max = 0;
    const mk = (i: number) => cachedCall({
      provider: 'firecrawl', endpoint: '/v2/scrape', params: { i }, ttlSeconds: 10,
      fetcher: async () => {
        cur++; max = Math.max(max, cur);
        await new Promise((r) => setTimeout(r, 15));
        cur--;
        return { data: i, status: 200 };
      },
    });
    await Promise.all([0, 1, 2, 3, 4, 5].map(mk));
    expect(max).toBe(2);
  });

  it('crustdata /company/enrich limited to 5 per minute (fake clock)', async () => {
    const f = vi.fn(async () => ({ data: 1, status: 200 }));
    const start = now;
    for (let i = 0; i < 5; i++) {
      await cachedCall({ provider: 'crustdata', endpoint: '/company/enrich', params: { i }, ttlSeconds: 10, fetcher: f });
    }
    expect(sleeps.filter((s) => s > 1000)).toHaveLength(0);
    await cachedCall({ provider: 'crustdata', endpoint: '/company/enrich', params: { i: 5 }, ttlSeconds: 10, fetcher: f });
    expect(f).toHaveBeenCalledTimes(6);
    expect(sleeps.some((s) => s >= 59_000)).toBe(true);
    expect(now - start).toBeGreaterThanOrEqual(59_000);
  });

  it('firecrawl bucket limits to 10 per minute', async () => {
    const f = vi.fn(async () => ({ data: 1, status: 200 }));
    for (let i = 0; i < 11; i++) {
      await cachedCall({ provider: 'firecrawl', endpoint: '/v2/map', params: { i }, ttlSeconds: 10, fetcher: f });
    }
    expect(sleeps.some((s) => s >= 59_000)).toBe(true);
  });
});
