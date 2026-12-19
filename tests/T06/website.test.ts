import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyUrl,
  collectWebsite,
  compactHtml,
  contactFromJsonLd,
  detectBotWall,
  domainAgeDays,
  extractContacts,
  extractLinks,
  extractTracking,
  parseRdapRegistration,
  pickPages,
  shingles,
  textSimilarity,
  truncateForEvidence,
  MAX_PAGE_TEXT_CHARS,
  MAX_SHINGLES,
} from '@/lib/collectors/website';
import { MAX_PAGES_PER_SITE } from '@/lib/config/thresholds';
import { normaliseApplication } from '@/lib/normalize';
import { setCacheAdapter } from '@/lib/cache';

const fx = (name: string) => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'fixtures', name), 'utf8')).response;

function app(website: string, brand: string) {
  return normaliseApplication({
    legalName: brand + ' Pvt Ltd',
    brand,
    website,
    contactEmail: `hello@${new URL(website).hostname}`,
    declaredCategory: 'ecommerce',
    founders: [],
  });
}

beforeEach(() => setCacheAdapter({ get: async () => null, set: async () => undefined }));

describe('pickPages', () => {
  const map = fx('firecrawl.v2-map.mamaearth.json');
  it('picks at most MAX_PAGES_PER_SITE, home first, from the real map fixture', () => {
    const picks = pickPages(map.links, 'https://mamaearth.in');
    expect(picks.length).toBeLessThanOrEqual(MAX_PAGES_PER_SITE);
    expect(picks[0]).toMatchObject({ kind: 'home', url: 'https://mamaearth.in/' });
    const kinds = picks.map((p) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(['contact', 'refund', 'terms']));
    const terms = picks.find((p) => p.kind === 'terms')!;
    expect(terms.url).toBe('https://mamaearth.in/pages/terms-conditions');
    expect(terms.guessed).toBe(false);
  });
  it('guesses Shopify policy paths for missing pages (no extra picks)', () => {
    const picks = pickPages(map.links, 'https://mamaearth.in');
    const refund = picks.find((p) => p.kind === 'refund')!;
    expect(refund).toMatchObject({ url: 'https://mamaearth.in/policies/refund-policy', guessed: true });
  });
  it('prefers map hits over guesses and substitutes privacy for a missing terms page', () => {
    const picks = pickPages(
      ['https://x.com/contact-us', 'https://x.com/return-policy', 'https://x.com/privacy-policy', 'https://x.com/about'],
      'https://x.com',
    );
    expect(picks.map((p) => [p.kind, p.guessed])).toEqual([['home', false], ['contact', false], ['refund', false], ['privacy', false], ['about', false]]);
  });
  it('ignores products, blogs, assets and other domains', () => {
    const picks = pickPages(
      ['https://x.com/products/refund-pillow', 'https://x.com/blogs/news/our-contact-tips', 'https://other.com/refund-policy', 'https://x.com/refund.json'],
      'https://x.com',
      { shopify: false },
    );
    expect(picks.find((p) => p.kind === 'refund')).toMatchObject({ url: 'https://x.com/refund-policy', guessed: true });
  });
  it('classifies urls', () => {
    expect(classifyUrl('https://a.com/pages/cancellation-and-refund')).toBe('refund');
    expect(classifyUrl('https://a.com/terms-of-service')).toBe('terms');
    expect(classifyUrl('https://a.com/')).toBe('home');
    expect(classifyUrl('https://a.com/shop')).toBeNull();
  });
});

describe('extractContacts', () => {
  it('finds emails and excludes image filenames', () => {
    const c = extractContacts('Mail Support@Shop.in or sales@shop.in. <img src="logo@2x.png"> hero@3x.jpg');
    expect(c.emails).toEqual(['support@shop.in', 'sales@shop.in']);
  });
  it('finds Indian and international phones, normalised and deduped', () => {
    const c = extractContacts('Call +91 98765 43210 or 9876543210 or 098765-43210. UK: +44 20 7946 0958. Order 1787645067 ref 12345678901234');
    expect(c.phones).toContain('+919876543210');
    expect(c.phones).toContain('+442079460958');
    expect(c.phones.filter((p) => p === '+919876543210')).toHaveLength(1);
    expect(c.phones.some((p) => p.includes('1787645067'))).toBe(false);
  });
  it('finds addresses by PIN code / street words', () => {
    const c = extractContacts('Hello\nCapital Cyberscape 11th Floor, Golf Course Ext Rd, Sector-59, Gurgaon, Haryana 122098\nBuy now for 449 only');
    expect(c.addresses).toHaveLength(1);
    expect(c.addresses[0]).toContain('122098');
  });
  it('reads JSON-LD contact and address', () => {
    const j = fx('firecrawl.v2-scrape.mamaearth.json').data.metadata.jsonLd;
    const c = contactFromJsonLd(j);
    expect(c.emails).toContain('support@mamaearth.in');
    expect(c.phones).toContain('+91-8800778017');
    expect(c.addresses[0]).toContain('Gurgaon');
  });
});

describe('extractTracking', () => {
  it('finds GA4, UA, GTM in the real Mamaearth html', () => {
    const t = extractTracking(fx('firecrawl.v2-scrape.mamaearth.json').data.rawHtml);
    expect(t.ga).toContain('G-NEB3G7SX9B');
    expect(t.gtm).toContain('GTM-WDWCQM8X');
  });
  it('finds meta pixel in both forms, including escaped', () => {
    const html = `<script>fbq('init', '1234567890123456');</script><img src="https://www.facebook.com/tr?id=999888777666&ev=PageView&noscript=1"/> <script>"x":"fbq(\\"init\\", \\"555444333222\\")"</script> UA-12345678-1`;
    const t = extractTracking(html);
    expect(t.metaPixel).toEqual(expect.arrayContaining(['1234567890123456', '999888777666', '555444333222']));
    expect(t.ga).toContain('UA-12345678-1');
  });
  it('does not take plain words as GA ids', () => {
    expect(extractTracking('G-SHOCKWATCH and G-STRING').ga).toEqual([]);
  });
  it('compactHtml keeps what extraction and link discovery need', () => {
    const raw = fx('firecrawl.v2-scrape.mamaearth.json').data.rawHtml as string;
    const c = compactHtml(raw);
    expect(c.length).toBeLessThan(raw.length / 10);
    expect(extractTracking(c)).toEqual(extractTracking(raw));
    const withAnchors = compactHtml('<footer><a class="x" href="/policies/refund-policy"><span>Refund</span></a></footer>' + raw);
    expect(extractLinks(withAnchors, 'https://mamaearth.in').links).toContain('https://mamaearth.in/policies/refund-policy');
  });
});

describe('links, shingles, similarity', () => {
  it('extracts html + markdown links and mailto/tel', () => {
    const r = extractLinks('<a href="/pages/contact-us">c</a><a href="mailto:a@b.in">m</a><a href="tel:+911234567890">t</a> [r](https://x.com/refund-policy) <a href="#top">', 'https://x.com');
    expect(r.links).toEqual(['https://x.com/pages/contact-us', 'https://x.com/refund-policy']);
    expect(r.mailtoTel.join(' ')).toContain('a@b.in');
  });
  it('shingles are hashed, deduped, capped and deterministic', () => {
    const text = Array.from({ length: 5000 }, (_, i) => `w${i}`).join(' ');
    const s = shingles(text);
    expect(s.length).toBe(MAX_SHINGLES);
    expect(new Set(s).size).toBe(s.length);
    expect(shingles(text)).toEqual(s);
    expect(shingles('one two three four five six', 5)).toHaveLength(2);
    expect(shingles('')).toEqual([]);
  });
  it('textSimilarity is Jaccard', () => {
    const a = 'we sell handmade candles and fragrance for your home and office space';
    expect(textSimilarity(a, a)).toBe(1);
    expect(textSimilarity(a, 'completely different words about industrial machinery spare parts catalogue today')).toBe(0);
    const b = a + ' with free delivery across india';
    const sim = textSimilarity(a, b);
    expect(sim).toBeGreaterThan(0.3);
    expect(sim).toBeLessThan(1);
    expect(textSimilarity([], ['a'])).toBe(0);
  });
  it('truncates page text to the evidence budget', () => {
    const t = truncateForEvidence('a'.repeat(100_000));
    expect(t.length).toBeLessThanOrEqual(MAX_PAGE_TEXT_CHARS);
    expect(truncateForEvidence('short')).toBe('short');
  });
});

describe('RDAP and bot-wall helpers', () => {
  it('parses registration date and age', () => {
    expect(parseRdapRegistration(fx('rdap.domain.mamaearth.json'))).toBe('2016-07-20T08:28:45.690Z');
    expect(parseRdapRegistration({ events: [{ eventAction: 'expiration', eventDate: '2031-01-01' }] })).toBeUndefined();
    expect(parseRdapRegistration(null)).toBeUndefined();
    expect(domainAgeDays('2026-01-01T00:00:00Z', Date.parse('2026-01-31T00:00:00Z'))).toBe(30);
    expect(domainAgeDays('garbage')).toBeUndefined();
  });
  it('detects bot walls', () => {
    expect(detectBotWall('', 403)).toBe(true);
    expect(detectBotWall('Just a moment... checking your browser', 200)).toBe(true);
    expect(detectBotWall('Welcome to our shop. '.repeat(500), 200)).toBe(false);
  });
});

describe('collectWebsite (fixtures)', () => {
  it('mamaearth end to end', async () => {
    const ev = await collectWebsite(app('https://mamaearth.in', 'Mamaearth'));
    expect(ev.reachable).toBe(true);
    expect(ev.blocked).toBe(false);
    expect(ev.statusCode).toBe(200);
    expect(ev.finalDomain).toBe('mamaearth.in');
    expect(ev.offsiteRedirect).toBe(false);
    expect(ev.sslValid).toBe(true);
    expect(ev.fetchedVia).toBe('firecrawl');
    expect(ev.pages.length).toBeLessThanOrEqual(MAX_PAGES_PER_SITE);
    expect(ev.pages[0].kind).toBe('home');
    expect(ev.pages.every((p) => p.text.length <= MAX_PAGE_TEXT_CHARS)).toBe(true);
    expect(ev.policyPages.refund).toBeTruthy();
    expect(ev.policyPages.terms).toBeTruthy();
    expect(ev.policyPages.contact).toBeTruthy();
    expect(ev.contact.emails).toContain('support@mamaearth.in');
    expect(ev.contact.phones.some((p) => p.endsWith('8800778017'))).toBe(true);
    expect(ev.contact.addresses.length).toBeGreaterThan(0);
    expect(ev.tracking.ga).toContain('G-NEB3G7SX9B');
    expect(ev.tracking.gtm).toContain('GTM-WDWCQM8X');
    expect(ev.shingles.length).toBeGreaterThan(100);
    expect(ev.domainRegisteredAt).toBe('2016-07-20T08:28:45.690Z');
    expect(ev.domainAgeDays).toBeGreaterThan(3000);
  });

  it('blocked site falls back to Crustdata web fetch', async () => {
    const ev = await collectWebsite(app('https://blockedshop.in', 'BlockedShop'));
    expect(ev.reachable).toBe(true);
    expect(ev.blocked).toBe(false);
    expect(ev.fetchedVia).toBe('crustdata');
    expect(ev.pages[0].text).toContain('Handmade candles');
    expect(ev.contact.emails).toContain('hello@blockedshop.in');
    expect(ev.contact.phones).toContain('+919876543210');
    expect(ev.tracking.metaPixel).toContain('123456789012345');
    expect(ev.tracking.ga).toContain('G-ABCD1234EF');
    expect(ev.domainRegisteredAt).toBeUndefined();
  });

  it('blocked with no fallback is blocked, not down', async () => {
    // blockedshop2: no fixtures at all for either provider -> uncertain -> blocked true (signals go UNKNOWN)
    const ev = await collectWebsite(app('https://blockedshop2.in', 'BlockedShop2'));
    expect(ev.reachable).toBe(false);
    expect(ev.blocked).toBe(true);
    expect(ev.error).toBeTruthy();
    expect(ev.pages).toEqual([]);
  });

  it('DNS failure is DOWN (reachable false, blocked false)', async () => {
    const ev = await collectWebsite(app('https://deadshop.in', 'DeadShop'));
    expect(ev.reachable).toBe(false);
    expect(ev.blocked).toBe(false);
    expect(ev.error).toMatch(/NAME_NOT_RESOLVED/);
  });

  it('5xx is DOWN', async () => {
    const ev = await collectWebsite(app('https://downshop.in', 'DownShop'));
    expect(ev.reachable).toBe(false);
    expect(ev.blocked).toBe(false);
    expect(ev.statusCode).toBe(503);
  });

  it('never throws on garbage input', async () => {
    const bad = { ...app('https://mamaearth.in', 'Zzz Nothing'), website: '::not a url::', domain: '' };
    await expect(collectWebsite(bad)).resolves.toMatchObject({ reachable: false });
  });
});
