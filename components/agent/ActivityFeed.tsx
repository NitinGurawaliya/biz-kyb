import {
  AlertTriangle,
  Bot,
  Building2,
  Check,
  Globe,
  Loader2,
  Network,
  Newspaper,
  Scale,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { ActivityItem, ActivitySource } from '@/lib/types';
import { prettyUrl } from '@/components/case/present';

const SOURCE: Record<ActivitySource, { icon: typeof Globe; label: string; tint: string }> = {
  crustdata: { icon: Building2, label: 'Crustdata', tint: 'bg-indigo-50 text-indigo-600 ring-indigo-100' },
  website: { icon: Globe, label: 'Website', tint: 'bg-sky-50 text-sky-600 ring-sky-100' },
  ai: { icon: Sparkles, label: 'AI reader', tint: 'bg-violet-50 text-violet-600 ring-violet-100' },
  news: { icon: Newspaper, label: 'News search', tint: 'bg-amber-50 text-amber-700 ring-amber-100' },
  sanctions: { icon: ShieldCheck, label: 'Sanctions lists', tint: 'bg-slate-100 text-slate-600 ring-slate-200' },
  database: { icon: Network, label: 'Past applications', tint: 'bg-teal-50 text-teal-600 ring-teal-100' },
  agent: { icon: Bot, label: 'AI investigator', tint: 'bg-fuchsia-50 text-fuchsia-600 ring-fuchsia-100' },
  rules: { icon: Scale, label: 'Decision rules', tint: 'bg-slate-900 text-white ring-slate-900' },
};

function StatusMark({ status }: { status: ActivityItem['status'] }) {
  if (status === 'running') return <Loader2 className="size-4 animate-spin text-indigo-500" aria-label="running" />;
  if (status === 'warn') return <AlertTriangle className="size-4 text-amber-500" aria-label="needs attention" />;
  if (status === 'failed') return <X className="size-4 text-red-500" aria-label="failed" />;
  return <Check className="size-4 text-emerald-600" aria-label="done" />;
}

const secs = (ms?: number) => (ms === undefined ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function linkLabel(l: { label: string; url: string }) {
  const host = prettyUrl(l.url).split('/')[0];
  return l.label.length > 70 ? `${l.label.slice(0, 67)}…` : l.label || host;
}

/** What the agent did, one plain-language line per step. Live while running, saved with the case. */
export function ActivityFeed({ items, live, compact }: { items: ActivityItem[]; live?: boolean; compact?: boolean }) {
  if (!items.length) {
    return live ? (
      <div className="flex items-center gap-2 rounded-xl bg-white p-4 text-sm text-slate-500 ring-1 ring-slate-200">
        <Loader2 className="size-4 animate-spin text-indigo-500" /> Starting the investigation…
      </div>
    ) : null;
  }
  return (
    <ol className="relative space-y-1" aria-label="Agent activity" data-testid="activity-feed">
      <span aria-hidden className="absolute bottom-4 left-[19px] top-4 w-px bg-slate-200" />
      {items.map((a) => {
        const src = SOURCE[a.source];
        const Icon = src.icon;
        return (
          <li
            key={a.key}
            data-status={a.status}
            className={`relative flex gap-3 rounded-xl px-1 py-2 ${live ? 'animate-in fade-in slide-in-from-bottom-1 duration-300' : ''}`}
          >
            <span className={`relative z-10 flex size-10 shrink-0 items-center justify-center rounded-full ring-4 ring-white ${src.tint}`}>
              <Icon className="size-[18px]" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-start gap-2">
                <p className={`min-w-0 flex-1 text-[15px] font-medium leading-snug ${a.status === 'running' ? 'text-slate-500' : 'text-slate-900'}`}>
                  {a.title}
                </p>
                <span className="flex shrink-0 items-center gap-2 pt-0.5 text-xs tabular-nums text-slate-400">
                  {secs(a.ms)}
                  <StatusMark status={a.status} />
                </span>
              </div>
              <p className="mt-0.5 text-xs font-medium uppercase tracking-wide text-slate-400">{src.label}</p>
              {a.detail && <p className="mt-1 text-sm leading-relaxed text-slate-600">{a.detail}</p>}
              {!compact && a.links && a.links.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {a.links.slice(0, 6).map((l) => (
                    <a
                      key={l.url + l.label}
                      href={l.url}
                      target="_blank"
                      rel="noreferrer"
                      title={l.url}
                      className="max-w-full truncate rounded-md bg-slate-50 px-2 py-1 text-xs text-indigo-700 ring-1 ring-slate-200 hover:bg-indigo-50"
                    >
                      {linkLabel(l)}
                    </a>
                  ))}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
