// Decision rules (DESIGN 5). Deterministic, no AI.
import type { Decision, RuleResult, Signal } from '@/lib/types';
import {
  CORE_SIGNALS,
  REFER_MIN_WARNS,
  REJECT_MIN_OTHER_FAILS,
  SCORE_PENALTY_FAIL,
  SCORE_PENALTY_FAIL_H,
  SCORE_PENALTY_WARN,
  SCORE_START,
} from '@/lib/config/thresholds';

const LABELS: Record<string, string> = {
  E1: 'company found', E2: 'name and domain agree', E3: 'company identity', A1: 'website live', A2: 'domain age',
  A3: 'headcount trend', A4: 'web traffic', A5: 'recent activity', A6: 'dormant company takeover',
  C1: 'employee claim', C2: 'founding year claim', C3: 'founders', C4: 'volume claim', C5: 'founder employment', C6: 'founder track record',
  B1: 'sells what it declared', B2: 'prohibited items', B3: 'required policies', B4: 'contact details',
  B5: 'placeholder site', B6: 'industry risk tier', R1: 'adverse media', R2: 'review sentiment',
  R3: 'complaint pattern', S1: 'sanctions (business)', S2: 'sanctions (founders)',
  N1: 'linked application (contact)', N2: 'linked application (founder/address)', N3: 'website template reuse',
};

const label = (s: Signal) => LABELS[s.id] ?? s.label ?? s.id;
const isCore = (s: Signal) => (CORE_SIGNALS as readonly string[]).includes(s.id);
const isHigh = (s: Signal) => s.status === 'FAIL' && s.severity === 'H';
const isB6High = (s: Signal) =>
  s.id === 'B6' && (s.status === 'FAIL' || (s.observed as { riskTier?: string } | null)?.riskTier === 'high');
const isSanctionPossible = (s: Signal) => (s.id === 'S1' || s.id === 'S2') && s.status === 'WARN';
/** A founder's bad history always goes to a human, never rejects on its own (name matches can be wrong). */
const isFounderFlag = (s: Signal) => s.id === 'C6' && s.status === 'WARN';

function action(s: Signal): string {
  const why = s.reason ? ` (${s.reason})` : '';
  if (s.status === 'UNKNOWN') return `${s.id}: manually verify ${label(s)}, automated check was inconclusive${why}`;
  if (isSanctionPossible(s)) return `${s.id}: review possible sanctions match${why}; confirm or clear the name`;
  if (isFounderFlag(s)) return `${s.id}: review the founders' track record${why}; confirm it is the same person before acting`;
  if (isB6High(s)) return `${s.id}: high-risk industry, confirm licences and risk appetite before onboarding${why}`;
  if (s.status === 'FAIL') return `${s.id}: investigate ${label(s)}${why}`;
  return `${s.id}: confirm ${label(s)}${why}`;
}

export function decide(signals: Signal[]): RuleResult {
  const failH = signals.filter(isHigh);
  const failO = signals.filter((s) => s.status === 'FAIL' && s.severity !== 'H' && !isB6High(s));
  const b6 = signals.filter((s) => isB6High(s));
  const warns = signals.filter((s) => s.status === 'WARN' && !isB6High(s));
  const coreUnknown = signals.filter((s) => s.status === 'UNKNOWN' && isCore(s));
  const sanc = signals.filter(isSanctionPossible);
  const founderFlags = signals.filter(isFounderFlag);

  // B6 FAIL counts as a normal FAIL for scoring but forces REFER only (never reject).
  const rejects = failH.length > 0 || failO.length >= REJECT_MIN_OTHER_FAILS;
  const refers =
    failO.length > 0 || warns.length >= REFER_MIN_WARNS || coreUnknown.length > 0 || b6.length > 0 || sanc.length > 0 || founderFlags.length > 0;
  const decision: Decision = rejects ? 'REJECT' : refers ? 'REFER' : 'APPROVE';

  const fails = signals.filter((s) => s.status === 'FAIL');
  const failHCount = failH.length;
  const trustScore = Math.max(
    0,
    SCORE_START -
      SCORE_PENALTY_FAIL_H * failHCount -
      SCORE_PENALTY_FAIL * (fails.length - failHCount) -
      SCORE_PENALTY_WARN * signals.filter((s) => s.status === 'WARN').length,
  );

  const ordered = [...failH, ...failO, ...b6, ...sanc, ...founderFlags, ...warns, ...coreUnknown];
  const seen = new Set<string>();
  const drivers = ordered.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
  const reasons = drivers.map((s) => s.id);
  const humanChecklist = drivers.map(action);

  return { decision, trustScore, humanChecklist, reasons };
}
