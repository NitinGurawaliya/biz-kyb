import { ArrowDownRight, ExternalLink, Quote } from 'lucide-react';
import type { Decision, Evidence, Signal } from '@/lib/types';
import { STATUS_STYLE, STATUS_WORD, issues, prettyUrl, sourceLabel, tidyEvidence } from './present';

/** Checks that best show a business is genuine, in the order a reviewer cares about. */
const CONFIRM_ORDER = ['E1', 'A1', 'A3', 'B1', 'C5', 'R1', 'S1', 'N1'];

/** The most telling piece of evidence: a quote with a link, else a link, else a quote. */
function bestEvidence(s: Signal): Evidence | undefined {
  const ev = tidyEvidence(s.evidence);
  return ev.find((e) => e.quote && e.url) ?? ev.find((e) => e.url && e.title) ?? ev.find((e) => e.quote) ?? ev[0];
}

function EvidenceLine({ e }: { e: Evidence }) {
  const quote = e.quote && e.quote !== e.title ? e.quote : undefined;
  return (
    <div className="mt-3 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">
      {e.title && <p className="text-sm font-medium text-slate-800">{e.title}</p>}
      {quote && (
        <p className="flex gap-2 text-sm leading-relaxed text-slate-700">
          <Quote className="mt-0.5 size-3.5 shrink-0 text-slate-400" />
          <span className="line-clamp-3">{quote}</span>
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        <span>{sourceLabel(e.source)}</span>
        {e.url && (
          <a href={e.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate text-indigo-600 hover:underline">
            {prettyUrl(e.url)} <ExternalLink className="size-3 shrink-0" />
          </a>
        )}
      </div>
    </div>
  );
}

/** The 2–3 findings that decided the case, each with its proof. For an approval: what was confirmed. */
export function KeyEvidence({ decision, signals }: { decision: Decision; signals: Signal[] }) {
  const flagged = issues(signals).slice(0, 3);
  const confirmed = CONFIRM_ORDER.map((id) => signals.find((s) => s.id === id && s.status === 'PASS')).filter((s): s is Signal => !!s).slice(0, 4);
  const showIssues = decision !== 'APPROVE' && flagged.length > 0;
  const list = showIssues ? flagged : confirmed;
  if (!list.length) return null;
  return (
    <section aria-label="Key evidence">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-500">
        {showIssues ? 'What decided it' : 'What we confirmed'}
      </h2>
      <div className={`grid gap-3 ${list.length > 2 ? 'lg:grid-cols-3' : list.length === 2 ? 'md:grid-cols-2' : ''} ${!showIssues && list.length === 4 ? 'lg:grid-cols-2' : ''}`}>
        {list.map((s) => {
          const e = bestEvidence(s);
          const st = STATUS_STYLE[s.status];
          return (
            <article key={s.id} className="flex flex-col rounded-xl bg-white p-4 ring-1 ring-slate-200">
              <div className="flex items-center justify-between gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${st.pill}`}>{STATUS_WORD[s.status]}</span>
                <a href={`#check-${s.id}`} className="inline-flex items-center gap-0.5 text-xs text-slate-400 hover:text-indigo-600">
                  {s.id} <ArrowDownRight className="size-3" />
                </a>
              </div>
              <h3 className="mt-2 font-semibold text-slate-900">{s.label ?? s.id}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">{s.reason}</p>
              {e && <EvidenceLine e={e} />}
            </article>
          );
        })}
      </div>
    </section>
  );
}
