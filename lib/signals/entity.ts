// Entity signals E1-E3 (DESIGN 4). Pure functions: (app, evidence) -> Signal.
import type {
  AgentFinding,
  Evidence,
  EvidenceBundle,
  Severity,
  Signal,
  SignalFn,
  SignalGroup,
  Status,
} from '@/lib/types';
import { rootDomain } from '@/lib/normalize';

interface SignalInput {
  id: string;
  group: SignalGroup;
  label: string;
  severity: Severity;
  status: Status;
  reason: string;
  observed?: unknown;
  expected?: unknown;
  evidence?: Evidence[];
}

/** Shared builder. Enforces hard rule 3: no evidence -> UNKNOWN. */
export function makeSignal(i: SignalInput): Signal {
  const evidence = (i.evidence ?? []).filter((e) => e && (e.url || e.quote));
  let { status, reason } = i;
  if (status !== 'UNKNOWN' && evidence.length === 0) {
    reason = `${reason} (no evidence available, so marked UNKNOWN)`;
    status = 'UNKNOWN';
  }
  return {
    id: i.id,
    group: i.group,
    status,
    severity: i.severity,
    label: i.label,
    observed: i.observed ?? null,
    expected: i.expected ?? null,
    reason,
    evidence,
  };
}

export function unknown(
  id: string,
  group: SignalGroup,
  label: string,
  severity: Severity,
  reason: string,
  expected?: unknown,
  evidence?: Evidence[],
): Signal {
  return makeSignal({ id, group, label, severity, status: 'UNKNOWN', reason, expected, evidence });
}

/** An agent finding that resolves this signal id, if any. */
export function resolvingFinding(ev: EvidenceBundle, id: string): AgentFinding | undefined {
  return (ev.agentFindings ?? []).find((f) => f.signalId === id && f.resolves && f.evidence.length > 0);
}

const E = 'E' as const;

export const E1: SignalFn = (_app, ev) => {
  const label = 'Company found';
  const expected = 'Domain or name resolves to a company';
  const ent = ev.entity;
  const finding = resolvingFinding(ev, 'E1');
  if (!ent || !ent.found || ent.confidence === 'none' || ent.confidence === 'low') {
    if (finding) {
      return makeSignal({
        id: 'E1', group: E, label, severity: 'M', status: 'PASS', expected,
        observed: 'resolved by investigation', reason: `Investigation resolved this: ${finding.summary}`,
        evidence: finding.evidence,
      });
    }
    const why = !ent
      ? 'Entity lookup unavailable'
      : !ent.found
        ? 'No company found by domain or name (thin footprint)'
        : `Only a low-confidence match${ent.name ? ` (${ent.name})` : ''}, needs a human look`;
    return unknown('E1', E, label, 'M', why, expected, ent?.evidence);
  }
  return makeSignal({
    id: 'E1', group: E, label, severity: 'M', status: 'PASS', expected,
    observed: { name: ent.name, domain: ent.domain, companyId: ent.companyId, confidence: ent.confidence },
    reason: `Found ${ent.name ?? 'company'}${ent.domain ? ` (${ent.domain})` : ''} with ${ent.confidence} confidence${ent.matchedBy ? `, matched by ${ent.matchedBy}` : ''}`,
    evidence: ent.evidence,
  });
};

export const E2: SignalFn = (app, ev) => {
  const label = 'Name and domain agree';
  const expected = 'Name and domain resolve to the same company';
  const ent = ev.entity;
  const finding = resolvingFinding(ev, 'E2');
  if (!ent || !ent.found) return unknown('E2', E, label, 'H', 'No entity match, cannot compare name and domain', expected, ent?.evidence);
  const d = ent.domainCompanyId;
  const n = ent.nameCompanyId;
  const observed = { domainCompanyId: d ?? null, nameCompanyId: n ?? null };
  if (d == null) {
    if (finding) {
      return makeSignal({ id: 'E2', group: E, label, severity: 'H', status: 'PASS', expected, observed, reason: `Investigation resolved this: ${finding.summary}`, evidence: finding.evidence });
    }
    return unknown('E2', E, label, 'H', `Domain ${app.domain} did not resolve to a company, so name and domain cannot be compared`, expected, ent.evidence);
  }
  if (n == null) {
    return makeSignal({
      id: 'E2', group: E, label, severity: 'H', status: 'PASS', expected, observed,
      reason: `Domain ${app.domain} resolves to ${ent.name ?? `company ${d}`}; the name lookup was not confident, so no conflict`,
      evidence: ent.evidence,
    });
  }
  if (String(d) === String(n)) {
    return makeSignal({
      id: 'E2', group: E, label, severity: 'H', status: 'PASS', expected, observed,
      reason: `Name and domain both resolve to ${ent.name ?? `company ${d}`}`, evidence: ent.evidence,
    });
  }
  if (finding) {
    return makeSignal({ id: 'E2', group: E, label, severity: 'H', status: 'PASS', expected, observed, reason: `Name and domain resolve to different records but investigation explained it: ${finding.summary}`, evidence: finding.evidence });
  }
  // Two Crustdata records that share the applicant's domain (e.g. "Lenskart.com" and
  // "Lenskart Support") are the same business, not a conflict. The identify step marks
  // that case as high confidence (records linked by domain).
  if (ent.matchedBy === 'both' && ent.confidence === 'high') {
    return makeSignal({
      id: 'E2', group: E, label, severity: 'H', status: 'PASS', expected, observed,
      reason: `Name and domain resolve to two Crustdata records that share the domain ${app.domain}, so they are the same business`,
      evidence: ent.evidence,
    });
  }
  // Different ids. FAIL only when the overall match is high confidence; otherwise leave it to a human.
  if (ent.confidence === 'high') {
    return makeSignal({
      id: 'E2', group: E, label, severity: 'H', status: 'FAIL', expected, observed,
      reason: `Domain ${app.domain} belongs to company ${d} but the name "${app.brand || app.legalName}" resolves to a different company ${n}`,
      evidence: ent.evidence,
    });
  }
  return unknown('E2', E, label, 'H', `Name and domain resolve to different records (${d} vs ${n}) but match confidence is ${ent.confidence}; possible brand/legal-entity difference, needs review`, expected, ent.evidence);
};

export const E3: SignalFn = (app, ev) => {
  const label = 'Email matches business';
  const expected = 'Email domain equals the website domain';
  const email = app.contactEmail;
  if (!app.emailDomain) return unknown('E3', E, label, 'H', 'No usable contact email on the application', expected);
  const ed = rootDomain(app.emailDomain);
  const wd = rootDomain(app.domain);
  const evidence: Evidence[] = [{ source: 'application', quote: `Contact email: ${email}` }];
  if (app.website) evidence.push({ source: 'application', url: /^https?:/.test(app.website) ? app.website : `https://${app.domain}` });
  const observed = { emailDomain: app.emailDomain, websiteDomain: app.domain };
  if (ed === wd) {
    return makeSignal({ id: 'E3', group: E, label, severity: 'H', status: 'PASS', expected, observed, reason: `Email domain ${app.emailDomain} matches website ${app.domain}`, evidence });
  }
  if (app.isFreeEmail) {
    return makeSignal({ id: 'E3', group: E, label, severity: 'H', status: 'WARN', expected, observed, reason: `Free email provider (${app.emailDomain}) used instead of a business domain`, evidence });
  }
  // Email on another domain that Crustdata lists as the same company (parent/brand domains) is fine.
  const known = [ev.company?.domain, ev.entity?.domain].filter(Boolean).map((d) => rootDomain(d as string));
  if (known.includes(ed)) {
    return makeSignal({ id: 'E3', group: E, label, severity: 'H', status: 'PASS', expected, observed, reason: `Email domain ${app.emailDomain} is a known domain of the same company`, evidence: [...evidence, ...(ev.company?.sourceUrl ? [{ source: 'crustdata:/company/enrich', url: ev.company.sourceUrl }] : [])] });
  }
  return makeSignal({ id: 'E3', group: E, label, severity: 'H', status: 'FAIL', expected, observed, reason: `Email domain ${app.emailDomain} belongs to a different business than website ${app.domain}`, evidence });
};

export const ENTITY_SIGNALS: { id: string; fn: SignalFn }[] = [
  { id: 'E1', fn: E1 },
  { id: 'E2', fn: E2 },
  { id: 'E3', fn: E3 },
];
