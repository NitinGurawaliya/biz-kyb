import { describe, it, expect } from 'vitest';
import type { CaseFile, Signal, StreamEvent } from '@/lib/types';
import { INITIAL_LIVE_STATE, applyStreamEvent, currentStage, type LiveState } from '@/components/case/live-state';
import { ReviewInput } from '@/components/case/review';
import { parseFilter } from '@/app/queue/queue-utils';
import { withPlaceholderEmail, EMPTY_FORM, validate } from '@/app/apply/form-utils';

const sig = (id: string): Signal => ({ id, group: 'E', status: 'PASS', severity: 'M', reason: 'r', evidence: [{ source: 's', quote: 'q' }] });
const at = 1;
const run = (evs: StreamEvent[]): LiveState => evs.reduce(applyStreamEvent, INITIAL_LIVE_STATE);

describe('applyStreamEvent', () => {
  it('appends signals in order and dedupes by id', () => {
    const s = run([
      { type: 'signal', caseId: 'c', signal: sig('E1'), at },
      { type: 'signal', caseId: 'c', signal: sig('E2'), at },
      { type: 'signal', caseId: 'c', signal: { ...sig('E1'), reason: 'new' }, at },
    ]);
    expect(s.signals.map((x) => x.id)).toEqual(['E1', 'E2']);
    expect(s.signals[0].reason).toBe('new');
  });
  it('tracks stages without duplicates and current stage', () => {
    const s = run([
      { type: 'stage_started', caseId: 'c', stage: 'intake', at },
      { type: 'stage_started', caseId: 'c', stage: 'identify', at },
      { type: 'stage_started', caseId: 'c', stage: 'intake', at },
    ]);
    expect(s.stages).toEqual(['intake', 'identify']);
    expect(currentStage(s)).toBe('identify');
  });
  it('sets decision, summary and agent steps (sorted)', () => {
    const step = (index: number) => ({ index, tool: 'none' as const, input: {}, found: 'x', evidence: [], ms: 1 });
    const s = run([
      { type: 'agent_step', caseId: 'c', step: step(2), at },
      { type: 'agent_step', caseId: 'c', step: step(1), at },
      { type: 'decision', caseId: 'c', decision: 'REFER', trustScore: 55, humanChecklist: ['a'], at },
      { type: 'summary', caseId: 'c', summary: 'sum', at },
    ]);
    expect(s.steps.map((x) => x.index)).toEqual([1, 2]);
    expect(s.decision).toBe('REFER');
    expect(s.trustScore).toBe(55);
    expect(s.humanChecklist).toEqual(['a']);
    expect(s.summary).toBe('sum');
  });
  it('done stores the case file even if it arrives before other events', () => {
    const cf = { id: 'c', decision: 'APPROVE', trustScore: 90, summary: 'final', signals: [] } as unknown as CaseFile;
    const s = run([
      { type: 'done', caseId: 'c', caseFile: cf, at },
      { type: 'signal', caseId: 'c', signal: sig('E1'), at },
    ]);
    expect(s.done).toBe(true);
    expect(s.caseFile?.id).toBe('c');
    expect(s.decision).toBe('APPROVE');
    expect(currentStage(s)).toBeUndefined();
  });
  it('error is recorded', () => {
    expect(run([{ type: 'error', caseId: 'c', message: 'boom', at }]).error).toBe('boom');
  });
});

describe('review validation and helpers', () => {
  it('rejects missing or blank note', () => {
    expect(ReviewInput.safeParse({ action: 'APPROVE' }).success).toBe(false);
    expect(ReviewInput.safeParse({ action: 'APPROVE', note: '   ' }).success).toBe(false);
    expect(ReviewInput.safeParse({ action: 'MAYBE', note: 'x' }).success).toBe(false);
    expect(ReviewInput.safeParse({ action: 'REFER', note: 'looked at it' }).success).toBe(true);
  });
  it('review route returns 400 on missing note', async () => {
    const { POST } = await import('@/app/api/cases/[id]/review/route');
    const res = await POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify({ action: 'APPROVE' }) }), {
      params: Promise.resolve({ id: 'c1' }),
    });
    expect(res.status).toBe(400);
  });
  it('parseFilter defaults to ALL', () => {
    expect(parseFilter(undefined)).toBe('ALL');
    expect(parseFilter('refer')).toBe('REFER');
    expect(parseFilter('bogus')).toBe('ALL');
  });
  it('placeholder email makes form validate', () => {
    const f = withPlaceholderEmail({ ...EMPTY_FORM, legalName: 'A', website: 'https://www.acme.in/x', declaredCategory: 'c' });
    expect(f.contactEmail).toBe('test-onboarding@acme.in');
    expect(validate(f)).toEqual({});
  });
});
