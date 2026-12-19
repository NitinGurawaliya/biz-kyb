import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import type { NetworkLink } from '@/lib/types';

export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const cf =
      (await prisma.caseFile.findUnique({ where: { id }, select: { links: true } })) ??
      (await prisma.caseFile.findFirst({ where: { applicationId: id }, orderBy: { createdAt: 'desc' }, select: { links: true } }));
    if (!cf) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
    return NextResponse.json({ links: ((cf.links as unknown as NetworkLink[] | null) ?? []) });
  } catch {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }
}
