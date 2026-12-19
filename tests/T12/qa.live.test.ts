import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import type { AgentStep, CaseFile, Signal, StreamEvent } from '@/lib/types';
import { INITIAL_LIVE_STATE, applyStreamEvent, type LiveState } from '@/components/case/live-state';
import { LinkedApplications } from '@/components/case/LinkedApplications';

const sig = (id: string, status: Signal['status'] = 'PASS'): Signal => ({ id, group: 'E', status, severity: 'M', reason: 'r', evidence: [{ source: 's', quote: 'q' }] } as Signal);
const step = (index: number, extra: Partial<AgentStep> = {}): AgentStep => ({ index, tool: 'none', input: {}, found: 'x', evidence: [], ms: 1, ...extra });
const run = (evs: StreamEvent[], from: LiveState = INITIAL_LIVE_STATE) => evs.reduce(applyStreamEvent, from);
const at = 1;

describe('QA reducer', () => {
  it('signals keep arrival order; duplicate replaces in place', () => {
    const s = run([
      { type: 'signal', caseId: 'c', signal: sig('B1'), at },
      { type: 'signal', caseId: 'c', signal: sig('A1'), at },
      { type: 'signal', caseId: 'c', signal: sig('B1', 'FAIL'), at },
    ]);
    expect(s.signals.map((x) => x.id)).toEqual(['B1', 'A1']);
    expect(s.signals[0].status).toBe('FAIL');
  });
  it('agent_step re-emit with resolvedFlag replaces, not duplicates', () => {
    const s = run([
      { type: 'agent_step', caseId: 'c', step: step(1), at },
      { type: 'agent_step', caseId: 'c', step: step(1, { resolvedFlag: 'C1' }), at },
    ]);
    expect(s.steps).toHaveLength(1);
    expect(s.steps[0].resolvedFlag).toBe('C1');
  });
  it('does not mutate previous state', () => {
    const a = run([{ type: 'signal', caseId: 'c', signal: sig('X'), at }]);
    const snap = JSON.stringify(a);
    run([{ type: 'signal', caseId: 'c', signal: sig('Y'), at }], a);
    expect(JSON.stringify(a)).toBe(snap);
  });
  it('signal before stage_started is safe; error sets error', () => {
    const s = run([
      { type: 'signal', caseId: 'c', signal: sig('E1'), at },
      { type: 'stage_started', caseId: 'c', stage: 'signals', at },
      { type: 'error', caseId: 'c', message: 'bad', at },
    ]);
    expect(s.signals).toHaveLength(1);
    expect(s.stages).toEqual(['signals']);
    expect(s.error).toBe('bad');
  });
  it('done swaps in full case file; later events are harmless to final decision', () => {
    const cf = { id: 'c', decision: 'REFER', trustScore: 40, summary: 'final', signals: [sig('E1')] } as unknown as CaseFile;
    const s = run([
      { type: 'done', caseId: 'c', caseFile: cf, at },
      { type: 'decision', caseId: 'c', decision: 'APPROVE', trustScore: 99, humanChecklist: [], at },
    ]);
    expect(s.done).toBe(true);
    expect(s.caseFile?.decision).toBe('REFER');
    // NOTE: a late decision event overwrites s.decision (reported if it differs)
    expect(s.caseFile).toBe(cf);
  });
});

describe('QA review route', () => {
  const call = async (body: unknown) => {
    const { POST } = await import('@/app/api/cases/[id]/review/route');
    return POST(new Request('http://x/api', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), { params: Promise.resolve({ id: 'c1' }) });
  };
  it('missing note 400', async () => expect((await call({ action: 'APPROVE' })).status).toBe(400));
  it('blank note 400', async () => expect((await call({ action: 'APPROVE', note: ' ' })).status).toBe(400));
  it('bad action 400', async () => expect((await call({ action: 'NOPE', note: 'x' })).status).toBe(400));
  it('bad JSON 400', async () => expect((await call('{not json')).status).toBe(400));
});

describe('QA LinkedApplications', () => {
  it('renders graph and rows for 2 links', () => {
    const links = [
      { otherApplicationId: 'a1', otherName: 'Alpha Ltd', sharedType: 'phone', sharedValue: '+911', otherDecision: 'REJECT' },
      { otherApplicationId: 'a2', otherName: 'Beta Ltd', sharedType: 'email', sharedValue: 'x@y.in', otherDecision: 'APPROVE' },
    ] as never;
    const html = renderToString(createElement(LinkedApplications, { links }));
    expect(html).toContain('<svg');
    expect(html).toContain('Alpha Ltd');
    expect(html).toContain('/cases/a2');
  });
  it('empty state', () => {
    expect(renderToString(createElement(LinkedApplications, { links: [] }))).toContain('No shared identifiers');
  });
});
