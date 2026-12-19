import { describe, it, expect } from 'vitest';
import { buildApplication, topReasons, toToolResult } from '@/mcp/result';
import { runDemo } from '@/scripts/mcp-demo';
import type { CaseFile, Signal } from '@/lib/types';

const sig = (id: string, status: Signal['status'], severity: Signal['severity'], n = 1): Signal => ({
  id, group: 'E', status, severity, reason: `r-${id}`,
  evidence: Array.from({ length: n }, (_, i) => ({ source: 's', url: `https://x/${id}/${i}` })),
});

describe('mapping', () => {
  it('defaults', () => {
    const a = buildApplication({ website: 'https://www.Foo.com/x', legal_name: 'Foo' });
    expect(a.contactEmail).toBe('test-onboarding@foo.com');
    expect(a.declaredCategory).toBe('Unknown');
    expect(a.founders).toEqual([]);
  });
  it('top 3 ordering skips PASS, FAIL H first', () => {
    const t = topReasons([sig('A', 'PASS', 'H'), sig('B', 'WARN', 'H'), sig('C', 'FAIL', 'L'), sig('D', 'FAIL', 'H'), sig('E', 'UNKNOWN', 'H')]);
    expect(t.map((r) => r.id)).toEqual(['D', 'C', 'B']);
  });
  it('trims evidence to 2', () => {
    const cf = { id: 'c1', decision: 'REFER', trustScore: 50, summary: 's', humanChecklist: ['x'], signals: [sig('A', 'FAIL', 'H', 5)] } as unknown as CaseFile;
    const r = toToolResult(cf, 'http://h/');
    const sc = r.structuredContent as { topReasons: { evidence: unknown[] }[]; caseUrl: string };
    expect(sc.topReasons[0].evidence).toHaveLength(2);
    expect(sc.caseUrl).toBe('http://h/cases/c1');
    expect(r.content[0].text).toContain('REFER');
  });
});

describe('integration (stdio, fixtures)', () => {
  it('calls verify_business', async () => {
    const lines: string[] = [];
    const p = await runDemo(false, (s) => lines.push(s));
    expect(['APPROVE', 'REFER', 'REJECT']).toContain(p.decision);
    expect(lines.join('\n')).toContain('Tools: verify_business');
  }, 90_000);
});
