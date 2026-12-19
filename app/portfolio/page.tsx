import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { prisma, hasDatabase } from '@/lib/db';
import { enrichCompany } from '@/lib/collectors/crust';
import { replayHistory, type ReplayMonth } from '@/lib/monitor/replay';
import { slugify } from '@/lib/normalize';
import { DAY_MS } from '@/lib/config/thresholds';
import { RecheckButton } from './RecheckButton';
import { ReplayPanel } from './ReplayPanel';

export const dynamic = 'force-dynamic';

interface Row {
  id: string;
  name: string;
  domain: string;
  lastCheck: string | null;
  dot: 'green' | 'amber' | 'red';
}
interface FeedItem {
  id: string;
  applicationId: string;
  name: string;
  signalId: string;
  message: string;
  at: string;
}

const DOT = { green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500' } as const;
const DOT_LABEL = { green: 'No alerts', amber: 'Alerts in last 30 days', red: 'Site down or sanctions' } as const;
const ALERT_WINDOW_DAYS = 30;

async function loadPortfolio(): Promise<{ rows: Row[]; feed: FeedItem[]; ok: boolean }> {
  if (!hasDatabase()) return { rows: [], feed: [], ok: false };
  try {
    const apps = await prisma.application.findMany({
      where: { decision: 'APPROVE' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        alerts: { orderBy: { createdAt: 'desc' }, take: 50 },
        snapshots: { orderBy: { createdAt: 'desc' }, take: 1 },
        caseFiles: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
    });
    const cutoff = Date.now() - ALERT_WINDOW_DAYS * DAY_MS;
    const rows: Row[] = apps.map((a) => {
      const recent = a.alerts.filter((x) => x.createdAt.getTime() >= cutoff);
      const dot = recent.some((x) => x.signalId === 'M2' || x.signalId === 'M6') ? 'red' : recent.length ? 'amber' : 'green';
      const last = a.snapshots[0]?.createdAt ?? a.caseFiles[0]?.createdAt ?? null;
      return { id: a.id, name: a.brand ?? a.legalName, domain: a.domain, lastCheck: last ? last.toISOString() : null, dot };
    });
    const feed: FeedItem[] = apps
      .flatMap((a) => a.alerts.map((x) => ({ id: x.id, applicationId: a.id, name: a.brand ?? a.legalName, signalId: x.signalId, message: x.message, at: x.createdAt.toISOString() })))
      .sort((x, y) => y.at.localeCompare(x.at))
      .slice(0, 30);
    return { rows, feed, ok: true };
  } catch {
    return { rows: [], feed: [], ok: false };
  }
}

async function replayFor(name: string, domain: string): Promise<ReplayMonth[]> {
  try {
    const profile = await enrichCompany(domain, slugify(name));
    return profile ? replayHistory(profile) : [];
  } catch {
    return [];
  }
}

export default async function PortfolioPage() {
  const { rows, feed, ok } = await loadPortfolio();
  // Demo fallback: with no DB (or nothing approved yet), show the Mamaearth replay from the fixture / cache.
  const replayTargets = rows.length ? rows.slice(0, 3).map((r) => ({ name: r.name, domain: r.domain })) : [{ name: 'Mamaearth', domain: 'mamaearth.in' }];
  const replays = await Promise.all(replayTargets.map(async (t) => ({ ...t, months: await replayFor(t.name, t.domain) })));

  return (
    <AppShell>
      <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Portfolio monitoring</h1>
      <p className="mb-4 text-sm text-slate-600">Approved businesses, re-checked against fresh evidence.</p>
      {!ok && <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Database unavailable, showing the history replay demo only.</p>}

      <div className="rounded-xl bg-white ring-1 ring-slate-200">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Status</TableHead>
              <TableHead>Business</TableHead>
              <TableHead>Domain</TableHead>
              <TableHead>Last check</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="text-sm text-slate-500">No approved businesses yet.</TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <span className="inline-flex items-center gap-2 text-xs text-slate-600">
                    <span className={`size-2.5 rounded-full ${DOT[r.dot]}`} />
                    {DOT_LABEL[r.dot]}
                  </span>
                </TableCell>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell className="font-mono text-xs">{r.domain}</TableCell>
                <TableCell className="text-xs text-slate-500">{r.lastCheck ? new Date(r.lastCheck).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : 'never'}</TableCell>
                <TableCell><RecheckButton applicationId={r.id} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <h2 className="mb-2 mt-8 text-lg font-semibold">Alert feed</h2>
      <div className="rounded-xl bg-white ring-1 ring-slate-200">
        {feed.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No alerts.</p>
        ) : (
          <ul className="divide-y">
            {feed.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <Badge variant="outline" className="font-mono">{f.signalId}</Badge>
                <span className="font-medium">{f.name}</span>
                <span className="text-slate-600">{f.message}</span>
                <span className="ml-auto text-xs text-slate-400">{new Date(f.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <h2 className="mb-2 mt-8 text-lg font-semibold">History replay</h2>
      <div className="space-y-4">
        {replays.map((r) => (
          <ReplayPanel key={r.domain} title={r.name} months={r.months} />
        ))}
      </div>
    </AppShell>
  );
}
