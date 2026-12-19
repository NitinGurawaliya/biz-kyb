// Vertex / Gemini setup + the one structured-output helper (T08). All calls go through cachedCall().
import { createHash } from 'node:crypto';
import { createVertex } from '@ai-sdk/google-vertex';
import { generateObject } from 'ai';
import type { z } from 'zod';
import { cachedCall } from '@/lib/cache';
import { TTL_SECONDS } from '@/lib/config/thresholds';

export type ModelKind = 'flash' | 'pro';

const GEMINI_TIMEOUT_MS = 45_000;
const MAX_OUTPUT_TOKENS = 8192; // Flash is a thinking model: budget generously.
const ATTEMPTS = 2; // first try + one retry

let vertex: ReturnType<typeof createVertex> | null = null;
export function getVertex() {
  if (!vertex) {
    vertex = createVertex({
      project: process.env.GOOGLE_VERTEX_PROJECT,
      location: process.env.GOOGLE_VERTEX_LOCATION || 'global',
    });
  }
  return vertex;
}

export function flashModelId(): string {
  return process.env.GEMINI_FLASH_MODEL || 'gemini-3-flash-preview';
}
export function proModelId(): string {
  return process.env.GEMINI_PRO_MODEL || 'gemini-3.1-pro-preview';
}
export function flashModel() {
  return getVertex()(flashModelId());
}
export function proModel() {
  return getVertex()(proModelId());
}

export interface GenerateArgs {
  schema: z.ZodType<unknown>;
  prompt: string;
  system?: string;
  model: ModelKind;
}
/** Returns the raw (unvalidated) object. May throw. */
export type Generator = (args: GenerateArgs) => Promise<unknown>;

const realGenerator: Generator = async ({ schema, prompt, system, model }) => {
  process.env.AI_SDK_LOG_WARNINGS ??= 'false';
  const r = await generateObject({
    model: model === 'pro' ? proModel() : flashModel(),
    temperature: 0,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    schema,
    system,
    prompt,
  });
  return r.object;
};

let generator: Generator = realGenerator;
/** Tests inject a mock; pass null to restore the real one. */
export function setGenerator(fn: Generator | null): void {
  generator = fn ?? realGenerator;
}

export interface StructuredArgs<T> {
  schema: z.ZodType<T>;
  /** Stable name of the schema, part of the cache key. */
  schemaName: string;
  prompt: string;
  system?: string;
  model: ModelKind;
  endpoint: string;
  fixtureSlug?: string;
}

/** Structured Gemini call: cached, zod-validated, one retry, never throws (null on failure). */
export async function generateStructured<T>(a: StructuredArgs<T>): Promise<T | null> {
  const modelId = a.model === 'pro' ? proModelId() : flashModelId();
  const inputHash = createHash('sha256')
    .update(`${a.system ?? ''}\u0000${a.prompt}`)
    .digest('hex');
  try {
    const res = await cachedCall<T>({
      provider: 'gemini',
      endpoint: a.endpoint,
      params: { inputHash, schema: a.schemaName, model: modelId },
      ttlSeconds: TTL_SECONDS.gemini,
      timeoutMs: GEMINI_TIMEOUT_MS,
      fixtureSlug: a.fixtureSlug,
      fetcher: async () => {
        let lastErr: unknown;
        for (let i = 0; i < ATTEMPTS; i++) {
          try {
            const raw = await generator({ schema: a.schema, prompt: a.prompt, system: a.system, model: a.model });
            const parsed = a.schema.safeParse(raw);
            if (parsed.success) return { data: parsed.data, status: 200 };
            lastErr = parsed.error;
          } catch (e) {
            lastErr = e;
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('gemini: invalid output');
      },
    });
    // Re-validate (fixtures / cache rows may be stale or hand-made).
    const again = a.schema.safeParse(res.data);
    return again.success ? again.data : null;
  } catch {
    return null;
  }
}
