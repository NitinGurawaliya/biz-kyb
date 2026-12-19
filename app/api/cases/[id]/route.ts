// GET /api/cases/[id] — a stored CaseFile. Owner: T11.
import { NextResponse } from 'next/server';
import { loadCase } from '@/lib/pipeline';
import * as replay from '@/lib/replay';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (replay.isReplay()) {
    const c = replay.replayLoadCase(id);
    return c ? NextResponse.json(c) : NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }
  const cf = await loadCase(id);
  if (!cf) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  return NextResponse.json(cf);
}
