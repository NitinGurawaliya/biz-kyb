import { CheckCircle2, AlertTriangle, XCircle, HelpCircle, ChevronDown, ExternalLink, Loader2 } from 'lucide-react';
import type { Evidence, Signal, Status } from '@/lib/types';
import { STEPS, STATUS_STYLE, STATUS_WORD, byConcern, prettyUrl, readableFields, sourceLabel, stepOutcome, tidyEvidence, worstStatus } from './present';
import { groupSignals } from './helpers';

const ICON: Record<Status, React.ComponentType<{ className?: string }>> = {
  PASS: CheckCircle2,
  WARN: AlertTriangle,
  FAIL: XCircle,
  UNKNOWN: HelpCircle,
};

function EvidenceItem({ e }: { e: Evidence }) {
  return (
    <li className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
      {e.quote && <p className="text-slate-700">“{e.quote}”</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        <span>{sourceLabel(e.source)}</span>
        {e.url && (
          <a href={e.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-600 hover:underline" title={e.url}>
            {prettyUrl(e.url)} <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </li>
  );
}

function CheckRow({ s, animate }: { s: Signal; animate?: boolean }) {
  const st = STATUS_STYLE[s.status];
  const Icon = ICON[s.status];
  const evidence = tidyEvidence(s.evidence);
  const fields = readableFields(s.observed);
  const hasDetail = evidence.length > 0 || fields.length > 0 || s.expected !== undefined;
  return (
    <li
      id={`check-${s.id}`}
      data-status={s.status}
      className={`scroll-mt-24 py-3${animate ? ' animate-in fade-in slide-in-from-bottom-1 duration-500' : ''}`}
    >
      <div className="flex items-start gap-3">
        <Icon className={`mt-0.5 size-5 shrink-0 ${st.text}`} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-slate-900">{s.label ?? s.id}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${st.pill}`}>{STATUS_WORD[s.status]}</span>
            {s.severity === 'H' && (s.status === 'FAIL' || s.status === 'WARN') && (
              <span className="text-[11px] font-medium uppercase tracking-wide text-red-600">High impact</span>
            )}
            <span className="ml-auto font-mono text-[11px] text-slate-400">{s.id}</span>
          </div>
          <p className="mt-0.5 text-sm leading-relaxed text-slate-600">{s.reason}</p>

          {hasDetail && (
            <details className="group/ev mt-1.5">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800">
                <ChevronDown className="size-3.5 transition-transform group-open/ev:rotate-180" />
                {evidence.length > 0 ? `Show evidence (${evidence.length})` : 'Show details'}
              </summary>
              <div className="mt-2 space-y-2">
                {(fields.length > 0 || s.expected !== undefined) && (
                  <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 rounded-lg border border-slate-100 px-3 py-2 text-xs">
                    {fields.map((f) => (
                      <div key={f.label} className="contents">
                        <dt className="text-slate-500">{f.label}</dt>
                        <dd className="break-words text-slate-800">{f.value}</dd>
                      </div>
                    ))}
                    {s.expected !== undefined && (
                      <div className="contents">
                        <dt className="text-slate-500">What we expect</dt>
                        <dd className="text-slate-800">{typeof s.expected === 'string' ? s.expected : JSON.stringify(s.expected)}</dd>
                      </div>
                    )}
                  </dl>
                )}
                {evidence.length > 0 && (
                  <ul className="space-y-1.5">
                    {evidence.slice(0, 6).map((e, i) => (
                      <EvidenceItem key={i} e={e} />
                    ))}
                    {evidence.length > 6 && <li className="text-xs text-slate-500">+ {evidence.length - 6} more</li>}
                  </ul>
                )}
              </div>
            </details>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * The investigation as numbered steps, one per question. Accepts a growing array during a live run:
 * steps with no checks yet show "Checking…". Steps with a problem open by default.
 */
/** Screening steps that only matter when they hit: shown as one compact line each when clean. */
const QUIET_WHEN_CLEAN = new Set(['S', 'N']);
const QUIET_TITLE: Record<string, string> = { S: 'Sanctions lists', N: 'Past applications' };

function isQuiet(group: string, all: Signal[]): boolean {
  const real = all.filter((s) => !s.notApplicable);
  return QUIET_WHEN_CLEAN.has(group) && real.length > 0 && real.every((s) => s.status === 'PASS');
}

function QuietScreening({ groups }: { groups: { group: string; signals: Signal[] }[] }) {
  if (!groups.length) return null;
  return (
    <li className="rounded-xl bg-white p-4 ring-1 ring-slate-200" aria-label="Screening with nothing found">
      <div className="mb-2 text-sm font-semibold text-slate-900">Screening: nothing found</div>
      <ul className="space-y-1.5">
        {groups.map(({ group, signals }) => (
          <li key={group} className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <span className="text-slate-600">
              <span className="font-medium text-slate-800">{QUIET_TITLE[group]}:</span>{' '}
              {group === 'N' ? (
                <span id={`check-${signals[0]?.id}`}>
                  No earlier application shares this phone, email, founder, address, tracking IDs or website text.
                </span>
              ) : signals.filter((s) => !s.notApplicable).every((s) => /^Not on the OFAC or UN sanctions lists\. Checked: /.test(s.reason)) ? (
                <span id={`check-${signals[0]?.id}`}>
                  Not on the OFAC or UN sanctions lists. Checked:{' '}
                  {signals.filter((s) => !s.notApplicable).map((s) => s.reason.replace(/^.*Checked: /, '').replace(/\.$/, '')).join(', ')}.
                </span>
              ) : (
                signals.filter((s) => !s.notApplicable).map((s) => (
                  <span key={s.id} id={`check-${s.id}`}>
                    {(/^No sanctions match/.test(s.reason) ? `${s.id === 'S2' ? 'Founders are' : 'The business is'} not on the OFAC or UN sanctions lists` : s.reason).replace(/\.?$/, '. ')}
                  </span>
                ))
              )}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

export function SignalList({ signals, animate }: { signals: Signal[]; animate?: boolean }) {
  const byGroup = new Map(groupSignals(signals).map((g) => [g.group, g.signals]));
  const quiet = STEPS.filter((st) => isQuiet(st.group, byGroup.get(st.group) ?? [])).map((st) => ({ group: st.group, signals: byGroup.get(st.group) ?? [] }));
  const shown = STEPS.filter((st) => !quiet.some((q) => q.group === st.group));
  return (
    <ol className="relative space-y-3" aria-label="Investigation steps">
      {shown.map((step, i) => {
        const all = [...(byGroup.get(step.group) ?? [])].sort(byConcern);
        const list = all.filter((s) => !s.notApplicable);
        const notClaimed = all.filter((s) => s.notApplicable);
        const worst = worstStatus(all);
        const hasIssue = worst === 'FAIL' || worst === 'WARN';
        const pending = all.length === 0;
        const node = pending || !worst ? 'ring-slate-200 bg-white text-slate-400' : STATUS_STYLE[worst].ring;
        return (
          <li key={step.group} data-group={step.group} className="relative">
            {i < shown.length - 1 && <span className="absolute left-[19px] top-12 -bottom-3 w-px bg-slate-200" aria-hidden />}
            <details open={hasIssue || undefined} className="group rounded-xl bg-white ring-1 ring-slate-200 open:shadow-sm">
              <summary className="flex cursor-pointer list-none items-center gap-4 p-4">
                <span className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ring-2 ${node}`}>
                  {pending ? <Loader2 className={`size-4 ${animate ? 'animate-spin' : ''}`} /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900">{step.question}</div>
                  <div className={`text-sm ${pending ? 'text-slate-400' : worst ? STATUS_STYLE[worst].text : 'text-slate-500'}`}>
                    {pending ? (animate ? 'Checking…' : 'pending…') : stepOutcome(all)}
                  </div>
                </div>
                <ChevronDown className="size-5 shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
              </summary>
              <div className="border-t border-slate-100 px-4 pb-2 pl-[4.5rem]">
                <div className="pt-3 text-xs text-slate-500">Looked at: {step.sources}</div>
                {pending ? (
                  <p className="py-3 text-sm text-slate-400">No results yet.</p>
                ) : (
                  <>
                    {list.length > 0 && (
                      <ul className="divide-y divide-slate-100">
                        {list.map((s) => (
                          <CheckRow key={s.id} s={s} animate={animate} />
                        ))}
                      </ul>
                    )}
                    {notClaimed.length > 0 && (
                      <p className={`py-3 text-sm text-slate-400${list.length ? ' border-t border-slate-100' : ''}`} data-not-applicable>
                        Not claimed on the application or website, so nothing to verify:{' '}
                        {notClaimed.map((s) => s.label ?? s.id).join(', ').toLowerCase()}.
                      </p>
                    )}
                  </>
                )}
              </div>
            </details>
          </li>
        );
      })}
      <QuietScreening groups={quiet} />
    </ol>
  );
}
