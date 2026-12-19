import type { Decision, Signal, SignalGroup, Status } from '@/lib/types';

export const GROUP_ORDER: SignalGroup[] = ['E', 'A', 'C', 'B', 'R', 'S', 'N'];

export const GROUP_LABEL: Record<SignalGroup, string> = {
  E: 'Entity',
  A: 'Alive',
  C: 'Claims',
  B: 'Business model',
  R: 'Reputation',
  S: 'Sanctions',
  N: 'Network',
  M: 'Monitoring',
};

export const STATUS_META: Record<Status, { emoji: string; label: string; text: string; bg: string }> = {
  PASS: { emoji: '✅', label: 'Pass', text: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' },
  WARN: { emoji: '⚠️', label: 'Warn', text: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
  FAIL: { emoji: '❌', label: 'Fail', text: 'text-red-700', bg: 'bg-red-50 border-red-200' },
  UNKNOWN: { emoji: '❔', label: 'Unknown', text: 'text-slate-500', bg: 'bg-slate-50 border-slate-200' },
};

export const DECISION_META: Record<Decision, { label: string; text: string; bg: string; bar: string }> = {
  APPROVE: { label: 'APPROVE', text: 'text-emerald-800', bg: 'bg-emerald-50 border-emerald-300', bar: 'bg-emerald-500' },
  REFER: { label: 'REFER', text: 'text-amber-800', bg: 'bg-amber-50 border-amber-300', bar: 'bg-amber-500' },
  REJECT: { label: 'REJECT', text: 'text-red-800', bg: 'bg-red-50 border-red-300', bar: 'bg-red-500' },
};

/** Group signals by group, preserving arrival order within a group. Always returns every displayed group. */
export function groupSignals(signals: Signal[]): { group: SignalGroup; label: string; signals: Signal[] }[] {
  const groups = GROUP_ORDER.map((g) => ({
    group: g,
    label: GROUP_LABEL[g],
    signals: signals.filter((s) => s.group === g),
  }));
  const extra = signals.filter((s) => !GROUP_ORDER.includes(s.group));
  if (extra.length) {
    const g = extra[0].group;
    groups.push({ group: g, label: GROUP_LABEL[g], signals: extra });
  }
  return groups;
}

export function formatValue(v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export function statusCounts(signals: Signal[]): Record<Status, number> {
  const c: Record<Status, number> = { PASS: 0, WARN: 0, FAIL: 0, UNKNOWN: 0 };
  for (const s of signals) c[s.status]++;
  return c;
}

export function topReason(signals: Signal[]): string {
  const rank: Record<Status, number> = { FAIL: 0, WARN: 1, UNKNOWN: 2, PASS: 3 };
  const sev = { H: 0, M: 1, L: 2 } as const;
  const sorted = [...signals]
    .filter((s) => s.status === 'FAIL' || s.status === 'WARN')
    .sort((a, b) => rank[a.status] - rank[b.status] || sev[a.severity] - sev[b.severity]);
  return sorted[0] ? `${sorted[0].id}: ${sorted[0].reason}` : 'No adverse signals';
}
