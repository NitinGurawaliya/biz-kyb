// Business-model signals B1-B5 (DESIGN 4). B6 is owned by another task.
import type { Evidence, EvidenceBundle, Signal, SignalFn } from '@/lib/types';
import { makeSignal, unknown } from './entity';

const B = 'B' as const;

function homeUrl(ev: EvidenceBundle, fallback: string): string {
  return ev.website?.finalUrl || ev.website?.requestedUrl || `https://${fallback}`;
}

function quoteEvidence(ev: EvidenceBundle, domain: string): Evidence[] {
  const quotes = (ev.websiteClass?.quotes ?? []).filter((q) => q && q.trim());
  const out: Evidence[] = quotes.map((quote) => ({ source: 'gemini:classifyWebsite', quote }));
  out.push({ source: 'website', url: homeUrl(ev, domain) });
  return out;
}

/** Returns an UNKNOWN signal if the website could not be read / classified, else null. */
function classGuard(
  id: string, label: string, severity: 'H' | 'M', expected: string, ev: EvidenceBundle, domain: string,
): Signal | null {
  const w = ev.website;
  if (w && (w.blocked || !w.reachable)) {
    return unknown(id, B, label, severity, w.blocked ? 'Website refused automated access, so it could not be checked' : 'Website was unreachable, so it could not be checked', expected, [{ source: 'website', url: homeUrl(ev, domain) }]);
  }
  if (!ev.websiteClass) {
    return unknown(id, B, label, severity, 'Website content could not be classified', expected);
  }
  return null;
}

export const B1: SignalFn = (app, ev) => {
  const label = 'Sells what it declared';
  const expected = `Website matches declared category "${app.declaredCategory}"`;
  const g = classGuard('B1', label, 'H', expected, ev, app.domain);
  if (g) return g;
  const c = ev.websiteClass!;
  const observed = { actualCategory: c.actualCategory, matchesDeclared: c.matchesDeclared };
  const evidence = quoteEvidence(ev, app.domain);
  if (c.matchesDeclared === 'yes') {
    return makeSignal({ id: 'B1', group: B, label, severity: 'H', status: 'PASS', observed, expected, reason: `Website sells ${c.actualCategory}, consistent with the declared "${app.declaredCategory}"`, evidence });
  }
  if (c.matchesDeclared === 'partial') {
    return makeSignal({ id: 'B1', group: B, label, severity: 'H', status: 'WARN', observed, expected, reason: `Website only partly matches the declared "${app.declaredCategory}" (looks like ${c.actualCategory})`, evidence });
  }
  return makeSignal({ id: 'B1', group: B, label, severity: 'H', status: 'FAIL', observed, expected, reason: `Declared "${app.declaredCategory}" but the website sells ${c.actualCategory}`, evidence });
};

export const B2: SignalFn = (app, ev) => {
  const label = 'No prohibited items';
  const expected = 'No prohibited goods or services on the website';
  const g = classGuard('B2', label, 'H', expected, ev, app.domain);
  if (g) return g;
  const c = ev.websiteClass!;
  const items = c.prohibitedItems ?? [];
  const evidence = quoteEvidence(ev, app.domain);
  if (items.length > 0) {
    return makeSignal({ id: 'B2', group: B, label, severity: 'H', status: 'FAIL', observed: items, expected, reason: `Website offers prohibited items: ${items.join(', ')}`, evidence });
  }
  return makeSignal({ id: 'B2', group: B, label, severity: 'H', status: 'PASS', observed: [], expected, reason: 'No prohibited items found on the website', evidence });
};

const POLICY_KEYS = ['refund', 'terms', 'privacy', 'contact'] as const;

export const B3: SignalFn = (app, ev) => {
  const label = 'Required policies';
  const expected = 'Refund, terms, privacy and contact pages all present';
  const w = ev.website;
  const c = ev.websiteClass;
  if (!w && !c) return unknown('B3', B, label, 'M', 'Website could not be checked', expected);
  if (w && (w.blocked || !w.reachable) && !c) {
    return unknown('B3', B, label, 'M', 'Website could not be read, so policies could not be checked', expected, [{ source: 'website', url: homeUrl(ev, app.domain) }]);
  }
  const found: Record<string, boolean> = {};
  const evidence: Evidence[] = [];
  for (const k of POLICY_KEYS) {
    const url = w?.policyPages?.[k];
    found[k] = Boolean(url) || Boolean(c?.policiesPresent?.[k]);
    if (url) evidence.push({ source: 'website', url });
  }
  // Contact details published on the site (email or phone) meet the contact requirement even
  // without a separate "Contact us" page (boAt).
  if (!found.contact && w && (w.contact.emails.length > 0 || w.contact.phones.length > 0)) {
    found.contact = true;
    evidence.push({ source: 'website', quote: `Contact details on the site: ${[...w.contact.emails, ...w.contact.phones].slice(0, 2).join(', ')}` });
  }
  const missing = POLICY_KEYS.filter((k) => !found[k]);
  if (evidence.length === 0) evidence.push({ source: 'website', url: homeUrl(ev, app.domain) });
  if (missing.length === 0) {
    return makeSignal({ id: 'B3', group: B, label, severity: 'M', status: 'PASS', observed: found, expected, reason: 'All required policy pages are present', evidence });
  }
  return makeSignal({ id: 'B3', group: B, label, severity: 'M', status: 'WARN', observed: found, expected, reason: `Missing policy pages: ${missing.join(', ')}`, evidence });
};

export const B4: SignalFn = (app, ev) => {
  const label = 'Contact details';
  const expected = 'Email or phone, plus a postal address, on the website';
  const w = ev.website;
  if (!w || w.blocked || !w.reachable) {
    return unknown('B4', B, label, 'M', 'Website could not be read, so contact details could not be checked', expected, w ? [{ source: 'website', url: homeUrl(ev, app.domain) }] : undefined);
  }
  const { emails, phones, addresses } = w.contact;
  const hasReach = emails.length > 0 || phones.length > 0;
  const hasAddr = addresses.length > 0;
  const observed = { emails: emails.length, phones: phones.length, addresses: addresses.length };
  const evidence: Evidence[] = [
    ...[...emails, ...phones, ...addresses].slice(0, 3).map((quote) => ({ source: 'website', quote })),
    { source: 'website', url: w.policyPages?.contact || homeUrl(ev, app.domain) },
  ];
  if (hasReach && hasAddr) {
    return makeSignal({ id: 'B4', group: B, label, severity: 'M', status: 'PASS', observed, expected, reason: 'Website lists contact details and an address', evidence });
  }
  const missing = [!hasReach ? 'email or phone' : '', !hasAddr ? 'postal address' : ''].filter(Boolean).join(' and ');
  return makeSignal({ id: 'B4', group: B, label, severity: 'M', status: 'WARN', observed, expected, reason: `Website is missing ${missing}`, evidence });
};

export const B5: SignalFn = (app, ev) => {
  const label = 'Real site, not a shell';
  const expected = 'A working site with real content';
  const g = classGuard('B5', label, 'M', expected, ev, app.domain);
  if (g) return g;
  const c = ev.websiteClass!;
  const evidence = quoteEvidence(ev, app.domain);
  if (c.isPlaceholder) {
    return makeSignal({ id: 'B5', group: B, label, severity: 'M', status: 'FAIL', observed: { isPlaceholder: true }, expected, reason: 'Website looks like a placeholder or parked page', evidence });
  }
  return makeSignal({ id: 'B5', group: B, label, severity: 'M', status: 'PASS', observed: { isPlaceholder: false }, expected, reason: 'Website has real content', evidence });
};

export const BUSINESS_SIGNALS: SignalFn[] = [B1, B2, B3, B4, B5];
