// Test-set runner logic (owner: T19). Pure functions + runCases; the CLI lives in scripts/run-testset.ts.
import type { CaseFile } from '../lib/types';

export interface TestCase {
  id: number;
  type: string;
  legal_name: string;
  brand?: string;
  website: string;
  expected: string;
  [k: string]: unknown;
}

export interface CaseResult {
  id: number;
  type: string;
  brand: string;
  expected: string;
  actual: string | null;
  correct: boolean;
  skipped?: boolean;
  skipReason?: string;
  trustScore?: number;
  seconds?: number;
  credits?: number;
  creditsByProvider?: Record<string, number>;
  topReasons?: { id: string; status: string }[];
  caseId?: string;
  error?: string;
}

export interface RunSummary {
  total: number;
  ran: number;
  skipped: number;
  correct: number;
  genuineWronglyRejected: number;
  avgSeconds: number;
  avgCredits: number;
}

export interface RunFile {
  startedAt: string;
  finishedAt: string;
  mode: 'live' | 'fixtures';
  results: CaseResult[];
  summary: RunSummary;
}

/** Order by id, but make sure case 10 runs before case 15 (the fraud ring reuses case 10's phone). */
export function orderCases<T extends { id: number }>(cases: T[]): T[] {
  const out = [...cases].sort((a, b) => a.id - b.id);
  const i10 = out.findIndex((c) => c.id === 10);
  const i15 = out.findIndex((c) => c.id === 15);
  if (i10 > i15 && i15 >= 0) {
    const [c10] = out.splice(i10, 1);
    out.splice(i15, 0, c10);
  }
  return out;
}

/** Returns a skip reason when the case still holds a placeholder value like "(your side-project URL)". */
export function placeholderReason(c: TestCase): string | null {
  for (const k of ['legal_name', 'website'] as const) {
    const v = c[k];
    if (typeof v === 'string' && v.trim().startsWith('(')) return 'not filled in';
  }
  return null;
}

export function summarise(results: CaseResult[]): RunSummary {
  const ran = results.filter((r) => !r.skipped);
  const sum = (f: (r: CaseResult) => number) => ran.reduce((s, r) => s + f(r), 0);
  return {
    total: results.length,
    ran: ran.length,
    skipped: results.length - ran.length,
    correct: ran.filter((r) => r.correct).length,
    genuineWronglyRejected: ran.filter((r) => r.type === 'Genuine' && r.actual === 'REJECT').length,
    avgSeconds: ran.length ? sum((r) => r.seconds ?? 0) / ran.length : 0,
    avgCredits: ran.length ? sum((r) => r.credits ?? 0) / ran.length : 0,
  };
}

export interface RunnerDeps {
  runPipeline: (app: never, opts: { persist?: boolean; agent?: boolean }) => Promise<CaseFile>;
  applicationFromCase: (c: Record<string, unknown>) => unknown;
}

export async function runCases(
  cases: TestCase[],
  deps: RunnerDeps,
  opts: { only?: number[]; agent: boolean; persist: boolean; mode: 'live' | 'fixtures'; onResult?: (r: CaseResult) => void },
): Promise<RunFile> {
  const startedAt = new Date().toISOString();
  const selected = orderCases(cases).filter((c) => !opts.only?.length || opts.only.includes(c.id));
  const results: CaseResult[] = [];
  for (const c of selected) {
    const base = { id: c.id, type: c.type, brand: String(c.brand || c.legal_name), expected: c.expected };
    let r: CaseResult;
    const skip = placeholderReason(c);
    if (skip) {
      r = { ...base, actual: null, correct: false, skipped: true, skipReason: skip };
    } else {
      const t0 = Date.now();
      try {
        const cf = await deps.runPipeline(deps.applicationFromCase(c as Record<string, unknown>) as never, { persist: opts.persist, agent: opts.agent });
        r = {
          ...base,
          actual: cf.decision,
          correct: cf.decision === c.expected,
          trustScore: cf.trustScore,
          seconds: (Date.now() - t0) / 1000,
          credits: cf.creditsUsed ?? 0,
          creditsByProvider: (cf.creditsByProvider ?? {}) as Record<string, number>,
          topReasons: (cf.signals ?? []).filter((s) => s.status !== 'PASS').map((s) => ({ id: s.id, status: s.status })),
          caseId: cf.id,
        };
      } catch (err) {
        r = { ...base, actual: null, correct: false, seconds: (Date.now() - t0) / 1000, credits: 0, error: (err as Error)?.message ?? String(err) };
      }
    }
    results.push(r);
    opts.onResult?.(r);
  }
  return { startedAt, finishedAt: new Date().toISOString(), mode: opts.mode, results, summary: summarise(results) };
}
