import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { diffSnapshots } from '@/lib/monitor/diff';
import { snapshotFromCase, onDecided, type MonitorSnapshot } from '@/lib/monitor/snapshot';
import { replayHistory } from '@/lib/monitor/replay';
import { MONITOR_REPLAY_MONTHS } from '@/lib/config/thresholds';
import { sampleApprove, sampleReject } from '@/components/case/sample-case';
import type { CaseFile, HeadcountPoint } from '@/lib/types';

loadEnv({ path: path.join(process.cwd(), '.env.local') });
const HAS_DB = Boolean(process.env.DATABASE_URL);

const snap = (o: Partial<MonitorSnapshot> = {}): MonitorSnapshot => ({
  headcount: 100, websiteUp: true, websiteCategory: 'cosmetics', adverseIds: ['https://old'],
  founders: [{ name: 'Ann Lee', currentlyAtCompany: true }], sanctionsHit: false,
  decision: 'APPROVE', trustScore: 90, takenAt: '2026-01-01T00:00:00Z', ...o,
});
const ids = (a: { signalId: string }[]) => a.map((x) => x.signalId);

describe('QA diffSnapshots', () => {
  it('M1 at 40%, none at 29%, none at null headcount', () => {
    expect(ids(diffSnapshots(snap(), snap({ headcount: 60 })))).toEqual(['M1']);
    expect(diffSnapshots(snap(), snap({ headcount: 71 }))).toEqual([]);
    expect(diffSnapshots(snap(), snap({ headcount: null }))).toEqual([]);
  });
  it('M2 up->down only; UNKNOWN->down and down->up silent', () => {
    expect(ids(diffSnapshots(snap(), snap({ websiteUp: false })))).toEqual(['M2']);
    expect(diffSnapshots(snap({ websiteUp: null }), snap({ websiteUp: false }))).toEqual([]);
    expect(diffSnapshots(snap({ websiteUp: false }), snap({ websiteUp: true }))).toEqual([]);
  });
  it('M3, M4, M5, M6', () => {
    expect(ids(diffSnapshots(snap(), snap({ websiteCategory: 'gambling' })))).toEqual(['M3']);
    expect(diffSnapshots(snap(), snap({ adverseIds: ['https://old'] }))).toEqual([]);
    const m4 = diffSnapshots(snap(), snap({ adverseIds: ['https://old', 'https://new'] }));
    expect(ids(m4)).toEqual(['M4']);
    expect(m4[0].evidence[0].url).toBe('https://new');
    expect(ids(diffSnapshots(snap(), snap({ founders: [{ name: 'Ann Lee', currentlyAtCompany: false }] })))).toEqual(['M5']);
    expect(ids(diffSnapshots(snap(), snap({ sanctionsHit: true })))).toEqual(['M6']);
    expect(diffSnapshots(snap({ sanctionsHit: true }), snap({ sanctionsHit: true }))).toEqual([]);
  });
  it('every alert has evidence and applicationId', () => {
    const all = diffSnapshots(snap(), snap({ headcount: 10, websiteUp: false, websiteCategory: 'x', adverseIds: ['u'], founders: [{ name: 'Ann Lee', currentlyAtCompany: false }], sanctionsHit: true }), 'app1');
    expect(ids(all).sort()).toEqual(['M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
    for (const a of all) { expect(a.evidence.length).toBeGreaterThan(0); expect(a.applicationId).toBe('app1'); }
  });
});

describe('QA replayHistory', () => {
  it('Mamaearth fixture: dated monthly timeline', () => {
    const f = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'fixtures/crustdata.company-enrich.mamaearth.json'), 'utf8'));
    const ts = f.response[0].matches[0].company_data.headcount.timeseries as { date: string; employee_count: number }[];
    const t = replayHistory(ts.map((p) => ({ date: p.date, count: p.employee_count })));
    expect(t).toHaveLength(MONITOR_REPLAY_MONTHS + 1);
    for (const m of t) expect(m.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const dates = t.map((m) => m.date);
    expect([...dates].sort()).toEqual(dates);
    expect(new Set(dates).size).toBe(dates.length);
  });
  it('crafted 40% drop gives exactly one M1 episode', () => {
    const pts: HeadcountPoint[] = [];
    for (let m = 1; m <= 12; m++) pts.push({ date: `2026-${String(m).padStart(2, '0')}-10`, count: m <= 8 ? 100 : 60 });
    const al = replayHistory(pts).flatMap((x) => x.events).filter((e) => e.kind === 'alert');
    expect(al).toHaveLength(1);
    expect(al[0].signalId).toBe('M1');
  });
  it('flat history raises none; garbage points tolerated', () => {
    const flat = Array.from({ length: 12 }, (_, i) => ({ date: `2026-${String(i + 1).padStart(2, '0')}-10`, count: 100 }));
    expect(replayHistory(flat).flatMap((x) => x.events).filter((e) => e.kind === 'alert')).toHaveLength(0);
    expect(() => replayHistory([{ date: 'nope', count: 1 }, { date: '2026-01-01', count: NaN }] as HeadcountPoint[])).not.toThrow();
  });
});

describe('QA snapshotFromCase / onDecided', () => {
  it('sample cases do not throw and have contract shape', () => {
    for (const c of [sampleApprove, sampleReject]) {
      const s = snapshotFromCase(c);
      expect(s.decision).toBe(c.decision);
      expect(Array.isArray(s.adverseIds)).toBe(true);
      expect(Array.isArray(s.founders)).toBe(true);
    }
  });
  it('robust to missing signals / undefined signals / malformed observed', () => {
    expect(() => snapshotFromCase({ ...sampleApprove, signals: [] })).not.toThrow();
    expect(() => snapshotFromCase({ ...sampleApprove, signals: undefined } as unknown as CaseFile)).not.toThrow();
    const bad = { ...sampleApprove, signals: sampleApprove.signals.map((s) => ({ ...s, observed: 'str', evidence: undefined })) } as unknown as CaseFile;
    expect(() => snapshotFromCase(bad)).not.toThrow();
  });
  it('onDecided never throws and skips non-APPROVE', async () => {
    await expect(onDecided(sampleReject)).resolves.toBeUndefined();
    await expect(onDecided({ ...sampleApprove, decision: 'REFER' })).resolves.toBeUndefined();
  });
});

describe('QA routes', () => {
  it('watch: unknown domain 200, GET ok, secret enforced', async () => {
    vi.resetModules();
    const { POST, GET } = await import('@/app/api/watch/route');
    delete process.env.WATCH_SECRET;
    const r = await POST(new Request('http://x/api/watch', { method: 'POST', body: JSON.stringify({ event_type: 'headcount', company: { domain: 'qa17-unknown-zzz.example' } }) }));
    expect(r.status).toBe(200);
    expect((await r.json()).received).toBe(true);
    const g = await GET();
    expect(await g.json()).toEqual({ ok: true });
    process.env.WATCH_SECRET = 'sekret';
    const bad = await POST(new Request('http://x', { method: 'POST', body: '{}', headers: { 'x-watch-secret': 'wrong' } }));
    expect([401, 403]).toContain(bad.status);
    const good = await POST(new Request('http://x', { method: 'POST', body: '{}', headers: { 'x-watch-secret': 'sekret' } }));
    expect(good.status).toBe(200);
    delete process.env.WATCH_SECRET;
  });
  it('watch: non-JSON body does not 500', async () => {
    const { POST } = await import('@/app/api/watch/route');
    const r = await POST(new Request('http://x', { method: 'POST', body: 'not json' }));
    expect(r.status).toBeLessThan(500);
  });
  it('recheck unknown id: 404 or 503, never 500', async () => {
    const { POST } = await import('@/app/api/recheck/[id]/route');
    const r = await POST(new Request('http://x', { method: 'POST' }), { params: Promise.resolve({ id: 'test_qa17_nonexistent' }) });
    expect([404, 503]).toContain(r.status);
  });
});

const PFX = 'test_qa17_';
describe.skipIf(!HAS_DB)('QA Neon recheck with mocked pipeline', () => {
  afterAll(async () => {
    const { prisma } = await import('@/lib/db');
    await prisma.application.deleteMany({ where: { id: { startsWith: PFX } } }).catch(() => {});
  });
  it('stores M1 alert rows and a new snapshot', async () => {
    vi.resetModules();
    const prev = { ...sampleApprove, id: PFX + 'x', decision: 'APPROVE' } as CaseFile;
    const next = {
      ...sampleApprove, id: PFX + 'next',
      signals: sampleApprove.signals.map((s) => (s.id === 'A3' ? { ...s, observed: { headcount: 5 } } : s)),
    } as CaseFile;
    vi.doMock('@/lib/pipeline', () => ({ loadCase: vi.fn(async () => prev), runPipeline: vi.fn(async () => next) }));
    const { prisma } = await import('@/lib/db');
    await prisma.application.deleteMany({ where: { id: { startsWith: PFX } } });
    await prisma.application.create({ data: {
      id: PFX + 'x', legalName: 'QA17 Test', website: 'https://qa17.example', domain: 'qa17.example', contactEmail: 'a@qa17.example',
      declaredCategory: 'retail', founders: [], decision: 'APPROVE',
    } });
    const { saveSnapshot, latestSnapshot } = await import('@/lib/monitor/snapshot');
    await saveSnapshot(PFX + 'x', snap({ headcount: 900 }));
    const { recheck } = await import('@/lib/monitor/recheck');
    const res = await recheck(PFX + 'x');
    expect(res.alerts.map((a) => a.signalId)).toContain('M1');
    const rows = await prisma.alert.findMany({ where: { applicationId: PFX + 'x' } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => Array.isArray(r.evidence) && (r.evidence as unknown[]).length > 0)).toBe(true);
    expect((await latestSnapshot(PFX + 'x'))?.headcount).toBe(5);
    vi.doUnmock('@/lib/pipeline');
  }, 60000);
});
