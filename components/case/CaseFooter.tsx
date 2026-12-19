import { Timer } from 'lucide-react';
import type { CaseFile } from '@/lib/types';

const STAGE_NAME: Record<string, string> = {
  intake: 'Read application', identify: 'Find company', company: 'Company profile', website: 'Read website',
  news: 'News search', founders: 'Founder check', sanctions: 'Sanctions', network: 'Past applications',
  classify: 'AI reading', signals: 'Run checks', rules: 'Decide', agent: 'AI follow-up', narrate: 'Write summary', persist: 'Save',
};

export function CaseFooter({ creditsUsed, creditsByProvider, timingsMs }: Pick<CaseFile, 'creditsUsed' | 'creditsByProvider' | 'timingsMs'>) {
  const total = timingsMs.total;
  const stages = Object.entries(timingsMs).filter(([k, v]) => k !== 'total' && v >= 50).sort((a, b) => b[1] - a[1]);
  const providers = Object.entries(creditsByProvider ?? {}).filter(([p, n]) => p !== 'gemini' && p !== 'rdap' && (n ?? 0) > 0);
  return (
    <details className="group rounded-xl bg-white ring-1 ring-slate-200">
      <summary className="flex cursor-pointer list-none items-center gap-2 p-4 text-sm text-slate-600">
        <Timer className="size-4" />
        <span>
          Checked in <strong className="text-slate-900">{total ? `${(total / 1000).toFixed(1)} s` : '—'}</strong> using{' '}
          <strong className="text-slate-900">{creditsUsed}</strong> credits
          {providers.length > 0 && <> ({providers.map(([p, n]) => `${p} ${n}`).join(', ')})</>}
        </span>
        <span className="ml-auto text-xs text-indigo-600 group-open:hidden">Run details</span>
      </summary>
      {stages.length > 0 && total ? (
        <ul className="space-y-1.5 border-t border-slate-100 p-4 text-xs">
          {stages.map(([k, v]) => (
            <li key={k} className="grid grid-cols-[8rem_1fr_3.5rem] items-center gap-3">
              <span className="text-slate-600">{STAGE_NAME[k] ?? k}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                <span className="block h-full rounded-full bg-indigo-400" style={{ width: `${Math.min(100, (v / total) * 100)}%` }} />
              </span>
              <span className="text-right tabular-nums text-slate-500">{(v / 1000).toFixed(1)} s</span>
            </li>
          ))}
          <li className="pt-1 text-slate-400">Stages run in parallel, so the bars overlap in time.</li>
        </ul>
      ) : null}
    </details>
  );
}
