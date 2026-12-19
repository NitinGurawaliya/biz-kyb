import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { orderCases, placeholderReason, summarise, runCases, type TestCase, type CaseResult } from '@/testset/runner';

vi.mock('@/lib/pipeline', () => ({ runPipeline: vi.fn() }));

const mk = (id: number, type: string, expected: string, extra: Partial<TestCase> = {}): TestCase => ({
  id, type, legal_name: `Co ${id}`, brand: `B${id}`, website: `https://c${id}.com`, expected, ...extra,
});
const cf = (decision: string, credits = 0) => ({ id: 'c', decision, trustScore: 50, creditsUsed: credits, creditsByProvider: {}, signals: [] });

describe('T19 QA', () => {
  it('orders 10 before 15 for any input order', () => {
    for (const ids of [[15, 10], [10, 15], [20, 15, 3, 10, 1]]) {
      const o = orderCases(ids.map((i) => mk(i, 'x', 'REJECT'))).map((c) => c.id);
      expect(o.indexOf(10)).toBeLessThan(o.indexOf(15));
    }
  });

  it('--only order does not matter (runCases)', async () => {
    const seen: number[] = [];
    const deps = { runPipeline: (async () => cf('REJECT')) as never, applicationFromCase: (c: Record<string, unknown>) => c };
    await runCases([mk(15, 'F', 'REJECT'), mk(10, 'C', 'REJECT'), mk(1, 'G', 'APPROVE')], deps, {
      only: [15, 10], agent: false, persist: false, mode: 'fixtures', onResult: (r) => seen.push(r.id),
    });
    expect(seen).toEqual([10, 15]);
  });

  it('skips placeholder cases with reason and never calls pipeline for them', async () => {
    const rp = vi.fn(async () => cf('APPROVE'));
    const run = await runCases(
      [mk(9, 'Thin', 'REFER', { legal_name: '(your side project)' }), mk(11, 'Thin', 'REFER', { website: '  (url)' })],
      { runPipeline: rp as never, applicationFromCase: (c) => c }, { agent: false, persist: false, mode: 'fixtures' },
    );
    expect(rp).not.toHaveBeenCalled();
    expect(run.results.every((r) => r.skipped && r.skipReason && r.actual === null)).toBe(true);
    expect(placeholderReason(mk(1, 'G', 'APPROVE'))).toBeNull();
  });

  it('a throwing case does not stop the run', async () => {
    const rp = vi.fn(async (a: { legal_name: string }) => {
      if (a.legal_name === 'Co 2') throw new Error('kaboom');
      return cf('APPROVE');
    });
    const run = await runCases([mk(1, 'G', 'APPROVE'), mk(2, 'G', 'APPROVE'), mk(3, 'G', 'APPROVE')],
      { runPipeline: rp as never, applicationFromCase: (c) => c }, { agent: false, persist: false, mode: 'live' });
    expect(run.results).toHaveLength(3);
    const r2 = run.results[1];
    expect(r2.error).toBe('kaboom');
    expect(r2.correct).toBe(false);
    expect(run.results[2].actual).toBe('APPROVE');
    expect(run.summary.ran).toBe(3);
  });

  it('summary math', () => {
    const r: CaseResult[] = [
      { id: 1, type: 'Genuine', brand: 'a', expected: 'APPROVE', actual: 'REJECT', correct: false, seconds: 4, credits: 2 },
      { id: 2, type: 'Genuine', brand: 'b', expected: 'APPROVE', actual: 'REFER', correct: false, seconds: 2, credits: 4 },
      { id: 3, type: 'Fraud', brand: 'c', expected: 'REJECT', actual: 'REJECT', correct: true, seconds: 3, credits: 3 },
      { id: 4, type: 'Genuine', brand: 'd', expected: 'APPROVE', actual: null, correct: false, seconds: 1, credits: 0, error: 'x' },
      { id: 9, type: 'Genuine', brand: 'e', expected: 'APPROVE', actual: 'REJECT', correct: false, skipped: true, seconds: 999, credits: 999 },
    ];
    const s = summarise(r);
    expect(s.total).toBe(5);
    expect(s.ran).toBe(4);
    expect(s.skipped).toBe(1);
    expect(s.correct).toBe(1);
    expect(s.genuineWronglyRejected).toBe(1); // Fraud REJECT excluded, skipped excluded
    expect(s.avgSeconds).toBe(2.5);
    expect(s.avgCredits).toBe(2.25);
    expect(summarise([])).toMatchObject({ avgSeconds: 0, avgCredits: 0 });
  });

  it('RunFile shape is JSON-serialisable and complete (written to temp dir)', async () => {
    const run = await runCases([mk(1, 'G', 'APPROVE')], { runPipeline: (async () => cf('APPROVE')) as never, applicationFromCase: (c) => c },
      { agent: false, persist: false, mode: 'fixtures' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't19-'));
    const f = path.join(dir, 'latest.json');
    fs.writeFileSync(f, JSON.stringify(run));
    const back = JSON.parse(fs.readFileSync(f, 'utf8'));
    expect(Object.keys(back).sort()).toEqual(['finishedAt', 'mode', 'results', 'startedAt', 'summary']);
    expect(Number.isNaN(Date.parse(back.startedAt))).toBe(false);
    expect(Date.parse(back.finishedAt)).toBeGreaterThanOrEqual(Date.parse(back.startedAt));
    expect(Object.keys(back.summary).sort()).toEqual(['avgCredits', 'avgSeconds', 'correct', 'genuineWronglyRejected', 'ran', 'skipped', 'total']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('page headline template matches required format', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'app', 'accuracy', 'page.tsx'), 'utf8').replace(/\s+/g, ' ');
    expect(src).toContain('{s.ran} test cases: {s.correct} correct, {s.genuineWronglyRejected} genuine businesses wrongly rejected, average {s.avgSeconds.toFixed(1)} seconds and {s.avgCredits.toFixed(1)} credits per check');
  });
});
