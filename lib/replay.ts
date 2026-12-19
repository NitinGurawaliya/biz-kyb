// Replay mode (owner: T20). REPLAY=1 serves exported CaseFiles from demo/*.json with a simulated
// stream, so the demo works with no database and no network. Never touches prisma or any provider.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Application, CaseFile, Signal, Stage, StreamEvent } from '@/lib/types';

export function isReplay(): boolean {
  return process.env.REPLAY === '1';
}

function demoDir(): string {
  return process.env.DEMO_DIR || path.join(process.cwd(), 'demo');
}

export function domainOf(url: string): string {
  return (url || '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#]/)[0];
}

export function slugOf(s: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'case';
}

export interface DemoEntry {
  slug: string;
  file: string;
  caseFile: CaseFile;
}

function readAll(): DemoEntry[] {
  const dir = demoDir();
  if (!existsSync(dir)) return [];
  const out: DemoEntry[] = [];
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    try {
      const cf = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as CaseFile;
      if (cf && cf.id && Array.isArray(cf.signals)) out.push({ slug: f.replace(/\.json$/, ''), file: f, caseFile: cf });
    } catch {
      /* skip unreadable file */
    }
  }
  return out;
}

export function listDemoCases(): CaseFile[] {
  return readAll().map((e) => e.caseFile);
}

/** Find by case id, file slug, or domain. */
export function loadDemoCase(idOrSlug: string): CaseFile | null {
  const all = readAll();
  const key = (idOrSlug || '').trim().toLowerCase();
  if (!key) return null;
  const dom = domainOf(key);
  const hit =
    all.find((e) => e.caseFile.id.toLowerCase() === key) ??
    all.find((e) => e.slug.toLowerCase() === key) ??
    all.find((e) => domainOf(e.caseFile.application.website) === dom);
  return hit?.caseFile ?? null;
}

/** Map an incoming Application to a demo case (domain match). */
export function replayCaseIdFor(app: Pick<Application, 'website'>): string | null {
  const dom = domainOf(app.website);
  const hit = listDemoCases().find((c) => domainOf(c.application.website) === dom);
  return hit?.id ?? null;
}

// ---------- stream simulation ----------

const STAGES: Stage[] = [
  'intake', 'identify', 'company', 'website', 'news', 'founders', 'founder-history', 'sanctions', 'classify', 'network', 'signals', 'rules',
];

function stageOfSignal(s: Signal): Stage {
  if (s.group === 'E') return 'identify';
  if (s.group === 'A') return s.id === 'A1' || s.id === 'A2' ? 'website' : 'company';
  if (s.group === 'C') return s.id === 'C5' ? 'founders' : 'company';
  if (s.group === 'B') return 'classify';
  if (s.group === 'R') return 'news';
  if (s.group === 'S') return 'sanctions';
  if (s.group === 'N') return 'network';
  return 'signals';
}

const STAGE_MS = 300;
const SIGNAL_MIN_MS = 150;
const SIGNAL_SPAN_MS = 250;
const AGENT_STEP_MS = 900;
const NARRATE_MS = 1200;
const DECISION_MS = 500;

export interface SimOptions {
  /** 1 = realistic (~8-12 s). Higher is faster. */
  speed?: number;
}

/** Deterministic 150-400 ms spacing so replays look the same each time. */
function signalDelay(i: number): number {
  return SIGNAL_MIN_MS + ((i * 97) % SIGNAL_SPAN_MS);
}

export function simulateStream(
  cf: CaseFile,
  emit: (e: StreamEvent) => void,
  opts: SimOptions = {},
): () => void {
  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1;
  const caseId = cf.id;
  const plan: { delay: number; make: () => StreamEvent }[] = [];
  const at = () => Date.now();
  const stage = (s: Stage, delay = STAGE_MS) =>
    plan.push({ delay, make: () => ({ type: 'stage_started', caseId, stage: s, at: at() }) });

  const byStage = new Map<Stage, Signal[]>();
  for (const s of cf.signals) {
    const st = stageOfSignal(s);
    byStage.set(st, [...(byStage.get(st) ?? []), s]);
  }
  let n = 0;
  for (const st of STAGES) {
    stage(st);
    for (const s of byStage.get(st) ?? []) plan.push({ delay: signalDelay(n++), make: () => ({ type: 'signal', caseId, signal: s, at: at() }) });
  }
  if (cf.investigation && cf.investigation.length > 0) {
    stage('agent');
    for (const step of cf.investigation)
      plan.push({ delay: AGENT_STEP_MS, make: () => ({ type: 'agent_step', caseId, step, at: at() }) });
  }
  stage('narrate', NARRATE_MS);
  plan.push({
    delay: DECISION_MS,
    make: () => ({ type: 'decision', caseId, decision: cf.decision, trustScore: cf.trustScore, humanChecklist: cf.humanChecklist ?? [], at: at() }),
  });
  plan.push({ delay: 200, make: () => ({ type: 'summary', caseId, summary: cf.summary, at: at() }) });
  plan.push({ delay: 200, make: () => ({ type: 'done', caseId, caseFile: cf, at: at() }) });

  let i = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelled = false;
  const next = () => {
    if (cancelled || i >= plan.length) return;
    const item = plan[i++];
    timer = setTimeout(() => {
      if (cancelled) return;
      emit(item.make());
      next();
    }, item.delay / speed);
  };
  next();
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
  };
}

// ---------- helpers the routes call in replay mode ----------

/** (a) For loadCase(id) callers. */
export function replayLoadCase(id: string): CaseFile | null {
  return loadDemoCase(id);
}

export interface ReplayQueueRow {
  id: string;
  applicationId: string;
  legalName: string;
  brand: string | null;
  domain: string;
  decision: string;
  trustScore: number;
  topReason: string | null;
  createdAt: string | null;
  reviewed: boolean;
}

/** (b) Same shape as GET /api/cases. */
export function replayQueue(): ReplayQueueRow[] {
  return listDemoCases()
    .map((c) => {
      const flagged = c.signals.find((s) => s.status === 'FAIL' || s.status === 'WARN');
      return {
        id: c.id,
        applicationId: c.application.id ?? c.id,
        legalName: c.application.legalName,
        brand: c.application.brand ?? null,
        domain: domainOf(c.application.website),
        decision: c.decision,
        trustScore: c.trustScore,
        topReason: c.humanChecklist?.[0] ?? flagged?.reason ?? c.summary?.slice(0, 140) ?? null,
        createdAt: c.createdAt ?? null,
        reviewed: false,
      };
    })
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
}

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

/** (c) Complete SSE Response, same framing as app/api/verify/stream/route.ts. */
export function replayStreamResponse(caseId: string, request?: Request, opts: SimOptions = {}): Response {
  const cf = loadDemoCase(caseId);
  if (!cf) return Response.json({ error: 'Case not found' }, { status: 404 });
  const speed = opts.speed ?? (Number(process.env.REPLAY_SPEED) || 1);
  const enc = new TextEncoder();
  let cancel = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        cancel();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      request?.signal?.addEventListener('abort', close);
      cancel = simulateStream(
        cf,
        (e) => {
          if (closed) return;
          try {
            controller.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
          } catch {
            close();
            return;
          }
          if (e.type === 'done' || e.type === 'error') close();
        },
        { speed },
      );
    },
    cancel() {
      cancel();
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
}

/** (d) For POST /api/verify?async=1 in replay mode. */
export function replayStartCase(app: Application): { caseId: string; replay: true; label: string } {
  const all = listDemoCases();
  const id = replayCaseIdFor(app) ?? all[0]?.id;
  if (!id) throw new Error('No demo cases in demo/. Run scripts/export-demo.ts.');
  const matched = replayCaseIdFor(app) !== null;
  return {
    caseId: id,
    replay: true,
    label: matched ? 'Replay of recorded case' : 'Replay (no recorded case for this domain; showing a sample)',
  };
}
