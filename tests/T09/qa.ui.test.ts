import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { CaseFile, Signal, Status } from '@/lib/types';
import { groupSignals, GROUP_ORDER, GROUP_LABEL, STATUS_META, DECISION_META, statusCounts } from '@/components/case/helpers';
import { SAMPLE_CASES, getSampleCase } from '@/components/case/sample-case';
import { SignalList } from '@/components/case/SignalList';
import { CaseView } from '@/components/case/CaseView';
import { formFromTestCase, toApplication, validate, EMPTY_FORM, type TestCaseRow } from '@/app/apply/form-utils';

const sig = (id: string, group: Signal['group'], status: Status = 'PASS'): Signal => ({
  id, group, status, severity: 'M', reason: 'r', evidence: status === 'UNKNOWN' ? [] : [{ source: 's', quote: 'q' }],
});

describe('T09 QA helpers', () => {
  it('groupSignals returns all 7 displayed groups, in order, even when empty', () => {
    const g = groupSignals([]);
    expect(g.map((x) => x.group)).toEqual(['E', 'A', 'C', 'B', 'R', 'S', 'N']);
    expect(g.every((x) => x.signals.length === 0)).toBe(true);
    expect(g.map((x) => x.label)).toEqual(['Entity', 'Alive', 'Claims', 'Business model', 'Reputation', 'Sanctions', 'Network']);
  });
  it('groupSignals handles a partial streaming array and preserves arrival order', () => {
    const g = groupSignals([sig('A2', 'A'), sig('E1', 'E'), sig('A1', 'A')]);
    expect(g.find((x) => x.group === 'A')!.signals.map((s) => s.id)).toEqual(['A2', 'A1']);
    expect(g.find((x) => x.group === 'C')!.signals).toEqual([]);
  });
  it('groupSignals does not drop signals from a non-displayed group (M)', () => {
    const total = groupSignals([sig('M1', 'M'), sig('E1', 'E')]).reduce((n, x) => n + x.signals.length, 0);
    expect(total).toBe(2);
  });
  it('status meta covers every status with distinct emoji and colour', () => {
    const st: Status[] = ['PASS', 'WARN', 'FAIL', 'UNKNOWN'];
    expect(st.map((s) => STATUS_META[s].emoji)).toEqual(['✅', '⚠️', '❌', '❔']);
    expect(new Set(st.map((s) => STATUS_META[s].text)).size).toBe(4);
    expect(STATUS_META.PASS.text).toMatch(/emerald|green/);
    expect(STATUS_META.WARN.text).toMatch(/amber|yellow/);
    expect(STATUS_META.FAIL.text).toMatch(/red/);
  });
  it('decision meta covers all decisions', () => {
    expect(Object.keys(DECISION_META).sort()).toEqual(['APPROVE', 'REFER', 'REJECT']);
  });
  it('statusCounts works on partial input', () => {
    expect(statusCounts([sig('E1', 'E', 'FAIL'), sig('E2', 'E', 'UNKNOWN')])).toEqual({ PASS: 0, WARN: 0, FAIL: 1, UNKNOWN: 1 });
  });
  it('GROUP_LABEL has labels for all groups', () => {
    for (const g of GROUP_ORDER) expect(GROUP_LABEL[g]).toBeTruthy();
  });
});

describe('T09 sample cases', () => {
  for (const [id, c] of Object.entries(SAMPLE_CASES)) {
    it(`${id} conforms to CaseFile`, () => {
      const cf: CaseFile = c;
      expect(cf.id).toBe(id);
      expect(['APPROVE', 'REFER', 'REJECT']).toContain(cf.decision);
      expect(cf.trustScore).toBeGreaterThanOrEqual(0);
      expect(cf.trustScore).toBeLessThanOrEqual(100);
      expect(cf.summary.length).toBeGreaterThan(0);
      expect(Array.isArray(cf.humanChecklist)).toBe(true);
      expect(cf.creditsUsed).toBeGreaterThanOrEqual(0);
      expect(typeof cf.timingsMs.total).toBe('number');
      expect(cf.application.founders.length).toBeGreaterThan(0);
    });
    it(`${id}: every non-UNKNOWN signal has evidence; UNKNOWN has none claimed as pass`, () => {
      for (const s of cf(id).signals) {
        if (s.status !== 'UNKNOWN') {
          expect(s.evidence.length, `${s.id} lacks evidence`).toBeGreaterThan(0);
          expect(s.evidence.every((e) => e.url || e.quote), `${s.id} evidence empty`).toBe(true);
        }
        expect(s.reason.length).toBeGreaterThan(0);
      }
    });
    it(`${id}: unique signal ids and covers all 7 groups`, () => {
      const ids = cf(id).signals.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(new Set(cf(id).signals.map((s) => s.group)).size).toBe(7);
    });
    it(`${id}: reasons reference real signals`, () => {
      const ids = new Set(cf(id).signals.map((s) => s.id));
      for (const r of cf(id).reasons ?? []) expect(ids.has(r)).toBe(true);
    });
  }
  it('REJECT sample has a FAIL signal; APPROVE sample has none', () => {
    expect(SAMPLE_CASES['sample-reject'].signals.some((s) => s.status === 'FAIL')).toBe(true);
    expect(SAMPLE_CASES['sample-approve'].signals.some((s) => s.status === 'FAIL')).toBe(false);
  });
  it('unknown id falls back to a sample (documented behaviour)', () => {
    expect(getSampleCase('nope').id).toBe('sample-approve');
  });
});
function cf(id: string) { return SAMPLE_CASES[id]; }

describe('T09 component props accept partial streaming data', () => {
  it('SignalList takes Signal[] (empty and partial)', () => {
    const props: Parameters<typeof SignalList>[0] = { signals: [] };
    const props2: Parameters<typeof SignalList>[0] = { signals: [sig('E1', 'E')] };
    expect(typeof SignalList).toBe('function');
    expect(props.signals.length + props2.signals.length).toBe(1);
  });
  it('CaseView takes a CaseFile', () => {
    const p: Parameters<typeof CaseView>[0] = { caseFile: SAMPLE_CASES['sample-reject'] };
    expect(p.caseFile.decision).toBe('REJECT');
  });
  it('SignalList renders on an empty array without throwing', () => {
    expect(() => SignalList({ signals: [] })).not.toThrow();
  });
});

describe('T09 apply form covers every testset field', () => {
  const rows = JSON.parse(readFileSync('testset/cases.json', 'utf8')) as TestCaseRow[];
  it('every testset row round-trips into an Application with all fields', () => {
    for (const r of rows) {
      const f = formFromTestCase(r);
      const a = toApplication(f);
      expect(a.legalName).toBe(r.legal_name);
      expect(a.website).toBe(r.website);
      expect(a.contactEmail).toBe(r.contact_email ?? '');
      expect(a.declaredCategory).toBe(r.declared_category);
      expect(a.claimedEmployees ?? null).toBe(r.claimed_employees ?? null);
      expect(a.claimedFoundedYear ?? null).toBe(r.claimed_founded_year ?? null);
      expect(a.claimedMonthlyVolumeInr ?? null).toBe(r.claimed_monthly_volume_inr ?? null);
      expect(a.hqCity ?? undefined).toBe(r.hq_city ?? undefined);
      expect(a.founders.map((x) => x.name)).toEqual((r.founders ?? []).map((x) => x.name));
      const v = validate(f); if (r.contact_email) expect(v, `row ${r.id}`).toEqual({}); else expect(Object.keys(v)).toEqual(['contactEmail']);
    }
  });
  it('blank form fails validation on required fields', () => {
    expect(Object.keys(validate(EMPTY_FORM)).sort()).toEqual(['contactEmail', 'declaredCategory', 'legalName', 'website']);
  });
});
