// Export CaseFiles from Neon to demo/*.json (owner: T20).
// npx tsx scripts/export-demo.ts [caseId ...] [--latest-per-domain] [--testset]
import { config } from 'dotenv';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

config({ path: '.env.local' });

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const ids = args.filter((a) => !a.startsWith('--'));
const DEMO = path.join(process.cwd(), 'demo');

const domainOf = (u: string) => u.replace(/^[a-z]+:\/\//i, '').replace(/^www\./, '').split(/[/?#]/)[0].toLowerCase();
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'case';
const SECRETISH = /key|token|secret|password/i;

function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (!SECRETISH.test(k)) o[k] = strip(val);
    return o;
  }
  return v;
}

async function main() {
  const { prisma } = await import('../lib/db');
  type Row = { id: string; createdAt: Date; full: unknown };
  const picked = new Map<string, Row>();

  for (const id of ids) {
    const r = await prisma.caseFile.findUnique({ where: { id } });
    if (r) picked.set(r.id, r as Row);
    else console.warn(`case ${id} not found`);
  }
  if (flags.has('--latest-per-domain')) {
    const rows = await prisma.caseFile.findMany({ orderBy: { createdAt: 'desc' }, include: { application: true } });
    const seen = new Set<string>();
    for (const r of rows) {
      if (seen.has(r.application.domain)) continue;
      seen.add(r.application.domain);
      picked.set(r.id, r as Row);
    }
  }
  if (flags.has('--testset')) {
    const cases = JSON.parse(readFileSync(path.join(process.cwd(), 'testset', 'cases.json'), 'utf8')) as { website: string }[];
    for (const c of cases) {
      const dom = domainOf(c.website);
      const r = await prisma.caseFile.findFirst({ where: { application: { domain: dom } }, orderBy: { createdAt: 'desc' } });
      if (r) picked.set(r.id, r as Row);
      else console.warn(`no case for ${dom}`);
    }
  }

  mkdirSync(DEMO, { recursive: true });
  const index: Record<string, unknown>[] = [];
  const usedSlugs = new Set<string>();
  for (const r of picked.values()) {
    const cf = strip(r.full) as import('../lib/types').CaseFile;
    if (!cf?.application) continue;
    const dom = domainOf(cf.application.website);
    let slug = slugOf(cf.application.brand || dom || cf.application.legalName);
    if (usedSlugs.has(slug)) slug = `${slug}-${r.id.slice(-6)}`;
    usedSlugs.add(slug);
    const file = `${slug}.json`;
    writeFileSync(path.join(DEMO, file), JSON.stringify(cf, null, 2) + '\n');
    index.push({
      id: cf.id,
      file,
      legalName: cf.application.legalName,
      brand: cf.application.brand ?? null,
      domain: dom,
      decision: cf.decision,
      trustScore: cf.trustScore,
      createdAt: cf.createdAt ?? r.createdAt.toISOString(),
    });
  }
  writeFileSync(path.join(DEMO, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  console.log(`exported ${index.length} case(s) to demo/`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(String((e as Error).message ?? e).slice(0, 300));
  process.exit(1);
});
