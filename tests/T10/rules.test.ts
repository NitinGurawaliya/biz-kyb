import { describe, expect, it } from 'vitest';
import type { Severity, Signal, Status } from '@/lib/types';
import { decide } from '@/lib/rules';

const sig = (id: string, status: Status, severity: Severity = 'M', observed?: unknown): Signal => ({
  id, group: id[0] as Signal['group'], status, severity, reason: `${id} reason`, observed,
  evidence: [{ source: 't', quote: 'q' }],
});
const pass = (...ids: string[]) => ids.map((i) => sig(i, 'PASS'));
const base = pass('E1', 'A3', 'B1', 'C1');

describe('decide', () => {
  it('all pass approves with score 100', () => {
    const r = decide(base);
    expect(r.decision).toBe('APPROVE');
    expect(r.trustScore).toBe(100);
  });
  for (const id of ['E2', 'E3', 'A1', 'A6', 'B1', 'B2', 'R1', 'S1', 'S2', 'N1', 'N2', 'N3']) {
    it(`H FAIL ${id} rejects`, () => {
      const r = decide([...base.filter((s) => s.id !== id), sig(id, 'FAIL', 'H')]);
      expect(r.decision).toBe('REJECT');
      expect(r.reasons[0]).toBe(id);
      expect(r.humanChecklist.length).toBeGreaterThan(0);
    });
  }
  it('two M FAILs reject', () => expect(decide([...base, sig('C1', 'FAIL'), sig('B5', 'FAIL')]).decision).toBe('REJECT'));
  it('one M FAIL refers', () => expect(decide([...base, sig('B5', 'FAIL')]).decision).toBe('REFER'));
  it('two WARNs refer', () => expect(decide([...base, sig('B3', 'WARN'), sig('B4', 'WARN')]).decision).toBe('REFER'));
  it('one WARN approves', () => expect(decide([...base, sig('B3', 'WARN')]).decision).toBe('APPROVE'));
  for (const id of ['E1', 'A3', 'B1']) {
    it(`UNKNOWN core ${id} refers`, () => {
      const r = decide([...base.filter((s) => s.id !== id), sig(id, 'UNKNOWN')]);
      expect(r.decision).toBe('REFER');
      expect(r.humanChecklist.join('\n')).toContain(id);
    });
  }
  it('UNKNOWN non-core approves', () => expect(decide([...base, sig('R2', 'UNKNOWN', 'L')]).decision).toBe('APPROVE'));
  it('B6 high tier refers', () => expect(decide([...base, sig('B6', 'WARN', 'M', { riskTier: 'high' })]).decision).toBe('REFER'));
  it('B6 FAIL refers (not reject)', () => expect(decide([...base, sig('B6', 'FAIL', 'M')]).decision).toBe('REFER'));
  it('B6 medium WARN approves', () => expect(decide([...base, sig('B6', 'WARN', 'M', { riskTier: 'medium' })]).decision).toBe('APPROVE'));
  it('S1 WARN refers', () => {
    const r = decide([...base, sig('S1', 'WARN', 'H')]);
    expect(r.decision).toBe('REFER');
    expect(r.humanChecklist.join('\n')).toContain('sanctions');
  });
  it('score math', () => {
    const r = decide([...base, sig('B2', 'FAIL', 'H'), sig('C1', 'FAIL'), sig('B3', 'WARN'), sig('B4', 'WARN')]);
    expect(r.trustScore).toBe(100 - 25 - 15 - 10);
  });
  it('score floors at 0', () => {
    expect(decide(['E2', 'E3', 'A1', 'B2', 'R1'].map((i) => sig(i, 'FAIL', 'H'))).trustScore).toBe(0);
  });
  it('is deterministic', () => {
    const s = [...base, sig('B5', 'FAIL'), sig('B3', 'WARN')];
    expect(decide(s)).toEqual(decide(s));
  });
  it('REFER and REJECT checklists non-empty', () => {
    expect(decide([...base, sig('B5', 'FAIL')]).humanChecklist.length).toBeGreaterThan(0);
  });
});
