import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { CaseFile } from '@/lib/types';

const touched = vi.fn();
vi.mock('@/lib/db', () => ({
  get prisma() {
    touched();
    throw new Error('DB touched in replay');
  },
  hasDatabase: () => false,
}));

import { loadDemoCase, replayLoadCase, replayQueue, replayStartCase, replayStreamResponse, listDemoCases } from '@/lib/replay';

async function readAllEvents(res: Response) {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((b) => {
      const ev = /^event: (.*)$/m.exec(b)![1];
      const data = JSON.parse(/^data: (.*)$/m.exec(b)![1]);
      return { ev, data };
    });
}

beforeEach(() => {
  process.env.REPLAY = '1';
  delete process.env.DATABASE_URL;
  delete process.env.DEMO_DIR;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('T20 QA replay', () => {
  it('replayLoadCase returns CaseFile without DB', () => {
    const cf = replayLoadCase('sample-approve');
    expect(cf?.id).toBe('sample-approve');
    expect(Array.isArray(cf!.signals)).toBe(true);
    expect(touched).not.toHaveBeenCalled();
  });

  it('stream: 200 SSE, ordered events, done has full caseFile', async () => {
    const cf = loadDemoCase('sample-approve') as CaseFile;
    const res = replayStreamResponse('sample-approve', new Request('http://x/api/stream'), { speed: 1000 });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const evs = await readAllEvents(res);
    const types = evs.map((e) => e.ev);
    expect(types.filter((t) => t === 'stage_started').length).toBeGreaterThan(0);
    expect(types.filter((t) => t === 'signal').length).toBe(cf.signals.length);
    const d = types.indexOf('decision'), s = types.indexOf('summary'), n = types.indexOf('done');
    expect(d).toBeGreaterThan(-1);
    expect(s).toBeGreaterThan(d);
    expect(n).toBeGreaterThan(s);
    expect(n).toBe(types.length - 1);
    expect(evs[n].data.caseFile).toEqual(cf);
    expect(evs[d].data.decision).toBe(cf.decision);
    expect(touched).not.toHaveBeenCalled();
  });

  it('abort stops the stream', async () => {
    const ac = new AbortController();
    const res = replayStreamResponse('sample-approve', new Request('http://x/', { signal: ac.signal }), { speed: 5 });
    const reader = res.body!.getReader();
    await reader.read();
    ac.abort();
    // stream must close shortly without delivering done
    let sawDone = false;
    const t0 = Date.now();
    for (;;) {
      const { done, value } = await reader.read();
      if (value && new TextDecoder().decode(value).includes('event: done')) sawDone = true;
      if (done) break;
      if (Date.now() - t0 > 3000) throw new Error('stream did not close after abort');
    }
    expect(sawDone).toBe(false);
  });

  it('reader cancel stops timers (no enqueue errors)', async () => {
    const res = replayStreamResponse('sample-approve', undefined, { speed: 50 });
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 200));
  });

  it('unknown id -> 404', async () => {
    const res = replayStreamResponse('nope-nope', new Request('http://x/'));
    expect(res.status).toBe(404);
    expect(replayLoadCase('nope-nope')).toBeNull();
  });

  it('queue rows shape', () => {
    const rows = replayQueue();
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const r of rows) {
      expect(r.id).toBeTruthy();
      expect(r.legalName || r.brand).toBeTruthy();
      expect(r.domain).toBeTruthy();
      expect(['APPROVE', 'REFER', 'REJECT']).toContain(r.decision);
      expect(typeof r.trustScore).toBe('number');
      expect(r.createdAt === null || typeof r.createdAt === 'string').toBe(true);
    }
  });

  it('replayStartCase maps known and unknown domains', () => {
    const base = { legalName: 'X', contactEmail: 'a@b.c', declaredCategory: 'x', founders: [] };
    const known = replayStartCase({ ...base, website: 'https://www.mamaearth.in/' } as never);
    // Any demo case for mamaearth.in (a real exported case is preferred over the bundled sample).
    expect(loadDemoCase(known.caseId)?.application.website).toMatch(/mamaearth\.in/);
    expect(known.replay).toBe(true);
    const unk = replayStartCase({ ...base, website: 'https://unknown-zzz.example' } as never);
    expect(unk.caseId).toBe(listDemoCases()[0].id);
    expect(unk.label).toBeTruthy();
    expect(unk.label).not.toBe(known.label);
  });

  it('loadDemoCase by id, slug, domain', () => {
    expect(loadDemoCase('sample-reject')?.id).toBe('sample-reject');
    expect(loadDemoCase('SAMPLE-REJECT')?.id).toBe('sample-reject');
    expect(loadDemoCase('shopfast-deals.shop')?.id).toBe('sample-reject');
    expect(loadDemoCase('https://www.mamaearth.in/x')?.application.website).toMatch(/mamaearth\.in/);
    expect(loadDemoCase('')).toBeNull();
  });

  it('demo JSON files parse as CaseFile with evidence-or-UNKNOWN signals', () => {
    const dir = path.join(process.cwd(), 'demo');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json');
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) {
      const cf = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as CaseFile;
      expect(Array.isArray(cf.signals)).toBe(true);
      expect(['APPROVE', 'REFER', 'REJECT']).toContain(cf.decision);
      for (const s of cf.signals) {
        if (s.status === 'PASS' || s.status === 'FAIL') expect(s.evidence.length, `${f} ${s.id}`).toBeGreaterThan(0);
      }
      expect(JSON.stringify(cf)).not.toMatch(/AIza|sk-[A-Za-z0-9]{20}|Bearer [A-Za-z0-9]{20}/);
    }
  });
});
