// cachedCall(): the only way to reach Crustdata, Firecrawl, Gemini or RDAP (DESIGN 10b). Owner: T04.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pLimit from 'p-limit';
import type { Provider } from '@/lib/types';
import { HttpError } from '@/lib/http';
import {
  FAILURE_TTL_SECONDS,
  HTTP_TIMEOUT_MS,
  LIMITS,
  RETRY_AFTER_DEFAULT_MS,
} from '@/lib/config/thresholds';

export type ProviderUnavailableReason =
  | 'rate_limited'
  | 'timeout'
  | 'http_error'
  | 'network'
  | 'blocked'
  | 'no_fixture';

export class ProviderUnavailable extends Error {
  provider: Provider;
  endpoint: string;
  status?: number;
  reason: ProviderUnavailableReason;
  constructor(provider: Provider, endpoint: string, reason: ProviderUnavailableReason, status?: number, detail?: string) {
    super(`${provider} ${endpoint} unavailable: ${reason}${status ? ` (${status})` : ''}${detail ? ` ${detail}` : ''}`);
    this.name = 'ProviderUnavailable';
    this.provider = provider;
    this.endpoint = endpoint;
    this.status = status;
    this.reason = reason;
  }
}

export interface CachedCallOptions<T> {
  provider: Provider;
  endpoint: string;
  params: unknown;
  ttlSeconds: number;
  fetcher: (signal: AbortSignal) => Promise<{ data: T; status: number; creditsUsed?: number }>;
  refresh?: boolean;
  fixtureSlug?: string;
  /** Per-call timeout; default HTTP_TIMEOUT_MS (Gemini may need longer). */
  timeoutMs?: number;
}

export interface CachedResult<T> {
  data: T;
  status: number;
  fromCache: boolean;
  creditsUsed: number;
  key: string;
}

export interface CacheRow {
  key: string;
  provider: string;
  endpoint: string;
  params: unknown;
  response: unknown;
  status: number;
  creditsUsed: number;
  fetchedAt: Date;
  expiresAt: Date;
}

export interface CacheAdapter {
  get(key: string): Promise<CacheRow | null>;
  set(row: CacheRow): Promise<void>;
}

// ---------- injectable clock ----------
interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
let clock: Clock = realClock;
export function setClock(c: Partial<Clock> | null): void {
  clock = c ? { ...realClock, ...c } : realClock;
}

// ---------- fixtures dir ----------
let fixturesDirOverride: string | null = null;
export function setFixturesDir(dir: string | null): void {
  fixturesDirOverride = dir;
}
function fixturesDir(): string {
  return fixturesDirOverride ?? path.join(process.cwd(), 'fixtures');
}

// ---------- key ----------
const SECRET_KEY_RE = /key|token|authorization|secret|password/i;
const MAX_LOWERCASE_LEN = 120;

function normalise(v: unknown): unknown {
  if (v === null) return null;
  if (typeof v === 'string') {
    const t = v.trim();
    return t.length <= MAX_LOWERCASE_LEN && !t.includes('\n') ? t.toLowerCase() : t;
  }
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : normalise(x)));
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object' && v !== undefined) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) {
      const val = (v as Record<string, unknown>)[k];
      if (val === undefined || SECRET_KEY_RE.test(k)) continue;
      out[k] = normalise(val);
    }
    return out;
  }
  return v;
}

function paramsHash(params: unknown): string {
  return createHash('sha256').update(JSON.stringify(normalise(params) ?? null)).digest('hex').slice(0, 24);
}

export function makeKey(provider: Provider, endpoint: string, params: unknown): string {
  return `${provider}:${endpoint}:${paramsHash(params)}`;
}

export function endpointSlug(endpoint: string): string {
  return endpoint.replace(/^\/+/, '').replace(/[/:]/g, '-');
}

// ---------- credit meter ----------
const meter: Record<Provider, number> = { crustdata: 0, firecrawl: 0, gemini: 0, rdap: 0 };
export function creditMeter(): Record<Provider, number> {
  return { ...meter };
}
export function resetCreditMeter(): void {
  for (const k of Object.keys(meter) as Provider[]) meter[k] = 0;
}

// ---------- adapter ----------
/** Postgres JSON cannot store U+0000 (scraped pages sometimes contain it): strip it before writing. */
function stripNul<T>(v: T): T {
  const json = JSON.stringify(v);
  return json && json.includes('\\u0000') ? (JSON.parse(json.replace(/(?<!\\)\\u0000/g, '')) as T) : v;
}

const prismaAdapter: CacheAdapter = {
  async get(key) {
    const { prisma } = await import('@/lib/db');
    const r = await prisma.apiCache.findUnique({ where: { key } });
    return r as unknown as CacheRow | null;
  },
  async set(row) {
    const { prisma } = await import('@/lib/db');
    const data = {
      provider: row.provider,
      endpoint: row.endpoint,
      params: stripNul(row.params) as never,
      response: stripNul(row.response) as never,
      status: row.status,
      creditsUsed: row.creditsUsed,
      fetchedAt: row.fetchedAt,
      expiresAt: row.expiresAt,
    };
    await prisma.apiCache.upsert({ where: { key: row.key }, create: { key: row.key, ...data }, update: data });
  },
};
let adapter: CacheAdapter = prismaAdapter;
export function setCacheAdapter(a: CacheAdapter | null): void {
  adapter = a ?? prismaAdapter;
  dbWarned = false;
}
let dbWarned = false;
function warnDb(e: unknown): void {
  if (dbWarned) return;
  dbWarned = true;
  console.warn(`[cache] database unavailable, continuing uncached: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`);
}

// ---------- limiters ----------
const limiters: Record<Provider, ReturnType<typeof pLimit>> = {
  firecrawl: pLimit(LIMITS.firecrawlConcurrency),
  crustdata: pLimit(LIMITS.crustdataConcurrency),
  gemini: pLimit(LIMITS.geminiConcurrency),
  rdap: pLimit(LIMITS.geminiConcurrency),
};

const BUCKET_WINDOW_MS = 60_000;
const buckets = new Map<string, { stamps: number[]; chain: Promise<void> }>();

/** Sliding-window token bucket: waits (sleeps) until a slot is free. Serialised per bucket. */
function takeToken(name: string, perMinute: number): Promise<void> {
  let b = buckets.get(name);
  if (!b) {
    b = { stamps: [], chain: Promise.resolve() };
    buckets.set(name, b);
  }
  const bucket = b;
  const run = bucket.chain.then(async () => {
    for (;;) {
      const now = clock.now();
      bucket.stamps = bucket.stamps.filter((t) => now - t < BUCKET_WINDOW_MS);
      if (bucket.stamps.length < perMinute) {
        bucket.stamps.push(now);
        return;
      }
      await clock.sleep(Math.max(1, bucket.stamps[0] + BUCKET_WINDOW_MS - now));
    }
  });
  bucket.chain = run.catch(() => undefined);
  return run;
}
export function resetBuckets(): void {
  buckets.clear();
}

async function acquireRate(provider: Provider, endpoint: string): Promise<void> {
  if (provider === 'firecrawl') return takeToken('firecrawl', LIMITS.firecrawlPerMinute);
  if (provider === 'crustdata') {
    const rpm = LIMITS.crustdataPerMinute[endpoint];
    if (rpm) return takeToken(`crustdata:${endpoint}`, rpm);
  }
}

// ---------- fixtures ----------
function readJson(file: string): unknown | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

function unwrapFixture(raw: unknown): { data: unknown; status: number } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    if ('_response' in o) {
      return { data: o._response, status: typeof o._status === 'number' ? o._status : 200 };
    }
    if ('response' in o && ('_meta' in o || '_request' in o)) {
      const st = (o._meta as { status?: unknown } | undefined)?.status;
      return { data: o.response, status: typeof st === 'number' ? st : 200 };
    }
    const { _request, ...rest } = o;
    void _request;
    return { data: rest, status: 200 };
  }
  return { data: raw, status: 200 };
}

function loadFixture(provider: Provider, endpoint: string, hash: string, slug?: string) {
  const base = `${provider}.${endpointSlug(endpoint)}`;
  const names = [`${base}.${hash}.json`];
  if (slug) names.push(`${base}.${slug}.json`);
  names.push(`${base}.default.json`);
  for (const n of names) {
    const raw = readJson(path.join(fixturesDir(), n));
    if (raw !== undefined) return unwrapFixture(raw);
  }
  return undefined;
}

function recordFixture(provider: Provider, endpoint: string, name: string, data: unknown, status: number, params: unknown) {
  try {
    fs.mkdirSync(fixturesDir(), { recursive: true });
    const file = path.join(fixturesDir(), `${provider}.${endpointSlug(endpoint)}.${name}.json`);
    fs.writeFileSync(file, JSON.stringify({ _request: normalise(params), _meta: { status }, response: data }, null, 2));
  } catch {
    /* recording is best effort */
  }
}

// ---------- core ----------
const FAILURE_STATUSES = new Set([403, 404, 410]);

function failureReason(status: number): ProviderUnavailableReason {
  return status === 403 ? 'blocked' : 'http_error';
}

class TimeoutSignal extends Error {}

async function attempt<T>(opts: CachedCallOptions<T>) {
  const ctrl = new AbortController();
  const ms = opts.timeoutMs ?? HTTP_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new TimeoutSignal());
      ctrl.abort();
    }, ms);
  });
  try {
    return await Promise.race([opts.fetcher(ctrl.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function liveCall<T>(opts: CachedCallOptions<T>) {
  await acquireRate(opts.provider, opts.endpoint);
  let retried = false;
  for (;;) {
    try {
      return await attempt(opts);
    } catch (e) {
      if (e instanceof TimeoutSignal || (e instanceof Error && e.name === 'TimeoutError')) {
        throw new ProviderUnavailable(opts.provider, opts.endpoint, 'timeout');
      }
      if (e instanceof HttpError) {
        if (e.status === 429) {
          if (retried) throw new ProviderUnavailable(opts.provider, opts.endpoint, 'rate_limited', 429);
          retried = true;
          await clock.sleep(e.retryAfterMs ?? RETRY_AFTER_DEFAULT_MS);
          await acquireRate(opts.provider, opts.endpoint);
          continue;
        }
        throw e;
      }
      if (e instanceof ProviderUnavailable) throw e;
      if (e instanceof Error && e.name === 'AbortError') {
        throw new ProviderUnavailable(opts.provider, opts.endpoint, 'timeout');
      }
      throw new ProviderUnavailable(opts.provider, opts.endpoint, 'network', undefined, e instanceof Error ? e.message.split('\n')[0] : undefined);
    }
  }
}

export async function cachedCall<T>(opts: CachedCallOptions<T>): Promise<CachedResult<T>> {
  const { provider, endpoint } = opts;
  const hash = paramsHash(opts.params);
  const key = `${provider}:${endpoint}:${hash}`;

  if (process.env.USE_FIXTURES === '1') {
    const fx = loadFixture(provider, endpoint, hash, opts.fixtureSlug);
    if (!fx) throw new ProviderUnavailable(provider, endpoint, 'no_fixture');
    if (FAILURE_STATUSES.has(fx.status)) throw new ProviderUnavailable(provider, endpoint, failureReason(fx.status), fx.status);
    return { data: fx.data as T, status: fx.status, fromCache: true, creditsUsed: 0, key };
  }

  // read-through
  if (!opts.refresh) {
    try {
      const row = await adapter.get(key);
      if (row && new Date(row.expiresAt).getTime() > clock.now()) {
        if (FAILURE_STATUSES.has(row.status)) {
          throw new ProviderUnavailable(provider, endpoint, failureReason(row.status), row.status, 'cached');
        }
        return { data: row.response as T, status: row.status, fromCache: true, creditsUsed: 0, key };
      }
    } catch (e) {
      if (e instanceof ProviderUnavailable) throw e;
      warnDb(e);
    }
  }

  const safeParams = normalise(opts.params);
  const save = async (row: Omit<CacheRow, 'key' | 'provider' | 'endpoint' | 'params'>) => {
    try {
      await adapter.set({ key, provider, endpoint, params: safeParams, ...row });
    } catch (e) {
      warnDb(e);
    }
  };

  let res: { data: T; status: number; creditsUsed?: number };
  try {
    res = await limiters[provider](() => liveCall(opts));
  } catch (e) {
    if (e instanceof HttpError) {
      if (FAILURE_STATUSES.has(e.status)) {
        const now = clock.now();
        await save({
          response: { error: e.message, reason: failureReason(e.status) },
          status: e.status,
          creditsUsed: 0,
          fetchedAt: new Date(now),
          expiresAt: new Date(now + FAILURE_TTL_SECONDS * 1000),
        });
      }
      throw new ProviderUnavailable(provider, endpoint, failureReason(e.status), e.status);
    }
    throw e;
  }

  const credits = res.creditsUsed ?? 0;
  meter[provider] += credits;
  const now = clock.now();
  if (FAILURE_STATUSES.has(res.status)) {
    await save({
      response: { error: `HTTP ${res.status}`, reason: failureReason(res.status) },
      status: res.status,
      creditsUsed: credits,
      fetchedAt: new Date(now),
      expiresAt: new Date(now + FAILURE_TTL_SECONDS * 1000),
    });
    throw new ProviderUnavailable(provider, endpoint, failureReason(res.status), res.status);
  }
  await save({
    response: res.data,
    status: res.status,
    creditsUsed: credits,
    fetchedAt: new Date(now),
    expiresAt: new Date(now + opts.ttlSeconds * 1000),
  });
  if (process.env.RECORD_FIXTURES === '1') {
    recordFixture(provider, endpoint, opts.fixtureSlug ?? hash, res.data, res.status, opts.params);
  }
  return { data: res.data, status: res.status, fromCache: false, creditsUsed: credits, key };
}
