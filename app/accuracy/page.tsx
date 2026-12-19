import fs from 'node:fs';
import path from 'node:path';
import Link from 'next/link';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { RunFile } from '@/testset/runner';

export const dynamic = 'force-dynamic';

const RUNS_DIR = path.join(process.cwd(), 'testset', 'runs');

function loadRun(file: string): RunFile | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(RUNS_DIR, file), 'utf8')) as RunFile;
  } catch {
    return null;
  }
}

function previousRuns(): { file: string; run: RunFile }[] {
  try {
    return fs
      .readdirSync(RUNS_DIR)
      .filter((f) => f.endsWith('.json') && f !== 'latest.json')
      .sort()
      .reverse()
      .slice(0, 8)
      .map((file) => ({ file, run: loadRun(file) }))
      .filter((x): x is { file: string; run: RunFile } => x.run !== null);
  } catch {
    return [];
  }
}

const DECISION_CLASS: Record<string, string> = {
  APPROVE: 'bg-emerald-100 text-emerald-800',
  REFER: 'bg-amber-100 text-amber-800',
  REJECT: 'bg-red-100 text-red-800',
};
const pill = (d: string | null) => (
  <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${(d && DECISION_CLASS[d]) || 'bg-slate-100 text-slate-600'}`}>{d ?? 'none'}</span>
);

export default function AccuracyPage() {
  const run = loadRun('latest.json');
  if (!run) {
    return (
      <AppShell>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Accuracy</h1>
        <p className="mt-4 rounded-md border bg-white px-4 py-6 text-sm text-slate-600">
          No test run yet. Run <code className="rounded bg-slate-100 px-1.5 py-0.5">npx tsx scripts/run-testset.ts</code> to generate one.
        </p>
      </AppShell>
    );
  }
  const s = run.summary;
  const history = previousRuns();
  return (
    <AppShell>
      <div className="flex items-center gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Accuracy</h1>
        <Badge variant={run.mode === 'live' ? 'default' : 'secondary'}>{run.mode}</Badge>
        <span className="text-xs text-slate-500">{new Date(run.finishedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span>
      </div>
      <p className="mb-4 mt-2 text-base text-slate-800">
        {s.ran} test cases: {s.correct} correct, {s.genuineWronglyRejected} genuine businesses wrongly rejected, average {s.avgSeconds.toFixed(1)} seconds and {s.avgCredits.toFixed(1)} credits per check
      </p>
      {s.skipped > 0 && <p className="mb-4 text-xs text-slate-500">{s.skipped} case(s) skipped (placeholders not filled in).</p>}

      <div className="rounded-xl bg-white ring-1 ring-slate-200">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Brand</TableHead>
              <TableHead>Expected</TableHead>
              <TableHead>Actual</TableHead>
              <TableHead>Correct</TableHead>
              <TableHead>Score</TableHead>
              <TableHead>Seconds</TableHead>
              <TableHead>Credits</TableHead>
              <TableHead>Top reasons</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {run.results.map((r) => (
              <TableRow key={r.id} className={r.skipped ? 'text-slate-400' : undefined}>
                <TableCell>{r.id}</TableCell>
                <TableCell>{r.type}</TableCell>
                <TableCell className="font-medium">{r.brand}</TableCell>
                <TableCell>{pill(r.expected)}</TableCell>
                <TableCell>{r.skipped ? <span className="text-xs">skipped: {r.skipReason}</span> : r.error ? <span className="text-xs text-red-700" title={r.error}>error</span> : pill(r.actual)}</TableCell>
                <TableCell>{r.skipped ? '-' : r.correct ? <span className="text-emerald-600">✓</span> : <span className="text-red-600">✗</span>}</TableCell>
                <TableCell>{r.trustScore ?? '-'}</TableCell>
                <TableCell>{r.seconds !== undefined ? r.seconds.toFixed(1) : '-'}</TableCell>
                <TableCell>{r.credits ?? '-'}</TableCell>
                <TableCell className="max-w-64 whitespace-normal text-xs text-slate-600">
                  {(r.topReasons ?? []).filter((t) => t.status === 'FAIL' || t.status === 'WARN').slice(0, 6).map((t) => `${t.id} ${t.status}`).join(', ') || '-'}
                </TableCell>
                <TableCell>
                  {r.caseId && (
                    <Link href={`/cases/${r.caseId}`} className="text-sm text-indigo-600 hover:underline">
                      View
                    </Link>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {history.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Previous runs</h2>
          <ul className="space-y-1 text-sm text-slate-600">
            {history.map(({ file, run: h }) => (
              <li key={file}>
                {new Date(h.finishedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · {h.mode} · {h.summary.correct}/{h.summary.ran} correct · {h.summary.genuineWronglyRejected} genuine wrongly rejected
              </li>
            ))}
          </ul>
        </div>
      )}
    </AppShell>
  );
}
