// TrustGate MCP server (owner: T18). stdio transport: stdout is protocol-only.
// Run: npx tsx mcp/server.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { buildApplication, toToolResult, type VerifyBusinessInput } from './result';

// App modules may log; stdout must carry only protocol messages.
const toStderr = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');
console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;

const inputShape = {
  website: z.string().describe('Applicant website URL or domain'),
  legal_name: z.string().describe('Registered legal name of the business'),
  brand: z.string().optional(),
  contact_email: z.string().optional(),
  declared_category: z.string().optional(),
  claimed_employees: z.number().optional(),
  claimed_founded_year: z.number().optional(),
  claimed_monthly_volume_inr: z.number().optional(),
  hq_country: z.string().optional(),
  founders: z.array(z.string()).optional(),
};

async function main() {
  const { config } = await import('dotenv');
  config({ path: '.env.local', quiet: true });

  const server = new McpServer({ name: 'trustgate', version: '1.0.0' });
  server.registerTool(
    'verify_business',
    {
      description:
        'Can I trust this business? Investigates a business applying to onboard (company data, website, news, sanctions, linked applications) and returns APPROVE / REFER / REJECT with evidence.',
      inputSchema: inputShape,
    },
    async (input) => {
      try {
        const { runPipeline } = await import('../lib/pipeline');
        const app = buildApplication(input as VerifyBusinessInput);
        const cf = await runPipeline(app, { persist: Boolean(process.env.DATABASE_URL) && process.env.USE_FIXTURES !== '1', agent: true });
        return toToolResult(cf, process.env.TRUSTGATE_BASE_URL ?? 'http://localhost:3000');
      } catch (err) {
        toStderr('verify_business failed:', (err as Error)?.message ?? String(err));
        return { isError: true, content: [{ type: 'text' as const, text: `Verification failed: ${(err as Error)?.message ?? 'unknown error'}` }] };
      }
    },
  );

  await server.connect(new StdioServerTransport());
  toStderr('trustgate MCP server ready');
}

main().catch((err) => {
  toStderr('trustgate MCP server crashed:', (err as Error)?.message ?? String(err));
  process.exit(1);
});
