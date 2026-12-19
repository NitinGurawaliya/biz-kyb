// POST /api/recheck/[id] — re-verify an approved business and return new alerts (T17).
import { NextResponse } from 'next/server';
import { hasDatabase } from '@/lib/db';
import { recheck, RecheckNotFound } from '@/lib/monitor/recheck';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!hasDatabase()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  try {
    const { alerts, caseFile } = await recheck(id);
    return NextResponse.json({ alerts, decision: caseFile.decision, trustScore: caseFile.trustScore });
  } catch (err) {
    if (err instanceof RecheckNotFound) return NextResponse.json({ error: 'Unknown application' }, { status: 404 });
    return NextResponse.json({ error: 'Database unavailable or re-check failed' }, { status: 503 });
  }
}
