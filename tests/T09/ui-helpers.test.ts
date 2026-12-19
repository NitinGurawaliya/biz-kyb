import { describe, it, expect } from 'vitest';
import { groupSignals, GROUP_ORDER, STATUS_META, topReason, statusCounts } from '@/components/case/helpers';
import { SAMPLE_CASES, getSampleCase, sampleApprove, sampleReject } from '@/components/case/sample-case';
import { EMPTY_FORM, formFromTestCase, toApplication, validate } from '@/app/apply/form-utils';
import cases from '@/testset/cases.json';
import type { CaseFile } from '@/lib/types';

describe('sample cases', () => {
  for (const c of Object.values(SAMPLE_CASES) as CaseFile[]) {
    it(`${c.id}: every signal has evidence or is UNKNOWN`, () => {
      for (const s of c.signals) {
        if (s.status !== 'UNKNOWN') expect(s.evidence.length, s.id).toBeGreaterThan(0);
        expect(s.evidence.every((e) => e.url || e.quote), s.id).toBe(true);
      }
    });
    it(`${c.id}: covers all groups E,A,C,B,R,S,N with mixed statuses`, () => {
      const groups = new Set(c.signals.map((s) => s.group));
      for (const g of GROUP_ORDER) expect(groups.has(g), g).toBe(true);
      expect(new Set(c.signals.map((s) => s.status)).size).toBeGreaterThan(2);
      expect(c.investigation).toHaveLength(2);
      expect(c.trustScore).toBeGreaterThanOrEqual(0);
      expect(c.trustScore).toBeLessThanOrEqual(100);
    });
  }
  it('unknown id falls back to approve; decisions differ', () => {
    expect(getSampleCase('nope').id).toBe('sample-approve');
    expect(sampleApprove.decision).toBe('APPROVE');
    expect(sampleReject.decision).toBe('REJECT');
    expect(sampleReject.links).toHaveLength(2);
  });
});

describe('helpers', () => {
  it('groups incrementally and keeps empty groups', () => {
    const g = groupSignals(sampleApprove.signals.slice(0, 2));
    expect(g.map((x) => x.group)).toEqual(GROUP_ORDER);
    expect(g[0].signals).toHaveLength(2);
    expect(g[1].signals).toHaveLength(0);
  });
  it('status meta and counts', () => {
    expect(STATUS_META.PASS.emoji).toBe('✅');
    expect(STATUS_META.UNKNOWN.emoji).toBe('❔');
    expect(statusCounts(sampleReject.signals).FAIL).toBeGreaterThan(0);
  });
  it('topReason prefers FAIL with high severity', () => {
    expect(topReason(sampleReject.signals)).toMatch(/^(C2|B2|R1|N1)/);
    expect(topReason([])).toBe('No adverse signals');
  });
});

describe('apply form utils', () => {
  it('validates required fields', () => {
    expect(Object.keys(validate(EMPTY_FORM)).sort()).toEqual(['contactEmail', 'declaredCategory', 'legalName', 'website']);
  });
  it('maps every test case to a valid application', () => {
    for (const row of cases as never[]) {
      const f = formFromTestCase(row);
      const errs = validate(f);
      expect(Object.keys(errs).every((k) => k === 'contactEmail')).toBe(true); // some cases deliberately omit email
      const app = toApplication(f);
      expect(Array.isArray(app.founders)).toBe(true);
    }
  });
});
