// Fraud-ring linking (DESIGN 4 N1-N3, 6). Fingerprints per application + lookup of other applications sharing them.
import { prisma } from '@/lib/db';
import { FREE_EMAIL_DOMAINS, emailDomain, normaliseName, normalisePhone, rootDomain } from '@/lib/normalize';
import { N3_TEXT_OVERLAP_LINK } from '@/lib/config/thresholds';
import { shingles, textSimilarity } from '@/lib/collectors/website';
import type { Decision, EvidenceBundle, FingerprintType, NetworkLink, NormalisedApplication } from '@/lib/types';

export interface Fingerprint {
  type: FingerprintType;
  value: string;
}

/** Max candidates pulled by the trigram prefilter for N3. */
const TEXT_CANDIDATES = 10;
const TEXT_QUERY_CHARS = 20_000;

const normAddress = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();

/** Pure: every identifier of this application worth matching on. */
export function fingerprintsOf(app: NormalisedApplication, ev: EvidenceBundle): Fingerprint[] {
  const out = new Map<string, Fingerprint>();
  const add = (type: FingerprintType, value: string | undefined | null) => {
    const v = (value ?? '').trim();
    if (!v) return;
    out.set(`${type}\u0000${v}`, { type, value: v });
  };
  const site = ev.website;

  add('phone', app.phoneE164 ?? normalisePhone(app.contactPhone));
  for (const p of site?.contact.phones ?? []) add('phone', normalisePhone(p));

  const emails = [app.contactEmail, ...(site?.contact.emails ?? [])].map((e) => (e ?? '').trim().toLowerCase());
  for (const e of emails) {
    if (!e.includes('@')) continue;
    add('email', e);
    const d = emailDomain(e);
    if (d && !FREE_EMAIL_DOMAINS.has(d)) add('email_domain', d);
  }

  for (const f of app.founders ?? []) add('founder', normaliseName(f.name).toLowerCase());
  if (app.address) add('address', normAddress(app.address));
  for (const a of site?.contact.addresses ?? []) add('address', normAddress(a));

  if (app.domain) add('domain', rootDomain(app.domain));
  for (const id of site?.tracking.ga ?? []) add('ga', id.toUpperCase());
  for (const id of site?.tracking.gtm ?? []) add('gtm', id.toUpperCase());
  for (const id of site?.tracking.metaPixel ?? []) add('meta_pixel', id);
  return [...out.values()];
}

function websiteTextOf(ev: EvidenceBundle): string {
  return (ev.website?.pages ?? []).map((p) => p.text).join('\n').replace(/\u0000/g, '').slice(0, TEXT_QUERY_CHARS);
}

/** Store fingerprints (and the site text for N3) after the Application row exists. */
export async function storeFingerprints(applicationId: string, app: NormalisedApplication, ev: EvidenceBundle): Promise<void> {
  try {
    const fps = fingerprintsOf(app, ev);
    if (fps.length) {
      const existing = await prisma.fingerprint.findMany({ where: { applicationId }, select: { type: true, value: true } });
      const have = new Set(existing.map((e) => `${e.type}\u0000${e.value}`));
      const fresh = fps.filter((f) => !have.has(`${f.type}\u0000${f.value}`));
      if (fresh.length) {
        await prisma.fingerprint.createMany({ data: fresh.map((f) => ({ applicationId, type: f.type, value: f.value })) });
      }
    }
    const text = websiteTextOf(ev);
    if (text) await prisma.application.update({ where: { id: applicationId }, data: { websiteText: text } });
  } catch (err) {
    console.error('[network] storeFingerprints failed:', (err as Error).message);
  }
}

const asDecision = (d: string | null | undefined): Decision | null =>
  d === 'APPROVE' || d === 'REFER' || d === 'REJECT' ? d : null;

/**
 * Look up other applications sharing fingerprints or near-identical website text.
 * Returns null when the database is unavailable (signals then go UNKNOWN).
 */
export async function findLinks(app: NormalisedApplication, ev: EvidenceBundle, caseId: string): Promise<NetworkLink[] | null> {
  try {
    const links: NetworkLink[] = [];
    const fps = fingerprintsOf(app, ev);
    if (fps.length) {
      const rows = await prisma.fingerprint.findMany({
        where: { applicationId: { not: caseId }, OR: fps.map((f) => ({ type: f.type, value: f.value })) },
        include: { application: { select: { id: true, legalName: true, brand: true, decision: true, domain: true } } },
      });
      const seen = new Set<string>();
      const myRootFp = rootDomain(app.domain || '');
      for (const r of rows) {
        // Same business re-applying on its own domain is history, not a ring (orchestrator fix, T21).
        if (myRootFp && rootDomain(r.application.domain || '') === myRootFp) continue;
        const key = `${r.applicationId}\u0000${r.type}\u0000${r.value}`;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({
          applicationId: caseId,
          otherApplicationId: r.applicationId,
          otherName: r.application.brand || r.application.legalName,
          otherDecision: asDecision(r.application.decision),
          sharedType: r.type as FingerprintType,
          sharedValue: r.value,
        });
      }
    }

    // N3: trigram prefilter, then word-shingle Jaccard in JS.
    const text = websiteTextOf(ev);
    if (text.length > 0) {
      const mine = ev.website?.shingles?.length ? ev.website.shingles : shingles(text);
      const myRoot = rootDomain(app.domain || '');
      const cands = await prisma.$queryRaw<
        { id: string; legalName: string; brand: string | null; decision: string | null; domain: string; websiteText: string }[]
      >`SELECT id, "legalName", brand, decision, domain, "websiteText" FROM "Application"
        WHERE id <> ${caseId} AND "websiteText" IS NOT NULL AND "websiteText" % ${text}
        ORDER BY similarity("websiteText", ${text}) DESC LIMIT ${TEXT_CANDIDATES}`;
      for (const c of cands) {
        if (myRoot && rootDomain(c.domain) === myRoot) continue;
        const sim = textSimilarity(mine, c.websiteText);
        if (sim > N3_TEXT_OVERLAP_LINK) {
          links.push({
            applicationId: caseId,
            otherApplicationId: c.id,
            otherName: c.brand || c.legalName,
            otherDecision: asDecision(c.decision),
            sharedType: 'text',
            sharedValue: `${Math.round(sim * 100)}% website text overlap`,
            similarity: sim,
          });
        }
      }
    }
    return links;
  } catch (err) {
    console.error('[network] findLinks failed:', (err as Error).message);
    return null;
  }
}

export const networkHooks = { network: findLinks, storeFingerprints };
