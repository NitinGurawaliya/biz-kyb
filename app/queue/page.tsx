import Link from 'next/link';
import { AppShell } from '@/components/layout/AppShell';
import { ChevronRight } from 'lucide-react';
import { DECISION_COPY, STATUS_STYLE, issues } from '@/components/case/present';
import { prisma, hasDatabase } from '@/lib/db';
import * as replay from '@/lib/replay';
import type { CaseFile, Decision } from '@/lib/types';
import { QUEUE_FILTERS, parseFilter } from './queue-utils';

export const dynamic = 'force-dynamic';

interface Row {
  id: string;
  name: string;
  domain: string;
  decision: Decision;
  trustScore: number;
  topReason: string | null;
  reviewed: boolean;
  overridden: string | null;
  createdAt: Date;
}

async function loadRows(): Promise<{ rows: Row[]; unavailable: boolean }> {
  if (replay.isReplay()) {
    return {
      rows: replay.replayQueue().map((r) => ({
        id: r.id,
        name: r.brand ?? r.legalName,
        domain: r.domain,
        decision: r.decision as Decision,
        trustScore: r.trustScore,
        topReason: r.topReason,
        reviewed: false,
        overridden: null,
        createdAt: new Date(r.createdAt ?? Date.now()),
      })),
      unavailable: false,
    };
  }
  if (!hasDatabase()) return { rows: [], unavailable: true };
  try {
    const found = await prisma.caseFile.findMany({
      orderBy: { createdAt: 'desc' },
      distinct: ['applicationId'],
      take: 200,
      include: { application: { include: { _count: { select: { reviews: true } } } } },
    });
    const rows = found.map((r): Row => {
      const full = r.full as unknown as CaseFile | null;
      const checklist = (r.humanChecklist as unknown as string[] | null) ?? [];
      const sig = (r.signals as unknown as { status: string; reason: string }[] | null)?.find((s) => s.status === 'FAIL' || s.status === 'WARN');
      const reviewed = r.application._count.reviews > 0;
      return {
        id: r.applicationId,
        name: r.application.brand ?? r.application.legalName,
        domain: r.application.domain,
        decision: r.decision as Decision,
        trustScore: r.trustScore,
        topReason: (() => {
          const top = full?.signals ? issues(full.signals)[0] : undefined;
          if (top) return `${top.label ?? top.id}: ${top.reason}`;
          return checklist[0] ?? sig?.reason ?? null;
        })(),
        reviewed,
        overridden: reviewed ? r.application.decision : null,
        createdAt: r.createdAt,
      };
    });
    return { rows, unavailable: false };
  } catch {
    return { rows: [], unavailable: true };
  }
}

export default async function QueuePage({ searchParams }: { searchParams: Promise<{ decision?: string }> }) {
  const filter = parseFilter((await searchParams).decision);
  const { rows: all, unavailable } = await loadRows();
  const rows = filter === 'ALL' ? all : all.filter((r) => (r.overridden ?? r.decision) === filter);
  const tally = (d: Decision) => all.filter((r) => (r.overridden ?? r.decision) === d).length;
  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Review queue</h1>
          <p className="mt-1 text-sm text-slate-500">Every application TrustGate has checked, newest first.</p>
        </div>
        <Link href="/apply" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          Check a new business
        </Link>
      </div>

      <nav className="mt-6 flex flex-wrap gap-2" aria-label="Filter by decision">
        {QUEUE_FILTERS.map((f) => {
          const n = f === 'ALL' ? all.length : tally(f as Decision);
          const label = f === 'ALL' ? 'All' : DECISION_COPY[f as Decision].word.replace(' to a reviewer', '');
          return (
            <Link
              key={f}
              href={f === 'ALL' ? '/queue' : `/queue?decision=${f}`}
              className={`rounded-full px-3.5 py-1.5 text-sm ring-1 ${filter === f ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}
            >
              {label} <span className={filter === f ? 'text-slate-300' : 'text-slate-400'}>{n}</span>
            </Link>
          );
        })}
      </nav>

      {unavailable && (
        <div role="alert" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 ring-1 ring-amber-200">
          Database unavailable. The queue cannot be loaded right now.
        </div>
      )}

      <ul className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
        {rows.length === 0 && (
          <li className="px-6 py-12 text-center text-slate-500">No applications yet. Submit one from the Apply page.</li>
        )}
        {rows.map((c) => {
          const shown = (c.overridden as Decision | null) ?? c.decision;
          const d = DECISION_COPY[shown] ?? DECISION_COPY.REFER;
          const pill = STATUS_STYLE[shown === 'APPROVE' ? 'PASS' : shown === 'REJECT' ? 'FAIL' : 'WARN'].pill;
          return (
            <li key={c.id}>
              <Link href={`/cases/${c.id}`} className="group grid grid-cols-[minmax(0,14rem)_8.5rem_3rem_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 hover:bg-slate-50">
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-900">{c.name}</div>
                  <div className="truncate text-xs text-slate-500">{c.domain}</div>
                </div>
                <div>
                  <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${pill}`}>
                    {d.word.replace(' to a reviewer', '')}
                  </span>
                  {c.reviewed && <div className="mt-1 text-[11px] text-slate-500">Reviewed by a human</div>}
                </div>
                <div className="text-right text-lg font-semibold tabular-nums text-slate-800" title="Trust score">{c.trustScore}</div>
                <p className="line-clamp-2 text-sm text-slate-600">{c.topReason ?? 'No issues found'}</p>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span className="hidden whitespace-nowrap md:inline">
                    {new Date(c.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}
                  </span>
                  <ChevronRight className="size-4 text-slate-300 group-hover:text-slate-500" />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </AppShell>
  );
}
