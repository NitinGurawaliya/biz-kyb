import { BadgeCheck, Bot, ExternalLink, Globe, Loader2, Search, UserSearch } from 'lucide-react';
import type { AgentStep } from '@/lib/types';
import { CHECK_NAME, prettyUrl, tidyEvidence } from '@/components/case/present';

const TOOL_META: Record<AgentStep['tool'], { label: string; verb: string; Icon: typeof Search }> = {
  crustdata_web_search: { label: 'Web search', verb: 'Searched the web for', Icon: Search },
  crustdata_person_search: { label: 'Person search', verb: 'Looked up', Icon: UserSearch },
  firecrawl_scrape: { label: 'Page read', verb: 'Read the page', Icon: Globe },
  none: { label: 'Reasoning', verb: 'Reviewed', Icon: Bot },
};

function inputText(step: AgentStep): string {
  const i = step.input;
  if (typeof i.query === 'string') return i.query;
  if (typeof i.url === 'string') return i.url;
  if (typeof i.name === 'string') return `${i.name}${typeof i.company === 'string' && i.company ? ` at ${i.company}` : ''}`;
  return JSON.stringify(i);
}

function seconds(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

/** What the AI investigator did, one tool call per step, in plain sentences. */
export function InvestigationTimeline({ steps, running }: { steps: AgentStep[]; running?: boolean }) {
  return (
    <section className="rounded-xl bg-white ring-1 ring-slate-200" aria-label="Investigation timeline">
      <div className="flex items-center gap-3 border-b border-slate-100 p-4">
        <span className="flex size-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 ring-2 ring-indigo-200">
          {running ? <Loader2 className="size-4 animate-spin" aria-label="running" /> : <Bot className="size-5" />}
        </span>
        <div>
          <h3 className="font-semibold text-slate-900">Follow-up by the AI investigator</h3>
          <p className="text-sm text-slate-500">
            {steps.length === 0
              ? running
                ? 'Digging into the open questions…'
                : 'No follow-up investigation was needed.'
              : `Made ${steps.length} extra lookup${steps.length === 1 ? '' : 's'} to settle open questions. It gathers evidence only; the rules decide.`}
          </p>
        </div>
      </div>
      {steps.length > 0 && (
        <ol className="space-y-4 p-4">
          {steps.map((s) => {
            const { label, verb, Icon } = TOOL_META[s.tool];
            const evidence = tidyEvidence(s.evidence);
            return (
              <li key={s.index} className="flex gap-3 text-sm">
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                  <Icon className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="sr-only">{label}</span>
                    <span className="text-slate-900">
                      {verb} <span className="font-medium">{/^["“]/.test(inputText(s)) ? inputText(s) : `“${inputText(s)}”`}</span>
                    </span>
                    {s.flag && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">about {CHECK_NAME[s.flag] ?? s.flag}</span>}
                    <span className="ml-auto text-[11px] text-slate-400">
                      {label} · {seconds(s.ms)}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">{s.found}</p>
                  {s.resolvedFlag && (
                    <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                      <BadgeCheck className="size-3.5" /> resolved {s.resolvedFlag}
                    </p>
                  )}
                  {evidence.length > 0 && (
                    <ul className="mt-2 space-y-1.5">
                      {evidence.map((e, i) => (
                        <li key={i} className="rounded-lg bg-slate-50 px-3 py-2 text-xs">
                          {e.quote && <p className="text-sm text-slate-700">“{e.quote}”</p>}
                          {e.url && (
                            <a href={e.url} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-indigo-600 hover:underline" title={e.url}>
                              {prettyUrl(e.url)} <ExternalLink className="size-3" />
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
