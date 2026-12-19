// Pure mapping helpers for the MCP tool (owner: T18). No runtime imports from app modules.
import type { Application, CaseFile, Evidence, Signal } from '../lib/types';

export interface VerifyBusinessInput {
  website: string;
  legal_name: string;
  brand?: string;
  contact_email?: string;
  declared_category?: string;
  claimed_employees?: number;
  claimed_founded_year?: number;
  claimed_monthly_volume_inr?: number;
  hq_country?: string;
  founders?: string[];
}

export interface TopReason {
  id: string;
  status: Signal['status'];
  reason: string;
  evidence: { source: string; url?: string; quote?: string }[];
}

export interface ToolPayload {
  decision: CaseFile['decision'];
  trustScore: number;
  summary: string;
  topReasons: TopReason[];
  humanChecklist: string[];
  caseUrl: string;
}

const TOP_N = 3;
const EVIDENCE_PER_REASON = 2;
const STATUS_RANK: Record<string, number> = { FAIL: 0, WARN: 1, UNKNOWN: 2, PASS: 3 };
const SEVERITY_RANK: Record<string, number> = { H: 0, M: 1, L: 2 };

export function domainOf(website: string): string {
  return website
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[/?#]/)[0]
    .toLowerCase();
}

export function buildApplication(input: VerifyBusinessInput): Application {
  const domain = domainOf(input.website);
  const website = /^https?:\/\//i.test(input.website.trim()) ? input.website.trim() : `https://${domain}`;
  return {
    legalName: input.legal_name,
    brand: input.brand,
    website,
    contactEmail: input.contact_email?.trim() || `test-onboarding@${domain}`,
    declaredCategory: input.declared_category?.trim() || 'Unknown',
    claimedEmployees: input.claimed_employees ?? null,
    claimedFoundedYear: input.claimed_founded_year ?? null,
    claimedMonthlyVolumeInr: input.claimed_monthly_volume_inr ?? null,
    hqCountry: input.hq_country,
    founders: (input.founders ?? []).map((name) => ({ name })),
  };
}

function trimEvidence(ev: Evidence[]): TopReason['evidence'] {
  return ev.slice(0, EVIDENCE_PER_REASON).map((e) => {
    const o: TopReason['evidence'][number] = { source: e.source };
    if (e.url) o.url = e.url;
    if (e.quote) o.quote = e.quote;
    return o;
  });
}

export function topReasons(signals: Signal[]): TopReason[] {
  return signals
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.status !== 'PASS')
    .sort(
      (a, b) =>
        (STATUS_RANK[a.s.status] ?? 9) - (STATUS_RANK[b.s.status] ?? 9) ||
        (SEVERITY_RANK[a.s.severity] ?? 9) - (SEVERITY_RANK[b.s.severity] ?? 9) ||
        a.i - b.i,
    )
    .slice(0, TOP_N)
    .map(({ s }) => ({ id: s.id, status: s.status, reason: s.reason, evidence: trimEvidence(s.evidence) }));
}

export function toPayload(cf: CaseFile, baseUrl = 'http://localhost:3000'): ToolPayload {
  return {
    decision: cf.decision,
    trustScore: cf.trustScore,
    summary: cf.summary,
    topReasons: topReasons(cf.signals),
    humanChecklist: cf.humanChecklist,
    caseUrl: `${baseUrl.replace(/\/$/, '')}/cases/${cf.id}`,
  };
}

export function formatText(p: ToolPayload): string {
  const lines = [`Decision: ${p.decision} (trust score ${p.trustScore})`, p.summary];
  if (p.topReasons.length) {
    lines.push('Top reasons:');
    for (const r of p.topReasons) {
      lines.push(`- [${r.status}] ${r.id}: ${r.reason}`);
      for (const e of r.evidence) lines.push(`    evidence: ${e.url ?? (e.quote ? `"${e.quote}"` : e.source)}`);
    }
  }
  if (p.humanChecklist.length) {
    lines.push('Human checklist:', ...p.humanChecklist.map((c) => `- ${c}`));
  }
  lines.push(`Case: ${p.caseUrl}`);
  return lines.join('\n');
}

export function toToolResult(cf: CaseFile, baseUrl?: string) {
  const payload = toPayload(cf, baseUrl);
  return {
    content: [{ type: 'text' as const, text: formatText(payload) }],
    structuredContent: payload as unknown as Record<string, unknown>,
  };
}
