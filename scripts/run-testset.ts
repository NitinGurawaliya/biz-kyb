// Test-set runner (owner: T19). npx tsx scripts/run-testset.ts [--fixtures] [--only 1,2,10,15] [--no-agent] [--minimal] [--no-persist]
// --minimal: send only what a real onboarding form collects (legal name, brand, website, email, phone, category,
// country); employees, founding year, volume, city and founders are dropped and must come from the website.
import { config } from 'dotenv';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

config({ path: '.env.local' });

const args = process.argv.slice(2);
const fixtures = args.includes('--fixtures');
if (fixtures) process.env.USE_FIXTURES = '1';
const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? (args[onlyIdx + 1] ?? '').split(',').map(Number).filter(Boolean) : [];
const CREDITS_PER_UNCACHED_CASE = 15;
const pad = (s: unknown, n: number) => String(s ?? '').slice(0, n).padEnd(n);

async function main() {
  const { runPipeline } = await import('../lib/pipeline');
  const { applicationFromCase: fromCase } = await import('../lib/normalize');
  const minimal = args.includes('--minimal');
  const applicationFromCase: typeof fromCase = (c) => {
    const a = fromCase(c);
    return minimal
      ? { ...a, founders: [], claimedEmployees: undefined, claimedFoundedYear: undefined, claimedMonthlyVolumeInr: undefined, hqCity: undefined }
      : a;
  };
  const { hasDatabase } = await import('../lib/db');
  const { runCases, orderCases, placeholderReason } = await import('../testset/runner');

  const cases = JSON.parse(readFileSync(path.join(process.cwd(), 'testset', 'cases.json'), 'utf8'));
  const planned = orderCases<{ id: number; brand: string; legal_name: string; website: string; type: string; expected: string }>(cases).filter((c) => !only.length || only.includes(c.id));
  const runnable = planned.filter((c) => !placeholderReason(c));
  const mode = fixtures ? 'fixtures' : 'live';
  console.log(`Mode: ${mode}${minimal ? ' (minimal input)' : ''}. Planned order: ${planned.map((c) => c.id + (placeholderReason(c) ? '(skip)' : '')).join(', ')}`);
  if (!fixtures) console.log(`Estimated credits: up to ~${runnable.length * CREDITS_PER_UNCACHED_CASE} (about ${CREDITS_PER_UNCACHED_CASE} per uncached case)`);

  const run = await runCases(cases, { runPipeline, applicationFromCase } as never, {
    only,
    agent: !args.includes('--no-agent'),
    persist: hasDatabase() && !minimal && !args.includes('--no-persist'),
    mode,
    onResult: (r) =>
      console.log(
        `${pad(r.id, 3)}${pad(r.type, 18)}${pad(r.brand, 22)}${pad(r.expected, 8)}${pad(r.actual ?? (r.skipped ? 'SKIP' : 'ERROR'), 8)}${r.skipped ? '-' : r.correct ? 'ok' : 'XX'}  ${pad(r.trustScore ?? '', 4)}${pad(r.seconds?.toFixed(1) ?? '', 7)}${pad(r.credits ?? '', 5)}${r.skipReason ?? r.error ?? ''}`,
      ),
  });

  const dir = path.join(process.cwd(), 'testset', 'runs');
  mkdirSync(dir, { recursive: true });
  const json = JSON.stringify(run, null, 2);
  writeFileSync(path.join(dir, run.startedAt.replace(/[:.]/g, '-') + '.json'), json);
  writeFileSync(path.join(dir, minimal ? 'latest-minimal.json' : 'latest.json'), json);
  const s = run.summary;
  console.log(`\n${s.ran} ran, ${s.skipped} skipped, ${s.correct} correct, ${s.genuineWronglyRejected} genuine wrongly rejected, avg ${s.avgSeconds.toFixed(1)}s, ${s.avgCredits.toFixed(1)} credits`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100));
