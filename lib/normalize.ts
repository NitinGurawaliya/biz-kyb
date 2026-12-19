// Intake normalisation (orchestrator glue, DESIGN 3 layer 1).
import type { Application, NormalisedApplication } from '@/lib/types';

export const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'ymail.com', 'hotmail.com', 'outlook.com',
  'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'protonmail.com', 'proton.me', 'rediffmail.com',
  'zoho.com', 'zohomail.in', 'gmx.com', 'mail.com', 'yandex.com',
]);

/** "https://www.Mamaearth.in/path?x" → "mamaearth.in". */
export function normaliseDomain(urlOrDomain: string): string {
  let s = (urlOrDomain || '').trim().toLowerCase();
  if (!s) return '';
  if (!/^[a-z]+:\/\//.test(s)) s = 'https://' + s;
  try {
    return new URL(s).hostname.replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return s.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  }
}

/** Registrable-ish root: "in.sugarcosmetics.com" → "sugarcosmetics.com"; keeps "co.in" style suffixes. */
export function rootDomain(domain: string): string {
  const parts = normaliseDomain(domain).split('.');
  if (parts.length <= 2) return parts.join('.');
  const twoLevel = /^(co|com|net|org|gov|ac|edu)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2;
  return parts.slice(twoLevel ? -3 : -2).join('.');
}

export function emailDomain(email: string): string {
  const at = (email || '').trim().toLowerCase().split('@');
  return at.length === 2 ? at[1].replace(/\.$/, '') : '';
}

/** Indian-default E.164: "+91-90000-00001" → "+919000000001"; 10-digit → +91 prefix. */
export function normalisePhone(phone?: string): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/[^\d+]/g, '');
  if (!digits) return undefined;
  if (digits.startsWith('+')) return '+' + digits.slice(1).replace(/\D/g, '');
  const d = digits.replace(/\D/g, '');
  if (d.length === 10) return '+91' + d;
  if (d.length === 12 && d.startsWith('91')) return '+' + d;
  if (d.startsWith('0') && d.length === 11) return '+91' + d.slice(1);
  return '+' + d;
}

export function normaliseName(name?: string): string {
  return (name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}

/** Strip legal suffixes for matching: "Honasa Consumer Limited" → "honasa consumer". */
export function companyNameKey(name?: string): string {
  return normaliseName(name)
    .toLowerCase()
    .replace(/[.,()]/g, ' ')
    .replace(/\b(private|pvt|limited|ltd|llp|inc|incorporated|llc|corp|corporation|company|co|plc|gmbh)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** URL-safe slug, used as fixtureSlug: "The Whole Truth" → "thewholetruth". */
export function slugify(s?: string): string {
  return normaliseName(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normaliseApplication(app: Application): NormalisedApplication {
  const domain = normaliseDomain(app.website);
  const eDomain = emailDomain(app.contactEmail);
  return {
    ...app,
    legalName: normaliseName(app.legalName),
    brand: app.brand ? normaliseName(app.brand) : undefined,
    website: app.website.trim(),
    contactEmail: (app.contactEmail || '').trim().toLowerCase(),
    founders: (app.founders || []).map((f) => ({ ...f, name: normaliseName(f.name) })).filter((f) => f.name),
    domain,
    emailDomain: eDomain,
    phoneE164: normalisePhone(app.contactPhone),
    isFreeEmail: FREE_EMAIL_DOMAINS.has(eDomain),
  };
}

/** testset/cases.json row → Application. */
export function applicationFromCase(c: Record<string, unknown>): Application {
  const g = (k: string) => c[k] as never;
  return {
    legalName: g('legal_name'),
    brand: g('brand'),
    website: g('website'),
    contactEmail: g('contact_email'),
    contactPhone: g('contact_phone'),
    declaredCategory: g('declared_category'),
    claimedEmployees: g('claimed_employees') ?? null,
    claimedFoundedYear: g('claimed_founded_year') ?? null,
    claimedMonthlyVolumeInr: g('claimed_monthly_volume_inr') ?? null,
    hqCity: g('hq_city'),
    hqCountry: g('hq_country'),
    founders: ((c.founders as { name: string }[]) || []).map((f) => ({ name: f.name })),
  };
}
