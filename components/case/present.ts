// Plain-language presentation helpers for the case report (no React, safe on server and client).
import type { Decision, Evidence, Signal, SignalGroup, Status } from '@/lib/types';

/** Each investigation step answers one question, in the order a human analyst would ask them. */
export const STEPS: { group: SignalGroup; question: string; sources: string }[] = [
  { group: 'E', question: 'Is this a real, registered company?', sources: 'Crustdata company records · application form' },
  { group: 'A', question: 'Is the business alive and active?', sources: 'Their website · domain registry · Crustdata headcount and traffic' },
  { group: 'C', question: 'Do their claims and founders check out?', sources: 'Their website · Crustdata company data · founder profiles and track record' },
  { group: 'B', question: 'What do they actually sell?', sources: 'Their website, read by AI' },
  { group: 'R', question: 'What are people saying about them?', sources: 'News and web search · Reddit · reviews' },
  { group: 'S', question: 'Are they on a sanctions list?', sources: 'OFAC and UN sanctions lists' },
  { group: 'N', question: 'Are they linked to past applications?', sources: 'TrustGate database of past applicants' },
];

export const STATUS_WORD: Record<Status, string> = {
  PASS: 'Passed',
  WARN: 'Needs a look',
  FAIL: 'Failed',
  UNKNOWN: "Couldn't check",
};

export const STATUS_STYLE: Record<Status, { dot: string; pill: string; text: string; ring: string }> = {
  PASS: { dot: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', text: 'text-emerald-700', ring: 'ring-emerald-200 bg-emerald-50 text-emerald-700' },
  WARN: { dot: 'bg-amber-500', pill: 'bg-amber-50 text-amber-800 ring-amber-200', text: 'text-amber-700', ring: 'ring-amber-300 bg-amber-50 text-amber-700' },
  FAIL: { dot: 'bg-red-500', pill: 'bg-red-50 text-red-700 ring-red-200', text: 'text-red-700', ring: 'ring-red-300 bg-red-50 text-red-700' },
  UNKNOWN: { dot: 'bg-slate-300', pill: 'bg-slate-100 text-slate-600 ring-slate-200', text: 'text-slate-500', ring: 'ring-slate-200 bg-slate-50 text-slate-500' },
};

export const DECISION_COPY: Record<Decision, { word: string; line: string; tone: string; accent: string; soft: string }> = {
  APPROVE: { word: 'Approve', line: 'Safe to onboard. No blocking issues were found.', tone: 'text-emerald-700', accent: 'bg-emerald-500', soft: 'bg-emerald-50 ring-emerald-200' },
  REFER: { word: 'Refer to a reviewer', line: 'Mostly fine, but a few things need a human to confirm.', tone: 'text-amber-700', accent: 'bg-amber-500', soft: 'bg-amber-50 ring-amber-200' },
  REJECT: { word: 'Reject', line: 'Serious problems were found. Do not onboard.', tone: 'text-red-700', accent: 'bg-red-500', soft: 'bg-red-50 ring-red-200' },
};

const RANK: Record<Status, number> = { FAIL: 0, WARN: 1, UNKNOWN: 2, PASS: 3 };
const SEV = { H: 0, M: 1, L: 2 } as const;

/** Worst status first, then highest severity. */
export function byConcern(a: Signal, b: Signal): number {
  return RANK[a.status] - RANK[b.status] || SEV[a.severity] - SEV[b.severity] || a.id.localeCompare(b.id);
}

export function worstStatus(signals: Signal[]): Status | null {
  const real = signals.filter((s) => !s.notApplicable);
  if (real.length === 0) return null;
  return [...real].sort(byConcern)[0].status;
}

export function issues(signals: Signal[]): Signal[] {
  return signals.filter((s) => s.status === 'FAIL' || s.status === 'WARN').sort(byConcern);
}

export function counts(signals: Signal[]): Record<Status, number> {
  const c: Record<Status, number> = { PASS: 0, WARN: 0, FAIL: 0, UNKNOWN: 0 };
  for (const s of signals) if (!s.notApplicable) c[s.status]++;
  return c;
}

/** One short outcome line for a step, e.g. "3 of 3 checks passed" or "1 failed, 1 needs a look". */
export function stepOutcome(signals: Signal[]): string {
  if (signals.length === 0) return 'Checking…';
  if (signals.every((s) => s.notApplicable)) return 'Nothing was claimed to check';
  const c = counts(signals);
  if (c.FAIL === 0 && c.WARN === 0) {
    if (c.PASS === 0) return "Couldn't be checked";
    return c.UNKNOWN ? `${c.PASS} passed, ${c.UNKNOWN} couldn't be checked` : `All ${c.PASS} checks passed`;
  }
  const parts: string[] = [];
  if (c.FAIL) parts.push(`${c.FAIL} failed`);
  if (c.WARN) parts.push(`${c.WARN} need${c.WARN === 1 ? 's' : ''} a look`);
  if (c.PASS) parts.push(`${c.PASS} passed`);
  return parts.join(', ');
}

const SOURCE_LABEL: [RegExp, string][] = [
  [/^crustdata:\/company\/identify/, 'Crustdata company lookup'],
  [/^crustdata:\/company\/enrich/, 'Crustdata company profile'],
  [/^crustdata:\/person/, 'Crustdata people search'],
  [/^crustdata:\/web\/search/, 'Web search'],
  [/^crustdata:\/web\/enrich/, 'Web page fetch'],
  [/^crustdata/, 'Crustdata'],
  [/^firecrawl/, 'Website crawl'],
  [/^gemini:classifyNews/, 'AI news reader'],
  [/^gemini:classifyWebsite/, 'AI website reader'],
  [/^gemini/, 'AI reader'],
  [/^agent/, 'AI investigator'],
  [/^website/, 'Their website'],
  [/^rdap/, 'Domain registry'],
  [/^application/, 'Application form'],
  [/^sanctions|^ofac|^un/i, 'Sanctions list'],
  [/^network|^db|^fingerprint|^trustgate/, 'Past applications'],
  [/^scenario/, 'Test scenario data'],
];

export function sourceLabel(source: string): string {
  for (const [re, label] of SOURCE_LABEL) if (re.test(source)) return label;
  return source;
}

/** "example.com/policies/refund" instead of a 300-character URL. Google redirect links become "Google result". */
export function prettyUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && (u.pathname === '/goto' || u.pathname === '/url')) {
      const inner = u.searchParams.get('url') ?? u.searchParams.get('q');
      if (inner && /^https?:\/\//.test(inner)) return prettyUrl(inner);
      return 'Google search result';
    }
    const host = u.hostname.replace(/^www\./, '');
    const path = u.pathname.replace(/\/$/, '');
    const short = path.length > 40 ? `${path.slice(0, 37)}…` : path;
    return `${host}${short}`;
  } catch {
    return raw.length > 60 ? `${raw.slice(0, 57)}…` : raw;
  }
}

/** Evidence with a quote and/or link, deduplicated, quotes first. */
export function tidyEvidence(evidence: Evidence[]): Evidence[] {
  const seen = new Set<string>();
  return evidence.filter((e) => {
    const k = `${e.url ?? ''}|${e.quote ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return Boolean(e.url || e.quote);
  });
}

function humanKey(k: string): string {
  const s = k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function humanValue(v: unknown, key = ''): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number' && (/year/i.test(key) || (Number.isInteger(v) && v >= 1900 && v <= 2100 && /date|since|founded/i.test(key)))) return String(v);
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-IN') : String(Math.round(v * 100) / 100);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    if (v.length === 0) return 'none';
    if (v.every((x) => typeof x !== 'object' || x === null)) return v.map((x) => humanValue(x)).join(', ');
    return `${v.length} item${v.length === 1 ? '' : 's'}`;
  }
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined && typeof x !== 'object')
      .map(([k, x]) => `${humanKey(k)}: ${humanValue(x, k)}`)
      .join(' · ') || '—';
  }
  return String(v);
}

/** Observed values as readable label/value rows instead of raw JSON. */
export function readableFields(v: unknown): { label: string; value: string }[] {
  if (v === null || v === undefined) return [];
  if (typeof v !== 'object' || Array.isArray(v)) return [{ label: 'Found', value: humanValue(v) }];
  return Object.entries(v as Record<string, unknown>)
    .filter(([, x]) => x !== undefined)
    .slice(0, 8)
    .map(([k, x]) => ({ label: humanKey(k), value: humanValue(x, k) }));
}

/** Short names for the checks the AI investigator can work on. */
export const CHECK_NAME: Record<string, string> = {
  E1: 'company match', E2: 'name vs domain', E3: 'email domain', A5: 'recent activity', C5: 'founders', C6: 'founder track record', R1: 'adverse media',
};
