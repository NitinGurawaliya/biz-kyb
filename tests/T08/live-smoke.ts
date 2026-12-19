// Live smoke: USE_FIXTURES=0 RECORD_FIXTURES=1 npx tsx tests/T08/live-smoke.ts  (needs .env.local for Vertex)
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
config({ path: '.env.local' });
process.env.USE_FIXTURES = '0';
process.env.RECORD_FIXTURES = '1';

async function main() {
  const { setCacheAdapter } = await import('../../lib/cache');
  const mem = new Map<string, never>();
  setCacheAdapter({ get: async (k) => mem.get(k) ?? null, set: async (r) => void mem.set(r.key, r as never) });
  const { classifyWebsite, classifyNewsItem } = await import('../../lib/llm/classify');
  const { narrate } = await import('../../lib/llm/narrator');

  const fx = (n: string) => JSON.parse(fs.readFileSync(path.join('fixtures', n), 'utf8')).response;
  const md: string = fx('firecrawl.v2-scrape.mamaearth.json').data.markdown;
  console.log('WEBSITE', JSON.stringify(await classifyWebsite(md.slice(0, 20000), 'beauty and personal care', { fixtureSlug: 'mamaearth' }), null, 1));

  const r = fx('crustdata.web-search-live.mamaearth.json').results[0];
  const item = { query: fx('crustdata.web-search-live.mamaearth.json').query, title: r.title, url: r.url, snippet: r.snippet, source: 'crustdata' as const };
  console.log('NEWS', JSON.stringify(await classifyNewsItem(item, { name: 'Honasa Consumer', brand: 'Mamaearth', domain: 'mamaearth.in' }), null, 1));

  const s = (id: string, group: 'E' | 'B' | 'R', status: 'PASS' | 'WARN' | 'FAIL', reason: string) =>
    ({ id, group, status, severity: 'M' as const, reason, evidence: [] });
  console.log('NARRATE', await narrate({
    application: { legalName: 'Demo Pvt Ltd', brand: 'Demo', website: 'https://demo.in', contactEmail: 'a@demo.in', declaredCategory: 'electronics', founders: [] },
    signals: [s('E1', 'E', 'PASS', 'Company found with matching domain'), s('B3', 'B', 'WARN', 'No refund policy found'), s('R1', 'R', 'FAIL', 'Article alleges non-delivery of orders')],
    decision: 'REFER', trustScore: 48, humanChecklist: ['Confirm refund policy', 'Read the non-delivery article'],
  }));
}
main().catch((e) => { console.error('ERR', String(e?.message ?? e).slice(0, 300)); process.exit(1); });
