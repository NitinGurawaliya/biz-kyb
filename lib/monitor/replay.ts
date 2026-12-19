// Honest demo: replay real Crustdata headcount history month by month (T17, DESIGN 8).
import { M1_HEADCOUNT_DROP, MONITOR_REPLAY_MONTHS, A3_HEADCOUNT_DROP_WINDOW_MONTHS } from '@/lib/config/thresholds';
import type { CompanyProfile, HeadcountPoint } from '@/lib/types';

export interface ReplayEvent {
  kind: 'alert' | 'info';
  signalId?: 'M1';
  message: string;
}
export interface ReplayMonth {
  date: string; // yyyy-mm-dd, month checkpoint
  headcount: number | null;
  /** change vs previous checkpoint, fraction (-0.4 = -40%) */
  changeVsPrev: number | null;
  /** change vs 6 months before this checkpoint */
  changeVs6m: number | null;
  events: ReplayEvent[];
}

function addMonths(d: Date, n: number): Date {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function replayHistory(input: CompanyProfile | HeadcountPoint[], months = MONITOR_REPLAY_MONTHS): ReplayMonth[] {
  const raw = Array.isArray(input) ? input : input?.headcountHistory ?? [];
  const pts = raw
    .filter((p) => p && typeof p.count === 'number' && !Number.isNaN(Date.parse(p.date)))
    .map((p) => ({ t: Date.parse(p.date), count: p.count }))
    .sort((a, b) => a.t - b.t);
  if (pts.length === 0) return [];

  const at = (d: Date): number | null => {
    const t = d.getTime();
    if (t < pts[0].t) return null;
    let v = pts[0].count;
    for (const p of pts) {
      if (p.t <= t) v = p.count;
      else break;
    }
    return v;
  };

  const anchor = new Date(pts[pts.length - 1].t);
  const out: ReplayMonth[] = [];
  let prevHc: number | null = null;
  let prevDropFlag = false;
  let prevGrowFlag = false;
  // start one month before the window so the first checkpoint has a "previous"
  for (let i = months; i >= 0; i--) {
    const d = addMonths(anchor, -i);
    const hc = at(d);
    const base6 = at(addMonths(d, -A3_HEADCOUNT_DROP_WINDOW_MONTHS));
    const vsPrev = hc !== null && prevHc ? (hc - prevHc) / prevHc : null;
    const vs6 = hc !== null && base6 ? (hc - base6) / base6 : null;
    const events: ReplayEvent[] = [];
    const dropFlag = (vsPrev !== null && vsPrev < -M1_HEADCOUNT_DROP) || (vs6 !== null && vs6 < -M1_HEADCOUNT_DROP);
    if (dropFlag && !prevDropFlag) {
      const [pct, ref, base] = vs6 !== null && vs6 < -M1_HEADCOUNT_DROP ? [vs6, `${A3_HEADCOUNT_DROP_WINDOW_MONTHS} months earlier`, base6] : [vsPrev as number, 'the previous check', prevHc];
      events.push({ kind: 'alert', signalId: 'M1', message: `Headcount fell ${Math.round(Math.abs(pct) * 100)}% vs ${ref} (${base} to ${hc})` });
    }
    const growFlag = vs6 !== null && vs6 > M1_HEADCOUNT_DROP;
    if (growFlag && !prevGrowFlag) {
      events.push({ kind: 'info', message: `Headcount grew ${Math.round((vs6 as number) * 100)}% vs ${A3_HEADCOUNT_DROP_WINDOW_MONTHS} months earlier (${base6} to ${hc})` });
    }
    prevDropFlag = dropFlag;
    prevGrowFlag = growFlag;
    if (i < months || prevHc === null) out.push({ date: iso(d), headcount: hc, changeVsPrev: vsPrev, changeVs6m: vs6, events });
    prevHc = hc;
  }
  return out;
}
