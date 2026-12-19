// POST /api/verify — run the pipeline (sync) or start it (?async=1). Owner: T11.
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { runPipeline, startCase } from '@/lib/pipeline';
import type { Application } from '@/lib/types';
import * as replay from '@/lib/replay';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

const numOpt = z.number().nullable().optional();
const ApplicationSchema = z.object({
  id: z.string().optional(),
  legalName: z.string().min(1),
  brand: z.string().optional(),
  website: z.string().min(1),
  contactEmail: z.string().min(1),
  contactPhone: z.string().optional(),
  declaredCategory: z.string().min(1),
  claimedEmployees: numOpt,
  claimedFoundedYear: numOpt,
  claimedMonthlyVolumeInr: numOpt,
  hqCity: z.string().optional(),
  hqCountry: z.string().optional(),
  address: z.string().optional(),
  founders: z
    .array(z.object({ name: z.string().min(1), title: z.string().optional(), linkedinUrl: z.string().optional() }))
    .default([]),
  submittedAt: z.string().optional(),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = ApplicationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid application', issues: parsed.error.issues }, { status: 400 });
  }
  const app = parsed.data as Application;
  try {
    const url = new URL(req.url);
    if (url.searchParams.get('async') === '1') {
      if (replay.isReplay()) {
        const r = replay.replayStartCase(app);
        return NextResponse.json(
          { caseId: r.caseId, label: r.label, replay: true, streamUrl: `/api/verify/stream?id=${r.caseId}`, caseUrl: `/cases/${r.caseId}` },
          { status: 202 },
        );
      }
      const { caseId } = startCase(app);
      return NextResponse.json(
        { caseId, streamUrl: `/api/verify/stream?id=${caseId}`, caseUrl: `/cases/${caseId}` },
        { status: 202 },
      );
    }
    if (replay.isReplay()) {
      const r = replay.replayStartCase(app);
      const cf = replay.replayLoadCase(r.caseId);
      if (cf) return NextResponse.json(cf);
    }
    const caseFile = await runPipeline(app);
    return NextResponse.json(caseFile);
  } catch (err) {
    return NextResponse.json({ error: String((err as Error)?.message ?? 'Pipeline error').slice(0, 300) }, { status: 500 });
  }
}
