import { describe, expect, it, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const calls: Array<{ provider: string; endpoint: string }> = [];
vi.mock('@/lib/cache', async (orig) => {
  const m = await orig<typeof import('@/lib/cache')>();
  return {
    ...m,
    cachedCall: (o: { provider: string; endpoint: string }) => {
      calls.push({ provider: o.provider, endpoint: o.endpoint });
      return (m.cachedCall as (x: unknown) => Promise<unknown>)(o);
    },
  };
});

import {
  collectWebsite,
  extractContacts,
  extractTracking,
  pickPages,
  textSimilarity,
} from '@/lib/collectors/website';
import { MAX_PAGES_PER_SITE } from '@/lib/config/thresholds';
import { applicationFromCase, normaliseApplication } from '@/lib/normalize';

const root = process.cwd();
const cases = JSON.parse(fs.readFileSync(path.join(root, 'testset', 'cases.json'), 'utf8')) as Record<string, unknown>[];
const mk = (website: string, brand: string) =>
  normaliseApplication({
    legalName: brand + ' Pvt Ltd',
    brand,
    website,
    contactEmail: 'a@b.in',
    declaredCategory: 'ecommerce',
    founders: [],
  } as never);

let prevFx: string | undefined;
beforeAll(() => {
  prevFx = process.env.USE_FIXTURES;
  process.env.USE_FIXTURES = '1';
});
afterAll(() => {
  if (prevFx === undefined) delete process.env.USE_FIXTURES;
  else process.env.USE_FIXTURES = prevFx;
});
beforeEach(() => {
  calls.length = 0;
});

describe('QA pickPages', () => {
  it('never exceeds MAX_PAGES_PER_SITE even with many candidates; prefers home/contact/refund/terms', () => {
    const links = [
      'about', 'privacy-policy', 'terms', 'contact', 'refund-policy', 'returns', 'cancel', 'contact-us', 'terms-of-service',
    ].map((p) => `https://x.com/${p}`);
    const picks = pickPages(links, 'https://x.com');
    expect(picks.length).toBeLessThanOrEqual(MAX_PAGES_PER_SITE);
    expect(picks.map((p) => p.kind).sort()).toEqual(['about', 'contact', 'home', 'refund', 'terms']);
    expect(pickPages([], 'https://x.com').length).toBeLessThanOrEqual(MAX_PAGES_PER_SITE);
    expect(pickPages(['junk'], 'not a url')).toEqual([]);
  });
});

describe('QA extractors', () => {
  it('emails exclude image-like names', () => {
    const c = extractContacts('see logo@2x.png and hello@shop.in and banner@3x.jpg');
    expect(c.emails).toContain('hello@shop.in');
    expect(c.emails.some((e) => e.includes('logo@2x'))).toBe(false);
    expect(c.emails.some((e) => /\.(png|jpg)$/.test(e))).toBe(false);
  });
  it('Indian phones', () => {
    const a = extractContacts('Call +91 98765 43210 now').phones.join(' ').replace(/\D/g, '');
    expect(a).toContain('919876543210');
    const b = extractContacts('Landline 022-12345678').phones.join(' ').replace(/\D/g, '');
    expect(b).toContain('2212345678');
  });
  it('tracking regexes', () => {
    const t1 = extractTracking(`fbq('init', '123456789012345');`);
    expect(t1.metaPixel).toContain('123456789012345');
    const t2 = extractTracking(`<img src="https://www.facebook.com/tr?id=123456789012345&ev=PageView">`);
    expect(t2.metaPixel).toContain('123456789012345');
    const t3 = extractTracking(`gtag('config','G-ABC123XYZ'); ga('create','UA-12345-1'); GTM-ABCD12`);
    expect(t3.ga).toEqual(expect.arrayContaining(['G-ABC123XYZ', 'UA-12345-1']));
    expect(t3.gtm).toContain('GTM-ABCD12');
  });
  it('textSimilarity bounds', () => {
    const t = 'the quick brown fox jumps over the lazy dog again and again today';
    expect(textSimilarity(t, t)).toBe(1);
    expect(textSimilarity(t, 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu')).toBe(0);
  });
});

describe('QA collectWebsite fixtures', () => {
  it('mamaearth case 1', async () => {
    const app = normaliseApplication(applicationFromCase(cases[0]));
    const ev = await collectWebsite(app);
    expect(ev.reachable).toBe(true);
    expect(ev.statusCode).toBe(200);
    expect(ev.finalDomain).toBe('mamaearth.in');
    expect(ev.blocked).toBe(false);
    expect(ev.tracking.ga.length + ev.tracking.gtm.length).toBeGreaterThanOrEqual(1);
    expect(ev.contact.emails.length).toBeGreaterThan(0);
    expect(ev.contact.phones.length).toBeGreaterThan(0);
    expect(!!(ev.policyPages.refund || ev.policyPages.terms)).toBe(true);
    expect(ev.shingles.length).toBeGreaterThan(0);
    expect(ev.domainAgeDays ?? 0).toBeGreaterThan(365);
    expect(ev.pages.length).toBeLessThanOrEqual(MAX_PAGES_PER_SITE);
    const scrapes = calls.filter((c) => c.provider === 'firecrawl' && c.endpoint.includes('scrape'));
    expect(scrapes.length).toBeLessThanOrEqual(MAX_PAGES_PER_SITE);
    expect(calls.every((c) => ['firecrawl', 'crustdata', 'rdap'].includes(c.provider))).toBe(true);
  });

  it('blocked site -> blocked true, crustdata fallback used', async () => {
    const ev = await collectWebsite(mk('https://blockedshop.in', 'blockedshop'));
    expect(calls.some((c) => c.provider === 'crustdata')).toBe(true);
    // fixture has a successful Crustdata row: fallback recovers -> reachable via crustdata; else blocked must be true
    if (ev.reachable) expect(ev.fetchedVia).toBe('crustdata');
    else expect(ev.blocked).toBe(true);
    expect(ev.reachable || ev.blocked).toBe(true);
  });

  it.each(['deadshop', 'downshop'])('dead site %s -> unreachable, not blocked', async (b) => {
    const ev = await collectWebsite(mk(`https://${b}.in`, b));
    expect(ev.reachable).toBe(false);
    expect(ev.blocked).toBe(false);
  });

  it('unknown / no fixture does not throw', async () => {
    const ev = await collectWebsite(mk('https://zzz-nothing.example', 'zzznothing'));
    expect(ev.reachable).toBe(false);
    expect(ev.pages).toEqual([]);
  });

  it('never throws on invalid input', async () => {
    for (const w of ['', 'not a url', '   ', 'http://', '://x']) {
      const app = { ...mk('https://a.in', 'a'), website: w, domain: w } as never;
      await expect(collectWebsite(app)).resolves.toBeTruthy();
    }
  });
});

describe('QA no direct external calls', () => {
  it('no fetch( to provider hosts in collector', () => {
    const src = fs.readFileSync(path.join(root, 'lib/collectors/website.ts'), 'utf8');
    expect(/(^|[^.\w])fetch\s*\(/.test(src)).toBe(false);
    expect(/axios|node:https?|XMLHttpRequest/.test(src)).toBe(false);
  });
});
