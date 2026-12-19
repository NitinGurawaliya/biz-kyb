// Runs any command with Neon reachable even when the local DNS resolver refuses neon.tech hostnames.
// Resolves the Neon host through public DNS (1.1.1.1 / 8.8.8.8) and passes DATABASE_URL / DIRECT_URL
// pointing at that IP with Neon's `options=endpoint=<id>` routing hint. Connection strings are never printed.
// Usage: node scripts/with-neon-ip.mjs <command> [args...]   e.g. node scripts/with-neon-ip.mjs npx tsx scripts/run-testset.ts
import { Resolver } from 'node:dns/promises';
import { spawn } from 'node:child_process';
import { config } from 'dotenv';

config({ path: '.env.local', quiet: true });

const resolver = new Resolver();
resolver.setServers(['1.1.1.1', '8.8.8.8']);

async function viaIp(raw) {
  if (!raw) return raw;
  const u = new URL(raw);
  if (!u.hostname.endsWith('.neon.tech')) return raw;
  const [ip] = await resolver.resolve4(u.hostname);
  const endpoint = u.hostname.split('.')[0].replace(/-pooler$/, '');
  u.hostname = ip;
  u.searchParams.set('options', `endpoint=${endpoint}`);
  return u.toString();
}

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error('usage: node scripts/with-neon-ip.mjs <command> [args...]');
  process.exit(2);
}
const env = { ...process.env, DATABASE_URL: await viaIp(process.env.DATABASE_URL), DIRECT_URL: await viaIp(process.env.DIRECT_URL) };
console.error('[with-neon-ip] Neon reached through public DNS');
const child = spawn(cmd, args, { env, stdio: 'inherit', shell: process.platform === 'win32' });
child.on('exit', (code) => process.exit(code ?? 0));
