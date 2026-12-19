'use client';

import { useEffect, useReducer, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, Loader2 } from 'lucide-react';
import type { Signal, StreamEvent } from '@/lib/types';
import { ActivityFeed } from '@/components/agent/ActivityFeed';
import { InvestigationTimeline } from '@/components/agent/InvestigationTimeline';
import { SimpleCase } from './SimpleCase';
import { ReviewPanel } from './ReviewPanel';
import { DECISION_COPY, STATUS_STYLE, STEPS, counts, worstStatus } from './present';
import { INITIAL_LIVE_STATE, applyStreamEvent, currentStage, type LiveState } from './live-state';

const EVENT_TYPES = ['started', 'stage_started', 'activity', 'signal', 'agent_step', 'decision', 'summary', 'done', 'error'] as const;

function useElapsed(running: boolean, startedAt?: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [running]);
  return startedAt ? Math.max(0, now - startedAt) : 0;
}

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

/** The seven questions, ticking off as their checks arrive. */
function Questions({ signals }: { signals: Signal[] }) {
  return (
    <ol className="space-y-2.5">
      {STEPS.map((step) => {
        const mine = signals.filter((s) => s.group === step.group);
        const worst = worstStatus(mine);
        const done = mine.length > 0;
        return (
          <li key={step.group} className="flex items-start gap-2.5 text-sm">
            <span className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full ring-1 ${done ? STATUS_STYLE[worst ?? 'PASS'].ring : 'bg-white text-slate-300 ring-slate-200'}`}>
              {done ? <span className={`size-2 rounded-full ${STATUS_STYLE[worst ?? 'PASS'].dot}`} /> : <span className="size-1.5 rounded-full bg-slate-300" />}
            </span>
            <span className={done ? 'text-slate-800' : 'text-slate-400'}>{step.question}</span>
          </li>
        );
      })}
    </ol>
  );
}

function LiveVerdict({ state, elapsed }: { state: LiveState; elapsed: number }) {
  const n = counts(state.signals);
  const d = state.decision ? DECISION_COPY[state.decision] : null;
  return (
    <section className="overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200" aria-label="Live verdict">
      <div className={`h-1.5 ${d ? d.accent : 'animate-pulse bg-indigo-500'}`} />
      <div className="space-y-5 p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Verdict</p>
            <p className={`mt-1 text-2xl font-semibold ${d ? d.tone : 'text-slate-900'}`}>{d ? d.word : 'Investigating…'}</p>
            {d && state.trustScore !== undefined && <p className="text-sm text-slate-500">Trust score {state.trustScore}/100</p>}
          </div>
          <div className="text-right">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Elapsed</p>
            <p className="mt-1 font-mono text-2xl tabular-nums text-slate-900">{clock(elapsed)}</p>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2 text-center">
          {(
            [
              ['PASS', 'passed'],
              ['WARN', 'warnings'],
              ['FAIL', 'failed'],
              ['UNKNOWN', 'unclear'],
            ] as const
          ).map(([k, label]) => (
            <div key={k} className={`rounded-lg px-1 py-2 ring-1 ${STATUS_STYLE[k].pill}`}>
              <div className="text-lg font-semibold tabular-nums">{n[k]}</div>
              <div className="text-[11px]">{label}</div>
            </div>
          ))}
        </div>
        <div>
          <p className="mb-2.5 text-xs font-medium uppercase tracking-wider text-slate-500">Questions answered</p>
          <Questions signals={state.signals} />
        </div>
      </div>
    </section>
  );
}

export function LiveCase({ caseId }: { caseId: string }) {
  const [state, dispatch] = useReducer(applyStreamEvent, INITIAL_LIVE_STATE as LiveState);
  const [closed, setClosed] = useState(false);
  const elapsed = useElapsed(!state.done && !state.error && !closed, state.startedAt);

  useEffect(() => {
    const es = new EventSource(`/api/verify/stream?id=${encodeURIComponent(caseId)}`);
    const handler = (m: MessageEvent) => {
      try {
        const ev = JSON.parse(m.data) as StreamEvent;
        dispatch(ev);
        if (ev.type === 'done' || ev.type === 'error') {
          es.close();
          setClosed(true);
        }
      } catch {
        /* ignore malformed frame */
      }
    };
    for (const t of EVENT_TYPES) es.addEventListener(t, handler);
    es.onerror = () => {
      // EventSource auto-reconnects; the server replays buffered events (reducer is idempotent).
      if (es.readyState === EventSource.CLOSED) setClosed(true);
    };
    return () => es.close();
  }, [caseId]);

  if (state.caseFile) {
    return <SimpleCase caseFile={state.caseFile} review={<ReviewPanel caseId={caseId} initialReviews={[]} />} reportHref={`/cases/${caseId}/report`} />;
  }

  const a = state.application;
  const lostConnection = closed && !state.done && !state.error;
  const agentRunning = currentStage(state) === 'agent';
  const running = state.activity.filter((x) => x.status === 'running').length;

  return (
    <div className="space-y-6">
      <header>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold tracking-tight text-slate-900">{a ? a.brand || a.legalName : 'New application'}</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">
            <span className="size-1.5 animate-pulse rounded-full bg-indigo-500" /> Live investigation
          </span>
        </div>
        {a && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
            {a.brand && a.legalName !== a.brand && <span>{a.legalName}</span>}
            <a href={a.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
              {a.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')} <ExternalLink className="size-3" />
            </a>
            {a.declaredCategory && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{a.declaredCategory}</span>}
          </div>
        )}
      </header>

      {state.error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> <span>Verification failed: {state.error}</span>
        </div>
      )}
      {lostConnection && (
        <div role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 ring-1 ring-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> <span>Lost the live connection. Reload the page to see the result.</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="rounded-2xl bg-white p-5 ring-1 ring-slate-200" aria-label="What the agent is doing">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">What the agent is doing</h2>
              <p className="text-sm text-slate-500">Each source it checks and what it found, as it happens.</p>
            </div>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-slate-500">
              {state.decision ? (
                <>
                  <Check className="size-3.5 text-emerald-600" /> Finishing up
                </>
              ) : (
                <>
                  <Loader2 className="size-3.5 animate-spin text-indigo-500" /> {Math.max(running, 1)} running
                </>
              )}
            </span>
          </div>
          <ActivityFeed items={state.activity} live />
          {(state.steps.length > 0 || agentRunning) && (
            <div className="mt-4">
              <InvestigationTimeline steps={state.steps} running={agentRunning} />
            </div>
          )}
        </section>
        <aside className="lg:sticky lg:top-20 lg:self-start">
          <LiveVerdict state={state} elapsed={elapsed} />
        </aside>
      </div>
    </div>
  );
}
