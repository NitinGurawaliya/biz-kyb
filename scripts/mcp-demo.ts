// MCP demo client (owner: T18). npx tsx scripts/mcp-demo.ts [--live]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export async function runDemo(live = false, log: (s: string) => void = console.log) {
  const cases = JSON.parse(readFileSync(path.join(process.cwd(), 'testset', 'cases.json'), 'utf8')) as Record<string, unknown>[];
  const c = cases.find((x) => x.id === 1)!;
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  if (!live) env.USE_FIXTURES = '1';

  const transport = new StdioClientTransport({
    command: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    args: ['tsx', 'mcp/server.ts'],
    env,
    stderr: 'ignore',
  });
  const client = new Client({ name: 'trustgate-demo', version: '1.0.0' });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    log(`Tools: ${tools.map((t) => t.name).join(', ')}`);
    const res = await client.callTool(
      {
        name: 'verify_business',
        arguments: {
          website: c.website,
          legal_name: c.legal_name,
          brand: c.brand,
          contact_email: c.contact_email,
          declared_category: c.declared_category,
          claimed_employees: c.claimed_employees,
          claimed_founded_year: c.claimed_founded_year,
          hq_country: c.hq_country,
          founders: (c.founders as { name: string }[]).map((f) => f.name),
        },
      },
      undefined,
      { timeout: 300_000 },
    );
    const p = res.structuredContent as
      | { decision: string; trustScore: number; topReasons: { id: string; status: string; reason: string; evidence: { url?: string; quote?: string }[] }[]; caseUrl: string }
      | undefined;
    if (!p) throw new Error(`no structured result: ${JSON.stringify(res.content)}`);
    log(`Decision: ${p.decision}  Score: ${p.trustScore}`);
    for (const r of p.topReasons) {
      log(`  [${r.status}] ${r.id}: ${r.reason}`);
      for (const e of r.evidence) log(`      evidence: ${e.url ?? e.quote ?? ''}`);
    }
    log(`Case: ${p.caseUrl}`);
    return p;
  } finally {
    await client.close().catch(() => undefined);
  }
}

if (process.argv[1] && /mcp-demo\.ts$/.test(process.argv[1])) {
  runDemo(process.argv.includes('--live'))
    .then(() => process.exit(0))
    .catch((e) => {
      console.error('mcp-demo failed:', (e as Error)?.message ?? e);
      process.exit(1);
    });
}
