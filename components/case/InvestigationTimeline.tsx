import { Search } from 'lucide-react';
import type { AgentStep } from '@/lib/types';

export function InvestigationTimeline({ steps }: { steps: AgentStep[] }) {
  return (
    <section className="rounded-lg border bg-white p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700">
        <Search className="size-4" /> Investigation timeline
      </h3>
      {steps.length === 0 ? (
        <p className="mt-2 text-sm text-slate-400">No follow-up investigation was needed.</p>
      ) : (
        <ol className="mt-3 space-y-3 border-l pl-4">
          {steps.map((s) => (
            <li key={s.index} className="relative text-sm">
              <span className="absolute -left-[22px] top-1 size-2.5 rounded-full bg-indigo-500" />
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono">#{s.index}</span>
                <span className="rounded bg-slate-100 px-1.5 font-mono">{s.tool}</span>
                {s.flag && <span>targets {s.flag}</span>}
                {s.resolvedFlag && <span className="text-emerald-700">resolved {s.resolvedFlag}</span>}
                <span>{s.ms} ms</span>
              </div>
              <p className="mt-0.5 text-slate-800">{s.found}</p>
              {s.evidence.map((e, i) => (
                <div key={i} className="text-xs">
                  {e.url && (
                    <a href={e.url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
                      {e.url}
                    </a>
                  )}
                  {e.quote && <blockquote className="border-l-2 border-slate-300 pl-2 italic text-slate-600">{e.quote}</blockquote>}
                </div>
              ))}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
