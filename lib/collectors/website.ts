// Website collector (T06). Firecrawl map/scrape (+ Crustdata web fetch fallback) + RDAP.
// Never throws: every failure degrades to evidence the signals read as UNKNOWN.
import * as cheerio from 'cheerio';
import { cachedCall, ProviderUnavailable } from '@/lib/cache';
import { fetchJson, HttpError } from '@/lib/http';
import { MAX_PAGES_PER_SITE, SHINGLE_SIZE, TTL_SECONDS } from '@/lib/config/thresholds';
import { normaliseDomain, rootDomain, slugify } from '@/lib/normalize';
import type {
  NormalisedApplication,
  TrackingIds,
  WebsiteContact,
  WebsiteEvidence,
  WebsitePage,
} from '@/lib/types';

// ---------- local constants (collector-internal, not signal thresholds) ----------
const FIRECRAWL_BASE = 'https://api.firecrawl.dev/v2';
const CRUSTDATA_BASE = 'https://api.crustdata.com';
const CRUSTDATA_API_VERSION = '2025-11-01';
const RDAP_BASE = 'https://rdap.org/domain/';
const RDAP_USER_AGENT = 'TrustGate/1.0';
const MAP_LIMIT = 100;
const MAP_SEARCH = 'refund return contact terms privacy';
const CRUSTDATA_FETCH_TIMEOUT_MS = 15_000;
/** Max chars of page text kept in the evidence object (classifier input budget). */
export const MAX_PAGE_TEXT_CHARS = 20_000;
const PAGE_TEXT_HEAD_CHARS = 14_000;
/** Cap on markdown / text stored in the API cache per page. */
const MAX_CACHED_TEXT_CHARS = 150_000;
export const MAX_SHINGLES = 2000;
const MIN_PAGE_TEXT_CHARS = 30;
const MAX_ANCHORS = 400;
const MAX_ADDRESSES = 5;
const MAX_CONTACT_ITEMS = 10;
const BOT_WALL_MAX_TEXT_CHARS = 4000;
const MS_PER_DAY = 86_400_000;

// ---------- page picking ----------
export type PageKind = WebsitePage['kind'];
export interface PickedPage {
  url: string;
  kind: PageKind;
  /** True when the URL is a well-known-path guess rather than a link we saw. */
  guessed: boolean;
}

const NON_PAGE_PREFIX = /\/(products?|collections?|blogs?|articles?|category|categories|cart|search|tags?|cdn|wp-content|static|assets)\//i;
const ASSET_EXT = /\.(json|js|css|xml|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|mp4|zip)$/i;

export function classifyUrl(url: string): PageKind | null {
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return null;
  }
  if (path === '/' || path === '') return 'home';
  if (NON_PAGE_PREFIX.test(path) || ASSET_EXT.test(path)) return null;
  if (/(refund|return|cancel|exchange)/.test(path)) return 'refund';
  if (/privacy/.test(path)) return 'privacy';
  if (/(terms|\btos\b|conditions|user-agreement)/.test(path)) return 'terms';
  if (/(contact|reach-us|get-in-touch|customer-care|helpdesk|help-desk)/.test(path)) return 'contact';
  if (/(about|our-story|who-we-are)/.test(path)) return 'about';
  return null;
}

/** Well-known path guesses, best first. Shopify uses /policies/* and /pages/*. */
export function guessUrls(kind: PageKind, rootUrl: string, shopify: boolean): string[] {
  const origin = new URL(rootUrl).origin;
  const paths: Partial<Record<PageKind, string[]>> = shopify
    ? {
        refund: ['/policies/refund-policy', '/pages/refund-policy', '/refund-policy', '/pages/returns', '/pages/return-policy'],
        terms: ['/policies/terms-of-service', '/pages/terms-and-conditions', '/pages/terms-conditions', '/terms'],
        contact: ['/pages/contact-us', '/pages/contact', '/contact-us', '/contact'],
        privacy: ['/policies/privacy-policy', '/pages/privacy-policy', '/privacy-policy'],
      }
    : {
        refund: ['/refund-policy', '/refund', '/returns', '/return-policy', '/cancellation-refund-policy'],
        terms: ['/terms', '/terms-and-conditions', '/terms-of-service', '/terms-conditions'],
        contact: ['/contact', '/contact-us', '/contactus'],
        privacy: ['/privacy-policy', '/privacy'],
      };
  return (paths[kind] ?? []).map((p) => origin + p);
}

function linkUrl(l: string | { url?: string }): string | undefined {
  return typeof l === 'string' ? l : l?.url;
}

function pathRank(url: string): number {
  const p = new URL(url).pathname;
  return p.length - (/^\/(pages|policies)\//.test(p) ? 5 : 0);
}

/**
 * Choose at most MAX_PAGES_PER_SITE pages: home, contact, refund, terms.
 * Sources are links we saw (map and home-page anchors). Missing refund/contact get one well-known-path guess;
 * a missing terms page is replaced by a privacy page if we saw one, else guessed.
 * The total never exceeds the cap, so probing costs no extra Firecrawl credits.
 */
export function pickPages(
  links: Array<string | { url?: string }>,
  rootUrl: string,
  opts: { shopify?: boolean } = {},
): PickedPage[] {
  let origin: string;
  let rootDom: string;
  try {
    origin = new URL(rootUrl).origin;
    rootDom = rootDomain(new URL(rootUrl).hostname);
  } catch {
    return [];
  }
  const urls = links.map(linkUrl).filter((u): u is string => !!u);
  const shopify = opts.shopify ?? urls.some((u) => /\/(collections|products)\//.test(u));

  const best = new Map<PageKind, string>();
  for (const u of urls) {
    let host: string;
    try {
      host = new URL(u).hostname;
    } catch {
      continue;
    }
    if (rootDomain(host) !== rootDom) continue;
    const kind = classifyUrl(u);
    if (!kind || kind === 'home' || kind === 'other') continue;
    const cur = best.get(kind);
    if (!cur || pathRank(u) < pathRank(cur)) best.set(kind, u.split('#')[0]);
  }

  const picks: PickedPage[] = [{ url: origin + '/', kind: 'home', guessed: false }];
  const take = (kind: PageKind): boolean => {
    const hit = best.get(kind);
    if (hit) {
      picks.push({ url: hit, kind, guessed: false });
      return true;
    }
    return false;
  };
  const guess = (kind: PageKind): void => {
    const g = guessUrls(kind, rootUrl, shopify)[0];
    if (g) picks.push({ url: g, kind, guessed: true });
  };

  if (!take('contact')) guess('contact');
  if (!take('refund')) guess('refund');
  if (!take('terms') && !take('privacy')) guess('terms');
  // "About us" is where businesses state their founding year, team size and founders (claims C1/C2/C5 verify).
  take('about');
  return picks.slice(0, MAX_PAGES_PER_SITE);
}

// ---------- contact extraction ----------
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EMAIL_BAD_TLD = /^(png|jpe?g|gif|svg|webp|css|js|ico|woff2?|ttf|mp4|avif|bmp)$/i;
const EMAIL_BAD_DOMAIN = /(^|\.)(sentry\.io|sentry-next\.wixpress\.com|example\.com|domain\.com|email\.com)$/i;

const INTL_PHONE_RE = /(?<![\w+])\+\d{1,3}[\s.-]?\(?\d{1,5}\)?(?:[\s.-]?\d{2,5}){2,4}(?!\d)/g;
const IN_MOBILE_RE = /(?<![\d+])(?:0|91)?[\s-]?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const IN_LANDLINE_RE = /(?<![\d+])0\d{2,4}[\s-]\d{6,8}(?!\d)/g;

const PIN_RE = /(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/;
const STREET_RE = /\b(road|rd\.?|street|st\.|floor|plot|sector|nagar|lane|marg|building|bldg|tower|park|avenue|colony|complex|cyberscape|industrial|phase|block|opp\.?|near)\b/i;

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

export function extractContacts(text: string): WebsiteContact {
  const src = (text || '').replace(/\\([@_.-])/g, '$1');

  const emails = uniq(
    (src.match(EMAIL_RE) ?? [])
      .map((e) => e.replace(/[.]+$/, '').toLowerCase())
      .filter((e) => {
        const dom = e.split('@')[1] ?? '';
        const tld = dom.split('.').pop() ?? '';
        return !EMAIL_BAD_TLD.test(tld) && !EMAIL_BAD_DOMAIN.test(dom) && !/^\d+x$/.test(dom.split('.')[0] ?? '');
      }),
  ).slice(0, MAX_CONTACT_ITEMS);

  const phones: string[] = [];
  for (const m of src.match(INTL_PHONE_RE) ?? []) {
    const d = m.replace(/\D/g, '');
    if (d.length >= 9 && d.length <= 15) phones.push('+' + d);
  }
  for (const m of src.match(IN_MOBILE_RE) ?? []) {
    const d = m.replace(/\D/g, '');
    phones.push('+91' + d.slice(-10));
  }
  for (const m of src.match(IN_LANDLINE_RE) ?? []) {
    phones.push('+91' + m.replace(/\D/g, '').replace(/^0/, ''));
  }

  const addresses: string[] = [];
  for (const raw of src.split(/\n|\|/)) {
    const line = raw
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_#>`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (line.length < 12 || line.length > 250) continue;
    const commas = (line.match(/,/g) ?? []).length;
    const hasPin = PIN_RE.test(line);
    const hasStreet = STREET_RE.test(line);
    if ((hasPin && (hasStreet || commas >= 2)) || (hasStreet && commas >= 2 && /\d/.test(line))) addresses.push(line);
  }

  return {
    emails,
    phones: uniq(phones).slice(0, MAX_CONTACT_ITEMS),
    addresses: uniq(addresses).slice(0, MAX_ADDRESSES),
  };
}

/** Walks JSON-LD for emails, phones and postal addresses. */
export function contactFromJsonLd(jsonLd: unknown): WebsiteContact {
  const out: WebsiteContact = { emails: [], phones: [], addresses: [] };
  const walk = (n: unknown, depth: number): void => {
    if (!n || typeof n !== 'object' || depth > 8) return;
    if (Array.isArray(n)) {
      n.forEach((x) => walk(x, depth + 1));
      return;
    }
    const o = n as Record<string, unknown>;
    if (typeof o.email === 'string') out.emails.push(o.email.replace(/^mailto:/i, '').toLowerCase());
    if (typeof o.telephone === 'string') out.phones.push(o.telephone);
    const a = o.address;
    if (typeof a === 'string') out.addresses.push(a);
    else if (a && typeof a === 'object' && !Array.isArray(a)) {
      const p = a as Record<string, unknown>;
      const parts = [p.streetAddress, p.addressLocality, p.addressRegion, p.postalCode, p.addressCountry]
        .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
        .map((x) => x.trim());
      if (parts.length) out.addresses.push(parts.join(', '));
    }
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  walk(jsonLd, 0);
  return { emails: uniq(out.emails), phones: uniq(out.phones), addresses: uniq(out.addresses) };
}

function mergeContacts(...cs: WebsiteContact[]): WebsiteContact {
  const phoneKey = (p: string) => p.replace(/\D/g, '').slice(-10);
  const phones: string[] = [];
  const seen = new Set<string>();
  for (const p of cs.flatMap((c) => c.phones)) {
    const norm = /^\+/.test(p.trim()) ? '+' + p.replace(/\D/g, '') : p.replace(/\D/g, '').length === 10 ? '+91' + p.replace(/\D/g, '') : p;
    const k = phoneKey(norm);
    if (seen.has(k)) continue;
    seen.add(k);
    phones.push(norm);
  }
  return {
    emails: uniq(cs.flatMap((c) => c.emails)).slice(0, MAX_CONTACT_ITEMS),
    phones: phones.slice(0, MAX_CONTACT_ITEMS),
    addresses: uniq(cs.flatMap((c) => c.addresses)).slice(0, MAX_ADDRESSES),
  };
}

// ---------- tracking ids ----------
const GA4_RE = /\bG-(?=[A-Z0-9]*\d)[A-Z0-9]{8,12}\b/g;
const UA_RE = /\bUA-\d{4,10}-\d{1,4}\b/g;
const GTM_RE = /\bGTM-[A-Z0-9]{4,8}\b/g;
const FBQ_INIT_RE = /fbq\(\s*\\*['"]init\\*['"]\s*,\s*\\*['"]?(\d{8,20})/g;
const FB_TR_RE = /facebook\.com\/tr\/?\?(?:[^"'\s>]*?[?&;]|)id=(\d{8,20})/g;
const FB_PIXEL_KEY_RE = /["']pixel_?[Ii]d["']\s*:\s*["']?(\d{8,20})/g;

function allMatches(re: RegExp, s: string, group = 0): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))) out.push(m[group]);
  return out;
}

export function extractTracking(html: string): TrackingIds {
  const s = html || '';
  return {
    ga: uniq([...allMatches(GA4_RE, s), ...allMatches(UA_RE, s)]),
    gtm: uniq(allMatches(GTM_RE, s)),
    metaPixel: uniq([...allMatches(FBQ_INIT_RE, s, 1), ...allMatches(FB_TR_RE, s, 1), ...allMatches(FB_PIXEL_KEY_RE, s, 1)]),
  };
}

/** Shrinks a multi-MB HTML page to what we need: tracking snippets and anchors. Used before caching. */
export function compactHtml(html: string): string {
  const s = html || '';
  const lines: string[] = [];
  for (const re of [GA4_RE, UA_RE, GTM_RE, FBQ_INIT_RE, FB_TR_RE, FB_PIXEL_KEY_RE]) {
    for (const m of s.matchAll(new RegExp(re.source, re.flags))) lines.push(m[0]);
  }
  let n = 0;
  for (const m of s.matchAll(/<a\b[^>]*?\bhref=["']([^"']+)["'][^>]*>([\s\S]{0,80}?)<\/a>/gi)) {
    if (n++ >= MAX_ANCHORS) break;
    lines.push(`<a href="${m[1]}">${m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}</a>`);
  }
  return uniq(lines).join('\n');
}

export function htmlToText(html: string): string {
  const $ = cheerio.load(html || '');
  $('script,style,noscript,svg,iframe,template').remove();
  $('br,p,div,li,ul,h1,h2,h3,h4,h5,h6,tr,footer,section,header,address,a').after('\n');
  return $.root()
    .text()
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Absolute http(s) links from anchors (html) and markdown links. mailto/tel are returned separately. */
export function extractLinks(content: string, baseUrl: string): { links: string[]; mailtoTel: string[] } {
  const links: string[] = [];
  const mailtoTel: string[] = [];
  const add = (href: string) => {
    const h = href.trim();
    if (/^(mailto|tel):/i.test(h)) {
      mailtoTel.push(h.replace(/^(mailto|tel):/i, (m) => (m.toLowerCase() === 'mailto:' ? 'email ' : 'tel ')));
      return;
    }
    if (!h || h.startsWith('#') || /^(javascript|data):/i.test(h)) return;
    try {
      const u = new URL(h, baseUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        u.hash = '';
        links.push(u.toString());
      }
    } catch {
      /* ignore */
    }
  };
  for (const m of (content || '').matchAll(/\bhref=["']([^"']+)["']/gi)) add(m[1].replace(/&amp;/g, '&'));
  for (const m of (content || '').matchAll(/\]\(\s*<?([^)\s>]+)/g)) add(m[1]);
  return { links: uniq(links), mailtoTel: uniq(mailtoTel) };
}

// ---------- shingles ----------
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Hashed word k-shingles, deduped; keeps the smallest MAX_SHINGLES hashes (stable bottom-k sketch). */
export function shingles(text: string, size: number = SHINGLE_SIZE): string[] {
  const words = (text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const set = new Set<number>();
  if (words.length >= size) {
    for (let i = 0; i + size <= words.length; i++) set.add(fnv1a(words.slice(i, i + size).join(' ')));
  } else if (words.length > 0) {
    set.add(fnv1a(words.join(' ')));
  }
  return [...set]
    .sort((a, b) => a - b)
    .slice(0, MAX_SHINGLES)
    .map((n) => n.toString(36));
}

/** Jaccard similarity of two shingle sets (arrays of hashes) or two raw texts. */
export function textSimilarity(a: string | string[], b: string | string[]): number {
  const sa = new Set(typeof a === 'string' ? shingles(a) : a);
  const sb = new Set(typeof b === 'string' ? shingles(b) : b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// ---------- RDAP ----------
export function parseRdapRegistration(rdap: unknown): string | undefined {
  const events = (rdap as { events?: Array<{ eventAction?: string; eventDate?: string }> } | null)?.events;
  if (!Array.isArray(events)) return undefined;
  const ev = events.find((e) => e?.eventAction === 'registration' && e.eventDate);
  if (!ev?.eventDate) return undefined;
  return Number.isNaN(Date.parse(ev.eventDate)) ? undefined : ev.eventDate;
}

export function domainAgeDays(registeredAtIso: string, now: number = Date.now()): number | undefined {
  const t = Date.parse(registeredAtIso);
  if (Number.isNaN(t)) return undefined;
  return Math.max(0, Math.floor((now - t) / MS_PER_DAY));
}

async function fetchRdap(domain: string, slug: string, refresh?: boolean): Promise<{ at?: string; ageDays?: number }> {
  try {
    const r = await cachedCall<unknown>({
      provider: 'rdap',
      endpoint: '/domain',
      params: { domain },
      ttlSeconds: TTL_SECONDS.rdap,
      fixtureSlug: slug,
      refresh,
      fetcher: async (signal) => {
        const res = await fetchJson<unknown>(RDAP_BASE + domain, {
          headers: { accept: 'application/rdap+json', 'user-agent': RDAP_USER_AGENT },
          redirect: 'follow',
          signal,
        });
        return { data: res.data, status: res.status };
      },
    });
    const at = parseRdapRegistration(r.data);
    return at ? { at, ageDays: domainAgeDays(at) } : {};
  } catch {
    return {};
  }
}

// ---------- failure classification ----------
const DOWN_RE = /ERR_NAME_NOT_RESOLVED|ENOTFOUND|getaddrinfo|ECONNREFUSED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_TIMED_OUT|ERR_ADDRESS_UNREACHABLE|\bDNS\b|could not resolve|name not resolved|connection refused|no such host|site can.?t be reached/i;
const CERT_RE = /ERR_CERT|\bSSL\b|certificate|\bTLS\b/i;
const BOT_WALL_RE = /captcha|just a moment|attention required|access denied|verify you are human|checking your browser|enable javascript and cookies|pardon our interruption|unusual traffic|request blocked/i;

export type FailureKind = 'blocked' | 'down' | 'unknown';

export function detectBotWall(text: string, statusCode?: number): boolean {
  if (statusCode === 403 || statusCode === 429 || statusCode === 401) return true;
  const t = text || '';
  return t.length < BOT_WALL_MAX_TEXT_CHARS && BOT_WALL_RE.test(t);
}

export function classifyFailure(message: string | undefined, status?: number): FailureKind {
  if (status === 403 || status === 429 || status === 401) return 'blocked';
  const m = message ?? '';
  if (CERT_RE.test(m) || DOWN_RE.test(m)) return 'down';
  if (BOT_WALL_RE.test(m)) return 'blocked';
  return 'unknown';
}

// ---------- fetchers ----------
interface FcScrapeResp {
  success?: boolean;
  error?: string;
  data?: { markdown?: string; rawHtml?: string; metadata?: Record<string, unknown> };
}
interface CrustFetchRow {
  success?: boolean;
  url?: string;
  content?: string;
  text?: string;
  http_status?: number;
  status_code?: number;
  error?: string;
  message?: string;
}

interface PageFetch {
  ok: boolean;
  via: 'firecrawl' | 'crustdata';
  statusCode?: number;
  finalUrl?: string;
  text: string;
  html: string;
  metadata?: Record<string, unknown>;
  failure?: FailureKind;
  error?: string;
  certError?: boolean;
}

function fcKey(): string {
  const k = process.env.FIRECRAWL_API_KEY;
  if (!k) throw new Error('FIRECRAWL_API_KEY is not set');
  return k;
}

async function fcScrape(url: string, slug: string, withHtml: boolean, refresh?: boolean): Promise<PageFetch> {
  const formats = withHtml ? ['markdown', 'rawHtml'] : ['markdown'];
  try {
    const r = await cachedCall<FcScrapeResp>({
      provider: 'firecrawl',
      endpoint: '/v2/scrape',
      params: { url, formats, onlyMainContent: false },
      ttlSeconds: TTL_SECONDS.firecrawlPage,
      fixtureSlug: slug,
      refresh,
      fetcher: async (signal) => {
        try {
          const res = await fetchJson<FcScrapeResp>(`${FIRECRAWL_BASE}/scrape`, {
            method: 'POST',
            headers: { authorization: `Bearer ${fcKey()}`, 'content-type': 'application/json' },
            body: JSON.stringify({ url, formats, onlyMainContent: false }),
            signal,
          });
          const d = res.data?.data;
          if (d) {
            if (typeof d.markdown === 'string') d.markdown = d.markdown.slice(0, MAX_CACHED_TEXT_CHARS);
            if (typeof d.rawHtml === 'string') d.rawHtml = compactHtml(d.rawHtml);
          }
          const credits = Number((d?.metadata as { creditsUsed?: unknown } | undefined)?.creditsUsed);
          return { data: res.data, status: res.status, creditsUsed: Number.isFinite(credits) ? credits : 1 };
        } catch (e) {
          // A site-level failure reported by Firecrawl (DNS, refused, cert) is data, not a provider outage.
          if (e instanceof HttpError && ![401, 402, 403, 429].includes(e.status)) {
            const msg = String((e.body as { error?: string } | null)?.error ?? e.message);
            if (DOWN_RE.test(msg) || CERT_RE.test(msg)) {
              return { data: { success: false, error: msg }, status: 200 };
            }
          }
          throw e;
        }
      },
    });
    return interpretFirecrawl(r.data, url);
  } catch (e) {
    return providerFailure(e);
  }
}

function providerFailure(e: unknown): PageFetch {
  if (e instanceof ProviderUnavailable) {
    const blocked = e.reason === 'blocked' || e.status === 403;
    return {
      ok: false,
      via: 'firecrawl',
      text: '',
      html: '',
      failure: blocked ? 'blocked' : 'unknown',
      error: e.message,
      statusCode: e.status,
    };
  }
  return { ok: false, via: 'firecrawl', text: '', html: '', failure: 'unknown', error: e instanceof Error ? e.message : String(e) };
}

export function interpretFirecrawl(resp: FcScrapeResp | null | undefined, requestedUrl: string): PageFetch {
  const d = resp?.data;
  if (!resp || resp.success === false || !d) {
    const msg = resp?.error ?? 'Firecrawl returned no data';
    const failure = classifyFailure(msg);
    return { ok: false, via: 'firecrawl', text: '', html: '', failure, error: msg, certError: CERT_RE.test(msg) };
  }
  const md = d.metadata ?? {};
  const statusCode = typeof md.statusCode === 'number' ? md.statusCode : undefined;
  const finalUrl = (typeof md.url === 'string' && md.url) || (typeof md.sourceURL === 'string' && md.sourceURL) || requestedUrl;
  const text = d.markdown ?? '';
  const html = d.rawHtml ?? '';
  const base = { via: 'firecrawl' as const, statusCode, finalUrl, text, html, metadata: md };
  if (detectBotWall(text, statusCode)) return { ok: false, ...base, failure: 'blocked', error: `blocked (HTTP ${statusCode ?? '?'})` };
  if (statusCode !== undefined && statusCode >= 500) return { ok: false, ...base, failure: 'down', error: `HTTP ${statusCode}` };
  return { ok: true, ...base };
}

async function crustFetch(url: string, slug: string, refresh?: boolean): Promise<PageFetch> {
  try {
    const r = await cachedCall<CrustFetchRow[]>({
      provider: 'crustdata',
      endpoint: '/web/enrich/live',
      params: { urls: [url] },
      ttlSeconds: TTL_SECONDS.firecrawlPage,
      fixtureSlug: slug,
      refresh,
      timeoutMs: CRUSTDATA_FETCH_TIMEOUT_MS,
      fetcher: async (signal) => {
        const key = process.env.CRUSTDATA_API_KEY;
        if (!key) throw new Error('CRUSTDATA_API_KEY is not set');
        const res = await fetchJson<CrustFetchRow[]>(`${CRUSTDATA_BASE}/web/enrich/live`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${key}`,
            'x-api-version': CRUSTDATA_API_VERSION,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ urls: [url] }),
          signal,
          timeoutMs: CRUSTDATA_FETCH_TIMEOUT_MS,
        });
        const rows = (Array.isArray(res.data) ? res.data : []).map((row) =>
          typeof row?.content === 'string'
            ? { ...row, text: htmlToText(row.content).slice(0, MAX_CACHED_TEXT_CHARS), content: compactHtml(row.content) }
            : row,
        );
        const credits = rows.filter((x) => x?.success !== false).length;
        return { data: rows, status: res.status, creditsUsed: credits };
      },
    });
    const row = Array.isArray(r.data) ? r.data[0] : undefined;
    if (!row) return { ok: false, via: 'crustdata', text: '', html: '', failure: 'unknown', error: 'empty Crustdata fetch response' };
    const statusCode = row.http_status ?? row.status_code;
    if (row.success === false) {
      const msg = row.message ?? row.error ?? 'Crustdata fetch failed';
      return { ok: false, via: 'crustdata', text: '', html: '', statusCode, failure: classifyFailure(msg, statusCode), error: msg };
    }
    const html = row.content ?? '';
    const text = row.text ?? htmlToText(html);
    if (detectBotWall(text, statusCode)) {
      return { ok: false, via: 'crustdata', text, html, statusCode, finalUrl: row.url, failure: 'blocked', error: `blocked (HTTP ${statusCode ?? '?'})` };
    }
    if (statusCode !== undefined && statusCode >= 500) {
      return { ok: false, via: 'crustdata', text, html, statusCode, finalUrl: row.url, failure: 'down', error: `HTTP ${statusCode}` };
    }
    return { ok: true, via: 'crustdata', text, html, statusCode, finalUrl: row.url || url };
  } catch (e) {
    const f = providerFailure(e);
    return { ...f, via: 'crustdata' };
  }
}

async function fcMap(rootUrl: string, slug: string, refresh?: boolean): Promise<string[]> {
  try {
    const r = await cachedCall<{ links?: Array<string | { url?: string }> }>({
      provider: 'firecrawl',
      endpoint: '/v2/map',
      params: { url: rootUrl, limit: MAP_LIMIT, search: MAP_SEARCH },
      ttlSeconds: TTL_SECONDS.firecrawlPage,
      fixtureSlug: slug,
      refresh,
      fetcher: async (signal) => {
        const res = await fetchJson<{ links?: Array<string | { url?: string }> }>(`${FIRECRAWL_BASE}/map`, {
          method: 'POST',
          headers: { authorization: `Bearer ${fcKey()}`, 'content-type': 'application/json' },
          body: JSON.stringify({ url: rootUrl, limit: MAP_LIMIT, search: MAP_SEARCH }),
          signal,
        });
        return { data: res.data, status: res.status, creditsUsed: 1 };
      },
    });
    return (r.data?.links ?? []).map(linkUrl).filter((u): u is string => !!u);
  } catch {
    return [];
  }
}

// ---------- text helpers ----------
export function truncateForEvidence(text: string, max: number = MAX_PAGE_TEXT_CHARS): string {
  if (text.length <= max) return text;
  const head = Math.min(PAGE_TEXT_HEAD_CHARS, max);
  const tail = max - head - 3;
  return tail > 0 ? `${text.slice(0, head)}\n…\n${text.slice(-tail)}` : text.slice(0, max);
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '';
  }
}

// ---------- main ----------
function emptyEvidence(app: NormalisedApplication): WebsiteEvidence {
  return {
    requestedUrl: app.website,
    blocked: false,
    reachable: false,
    pages: [],
    policyPages: {},
    contact: { emails: [], phones: [], addresses: [] },
    tracking: { ga: [], gtm: [], metaPixel: [] },
    shingles: [],
  };
}

function siteRoot(app: NormalisedApplication): string {
  try {
    const raw = /^[a-z]+:\/\//i.test(app.website) ? app.website : `https://${app.website}`;
    const u = new URL(raw);
    return `https://${u.host}/`;
  } catch {
    return `https://${app.domain}/`;
  }
}

export async function collectWebsite(app: NormalisedApplication, opts: { refresh?: boolean } = {}): Promise<WebsiteEvidence> {
  const ev = emptyEvidence(app);
  const slug = slugify(app.brand || app.legalName) || slugify(app.domain);
  const refresh = opts.refresh;
  const rdapPromise = fetchRdap(rootDomain(app.domain), slug, refresh);
  try {
    await run(app, slug, refresh, ev);
  } catch (e) {
    // Unexpected bug: degrade to "could not check" rather than crash.
    ev.reachable = false;
    ev.blocked = true;
    ev.error = `website collector error: ${e instanceof Error ? e.message : String(e)}`;
  }
  const rdap = await rdapPromise;
  if (rdap.at) {
    ev.domainRegisteredAt = rdap.at;
    ev.domainAgeDays = rdap.ageDays;
  }
  return ev;
}

async function run(app: NormalisedApplication, slug: string, refresh: boolean | undefined, ev: WebsiteEvidence): Promise<void> {
  const rootUrl = siteRoot(app);

  // 1. Home page first: tells us live / blocked / down before we spend more credits.
  let home = await fcScrape(rootUrl, slug, true, refresh);
  let sawBlocked = home.failure === 'blocked';
  let sawDown = home.failure === 'down';
  const sslError = !!home.certError;
  let errorMsg = home.error;

  if (!home.ok && !sawDown) {
    // Blocked or Firecrawl unavailable: fall back to Crustdata web fetch for the home page.
    const alt = await crustFetch(rootUrl, slug, refresh);
    if (alt.ok) {
      home = alt;
    } else {
      sawBlocked = sawBlocked || alt.failure === 'blocked';
      sawDown = sawDown || alt.failure === 'down';
      errorMsg = [errorMsg, alt.error].filter(Boolean).join(' | ');
      home = { ...alt, failure: undefined };
    }
  }

  if (!home.ok) {
    ev.reachable = false;
    // Only a positive DOWN signal without any block is reported as down; anything uncertain is "blocked" (UNKNOWN downstream).
    ev.blocked = sawBlocked || !sawDown;
    if (sawDown && !sawBlocked) ev.blocked = false;
    ev.statusCode = home.statusCode;
    if (sslError || (sawDown && home.certError)) ev.sslValid = false;
    ev.error = errorMsg ?? 'website not reachable';
    return;
  }

  // 2. Liveness.
  const finalUrl = home.finalUrl ?? rootUrl;
  const finalDomain = normaliseDomain(finalUrl);
  ev.reachable = true;
  ev.blocked = false;
  ev.fetchedVia = home.via;
  ev.statusCode = home.statusCode;
  ev.finalUrl = finalUrl;
  ev.finalDomain = finalDomain;
  ev.offsiteRedirect = rootDomain(finalDomain) !== rootDomain(app.domain);
  ev.sslValid = /^https:/i.test(finalUrl) && !sslError;
  const base = ev.offsiteRedirect ? rootUrl : finalUrl;

  // 3. Link pool: map (Firecrawl only) + home page anchors/markdown links.
  const viaFirecrawl = home.via === 'firecrawl';
  const mapLinks = viaFirecrawl ? await fcMap(base, slug, refresh) : [];
  const homeLinks = extractLinks(home.html, base);
  const mdLinks = extractLinks(home.text, base);
  const pool = uniq([...mapLinks, ...homeLinks.links, ...mdLinks.links]);
  const shopify = /cdn\.shopify\.com|Shopify\./i.test(home.html) || undefined;
  const picks = pickPages(pool, base, { shopify });

  // 4. Scrape the other picks (never more than MAX_PAGES_PER_SITE pages in total).
  const others = picks.filter((p) => p.kind !== 'home');
  const fetched = await Promise.all(
    others.map(async (p) => {
      const pslug = `${slug}-${p.kind}`;
      const r = viaFirecrawl ? await fcScrape(p.url, pslug, false, refresh) : await crustFetch(p.url, pslug, refresh);
      return { pick: p, r };
    }),
  );

  const pages: WebsitePage[] = [
    { url: finalUrl, kind: 'home', statusCode: home.statusCode, text: truncateForEvidence(home.text || htmlToText(home.html)) },
  ];
  const fullTexts: string[] = [home.text || htmlToText(home.html)];
  for (const { pick, r } of fetched) {
    if (!r.ok) continue;
    const text = (r.text || '').trim();
    if (text.length < MIN_PAGE_TEXT_CHARS) continue;
    const ok = r.statusCode === undefined || r.statusCode < 400;
    // A guessed path that bounces to the home page is not a real policy page.
    if (pick.guessed && r.finalUrl && pathOf(r.finalUrl) === '/' && pathOf(pick.url) !== '/') continue;
    if (!ok) continue;
    pages.push({ url: r.finalUrl ?? pick.url, kind: pick.kind, statusCode: r.statusCode, text: truncateForEvidence(text) });
    fullTexts.push(text);
  }
  // Kinds picked as privacy substitutes for terms are still reported under their own kind.
  ev.pages = pages;
  for (const p of pages) {
    if (p.kind === 'refund' || p.kind === 'terms' || p.kind === 'privacy' || p.kind === 'contact') {
      if (!ev.policyPages[p.kind]) ev.policyPages[p.kind] = p.url;
    }
  }
  // A policy page linked from the home page (usually the footer) exists even when the
  // page budget did not let us scrape it. Record that link as the evidence (T21 tuning:
  // every genuine Shopify brand was missing "privacy" only because of MAX_PAGES_PER_SITE).
  const host = (u: string) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  // Links from every page we read (footers often render client-side, so the home page alone misses
  // them; SUGAR's privacy link) plus the Firecrawl site map, on the same root domain.
  const siteRootDomain = rootDomain(host(finalUrl));
  const pageLinks = fetched.flatMap(({ r }) => [...extractLinks(r.html ?? '', base).links, ...extractLinks(r.text ?? '', base).links]);
  for (const link of uniq([...homeLinks.links, ...mdLinks.links, ...pageLinks, ...mapLinks])) {
    if (!host(link) || rootDomain(host(link)) !== siteRootDomain) continue;
    const kind = classifyUrl(link);
    if (kind === 'refund' || kind === 'terms' || kind === 'privacy' || kind === 'contact') {
      if (!ev.policyPages[kind]) ev.policyPages[kind] = link;
    }
  }

  // 5. Extraction.
  const jsonLd = (home.metadata as { jsonLd?: unknown } | undefined)?.jsonLd;
  ev.contact = mergeContacts(
    extractContacts([...fullTexts, ...homeLinks.mailtoTel].join('\n')),
    contactFromJsonLd(jsonLd),
  );
  ev.tracking = extractTracking(home.html);
  ev.shingles = shingles(fullTexts.join('\n'));
}
