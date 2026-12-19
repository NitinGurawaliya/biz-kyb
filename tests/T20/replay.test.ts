import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CaseFile, StreamEvent, Signal } from '@/lib/types';

const prismaTouched = vi.fn();
vi.mock('@/lib/db', () => ({
  get prisma() {
    prismaTouched();
    throw new Error('prisma must not be used in replay');
  },
  hasDatabase: () => false,
}));

import { listDemoCases, loadDemoCase, replayCaseIdFor, replayLoadCase, replayQueue, replayStartCase, replayStreamResponse, simulateStream } from '@/lib/replay';

const sig = (id: string, group: Signal['group']): Signal => ({
  id, group, status: 'PASS', severity: 'M', reason: 'ok', evidence: [{ source: 'x', quote: 'q' }],
});
const mk = (id: string, domain: string, brand: string): CaseFile => ({
  id,
  application: { legalName: brand + ' Ltd', brand, website: `https://www.${domain}`, contactEmail: `a@${domain}`, declaredCategory: 'x', founders: [] },
  entity: { found: true, confidence: 'high', evidence: [] },
  signals: [sig('E1', 'E'), sig('A1', 'A'), sig('B1', 'B'), sig('S1', 'S'), sig('N1', 'N')],
  decision: 'APPROVE', trustScore: 90, summary: 'Looks fine.', humanChecklist: [],
  investigation: [{ index: 1, tool: 'none', input: {}, found: 'nothing', evidence: [], ms: 1 }],
  creditsUsed: 1, timingsMs: {}, createdAt: '2026-12-01T00:00:00.000Z',
});

beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), 'demo-'));
  writeFileSync(path.join(dir, 'acme.json'), JSON.stringify(mk('case-1', 'acme.com', 'Acme')));
  writeFileSync(path.join(dir, 'beta.json'), JSON.stringify(mk('case-2', 'beta.io', 'Beta')));
  writeFileSync(path.join(dir, 'index.json'), '[]');
  process.env.DEMO_DIR = dir;
  process.env.REPLAY = '1';
  delete process.env.DATABASE_URL;
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.DEMO_DIR;
});

describe('loadDemoCase', () => {
  it('finds by id, slug and domain', () => {
    expect(loadDemoCase('case-1')?.id).toBe('case-1');
    expect(loadDemoCase('beta')?.id).toBe('case-2');
    expect(loadDemoCase('https://www.beta.io/x')?.id).toBe('case-2');
    expect(loadDemoCase('nope')).toBeNull();
    expect(listDemoCases()).toHaveLength(2);
    expect(replayCaseIdFor({ website: 'acme.com' })).toBe('case-1');
  });
});

describe('simulateStream', () => {
  it('emits events in order with fake timers', async () => {
    vi.useFakeTimers();
    const events: StreamEvent[] = [];
    simulateStream(loadDemoCase('case-1')!, (e) => events.push(e));
    await vi.advanceTimersByTimeAsync(60_000);
    const types = events.map((e) => e.type);
    expect(types[0]).toBe('stage_started');
    expect(types.filter((t) => t === 'signal')).toHaveLength(5);
    expect(types.slice(-3)).toEqual(['decision', 'summary', 'done']);
    expect(types).toContain('agent_step');
    const stages = events.filter((e) => e.type === 'stage_started').map((e) => (e as { stage: string }).stage);
    expect(stages.indexOf('intake')).toBeLessThan(stages.indexOf('identify'));
    expect(stages.at(-1)).toBe('narrate');
    expect(stages.indexOf('agent')).toBeLessThan(stages.indexOf('narrate'));
  });
  it('cancel stops emission', async () => {
    vi.useFakeTimers();
    const events: StreamEvent[] = [];
    const cancel = simulateStream(loadDemoCase('case-1')!, (e) => events.push(e));
    await vi.advanceTimersByTimeAsync(700);
    cancel();
    const n = events.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events.length).toBe(n);
  });
});

describe('replay helpers (no DB)', () => {
  it('replayStreamResponse streams every signal and ends with done', async () => {
    const cf = replayLoadCase('case-1')!;
    const res = replayStreamResponse('case-1', undefined, { speed: 100 });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const body = await res.text();
    for (const s of cf.signals) expect(body).toContain(`"id":"${s.id}"`);
    expect(body.trimEnd().split('\n\n').at(-1)!.startsWith('event: done')).toBe(true);
    expect(prismaTouched).not.toHaveBeenCalled();
  });
  it('404 for unknown case', () => {
    expect(replayStreamResponse('zzz').status).toBe(404);
  });
  it('replayQueue shape', () => {
    const q = replayQueue();
    expect(q).toHaveLength(2);
    expect(q[0]).toEqual(expect.objectContaining({ id: expect.any(String), legalName: expect.any(String), domain: expect.any(String), decision: 'APPROVE', trustScore: 90, reviewed: false }));
    expect(q[0]).toHaveProperty('topReason');
    expect(q[0]).toHaveProperty('createdAt');
    expect(q[0]).toHaveProperty('applicationId');
  });
  it('replayStartCase maps by domain, else first', () => {
    const base = mk('x', 'beta.io', 'B').application;
    expect(replayStartCase(base).caseId).toBe('case-2');
    expect(replayStartCase({ ...base, website: 'https://other.org' }).caseId).toBe('case-1');
    expect(prismaTouched).not.toHaveBeenCalled();
  });
});
