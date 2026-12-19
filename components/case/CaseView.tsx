import { ExternalLink } from 'lucide-react';
import type { ActivityItem, AgentStep, Application, CaseFile, Decision, NetworkLink, Signal } from '@/lib/types';
import { ActivityFeed } from '@/components/agent/ActivityFeed';
import { KeyEvidence } from './KeyEvidence';
import { FoundersPanel } from './FoundersPanel';
import { DecisionBanner } from './DecisionBanner';
import { SignalList } from './SignalList';
import { HumanChecklist } from './HumanChecklist';
import { InvestigationTimeline } from '@/components/agent/InvestigationTimeline';
import { LinkedApplications } from './LinkedApplications';
import { CaseFooter } from './CaseFooter';

export function CaseHeader({ a, createdAt, live }: { a: Application; createdAt?: string; live?: boolean }) {
  const when = createdAt ? new Date(createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : null;
  return (
    <header>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">{a.brand || a.legalName}</h1>
        {live && <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">Live</span>}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
        {a.brand && a.legalName !== a.brand && <span>{a.legalName}</span>}
        {a.website && (
          <a href={a.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
            {a.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')} <ExternalLink className="size-3" />
          </a>
        )}
        {a.declaredCategory && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{a.declaredCategory}</span>}
        {when && <span className="text-xs">Checked {when}</span>}
      </div>
    </header>
  );
}

/** Shared layout for a finished case and a live run (partial data). */
export function CaseReport(props: {
  application?: Application;
  createdAt?: string;
  decision?: Decision | null;
  trustScore?: number | null;
  summary?: string;
  signals: Signal[];
  humanChecklist: string[];
  investigation: AgentStep[];
  links?: NetworkLink[];
  activity?: ActivityItem[];
  live?: boolean;
  agentRunning?: boolean;
  footer?: React.ReactNode;
  progress?: React.ReactNode;
  aside?: React.ReactNode;
}) {
  const a = props.application;
  return (
    <div className="space-y-6">
      {a && <CaseHeader a={a} createdAt={props.createdAt} live={props.live} />}
      {props.progress}
      <DecisionBanner decision={props.decision} trustScore={props.trustScore} summary={props.summary} signals={props.signals} hideWhy={!!props.decision && !props.live} title={props.live && !props.decision ? 'Investigating…' : undefined} />
      {props.decision && !props.live && <KeyEvidence decision={props.decision} signals={props.signals} />}
      {props.decision && !props.live && <FoundersPanel signals={props.signals} />}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          {props.activity && props.activity.length > 0 && (
            <details className="group mb-6 rounded-2xl bg-white ring-1 ring-slate-200" open>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5">
                <span>
                  <span className="block text-lg font-semibold text-slate-900">What the agent did</span>
                  <span className="text-sm text-slate-500">{props.activity.length} steps: every source it checked and what it found</span>
                </span>
                <span className="text-xs text-indigo-600 group-open:hidden">Show</span>
                <span className="hidden text-xs text-indigo-600 group-open:inline">Hide</span>
              </summary>
              <div className="px-5 pb-5">
                <ActivityFeed items={props.activity} />
              </div>
            </details>
          )}
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">How we checked</h2>
          <SignalList signals={props.signals} animate={props.live} />
          {(props.investigation.length > 0 || props.agentRunning) && (
            <InvestigationTimeline steps={props.investigation} running={props.agentRunning} />
          )}
          {props.footer}
        </div>
        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          {(props.humanChecklist.length > 0 || props.decision) && <HumanChecklist items={props.humanChecklist} />}
          {props.aside}
          {props.links && props.links.length > 0 && <LinkedApplications links={props.links} centerLabel={a?.brand ?? a?.legalName} />}
        </aside>
      </div>
    </div>
  );
}

export function CaseView({ caseFile: c, aside }: { caseFile: CaseFile; aside?: React.ReactNode }) {
  return (
    <CaseReport
      application={c.application}
      createdAt={c.createdAt}
      decision={c.decision}
      trustScore={c.trustScore}
      summary={c.summary}
      signals={c.signals}
      humanChecklist={c.humanChecklist}
      investigation={c.investigation ?? []}
      links={c.links ?? []}
      activity={c.activity}
      aside={aside}
      footer={<CaseFooter creditsUsed={c.creditsUsed} creditsByProvider={c.creditsByProvider} timingsMs={c.timingsMs} />}
    />
  );
}
