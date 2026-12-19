// Monitoring snapshots (T17, DESIGN 8). Compact, diff-able view of an approved case.
import { prisma, hasDatabase } from '@/lib/db';
import type { CaseFile, Decision, Evidence, Signal } from '@/lib/types';

export interface SnapshotFounder {
  name: string;
  currentlyAtCompany: boolean;
}

export interface MonitorSnapshot {
  headcount: number | null;
  /** true = reachable, false = down, null = unknown. */
  websiteUp: boolean | null;
  websiteCategory: string | null;
  /** URLs of adverse news articles. */
  adverseIds: string[];
  founders: SnapshotFounder[];
  sanctionsHit: boolean;
  decision: Decision;
  trustScore: number;
  takenAt: string;
  /** Evidence carried along so diffs can cite it. */
  notes?: { adverse?: Evidence[]; sanctions?: Evidence[]; website?: Evidence[] };
}

const find = (c: CaseFile, id: string): Signal | undefined => c.signals?.find((s) => s.id === id);
const obs = (s?: Signal): Record<string, unknown> =>
  s && s.observed && typeof s.observed === 'object' && !Array.isArray(s.observed) ? (s.observed as Record<string, unknown>) : {};

export function snapshotFromCase(caseFile: CaseFile): MonitorSnapshot {
  const a1 = find(caseFile, 'A1');
  const a3 = find(caseFile, 'A3');
  const b1 = find(caseFile, 'B1');
  const r1 = find(caseFile, 'R1');
  const c5 = find(caseFile, 'C5');
  const sanc = ['S1', 'S2'].map((id) => find(caseFile, id)).filter((s): s is Signal => !!s);

  const hc = obs(a3).headcount;
  const headcount = typeof hc === 'number' && Number.isFinite(hc) ? hc : null;

  let websiteUp: boolean | null = null;
  if (a1 && a1.status !== 'UNKNOWN') websiteUp = a1.status !== 'FAIL';

  const cat = obs(b1).actualCategory;
  const websiteCategory = typeof cat === 'string' && cat.trim() ? cat.trim() : null;

  const adverseEv = r1 && (r1.status === 'WARN' || r1.status === 'FAIL') ? (r1.evidence ?? []).filter((e) => e.url) : [];
  const adverseIds = [...new Set(adverseEv.map((e) => e.url as string))];

  const rawFounders = obs(c5).founders;
  const founders: SnapshotFounder[] = Array.isArray(rawFounders)
    ? rawFounders
        .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && typeof (f as Record<string, unknown>).name === 'string')
        .map((f) => ({ name: String(f.name), currentlyAtCompany: f.currentlyAtCompany === true }))
    : [];

  const sancHits = sanc.filter((s) => s.status === 'WARN' || s.status === 'FAIL');
  return {
    headcount,
    websiteUp,
    websiteCategory,
    adverseIds,
    founders,
    sanctionsHit: sancHits.length > 0,
    decision: caseFile.decision,
    trustScore: caseFile.trustScore,
    takenAt: new Date().toISOString(),
    notes: {
      adverse: adverseEv,
      sanctions: sancHits.flatMap((s) => s.evidence ?? []),
      website: a1?.evidence ?? [],
    },
  };
}

export async function saveSnapshot(applicationId: string, snap: MonitorSnapshot): Promise<void> {
  await prisma.snapshot.create({ data: { applicationId, data: snap as unknown as object } });
}

export async function latestSnapshot(applicationId: string): Promise<MonitorSnapshot | null> {
  const row = await prisma.snapshot.findFirst({ where: { applicationId }, orderBy: { createdAt: 'desc' } });
  return row ? (row.data as unknown as MonitorSnapshot) : null;
}

/** Pipeline hook: snapshot every approved case. Never throws. */
export async function onDecided(caseFile: CaseFile): Promise<void> {
  if (caseFile.decision !== 'APPROVE' || !hasDatabase()) return;
  try {
    const exists = await prisma.application.findUnique({ where: { id: caseFile.id }, select: { id: true } });
    if (!exists) return; // not persisted (e.g. a re-check run); recheck() stores its own snapshot
    await saveSnapshot(caseFile.id, snapshotFromCase(caseFile));
  } catch (err) {
    console.warn('[monitor] snapshot failed:', (err as Error)?.message);
  }
}

export const monitorHooks = { onDecided };
