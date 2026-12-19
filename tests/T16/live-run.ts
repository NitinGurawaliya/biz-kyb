// Live run: npx tsx tests/T16/live-run.ts  (spends a few credits: <= 3 tool calls)
import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
process.env.USE_FIXTURES = '0';

async function main() {
  const { investigate } = await import('../../lib/agent/investigate');
  const { creditMeter } = await import('../../lib/cache');
  const app = {
    legalName: 'Minimalist (Be Minimalist Pvt Ltd)', brand: 'Minimalist', website: 'https://beminimalist.co',
    contactEmail: 'support@beminimalist.co', declaredCategory: 'skincare',
    founders: [{ name: 'Mohit Yadav' }, { name: 'Rahul Yadav' }],
    domain: 'beminimalist.co', emailDomain: 'beminimalist.co', isFreeEmail: false,
  };
  const mk = (id: string, status: 'WARN' | 'UNKNOWN', reason: string) => ({
    id, group: id.startsWith('C') ? 'C' : 'E', status, severity: 'M', label: id, reason,
    evidence: [{ source: 'test', quote: reason }],
  });
  const t0 = Date.now();
  const signals = [
    mk('C5', 'WARN', 'Founder check: not found: Mohit Yadav, Rahul Yadav'),
    mk('E1', 'UNKNOWN', 'No company found by domain or name (thin footprint)'),
  ];
  const r = await investigate(app as never, {}, signals as never, (e) => {
    if (e.type === 'agent_step') console.log(`+${Date.now() - t0}ms [step ${e.step.index}] ${e.step.tool} ${JSON.stringify(e.step.input)} -> ${e.step.found}`);
  }, 'live');
  console.log(`done in ${Date.now() - t0} ms`);
  console.log(JSON.stringify(r, null, 2));
  console.log('credits', JSON.stringify(creditMeter()));
}
main().catch((e) => { console.error('live run failed:', e instanceof Error ? e.message : e); process.exit(1); });
