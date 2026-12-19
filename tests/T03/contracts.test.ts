import { describe, it, expect } from 'vitest';
import * as T from '@/lib/config/thresholds';
import { SIGNALS } from '@/lib/signals/index';
import type { Signal } from '@/lib/types';

describe('T03 contracts', () => {
  it('thresholds match DESIGN 4–5 starting values', () => {
    expect(T.C1_EMPLOYEE_RATIO_WARN).toBe(3);
    expect(T.C1_EMPLOYEE_RATIO_FAIL).toBe(10);
    expect(T.C4_MAX_INR_PER_VISIT).toBe(5000);
    expect(T.S_STRONG_MATCH).toBe(0.9);
    expect(T.S_POSSIBLE_MATCH).toBe(0.7);
    expect(T.N3_TEXT_OVERLAP_LINK).toBe(0.8);
    expect(T.SCORE_PENALTY_FAIL_H).toBe(25);
    expect(T.HTTP_TIMEOUT_MS).toBe(10_000);
  });
  it('registry starts as an array', () => {
    expect(Array.isArray(SIGNALS)).toBe(true);
  });
  it('Signal type accepts the contract shape', () => {
    const s: Signal = { id: 'E1', group: 'E', status: 'UNKNOWN', severity: 'L', reason: 'x', evidence: [] };
    expect(s.status).toBe('UNKNOWN');
  });
});
