'use client';

// The case page: verdict, one traffic-light tile per question, details with sources, and what the agent did.
import { useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { CaseFile, SignalGroup, Status } from '@/lib/types';
import { checklist, headline, tileLine } from './plain';
import { byConcern, counts, prettyUrl, sourceLabel, STATUS_WORD, STEPS, tidyEvidence, worstStatus } from './present';
import { ActivityFeed } from '@/components/agent/ActivityFeed';

/** Short "where it came from" line for each tile. */
const TILE_SOURCES: Partial<Record<SignalGroup, string>> = {
  E: 'Crustdata · application',
  A: 'Website · domain registry · Crustdata',
  C: 'Website · Crustdata · founder profiles · news',
  B: 'Website, read by AI',
  R: 'News · Reddit · reviews',
  S: 'OFAC · UN lists',
  N: 'Past TrustGate applications',
};

type Tone = 'red' | 'amber' | 'green' | 'gray';

const TONE: Record<Tone, { tile: string; text: string; dot: string }> = {
  red: { tile: 'bg-red-50 ring-red-200', text: 'text-red-700', dot: 'bg-red-500' },
  amber: { tile: 'bg-amber-50 ring-amber-200', text: 'text-amber-700', dot: 'bg-amber-500' },
  green: { tile: 'bg-emerald-50 ring-emerald-200', text: 'text-emerald-700', dot: 'bg-emerald-500' },
  gray: { tile: 'bg-slate-50 ring-slate-200', text: 'text-slate-600', dot: 'bg-slate-400' },
};

const STATUS_TONE: Record<Status, Tone> = { FAIL: 'red', WARN: 'amber', PASS: 'green', UNKNOWN: 'gray' };

/** Each question with the one-word answer per worst status. Some questions are "bad if yes". */
const QUESTIONS: { group: SignalGroup; q: string; answer: Record<Status, string> }[] = [
  { group: 'E', q: 'Real company?', answer: { PASS: 'Yes', WARN: 'Unsure', FAIL: 'No', UNKNOWN: "Can't tell" } },
  { group: 'A', q: 'Still operating?', answer: { PASS: 'Yes', WARN: 'Unsure', FAIL: 'No', UNKNOWN: "Can't tell" } },
  { group: 'C', q: 'Claims and founders check out?', answer: { PASS: 'Yes', WARN: 'Partly', FAIL: 'No', UNKNOWN: "Can't tell" } },
  { group: 'B', q: 'Sells what it says?', answer: { PASS: 'Yes', WARN: 'Mostly', FAIL: 'No', UNKNOWN: "Can't tell" } },
  { group: 'R', q: 'Bad news about them?', answer: { PASS: 'None', WARN: 'Some', FAIL: 'Yes', UNKNOWN: "Can't tell" } },
  { group: 'S', q: 'On a sanctions list?', answer: { PASS: 'No', WARN: 'Possible', FAIL: 'Yes', UNKNOWN: "Can't tell" } },
  { group: 'N', q: 'Linked to past applications?', answer: { PASS: 'No', WARN: 'Maybe', FAIL: 'Yes', UNKNOWN: "Can't tell" } },
];

const VERDICT: Record<CaseFile['decision'], { word: string; cls: string }> = {
  APPROVE: { word: 'APPROVE', cls: 'bg-emerald-600' },
  REFER: { word: 'REFER', cls: 'bg-amber-500' },
  REJECT: { word: 'REJECT', cls: 'bg-red-600' },
};

export function SimpleCase({ caseFile, review, reportHref }: { caseFile: CaseFile; review?: React.ReactNode; reportHref?: string }) {
  const a = caseFile.application;
  const tiles = QUESTIONS.map((x) => {
    const signals = caseFile.signals.filter((s) => s.group === x.group);
    const real = signals.filter((s) => !s.notApplicable);
    const anyBad = real.some((s) => s.status === 'FAIL' || s.status === 'WARN');
    const anyPass = real.some((s) => s.status === 'PASS');
    const worst = !anyBad && anyPass ? 'PASS' : worstStatus(signals);
    const status: Status = worst ?? 'UNKNOWN';
    return { ...x, signals, status, answer: worst ? x.answer[status] : 'n/a', line: tileLine(signals), tone: worst ? STATUS_TONE[status] : ('gray' as Tone) };
  });
  const rank = { red: 0, amber: 1, gray: 2, green: 3 };
  const [picked, setPicked] = useState<SignalGroup>([...tiles].sort((p, q) => rank[p.tone] - rank[q.tone])[0].group);
  const cur = tiles.find((t) => t.group === picked) ?? tiles[0];
  const c = counts(caseFile.signals);
  const v = VERDICT[caseFile.decision];
  const todos = checklist(caseFile);
  const when = caseFile.createdAt ? new Date(caseFile.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : null;
  const secs = caseFile.timingsMs?.total ? Math.round(caseFile.timingsMs.total / 1000) : null;
  const scoreTone: Tone = caseFile.decision === 'APPROVE' ? 'green' : caseFile.decision === 'REFER' ? 'amber' : 'red';

  return (
    <div className="space-y-4">
      <section aria-label="Decision" className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl bg-white p-5 ring-1 ring-slate-200">
        <div className="min-w-0 flex-[1_1_220px]">
          <h1 className="text-2xl font-bold text-slate-900">{a.brand || a.legalName}</h1>
          <div className="mt-0.5 text-sm text-slate-600">
            <a href={a.website} target="_blank" rel="noreferrer" className="text-indigo-700 hover:underline">
              {a.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
            </a>
            {a.declaredCategory && <> · {a.declaredCategory}</>}
          </div>
          {when && <div className="mt-0.5 text-xs text-slate-500">Checked {when}{secs ? ` · took ${secs} s` : ''} · {caseFile.creditsUsed} credits</div>}
        </div>
        <div className="flex min-w-0 flex-[2_1_380px] items-center gap-3">
          <span className={`shrink-0 rounded-lg px-4 py-2 text-sm font-bold tracking-wide text-white ${v.cls}`}>{v.word}</span>
          <span className="text-[15px] leading-snug text-slate-800">{headline(caseFile)}</span>
        </div>
      </section>

      <section aria-label="Checks" className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(250px,1fr))]">
        {tiles.map((t) => {
          const tone = TONE[t.tone];
          const sel = t.group === picked;
          return (
            <button
              key={t.group}
              type="button"
              onClick={() => setPicked(t.group)}
              aria-pressed={sel}
              className={`flex min-h-[120px] flex-col gap-2 rounded-xl p-4 text-left ring-1 transition hover:shadow-sm ${tone.tile} ${sel ? 'outline outline-2 outline-slate-900' : ''}`}
            >
              <span className="text-[13px] text-slate-600">{t.q}</span>
              <span className="flex items-center gap-2.5">
                <span className={`size-3 rounded-full ${tone.dot}`} />
                <span className={`text-[22px] font-bold ${tone.text}`}>{t.answer}</span>
              </span>
              <span className="line-clamp-2 text-[13px] leading-snug text-slate-700">{t.line}</span>
              <span className="mt-auto text-[11px] text-slate-500">From: {TILE_SOURCES[t.group]}</span>
            </button>
          );
        })}
        <div className={`flex min-h-[120px] flex-col gap-2 rounded-xl p-4 ring-1 ${TONE[scoreTone].tile}`}>
          <span className="text-[13px] text-slate-600">Trust score</span>
          <span className={`text-[22px] font-bold ${TONE[scoreTone].text}`}>{caseFile.trustScore} / 100</span>
          <span className="text-[13px] text-slate-700">
            {c.FAIL} failed · {c.WARN} need a look · {c.PASS} passed · {c.UNKNOWN} unclear
          </span>
        </div>
      </section>

      <div className="flex flex-wrap items-start gap-4">
        <section aria-label="Details" className="min-w-0 flex-[2_1_520px] rounded-2xl bg-white p-5 ring-1 ring-slate-200">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="font-semibold text-slate-900">
              {cur.q} <span className={TONE[cur.tone].text}>{cur.answer}</span>
            </h2>
            <span className="text-[13px] text-slate-500">Click any box above to see its details</span>
          </div>
          <p className="mt-1 text-[13px] text-slate-500">Checked using: {STEPS.find((x) => x.group === cur.group)?.sources}</p>
          <ul className="mt-3">
            {[...cur.signals].sort((p, q) => Number(!!p.notApplicable) - Number(!!q.notApplicable) || byConcern(p, q)).map((s) => {
              const evs = tidyEvidence(s.evidence);
              const sources = [...new Set(s.evidence.map((e) => sourceLabel(e.source)))];
              return (
                <li key={s.id} className="flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-100 py-2.5 text-sm leading-snug">
                  <span className={`w-24 shrink-0 font-semibold ${s.notApplicable ? 'text-slate-400' : TONE[STATUS_TONE[s.status]].text}`}>
                    {s.notApplicable ? 'Not claimed' : STATUS_WORD[s.status]}
                  </span>
                  <span className="min-w-0 flex-[1_1_300px]">
                    {s.label && <strong className="font-semibold">{s.label}. </strong>}
                    {s.reason}
                  </span>
                  {(sources.length > 0 || evs.length > 0) && (
                    <span className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 pl-[108px] text-[12px]">
                      {sources.length > 0 && <span className="text-slate-500">Source: {sources.join(', ')}</span>}
                      {evs.filter((e) => e.url).slice(0, 3).map((e) => (
                        <a key={e.url} href={e.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-700 hover:underline">
                          {e.title ? (e.title.length > 50 ? `${e.title.slice(0, 47)}…` : e.title) : e.url!.startsWith('/cases/') ? 'Open earlier case' : prettyUrl(e.url!)} <ExternalLink className="size-3" />
                        </a>
                      ))}
                      {evs.filter((e) => e.url).length > 3 && <span className="text-slate-500">+{evs.filter((e) => e.url).length - 3} more</span>}
                    </span>
                  )}
                  {evs.find((e) => e.quote && !e.url) && (
                    <q className="w-full pl-[108px] text-[13px] italic text-slate-600">{evs.find((e) => e.quote && !e.url)!.quote!.slice(0, 200)}</q>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          {todos.length > 0 && (
            <section aria-label="Check before deciding" className="rounded-2xl bg-white p-5 ring-1 ring-slate-200">
              <h2 className="font-semibold text-slate-900">Check before deciding</h2>
              <ul className="mt-3 space-y-2.5">
                {todos.map((item) => (
                  <li key={item}>
                    <label className="flex gap-2.5 text-sm leading-snug">
                      <input type="checkbox" className="mt-0.5 size-4 shrink-0" />
                      {item}
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {review}
        </div>
      </div>

      {reportHref && (
        <p className="text-center text-[13px] text-slate-500">
          Need every detail? <Link href={reportHref} className="text-indigo-700 hover:underline">Open the full report</Link>
        </p>
      )}
      {caseFile.activity && caseFile.activity.length > 0 && (
        <details className="group rounded-2xl bg-white ring-1 ring-slate-200">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5">
            <span>
              <span className="block font-semibold text-slate-900">What the agent did</span>
              <span className="text-[13px] text-slate-500">{caseFile.activity.length} steps: every source it checked and what it found</span>
            </span>
            <span className="text-[13px] text-indigo-700 group-open:hidden">Show</span>
            <span className="hidden text-[13px] text-indigo-700 group-open:inline">Hide</span>
          </summary>
          <div className="px-5 pb-5">
            <ActivityFeed items={caseFile.activity} />
          </div>
        </details>
      )}
    </div>
  );
}
