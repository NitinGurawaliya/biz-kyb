import type { ReplayMonth } from '@/lib/monitor/replay';

export function ReplayPanel({ title, months }: { title: string; months: ReplayMonth[] }) {
  const pct = (v: number | null) => (v === null ? '-' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`);
  return (
    <div className="rounded-xl bg-white ring-1 ring-slate-200 p-4">
      <h3 className="text-sm font-semibold">History replay: {title}</h3>
      <p className="mb-3 text-xs text-slate-500">Alerts TrustGate would have raised over the last {Math.max(months.length - 1, 0)} months, from real Crustdata headcount history.</p>
      {months.length === 0 ? (
        <p className="text-sm text-slate-500">No headcount history available.</p>
      ) : (
        <ol className="space-y-1 text-sm">
          {months.map((m) => (
            <li key={m.date} className="flex flex-wrap items-baseline gap-x-3">
              <span className="w-24 font-mono text-xs text-slate-500">{m.date}</span>
              <span className="w-20 tabular-nums">{m.headcount ?? '-'} staff</span>
              <span className="w-24 text-xs text-slate-500">6m {pct(m.changeVs6m)}</span>
              {m.events.length === 0 ? (
                <span className="text-xs text-slate-400">no alert</span>
              ) : (
                m.events.map((e, i) => (
                  <span key={i} className={e.kind === 'alert' ? 'rounded bg-red-50 px-2 py-0.5 text-xs text-red-700' : 'rounded bg-sky-50 px-2 py-0.5 text-xs text-sky-700'}>
                    {e.signalId ? `${e.signalId} ` : 'Info '}
                    {e.message}
                  </span>
                ))
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
