// Crustdata watcher webhook (T17). Payload shape is not guaranteed, so everything is read defensively.
import { NextResponse } from 'next/server';
import { prisma, hasDatabase } from '@/lib/db';
import { normaliseDomain } from '@/lib/normalize';
import type { Evidence } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function mapEventToSignal(eventType: string): 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' {
  const t = eventType.toLowerCase();
  if (/(person|people|founder|leader|executive|exit|depart|left|job_change)/.test(t)) return 'M5';
  if (/(news|media|adverse|press)/.test(t)) return 'M4';
  if (/(sanction)/.test(t)) return 'M6';
  if (/(website|domain|traffic)/.test(t)) return 'M2';
  return 'M1';
}

export function parseWatchPayload(body: unknown) {
  const b: Json = body && typeof body === 'object' ? (body as Json) : {};
  const d: Json = b.data && typeof b.data === 'object' ? b.data : b;
  const company: Json = d.company ?? b.company ?? {};
  const rawDomain = company.domain ?? company.primary_domain ?? d.domain ?? d.company_domain ?? b.domain ?? company.website ?? d.website;
  const rawId = company.crustdata_company_id ?? company.company_id ?? company.id ?? d.crustdata_company_id ?? d.company_id ?? b.company_id;
  const eventType = String(b.event_type ?? b.event ?? b.type ?? d.event_type ?? d.type ?? 'unknown');
  return {
    domain: typeof rawDomain === 'string' && rawDomain ? normaliseDomain(rawDomain) : undefined,
    companyId: rawId !== undefined && rawId !== null ? String(rawId) : undefined,
    eventType,
    data: d,
  };
}

export async function GET() {
  return NextResponse.json({ ok: true });
}

export async function POST(req: Request) {
  const secret = process.env.WATCH_SECRET;
  if (secret && req.headers.get('x-watch-secret') !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const p = parseWatchPayload(body);
  console.log('[watch] event', p.eventType, 'domain', p.domain ?? '-', 'company', p.companyId ?? '-');

  let created = 0;
  if (hasDatabase() && (p.domain || p.companyId)) {
    try {
      const apps = p.domain ? await prisma.application.findMany({ where: { domain: p.domain }, select: { id: true } }) : [];
      const signalId = mapEventToSignal(p.eventType);
      const message = `Crustdata watcher event "${p.eventType}" for ${p.domain ?? `company ${p.companyId}`}`;
      const evidence: Evidence[] = [{ source: 'crustdata:watcher', quote: JSON.stringify(p.data).slice(0, 300) }];
      for (const a of apps) {
        await prisma.alert.create({ data: { applicationId: a.id, signalId, message, evidence: evidence as unknown as object } });
        created++;
      }
    } catch (err) {
      console.warn('[watch] could not store alerts:', (err as Error)?.message);
    }
  }
  return NextResponse.json({ received: true, alerts: created });
}
