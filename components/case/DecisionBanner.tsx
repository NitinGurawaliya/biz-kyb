import { CheckCircle2, CircleAlert, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import type { Decision, Signal } from '@/lib/types';
import { DECISION_COPY, STATUS_STYLE, counts, issues } from './present';

const DECISION_ICON = { APPROVE: CheckCircle2, REFER: CircleAlert, REJECT: XCircle } as const;

function ScoreRing({ score, decision }: { score: number; decision: Decision }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const stroke = { APPROVE: '#10b981', REFER: '#f59e0b', REJECT: '#ef4444' }[decision];
  return (
    <div className="relative size-24 shrink-0" role="img" aria-label={`Trust score ${score} out of 100`}>
      <svg viewBox="0 0 80 80" className="size-24 -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="#e2e8f0" strokeWidth="7" />
        <circle cx="40" cy="40" r={r} fill="none" stroke={stroke} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold text-slate-900">{score}</span>
        <span className="text-[10px] uppercase tracking-wide text-slate-500">Trust</span>
      </div>
    </div>
  );
}

/** The verdict at the top of a case: decision in plain words, score, summary, and the reasons behind it. */
export function DecisionBanner({
  decision,
  trustScore,
  summary,
  title,
  signals,
  hideWhy,
}: {
  decision?: Decision | null;
  trustScore?: number | null;
  summary?: string;
  title?: string;
  signals?: Signal[];
  /** The case page shows the reasons as evidence cards instead. */
  hideWhy?: boolean;
}) {
  if (!decision) {
    return (
      <section className="flex items-center gap-4 rounded-2xl bg-white p-6 ring-1 ring-slate-200">
        <Loader2 className="size-6 animate-spin text-indigo-500" />
        <div>
          <div className="text-lg font-semibold text-slate-900">{title ?? 'Investigating…'}</div>
          <div className="text-sm text-slate-500">The verdict appears once every check has run.</div>
        </div>
      </section>
    );
  }
  const d = DECISION_COPY[decision];
  const Icon = DECISION_ICON[decision];
  const score = Math.max(0, Math.min(100, trustScore ?? 0));
  const why = signals && !hideWhy ? issues(signals).slice(0, 4) : [];
  const n = signals ? counts(signals) : null;

  return (
    <section className={`overflow-hidden rounded-2xl ring-1 ${d.soft}`} aria-label="Verdict">
      <div className={`h-1.5 ${d.accent}`} />
      <div className="bg-white/70 p-6">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-start gap-3">
            <Icon className={`mt-1 size-8 shrink-0 ${d.tone}`} />
            <div>
              <div className="text-xs font-medium uppercase tracking-wider text-slate-500">{title ?? 'Recommendation'}</div>
              <div className={`text-3xl font-semibold tracking-tight ${d.tone}`}>{d.word}</div>
              <div className="mt-0.5 text-sm text-slate-600">{d.line}</div>
            </div>
          </div>
          <ScoreRing score={score} decision={decision} />
        </div>

        {summary && <p className="mt-5 max-w-3xl text-[15px] leading-relaxed text-slate-700">{summary}</p>}

        {why.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              <ShieldAlert className="size-4" /> Why
            </div>
            <ul className="space-y-1.5">
              {why.map((s) => (
                <li key={s.id}>
                  <a href={`#check-${s.id}`} className="group flex items-start gap-2.5 rounded-lg px-2 py-1.5 -mx-2 hover:bg-white">
                    <span className={`mt-1.5 size-2 shrink-0 rounded-full ${STATUS_STYLE[s.status].dot}`} />
                    <span className="text-sm text-slate-800">
                      <span className="font-medium">{s.label ?? s.id}:</span> {s.reason}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {n && (
          <div className="mt-5 flex flex-wrap gap-2 text-xs">
            {n.FAIL > 0 && <span className={`rounded-full px-2.5 py-1 ring-1 ${STATUS_STYLE.FAIL.pill}`}>{n.FAIL} failed</span>}
            {n.WARN > 0 && <span className={`rounded-full px-2.5 py-1 ring-1 ${STATUS_STYLE.WARN.pill}`}>{n.WARN} need a look</span>}
            <span className={`rounded-full px-2.5 py-1 ring-1 ${STATUS_STYLE.PASS.pill}`}>{n.PASS} passed</span>
            {n.UNKNOWN > 0 && <span className={`rounded-full px-2.5 py-1 ring-1 ${STATUS_STYLE.UNKNOWN.pill}`}>{n.UNKNOWN} couldn&apos;t be checked</span>}
          </div>
        )}
      </div>
    </section>
  );
}
