/**
 * T02 one-off API discovery script. The ONLY place allowed to call providers directly
 * with fetch (cachedCall() did not exist yet). Never prints or writes key values.
 *
 * Usage: npx tsx scripts/discover.ts <stage> [<stage> ...]
 * Stages: account, identify, enrich, person, news, fetch, fcmap, fcscrape, fcsearch, rdap, gemini, sites
 *
 * Fixture format: { _request: {method,url,body}, _meta: {status, creditsUsed, headers}, response: <raw body> }
 */
import { config } from 'dotenv';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

config({ path: '.env.local' });

const FIX = join(process.cwd(), 'fixtures');
mkdirSync(FIX, { recursive: true });

const CD = 'https://api.crustdata.com';
const FC = 'https://api.firecrawl.dev/v2';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const KEEP_HEADERS = [
  'x-credits-used',
  'x-credits-remaining',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'retry-after',
  'content-type',
];

async function call(opts: {
  provider: string;
  slug: string;
  company: string;
  method?: 'GET' | 'POST';
  url: string;
  body?: unknown;
  headers: Record<string, string>; // may contain auth; NEVER saved
  save?: boolean;
}) {
  const method = opts.method ?? 'POST';
  const t0 = Date.now();
  const res = await fetch(opts.url, {
    method,
    headers: { 'content-type': 'application/json', ...opts.headers },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  const headers: Record<string, string> = {};
  for (const h of KEEP_HEADERS) {
    const v = res.headers.get(h);
    if (v !== null) headers[h] = v;
  }
  const out = {
    _request: { method, url: opts.url, body: opts.body ?? null },
    _meta: {
      status: res.status,
      elapsedMs: Date.now() - t0,
      creditsUsed: headers['x-credits-used'] ?? null,
      headers,
    },
    response: parsed,
  };
  const file = `${opts.provider}.${opts.slug}.${opts.company}.json`;
  if (opts.save !== false) writeFileSync(join(FIX, file), JSON.stringify(out, null, 2));
  console.log(`[${opts.provider}] ${opts.slug}/${opts.company} -> ${res.status} in ${out._meta.elapsedMs}ms credits=${out._meta.creditsUsed} saved=${file}`);
  return out;
}

const cdHeaders = () => ({
  Authorization: `Bearer ${process.env.CRUSTDATA_API_KEY ?? ''}`,
  'x-api-version': '2025-11-01',
});
const fcHeaders = () => ({ Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY ?? ''}` });

const COMPANIES = {
  mamaearth: { domain: 'mamaearth.in', name: 'Honasa Consumer Limited', brand: 'Mamaearth', url: 'https://mamaearth.in', founder: 'Varun Alagh' },
  thewholetruth: { domain: 'thewholetruthfoods.com', name: 'Fitshit Health Solutions Private Limited', brand: 'The Whole Truth', url: 'https://thewholetruthfoods.com', founder: 'Shashank Mehta' },
} as const;
type Slug = keyof typeof COMPANIES;

const stages: Record<string, () => Promise<void>> = {
  async account() {
    await call({ provider: 'crustdata', slug: 'account-endpoints', company: 'account', method: 'GET', url: `${CD}/account/endpoints`, headers: cdHeaders() });
  },

  async identify() {
    for (const [slug, c] of Object.entries(COMPANIES) as [Slug, (typeof COMPANIES)[Slug]][]) {
      await call({ provider: 'crustdata', slug: 'company-identify-domain', company: slug, url: `${CD}/company/identify`, body: { domains: [c.domain] }, headers: cdHeaders() });
      await sleep(13_000);
      await call({ provider: 'crustdata', slug: 'company-identify-name', company: slug, url: `${CD}/company/identify`, body: { names: [c.name] }, headers: cdHeaders() });
      await sleep(13_000);
    }
  },

  // extra: brand-name identify (E2 comparison) and a no-match case
  async identify2() {
    const cases: Array<[string, string]> = [
      ['mamaearth', 'Mamaearth'],
      ['thewholetruth', 'The Whole Truth Foods'],
      ['nomatch', 'Zzqx Glorptek Nonexistent Holdings'],
    ];
    for (const [slug, name] of cases) {
      await call({ provider: 'crustdata', slug: 'company-identify-brandname', company: slug, url: `${CD}/company/identify`, body: { names: [name] }, headers: cdHeaders() });
      await sleep(13_000);
    }
  },

  async enrich() {
    const fields = [
      'basic_info', 'headcount', 'web_traffic', 'funding', 'people', 'employee_reviews',
      'software_reviews', 'reviews', 'locations', 'taxonomy', 'hiring', 'news', 'followers', 'social_profiles', 'metadata',
    ];
    for (const [slug, c] of Object.entries(COMPANIES) as [Slug, (typeof COMPANIES)[Slug]][]) {
      await call({ provider: 'crustdata', slug: 'company-enrich', company: slug, url: `${CD}/company/enrich`, body: { domains: [c.domain], fields }, headers: cdHeaders() });
      await sleep(13_000);
    }
  },

  async person() {
    const c = COMPANIES.mamaearth;
    await call({
      provider: 'crustdata', slug: 'person-search', company: 'mamaearth', url: `${CD}/person/search`,
      body: {
        filters: { op: 'and', conditions: [
          { field: 'basic_profile.name', type: '=', value: c.founder },
          { field: 'experience.employment_details.current.company_name', type: '(.)', value: 'Honasa' },
        ] },
        limit: 3,
      },
      headers: cdHeaders(),
    });
  },

  async news() {
    await call({
      provider: 'crustdata', slug: 'web-search-live', company: 'mamaearth', url: `${CD}/web/search/live`,
      body: { query: '"Mamaearth" fraud OR scam', sources: ['news', 'web'] },
      headers: cdHeaders(),
    });
  },

  async fetch() {
    await call({ provider: 'crustdata', slug: 'web-enrich-live', company: 'mamaearth', url: `${CD}/web/enrich/live`, body: { urls: ['https://mamaearth.in'] }, headers: cdHeaders() });
  },

  async fcmap() {
    await call({ provider: 'firecrawl', slug: 'map', company: 'mamaearth', url: `${FC}/map`, body: { url: 'https://mamaearth.in', limit: 30 }, headers: fcHeaders() });
  },

  async fcscrape() {
    await call({
      provider: 'firecrawl', slug: 'scrape', company: 'mamaearth', url: `${FC}/scrape`,
      body: { url: 'https://mamaearth.in', formats: ['markdown', 'rawHtml'], onlyMainContent: false },
      headers: fcHeaders(),
    });
  },

  async fcsearch() {
    await call({
      provider: 'firecrawl', slug: 'search', company: 'mamaearth', url: `${FC}/search`,
      body: { query: 'site:reddit.com "Mamaearth" scam OR fraud OR refund', limit: 5 },
      headers: fcHeaders(),
    });
  },

  async rdap() {
    for (const [slug, d] of [['mamaearth', 'mamaearth.in'], ['thewholetruth', 'thewholetruthfoods.com']]) {
      await call({ provider: 'rdap', slug: 'domain', company: slug, method: 'GET', url: `https://rdap.org/domain/${d}`, headers: { accept: 'application/rdap+json', 'user-agent': 'TrustGate/1.0' } });
    }
  },

  async gemini() {
    const { createVertex } = await import('@ai-sdk/google-vertex');
    const { generateObject } = await import('ai');
    const { z } = await import('zod');
    const project = process.env.GOOGLE_VERTEX_PROJECT!;
    const location = process.env.GOOGLE_VERTEX_LOCATION ?? 'global';
    const modelId = process.env.GEMINI_FLASH_MODEL!;
    const attempts: Array<[string, Parameters<typeof createVertex>[0]]> = [
      ['default (project+location)', { project, location }],
      ['explicit global baseURL', { project, location, baseURL: `https://aiplatform.googleapis.com/v1/projects/${project}/locations/${location}/publishers/google` }],
    ];
    for (const [label, settings] of attempts) {
      try {
        const vertex = createVertex(settings);
        const t0 = Date.now();
        const r = await generateObject({
          model: vertex(modelId),
          temperature: 0,
          schema: z.object({ category: z.string(), isEcommerce: z.boolean() }),
          prompt: 'Classify: "Mamaearth sells natural skincare, haircare and baby care products online." Return the product category and whether it is an e-commerce business.',
        });
        const out = { _request: { label, settings: { project: '<env>', location, baseURL: (settings as { baseURL?: string }).baseURL ? '<explicit>' : '<default>' }, model: modelId }, _meta: { elapsedMs: Date.now() - t0, usage: r.usage }, response: r.object };
        writeFileSync(join(FIX, 'gemini.generate-object.mamaearth.json'), JSON.stringify(out, null, 2));
        console.log(`[gemini] OK with "${label}" in ${Date.now() - t0}ms`, JSON.stringify(r.object));
        return;
      } catch (e) {
        console.log(`[gemini] FAILED "${label}":`, String((e as Error).message).slice(0, 300));
      }
    }
  },

  async sites() {
    const cases = JSON.parse(readFileSync('testset/cases.json', 'utf8')) as Array<{ id: number; website: string }>;
    const rows: string[] = [];
    for (const c of cases) {
      if (c.website.includes('.example') || c.website.startsWith('(')) { rows.push(`${c.id}\t${c.website}\tSKIP`); continue; }
      try {
        const res = await fetch(c.website, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15_000) });
        rows.push(`${c.id}\t${c.website}\t${res.status}\t${res.url}`);
      } catch (e) {
        rows.push(`${c.id}\t${c.website}\tERR\t${String((e as Error).message)}`);
      }
    }
    console.log(rows.join('\n'));
  },
};

async function main() {
  const wanted = process.argv.slice(2);
  for (const s of wanted) {
    if (!stages[s]) { console.log('unknown stage', s); continue; }
    await stages[s]();
  }
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
