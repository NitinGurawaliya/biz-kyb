// Runs testset/real-world.json (real companies with public trouble) live and prints what each check found.
// Usage: npx tsx scripts/run-real-world.ts [rw1,rw2]
// Neon is reached through public DNS (same as `npm run dev:ip`) in case the local resolver refuses neon.tech.
import { Resolver } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { config } from 'dotenv';

config({ path: '.env.local', quiet: true });

async function viaIp(raw?: string): Promise<string | undefined> {
  if (!raw) return raw;
  const u = new URL(raw);
  if (!u.hostname.endsWith('.neon.tech')) return raw;
  const r = new Resolver();
  r.setServers(['1.1.1.1', '8.8.8.8']);
  const [ip] = await r.resolve4(u.hostname);
  u.searchParams.set('options', `endpoint=${u.hostname.split('.')[0].replace(/-pooler$/, '')}`);
  u.hostname = ip;
  return u.toString();
}

async function main() {
  process.env.DATABASE_URL = await viaIp(process.env.DATABASE_URL);
  process.env.DIRECT_URL = await viaIp(process.env.DIRECT_URL);
  const { runPipeline } = await import('../lib/pipeline');
  const { applicationFromCase } = await import('../lib/normalize');
  const only = process.argv.slice(2).find((a) => !a.startsWith('--'))?.split(',');
  const cases = (JSON.parse(readFileSync('testset/real-world.json', 'utf8')) as Record<string, unknown>[]).filter((c) => !only || only.includes(String(c.id)));

  for (const c of cases) {
    const app = applicationFromCase(c);
    const t0 = Date.now();
    const cf = await runPipeline(app, { persist: !process.argv.includes('--no-persist'), agent: true });
    const ok = cf.decision !== c.expected_not;
    console.log(`\n=== ${c.brand} (${c.type}) → ${cf.decision} ${cf.trustScore}  ${ok ? 'CAUGHT' : 'MISSED'}  ${((Date.now() - t0) / 1000).toFixed(1)} s, ${cf.creditsUsed} cr, case ${cf.id}`);
    for (const s of cf.signals.filter((x) => x.status !== 'PASS')) {
      console.log(`  ${s.id} ${s.status}/${s.severity} ${s.label ?? ''}: ${s.reason}`);
      if (s.status === 'FAIL' || s.status === 'WARN') for (const e of s.evidence.slice(0, 2)) console.log(`      · ${(e.quote ?? e.url ?? e.source).slice(0, 150)}`);
    }
    for (const st of cf.investigation ?? []) console.log(`  agent: ${st.tool} ${JSON.stringify(st.input).slice(0, 90)} → ${st.found.slice(0, 110)}${st.resolvedFlag ? ` [resolved ${st.resolvedFlag}]` : ''}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
