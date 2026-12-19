// Smoke runner (owner: T11). npm run smoke -- <domain-or-case-number> [--fixtures] [--no-persist] [--refresh]
import { config } from 'dotenv';
import { readFileSync } from 'node:fs';
import path from 'node:path';

config({ path: '.env.local' });

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const target = args.find((a) => !a.startsWith('--'));
if (flags.has('--fixtures')) process.env.USE_FIXTURES = '1';

const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const domainOf = (u: string) => u.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].toLowerCase();

async function main() {
  if (!target) {
    console.log('usage: npm run smoke -- <domain-or-case-number> [--fixtures] [--no-persist] [--refresh]');
    return;
  }
  const { runPipeline } = await import('../lib/pipeline');
  const { applicationFromCase } = await import('../lib/normalize');

  const cases = JSON.parse(readFileSync(path.join(process.cwd(), 'testset', 'cases.json'), 'utf8')) as Record<string, unknown>[];
  const want = target.toLowerCase();
  const found = cases.find((c) => String(c.id) === want || domainOf(String(c.website)) === domainOf(want));
  const app = found
    ? applicationFromCase(found)
    : {
        legalName: domainOf(want),
        website: `https://${domainOf(want)}`,
        contactEmail: `onboarding@${domainOf(want)}`,
        declaredCategory: 'General merchandise',
        founders: [],
      };
  console.log(`Smoke: ${app.legalName} (${app.website})${found ? ` [testset #${found.id}]` : ''}`);

  const t0 = Date.now();
  const cf = await runPipeline(app, {
    refresh: flags.has('--refresh'),
    persist: flags.has('--no-persist') ? false : undefined,
    emit: (e) => {
      const t = ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
      if (e.type === 'stage_started') console.log(`[${t}s] stage ${e.stage}`);
      else if (e.type === 'signal') console.log(`[${t}s]   ${e.signal.id} ${e.signal.status} ${trunc(e.signal.reason, 90)}`);
      else if (e.type === 'agent_step') console.log(`[${t}s]   agent ${e.step.tool}: ${trunc(e.step.found, 80)}`);
      else if (e.type === 'decision') console.log(`[${t}s] decision ${e.decision} (${e.trustScore})`);
      else if (e.type === 'error') console.log(`[${t}s] ERROR ${e.message}`);
    },
  });

  console.log('\n===== SUMMARY =====');
  console.log(`Decision: ${cf.decision}   Trust score: ${cf.trustScore}   Case: ${cf.id}`);
  for (const s of cf.signals) console.log(`  ${s.id.padEnd(3)} ${s.status.padEnd(7)} ${trunc(s.reason, 100)}`);
  console.log('Human checklist:');
  if (!cf.humanChecklist.length) console.log('  (none)');
  for (const l of cf.humanChecklist) console.log(`  - ${l}`);
  console.log(`Summary: ${trunc(cf.summary, 400)}`);
  console.log(`Credits: ${cf.creditsUsed} ${JSON.stringify(cf.creditsByProvider ?? {})}`);
  console.log(`Timings (ms): ${JSON.stringify(cf.timingsMs)}`);
  console.log(`Total: ${(cf.timingsMs.total / 1000).toFixed(1)}s`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('smoke crashed:', (err as Error)?.stack ?? err);
    process.exit(1);
  });
