// GET /api/verify/stream?id= — Server-Sent Events for a running or finished case. Owner: T11.
import { getRunState, loadCase, subscribe } from '@/lib/pipeline';
import type { StreamEvent } from '@/lib/types';
import * as replay from '@/lib/replay';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const HEARTBEAT_MS = 15_000;
const HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return Response.json({ error: 'Missing id' }, { status: 400 });
  if (replay.isReplay()) return replay.replayStreamResponse(id, req);

  const enc = new TextEncoder();
  const frame = (e: StreamEvent) => enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);

  const known = getRunState(id).known;
  let stored = null;
  if (!known) {
    stored = await loadCase(id);
    if (!stored) return Response.json({ error: 'Case not found' }, { status: 404 });
  }

  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsub = () => {};
      // eslint-disable-next-line prefer-const
      let timer: ReturnType<typeof setInterval> | undefined;
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        unsub();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      cleanup = close;
      if (stored) {
        controller.enqueue(frame({ type: 'done', caseId: stored.id, caseFile: stored, at: Date.now() }));
        close();
        return;
      }
      timer = setInterval(() => {
        try {
          controller.enqueue(enc.encode(': keep-alive\n\n'));
        } catch {
          close();
        }
      }, HEARTBEAT_MS);
      timer.unref?.();
      req.signal.addEventListener('abort', close);
      unsub = subscribe(id, (e) => {
        if (closed) return;
        try {
          controller.enqueue(frame(e));
        } catch {
          close();
          return;
        }
        if (e.type === 'done' || e.type === 'error') queueMicrotask(close);
      });
      if (closed) unsub();
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, { headers: HEADERS });
}
