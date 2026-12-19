import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { buildApplication, topReasons, toToolResult } from '@/mcp/result';
import type { CaseFile, Signal } from '@/lib/types';

const sig = (id: string, status: Signal['status'], severity: Signal['severity'], n = 1): Signal => ({
  id, group: 'E', status, severity, reason: `r-${id}`,
  evidence: Array.from({ length: n }, (_, i) => ({ source: 's', url: `https://x/${id}/${i}` })),
});

describe('QA T18 mapping', () => {
  it('full ordering FAIL H < FAIL M < WARN < UNKNOWN, PASS excluded, max 3', () => {
    const all = [sig('P', 'PASS', 'H'), sig('U', 'UNKNOWN', 'H'), sig('W', 'WARN', 'H'), sig('FM', 'FAIL', 'M'), sig('FH', 'FAIL', 'H')];
    expect(topReasons(all).map((r) => r.id)).toEqual(['FH', 'FM', 'W']);
    expect(topReasons([sig('U', 'UNKNOWN', 'H'), sig('P', 'PASS', 'H'), sig('W', 'WARN', 'L')]).map((r) => r.id)).toEqual(['W', 'U']);
    expect(topReasons([sig('P', 'PASS', 'H')])).toEqual([]);
  });
  it('defaults for email and category, blank strings too', () => {
    const a = buildApplication({ website: 'shop.example.in/path', legal_name: 'X' });
    expect(a.contactEmail).toBe('test-onboarding@shop.example.in');
    expect(a.declaredCategory).toBe('Unknown');
    expect(a.website).toBe('https://shop.example.in');
    const b = buildApplication({ website: 'a.com', legal_name: 'X', contact_email: '  ', declared_category: '' });
    expect(b.contactEmail).toBe('test-onboarding@a.com');
    expect(b.declaredCategory).toBe('Unknown');
  });
  it('result has caseUrl, evidence <=2, no PASS', () => {
    const cf = { id: 'z9', decision: 'REJECT', trustScore: 10, summary: 's', humanChecklist: [], signals: [sig('A', 'FAIL', 'H', 4), sig('B', 'PASS', 'L')] } as unknown as CaseFile;
    const sc = toToolResult(cf, 'http://h').structuredContent as { caseUrl: string; topReasons: { id: string; evidence: unknown[] }[] };
    expect(sc.caseUrl).toBe('http://h/cases/z9');
    expect(sc.topReasons.map((r) => r.id)).toEqual(['A']);
    expect(sc.topReasons[0].evidence).toHaveLength(2);
  });
});

function rpc(msgs: object[], waitFor: number[], ms: number): Promise<{ lines: string[]; stderr: string }> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const p = spawn(isWin ? 'npx.cmd' : 'npx', ['tsx', 'mcp/server.ts'], {
      cwd: process.cwd(), shell: isWin, env: { ...process.env, USE_FIXTURES: '1' },
    });
    let buf = ''; let err = ''; const lines: string[] = [];
    const seen = new Set<number>();
    const done = () => { clearTimeout(t); p.kill(); setTimeout(() => resolve({ lines, stderr: err }), 200); };
    const t = setTimeout(() => { p.kill(); reject(new Error('timeout; lines=' + lines.join('|'))); }, ms);
    p.stderr.on('data', (d) => { err += d; });
    p.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
        if (!l.trim()) continue;
        lines.push(l);
        try { const j = JSON.parse(l); if (typeof j.id === 'number') seen.add(j.id); } catch { /* checked by test */ }
        if (waitFor.every((x) => seen.has(x))) done();
      }
    });
    const send = (m: object) => p.stdin.write(JSON.stringify(m) + '\n');
    send(msgs[0]);
    setTimeout(() => { send(msgs[1]); send(msgs[2]); if (msgs[3]) send(msgs[3]); }, 4000);
  });
}

describe('QA T18 stdio', () => {
  it('stdout is pure JSON-RPC; invalid input does not crash', async () => {
    const { lines } = await rpc([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'qa', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'verify_business', arguments: { legal_name: 'NoSite' } } },
    ], [1, 2, 3], 55_000);
    const parsed = lines.map((l) => JSON.parse(l));
    for (const j of parsed) expect(j.jsonrpc).toBe('2.0');
    const list = parsed.find((j) => j.id === 2);
    expect(list.result.tools.map((t: { name: string }) => t.name)).toContain('verify_business');
    const bad = parsed.find((j) => j.id === 3);
    expect(bad.error !== undefined || bad.result?.isError === true).toBe(true);
  }, 60_000);
});
