import { describe, it, expect, vi } from 'vitest';
import { orderCases, placeholderReason, summarise, runCases, type TestCase, type CaseResult } from '@/testset/runner';
import { runPipeline } from '@/lib/pipeline';

vi.mock('@/lib/pipeline', () => ({ runPipeline: vi.fn() }));

const mk = (id: number, type: string, expected: string, extra: Partial<TestCase> = {}): TestCase => ({
  id, type, legal_name: `Co ${id}`, brand: `B${id}`, website: `https://c${id}.com`, expected, ...extra,
});
const deps = { runPipeline: runPipeline as never, applicationFromCase: (c: Record<string, unknown>) => c };

describe('T19 runner', () => {
  it('runs case 10 before 15 even if input is shuffled', () => {
    const ids = orderCases([mk(15, 'x', 'REJECT'), mk(3, 'x', 'REJECT'), mk(10, 'x', 'REJECT')]).map((c) => c.id);
    expect(ids.indexOf(10)).toBeLessThan(ids.indexOf(15));
  });

  it('skips placeholders with a reason', () => {
    expect(placeholderReason(mk(9, 'Thin', 'REFER', { legal_name: '(your name)' }))).toBe('not filled in');
    expect(placeholderReason(mk(9, 'Thin', 'REFER', { website: '(url)' }))).toBe('not filled in');
    expect(placeholderReason(mk(1, 'Genuine', 'APPROVE'))).toBeNull();
  });

  it('summary averages over ran cases only', () => {
    const r: CaseResult[] = [
      { id: 1, type: 'Genuine', brand: 'a', expected: 'APPROVE', actual: 'REJECT', correct: false, seconds: 10, credits: 20 },
      { id: 2, type: 'Genuine', brand: 'b', expected: 'APPROVE', actual: 'APPROVE', correct: true, seconds: 20, credits: 10 },
      { id: 9, type: 'Thin', brand: 'c', expected: 'REFER', actual: null, correct: false, skipped: true, skipReason: 'not filled in' },
    ];
    expect(summarise(r)).toEqual({ total: 3, ran: 2, skipped: 1, correct: 1, genuineWronglyRejected: 1, avgSeconds: 15, avgCredits: 15 });
  });

  it('runCases writes result shape, survives errors', async () => {
    vi.mocked(runPipeline).mockImplementation((async (app: { legalName?: string; legal_name?: string }) => {
      if (app.legal_name === 'Co 2') throw new Error('boom');
      return { id: 'case_x', decision: 'APPROVE', trustScore: 90, creditsUsed: 5, creditsByProvider: { crustdata: 5 }, signals: [{ id: 'A1', status: 'PASS' }, { id: 'C1', status: 'WARN' }] };
    }) as never);
    const order: number[] = [];
    const run = await runCases([mk(15, 'Fraud ring', 'REJECT'), mk(2, 'Genuine', 'APPROVE'), mk(1, 'Genuine', 'APPROVE'), mk(10, 'Cat', 'REJECT'), mk(9, 'Thin', 'REFER', { legal_name: '(x)' })], deps, {
      agent: false, persist: false, mode: 'fixtures', onResult: (r) => order.push(r.id),
    });
    expect(order).toEqual([1, 2, 9, 10, 15]);
    expect(run.mode).toBe('fixtures');
    expect(run.results.find((r) => r.id === 2)?.error).toBe('boom');
    const r1 = run.results.find((r) => r.id === 1)!;
    expect(r1).toMatchObject({ actual: 'APPROVE', correct: true, trustScore: 90, credits: 5, caseId: 'case_x', topReasons: [{ id: 'C1', status: 'WARN' }] });
    expect(run.summary.skipped).toBe(1);
    expect(run.summary.ran).toBe(4);
    expect(vi.mocked(runPipeline)).toHaveBeenCalledWith(expect.anything(), { persist: false, agent: false });
  });
});
