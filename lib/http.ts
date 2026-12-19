// HTTP helper for collectors' fetchers (T04). Always call it from inside a cachedCall() fetcher.
import { HTTP_TIMEOUT_MS } from '@/lib/config/thresholds';

export class HttpError extends Error {
  status: number;
  /** Retry-After converted to milliseconds, when the server sent one. */
  retryAfterMs?: number;
  body?: unknown;
  constructor(status: number, message?: string, opts: { retryAfterMs?: number; body?: unknown } = {}) {
    super(message ?? `HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfterMs = opts.retryAfterMs;
    this.body = opts.body;
  }
}

export function parseRetryAfter(v: string | null | undefined): number | undefined {
  if (!v) return undefined;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const when = Date.parse(v);
  if (!Number.isNaN(when)) return Math.max(0, when - Date.now());
  return undefined;
}

export interface FetchJsonResult<T = unknown> {
  status: number;
  data: T;
  headers: Headers;
}

/** fetch + JSON parse with a timeout combined with the caller's signal. Throws HttpError on non-2xx. */
export async function fetchJson<T = unknown>(
  url: string,
  init: RequestInit & { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<FetchJsonResult<T>> {
  const { timeoutMs = HTTP_TIMEOUT_MS, signal, ...rest } = init;
  const signals: AbortSignal[] = [AbortSignal.timeout(timeoutMs)];
  if (signal) signals.push(signal);
  const res = await fetch(url, { ...rest, signal: AbortSignal.any(signals) });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    throw new HttpError(res.status, `HTTP ${res.status} from ${new URL(url).host}`, {
      retryAfterMs: parseRetryAfter(res.headers.get('retry-after')),
      body: data,
    });
  }
  return { status: res.status, data: data as T, headers: res.headers };
}
