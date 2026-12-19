// Re-check an approved business: refresh evidence, diff against last snapshot, store alerts (T17).
import { prisma } from '@/lib/db';
import { loadCase, runPipeline } from '@/lib/pipeline';
import type { Alert, CaseFile } from '@/lib/types';
import { diffSnapshots } from './diff';
import { latestSnapshot, saveSnapshot, snapshotFromCase } from './snapshot';

export class RecheckNotFound extends Error {}

export async function storeAlerts(alerts: Alert[]): Promise<Alert[]> {
  const stored: Alert[] = [];
  for (const a of alerts) {
    const row = await prisma.alert.create({
      data: { applicationId: a.applicationId, signalId: a.signalId, message: a.message, evidence: a.evidence as unknown as object },
    });
    stored.push({ ...a, id: row.id, at: row.createdAt.toISOString() });
  }
  return stored;
}

export async function recheck(applicationId: string): Promise<{ alerts: Alert[]; caseFile: CaseFile }> {
  const previous = await loadCase(applicationId);
  if (!previous) throw new RecheckNotFound(applicationId);
  const prevSnap = (await latestSnapshot(applicationId)) ?? snapshotFromCase(previous);

  // persist:false because the pipeline keys Application rows by case id; we attach the new CaseFile to the original application below.
  const next = await runPipeline(previous.application, { refresh: true, persist: false, agent: false });
  const nextSnap = snapshotFromCase(next);
  const alerts = await storeAlerts(diffSnapshots(prevSnap, nextSnap, applicationId));
  await saveSnapshot(applicationId, nextSnap);
  try {
    await prisma.caseFile.create({
      data: {
        id: next.id,
        applicationId,
        decision: next.decision,
        trustScore: next.trustScore,
        summary: next.summary,
        signals: next.signals as unknown as object,
        entity: next.entity as unknown as object,
        humanChecklist: next.humanChecklist as unknown as object,
        creditsUsed: next.creditsUsed,
        timingsMs: next.timingsMs as unknown as object,
        full: next as unknown as object,
      },
    });
    await prisma.application.update({ where: { id: applicationId }, data: { decision: next.decision } });
  } catch (err) {
    console.warn('[monitor] could not store re-check case:', (err as Error)?.message);
  }
  return { alerts, caseFile: next };
}
