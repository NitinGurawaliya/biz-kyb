import { notFound } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { SimpleCase } from '@/components/case/SimpleCase';
import { LiveCase } from '@/components/case/LiveCase';
import { ReviewPanel } from '@/components/case/ReviewPanel';
import { getSampleCase, SAMPLE_CASES } from '@/components/case/sample-case';
import { loadCase, getRunState } from '@/lib/pipeline';
import { prisma, hasDatabase } from '@/lib/db';
import * as replay from '@/lib/replay';
import type { ReviewRow } from '@/components/case/review';

export const dynamic = 'force-dynamic';

async function loadReviews(id: string): Promise<ReviewRow[]> {
  if (replay.isReplay() || !hasDatabase()) return [];
  try {
    const rows = await prisma.review.findMany({ where: { applicationId: id }, orderBy: { createdAt: 'desc' } });
    return rows.map((r) => ({ id: r.id, action: r.action, note: r.note, reviewer: r.reviewer, createdAt: r.createdAt.toISOString() }));
  } catch {
    return [];
  }
}

export default async function CasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ live?: string }>;
}) {
  const { id } = await params;
  const { live } = await searchParams;

  if (id.startsWith('sample-') && SAMPLE_CASES[id]) {
    return (
      <AppShell>
        <SimpleCase caseFile={getSampleCase(id)} reportHref={`/cases/${id}/report`} />
      </AppShell>
    );
  }

  // Replay mode (REPLAY=1): demo cases from demo/*.json, streamed with realistic timing when ?live=1.
  if (replay.isReplay()) {
    const demo = replay.replayLoadCase(id);
    if (!demo) notFound();
    return <AppShell>{live === '1' ? <LiveCase caseId={id} /> : <SimpleCase caseFile={demo} reportHref={`/cases/${id}/report`} />}</AppShell>;
  }

  const stored = await loadCase(id);
  if (stored) {
    return (
      <AppShell>
        <SimpleCase caseFile={stored} review={<ReviewPanel caseId={id} initialReviews={await loadReviews(id)} />} reportHref={`/cases/${id}/report`} />
      </AppShell>
    );
  }

  if (live === '1' || getRunState(id).known) {
    return (
      <AppShell>
        <LiveCase caseId={id} />
      </AppShell>
    );
  }
  notFound();
}
