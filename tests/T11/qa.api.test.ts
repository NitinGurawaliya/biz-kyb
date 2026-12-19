import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline } from '@/lib/pipeline';
import { applicationFromCase } from '@/lib/normalize';
import { SIGNALS } from '@/lib/signals/index';
import { POST } from '@/app/api/verify/route';
import { GET as STREAM } from '@/app/api/verify/stream/route';
import { GET as CASE } from '@/app/api/cases/[id]/route';
import type { StreamEvent } from '@/lib/types';

const cases = JSON.parse(readFileSync('testset/cases.json', 'utf8')) as Record<string, unknown>[];
const D = ['APPROVE', 'REFER', 'REJECT'];

describe('T11 QA', () => {
  it('case 1 full CaseFile + event order', async () => {
    const ev: StreamEvent[] = [];
    const cf = await runPipeline(applicationFromCase(cases[0]), { persist: false, agent: false, emit: (e) => ev.push(e) });
    const ids = cf.signals.map((s) => s.id);
    for (const { id } of SIGNALS) expect(ids).toContain(id);
    expect(D).toContain(cf.decision);
    expect(cf.trustScore).toBeGreaterThanOrEqual(0);
    expect(cf.trustScore).toBeLessThanOrEqual(100);
    expect(cf.summary.length).toBeGreaterThan(0);
    expect(Array.isArray(cf.humanChecklist)).toBe(true);
    expect(cf.timingsMs.total).toBeGreaterThan(0);
    expect(typeof cf.creditsUsed).toBe('number');
    const t = ev.map((e) => e.type);
    expect(t).toContain('stage_started');
    const sigIds = new Set(ev.filter((e) => e.type === 'signal').map((e) => (e as { signal: { id: string } }).signal.id));
    for (const { id } of SIGNALS) expect(sigIds.has(id)).toBe(true);
    const di = t.indexOf('decision'), si = t.lastIndexOf('summary'), dn = t.lastIndexOf('done');
    expect(di).toBeGreaterThan(-1);
    expect(si).toBeGreaterThan(di);
    expect(dn).toBeGreaterThan(si);
    expect(t.lastIndexOf('signal')).toBeLessThan(dn);
  }, 60_000);

  it('unknown brand degrades, no crash', async () => {
    const a = { ...applicationFromCase(cases[0]), legalName: 'Nosuchbrand Pvt Ltd', brand: 'Nosuchbrand', website: 'https://nosuchbrand-xyz.com', contactEmail: 'a@nosuchbrand-xyz.com' };
    const cf = await runPipeline(a as never, { persist: false, agent: false });
    expect(D).toContain(cf.decision);
    expect(cf.signals.length).toBeGreaterThan(0);
    expect(cf.signals.some((s) => s.status === 'UNKNOWN')).toBe(true);
  }, 60_000);

  it('case 12 reserved domain -> REJECT, A6 FAIL, 0 credits', async () => {
    const cf = await runPipeline(applicationFromCase(cases[11]), { persist: false, agent: false });
    expect(cf.decision).toBe('REJECT');
    expect(cf.signals.find((s) => s.id === 'A6')?.status).toBe('FAIL');
    expect(cf.creditsUsed).toBe(0);
  }, 60_000);

  it('API behaviours', async () => {
    const bad = await POST(new Request('http://x/api/verify', { method: 'POST', body: '{"a":1}' }));
    expect(bad.status).toBe(400);
    const app = applicationFromCase(cases[0]);
    const ok = await POST(new Request('http://x/api/verify?async=1', { method: 'POST', body: JSON.stringify(app) }));
    expect(ok.status).toBe(202);
    const j = await ok.json();
    expect(j.caseId).toBeTruthy();
    expect(j.streamUrl).toContain(j.caseId);
    const s = await STREAM(new Request('http://x' + j.streamUrl));
    expect(s.headers.get('content-type')).toContain('text/event-stream');
    expect(await s.text()).toContain('event: done');
    const c = await CASE(new Request('http://x'), { params: Promise.resolve({ id: 'unknown-zzz' }) });
    expect(c.status).toBe(404);
  }, 90_000);
});
