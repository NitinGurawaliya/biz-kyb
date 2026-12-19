// GET /api/cases — review queue (latest CaseFile per application, newest first). Owner: T11.
import { NextResponse } from 'next/server';
import { prisma, hasDatabase } from '@/lib/db';
import type { CaseFile } from '@/lib/types';
import * as replay from '@/lib/replay';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const LIMIT = 100;

export async function GET() {
  if (replay.isReplay()) return NextResponse.json(replay.replayQueue());
  const unavailable = () => NextResponse.json([], { headers: { 'x-trustgate-db': 'unavailable' } });
  if (!hasDatabase()) return unavailable();
  try {
    const rows = await prisma.caseFile.findMany({
      orderBy: { createdAt: 'desc' },
      distinct: ['applicationId'],
      take: LIMIT,
      include: { application: { include: { _count: { select: { reviews: true } } } } },
    });
    const out = rows.map((r) => {
      const full = r.full as unknown as CaseFile | null;
      const checklist = (r.humanChecklist as unknown as string[] | null) ?? [];
      const firstSignal = (r.signals as unknown as { status: string; reason: string }[] | null)?.find(
        (s) => s.status === 'FAIL' || s.status === 'WARN',
      );
      return {
        id: r.id,
        applicationId: r.applicationId,
        legalName: r.application.legalName,
        brand: r.application.brand,
        domain: r.application.domain,
        decision: r.decision,
        trustScore: r.trustScore,
        topReason: checklist[0] ?? firstSignal?.reason ?? full?.summary?.slice(0, 140) ?? null,
        createdAt: r.createdAt,
        reviewed: r.application._count.reviews > 0,
      };
    });
    return NextResponse.json(out);
  } catch {
    return unavailable();
  }
}
