// GET/POST /api/cases/[id]/review — reviewer overrides and audit trail. Owner: T12.
import { NextResponse } from 'next/server';
import { prisma, hasDatabase } from '@/lib/db';
import { ReviewInput, type ReviewRow } from '@/components/case/review';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function listReviews(applicationId: string): Promise<ReviewRow[]> {
  const rows = await prisma.review.findMany({ where: { applicationId }, orderBy: { createdAt: 'desc' } });
  return rows.map((r) => ({ id: r.id, action: r.action, note: r.note, reviewer: r.reviewer, createdAt: r.createdAt.toISOString() }));
}

const dbDown = () => NextResponse.json({ error: 'Database unavailable' }, { status: 503 });

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!hasDatabase()) return dbDown();
  try {
    return NextResponse.json({ reviews: await listReviews(id) });
  } catch {
    return dbDown();
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = ReviewInput.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid review', issues: parsed.error.issues }, { status: 400 });
  }
  if (!hasDatabase()) return dbDown();
  try {
    const application = await prisma.application.findUnique({ where: { id } });
    if (!application) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
    const latest = await prisma.caseFile.findFirst({ where: { applicationId: id }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    const { action, note, reviewer } = parsed.data;
    await prisma.$transaction([
      prisma.review.create({
        data: { applicationId: id, caseFileId: latest?.id ?? null, action, note, reviewer: reviewer ?? 'reviewer' },
      }),
      prisma.application.update({ where: { id }, data: { status: 'REVIEWED', decision: action } }),
    ]);
    return NextResponse.json({ reviews: await listReviews(id) });
  } catch {
    return dbDown();
  }
}
