import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { diffSnapshots } from '@/lib/monitor/diff';
import { snapshotFromCase, type MonitorSnapshot } from '@/lib/monitor/snapshot';
import { replayHistory } from '@/lib/monitor/replay';
import type { CaseFile, HeadcountPoint, Signal } from '@/lib/types';

const base = (): MonitorSnapshot => ({
  headcount: 100, websiteUp: true, websiteCategory: 'cosmetics', adverseIds: [],
  founders: [{ name: 'Varun Alagh', currentlyAtCompany: true }], sanctionsHit: false,
  decision: 'APPROVE', trustScore: 90, takenAt: '2026-06-01T00:00:00Z',
});

describe('diffSnapshots', () => {
  it('no change, no alerts', () => expect(diffSnapshots(base(), base())).toEqual([]));
  it('M1 on 40% headcount drop, not on 20%', () => {
    expect(diffSnapshots(base(), { ...base(), headcount: 60 }).map((a) => a.signalId)).toEqual(['M1']);
    expect(diffSnapshots(base(), { ...base(), headcount: 80 })).toEqual([]);
  });
  it('M2 website down', () => {
    const a = diffSnapshots(base(), { ...base(), websiteUp: false });
    expect(a.map((x) => x.signalId)).toEqual(['M2']);
    expect(a[0].evidence.length).toBeGreaterThan(0);
  });
  it('M3 category change', () => expect(diffSnapshots(base(), { ...base(), websiteCategory: 'crypto' })[0].signalId).toBe('M3'));
  it('M4 new adverse media only for new urls', () => {
    const prev = { ...base(), adverseIds: ['https://a'] };
    expect(diffSnapshots(prev, { ...prev, adverseIds: ['https://a'] })).toEqual([]);
    const a = diffSnapshots(prev, { ...prev, adverseIds: ['https://a', 'https://b'] });
    expect(a.map((x) => x.signalId)).toEqual(['M4']);
    expect(a[0].evidence[0].url).toBe('https://b');
  });
  it('M5 founder left', () => {
    const a = diffSnapshots(base(), { ...base(), founders: [{ name: 'Varun Alagh', currentlyAtCompany: false }] });
    expect(a.map((x) => x.signalId)).toEqual(['M5']);
  });
  it('M6 new sanctions', () => expect(diffSnapshots(base(), { ...base(), sanctionsHit: true })[0].signalId).toBe('M6'));
});

describe('snapshotFromCase', () => {
  const sig = (id: string, status: Signal['status'], observed: unknown, evidence: Signal['evidence'] = []): Signal =>
    ({ id, group: 'A', status, severity: 'M', observed, reason: '', evidence });
  it('reads signal observed values and tolerates missing ones', () => {
    const cf = {
      id: 'x', decision: 'APPROVE', trustScore: 88, signals: [
        sig('A1', 'PASS', { statusCode: 200 }), sig('A3', 'PASS', { headcount: 921 }), sig('B1', 'PASS', { actualCategory: 'Cosmetics' }),
        sig('R1', 'WARN', { minor: 1 }, [{ source: 'n', url: 'https://n' }]),
        sig('C5', 'PASS', { founders: [{ name: 'A', found: true, currentlyAtCompany: true }] }),
        sig('S1', 'PASS', 'no match'),
      ],
    } as unknown as CaseFile;
    const s = snapshotFromCase(cf);
    expect(s).toMatchObject({ headcount: 921, websiteUp: true, websiteCategory: 'Cosmetics', adverseIds: ['https://n'], sanctionsHit: false });
    expect(s.founders).toEqual([{ name: 'A', currentlyAtCompany: true }]);
    const empty = snapshotFromCase({ id: 'y', decision: 'APPROVE', trustScore: 1, signals: [] } as unknown as CaseFile);
    expect(empty.headcount).toBeNull();
    expect(empty.websiteUp).toBeNull();
  });
});

describe('replayHistory', () => {
  it('detects a synthetic collapse once', () => {
    const pts: HeadcountPoint[] = [];
    for (let m = 0; m < 12; m++) pts.push({ date: `2026-${String(m + 1).padStart(2, '0')}-15`, count: m < 7 ? 100 : 50 });
    const t = replayHistory(pts, 6);
    const alerts = t.flatMap((x) => x.events).filter((e) => e.kind === 'alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].signalId).toBe('M1');
  });
  it('builds a timeline from the Mamaearth fixture history', () => {
    const f = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'fixtures/crustdata.company-enrich.mamaearth.json'), 'utf8'));
    const ts = f.response[0].matches[0].company_data.headcount.timeseries as { date: string; employee_count: number }[];
    const pts = ts.map((p) => ({ date: p.date, count: p.employee_count }));
    const t = replayHistory(pts, 6);
    expect(t).toHaveLength(7);
    expect(t.every((m) => typeof m.headcount === 'number')).toBe(true);
  });
  it('is empty without history', () => expect(replayHistory([])).toEqual([]));
});

describe('watch webhook', () => {
  it('POST returns 200 received:true; GET health; secret enforced', async () => {
    vi.resetModules();
    delete process.env.DATABASE_URL;
    const { POST, GET } = await import('@/app/api/watch/route');
    const ok = await POST(new Request('http://x/api/watch', { method: 'POST', body: JSON.stringify({ event_type: 'headcount_drop', company: { domain: 'https://www.Mamaearth.in' } }) }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).received).toBe(true);
    expect((await GET()).status).toBe(200);
    process.env.WATCH_SECRET = 's';
    const bad = await POST(new Request('http://x/api/watch', { method: 'POST', body: '{}' }));
    expect(bad.status).toBe(401);
    delete process.env.WATCH_SECRET;
  });
  it('maps event types and parses payloads', async () => {
    const { mapEventToSignal, parseWatchPayload } = await import('@/app/api/watch/route');
    expect(mapEventToSignal('founder_departure')).toBe('M5');
    expect(mapEventToSignal('headcount')).toBe('M1');
    expect(parseWatchPayload({ event: 'x', data: { company_domain: 'www.a.com', company_id: 5 } })).toMatchObject({ domain: 'a.com', companyId: '5' });
  });
});
