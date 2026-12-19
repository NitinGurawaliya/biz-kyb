// Sanctions screening against the local Sanction table using pg_trgm (DESIGN 4 S1/S2).
import { prisma } from '@/lib/db';
import { companyNameKey } from '@/lib/normalize';
import { S_POSSIBLE_MATCH } from '@/lib/config/thresholds';
import type { NormalisedApplication, SanctionHit } from '@/lib/types';

export interface SanctionsResult {
  business: SanctionHit[];
  founders: SanctionHit[];
  listsLoaded: boolean;
}

const COUNT_TTL_MS = 10 * 60 * 1000;
const PER_QUERY_LIMIT = 5;
let countCache: { at: number; loaded: boolean } | null = null;

export function resetSanctionsCache(): void {
  countCache = null;
}

async function listsLoaded(): Promise<boolean> {
  const now = Date.now();
  if (countCache && now - countCache.at < COUNT_TTL_MS) return countCache.loaded;
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM (SELECT 1 FROM "Sanction" LIMIT 1) t`;
  const loaded = Number(rows[0]?.n ?? 0) > 0;
  countCache = { at: now, loaded };
  return loaded;
}

interface Row {
  name: string;
  list: string;
  country: string | null;
  sourceId: string | null;
  type: string | null;
  score: number;
}

async function query(q: string, kind: 'business' | 'founder'): Promise<SanctionHit[]> {
  // `name % q` uses the GIN trigram index; the explicit similarity filter makes the
  // threshold independent of the (per-session) pg_trgm.similarity_threshold.
  const rows =
    kind === 'founder'
      ? await prisma.$queryRaw<Row[]>`
          SELECT name, list, country, "sourceId", type, similarity(name, ${q})::float8 AS score
          FROM "Sanction"
          WHERE name % ${q} AND similarity(name, ${q}) >= ${S_POSSIBLE_MATCH}
            AND (type IS NULL OR type = 'individual')
          ORDER BY score DESC LIMIT ${PER_QUERY_LIMIT}`
      : await prisma.$queryRaw<Row[]>`
          SELECT name, list, country, "sourceId", type, similarity(name, ${q})::float8 AS score
          FROM "Sanction"
          WHERE name % ${q} AND similarity(name, ${q}) >= ${S_POSSIBLE_MATCH}
            AND (type IS NULL OR type <> 'individual')
          ORDER BY score DESC LIMIT ${PER_QUERY_LIMIT}`;
  return rows.map((r) => ({
    listName: r.list === 'UN' ? 'UN' : 'OFAC_SDN',
    matchedName: r.name,
    queryName: q,
    score: Number(r.score),
    country: r.country ?? undefined,
    sourceId: r.sourceId ?? undefined,
  }));
}

function dedupe(hits: SanctionHit[]): SanctionHit[] {
  const seen = new Map<string, SanctionHit>();
  for (const h of hits) {
    const k = `${h.listName}|${h.sourceId ?? ''}|${h.matchedName.toLowerCase()}`;
    const prev = seen.get(k);
    if (!prev || h.score > prev.score) seen.set(k, h);
  }
  return [...seen.values()].sort((a, b) => b.score - a.score);
}

export function businessQueryNames(app: NormalisedApplication): string[] {
  const names = new Set<string>();
  for (const n of [app.legalName, app.brand]) {
    const t = (n ?? '').trim();
    if (t) {
      names.add(t);
      const key = companyNameKey(t);
      if (key) names.add(key);
    }
  }
  return [...names];
}

export function founderQueryNames(app: NormalisedApplication): string[] {
  return [...new Set((app.founders ?? []).map((f) => f.name.trim()).filter(Boolean))];
}

export async function screenSanctions(app: NormalisedApplication): Promise<SanctionsResult> {
  try {
    if (!(await listsLoaded())) return { business: [], founders: [], listsLoaded: false };
    const [biz, fnd] = await Promise.all([
      Promise.all(businessQueryNames(app).map((q) => query(q, 'business'))),
      Promise.all(founderQueryNames(app).map((q) => query(q, 'founder'))),
    ]);
    return { business: dedupe(biz.flat()), founders: dedupe(fnd.flat()), listsLoaded: true };
  } catch {
    return { business: [], founders: [], listsLoaded: false };
  }
}

/** Second pass: founders found on the website or Crustdata after screening started (S2). */
export async function screenFounderNames(names: string[]): Promise<SanctionHit[]> {
  const hits = await Promise.all([...new Set(names.map((n) => n.trim()).filter(Boolean))].map((q) => query(q, 'founder')));
  return dedupe(hits.flat());
}

export const sanctionsHook = { sanctions: screenSanctions };
