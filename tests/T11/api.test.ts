import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline } from '@/lib/pipeline';
import { applicationFromCase } from '@/lib/normalize';
import { SIGNALS } from '@/lib/signals/index';
import { POST } from '@/app/api/verify/route';
import { GET as STREAM } from '@/app/api/verify/stream/route';
import { GET as CASE } from '@/app/api/cases/[id]/route';

const cases = JSON.parse(readFileSync('testset/cases.json', 'utf8')) as Record<string, unknown>[];
const app1 = applicationFromCase(cases[0]);
const DECISIONS = ['APPROVE', 'REFER', 'REJECT'];

describe('T11 pipeline + API (fixture mode)', () => {
  it('runPipeline returns a full CaseFile', async () => {
    const cf = await runPipeline(app1, { persist: false, agent: false });
    for (const { id } of SIGNALS) expect(cf.signals.map((s) => s.id)).toContain(id);
    expect(DECISIONS).toContain(cf.decision);
    expect(cf.summary.length).toBeGreaterThan(0);
    expect(cf.timingsMs.total).toBeGreaterThan(0);
  }, 60_000);

  it('POST /api/verify sync returns CaseFile, stream replays done, case route 404s unknown', async () => {
    const res = await POST(new Request('http://x/api/verify', { method: 'POST', body: JSON.stringify(app1) }));
    expect(res.status).toBe(200);
    const cf = await res.json();
    expect(DECISIONS).toContain(cf.decision);

    const s = await STREAM(new Request(`http://x/api/verify/stream?id=${cf.id}`));
    expect(s.status).toBe(200);
    expect(s.headers.get('content-type')).toContain('text/event-stream');
    const text = await s.text();
    expect(text).toContain('event: done');

    const c = await CASE(new Request('http://x'), { params: Promise.resolve({ id: 'nope' }) });
    expect(c.status).toBe(404);
  }, 60_000);

  it('POST invalid body -> 400', async () => {
    const res = await POST(new Request('http://x/api/verify', { method: 'POST', body: JSON.stringify({ legalName: 'x' }) }));
    expect(res.status).toBe(400);
    const j = await res.json();
    expect(Array.isArray(j.issues)).toBe(true);
  });

  it('stream unknown id -> 404', async () => {
    const s = await STREAM(new Request('http://x/api/verify/stream?id=missing'));
    expect(s.status).toBe(404);
  });
});
