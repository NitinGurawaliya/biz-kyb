import { describe, expect, it } from 'vitest';
import { foundersDone, networkDone, newsClassDone, websiteDone } from '@/lib/activity';
import { INITIAL_LIVE_STATE, applyStreamEvent } from '@/components/case/live-state';
import type { ActivityItem, WebsiteEvidence } from '@/lib/types';

describe('activity lines', () => {
  it('website: pages read, or a plain-words failure', () => {
    const ok = websiteDone({ reachable: true, blocked: false, finalUrl: 'https://www.x.in/', pages: [{ url: 'https://x.in/', kind: 'home', text: '' }, { url: 'https://x.in/about', kind: 'about', text: '' }], domainAgeDays: 800 } as unknown as WebsiteEvidence, 'x.in');
    expect(ok.title).toBe('Read 2 pages from x.in');
    expect(ok.detail).toMatch(/registered 2 years ago/);
    const down = websiteDone({ reachable: false, blocked: false, pages: [], error: 'DNS resolution failed for hostname' } as unknown as WebsiteEvidence, 'x.in');
    expect(down).toMatchObject({ status: 'failed', detail: 'the domain no longer exists (DNS lookup failed)' });
  });
  it('news: counts serious articles about this business and links their headlines', () => {
    const d = newsClassDone(
      [
        { url: 'u1', aboutThisBusiness: true, adverse: true, severity: 'severe', quote: '' },
        { url: 'u2', aboutThisBusiness: false, adverse: true, severity: 'severe', quote: '' },
      ] as never,
      [{ url: 'u1', title: 'Founders booked for cheating', query: '', source: 'crustdata' }],
    );
    expect(d.title).toBe('AI flagged 1 serious article');
    expect(d.links).toEqual([{ label: 'Founders booked for cheating', url: 'u1' }]);
  });
  it('founders: says who left and who is ambiguous', () => {
    const d = foundersDone([
      { queryName: 'A B', found: true, currentlyAtCompany: false, leftAt: '2023-02-01', currentCompany: 'NewCo', evidence: [] },
      { queryName: 'C D', found: true, currentlyAtCompany: false, ambiguous: true, evidence: [] },
    ]);
    expect(d.detail).toBe('A B: left in 2023, now at NewCo · C D: name shared by several people');
    expect(d.status).toBe('warn');
  });
  it('network: unknown vs none vs linked', () => {
    expect(networkDone(undefined).status).toBe('warn');
    expect(networkDone([]).title).toBe('Not linked to any earlier application');
  });
});

describe('live feed reducer', () => {
  it('adds, then updates an activity item in place', () => {
    const run: ActivityItem = { key: 'website', source: 'website', title: 'Opening x.in', status: 'running' };
    let s = applyStreamEvent(INITIAL_LIVE_STATE, { type: 'activity', caseId: 'c', item: run, at: 1 });
    s = applyStreamEvent(s, { type: 'activity', caseId: 'c', item: { ...run, title: 'Read 3 pages', status: 'done' }, at: 2 });
    expect(s.activity).toEqual([{ ...run, title: 'Read 3 pages', status: 'done' }]);
    expect(s.startedAt).toBe(1);
  });
});
