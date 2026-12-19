import type { Application } from '@/lib/types';

export interface FormState {
  legalName: string;
  brand: string;
  website: string;
  contactEmail: string;
  contactPhone: string;
  declaredCategory: string;
  claimedEmployees: string;
  claimedFoundedYear: string;
  claimedMonthlyVolumeInr: string;
  hqCity: string;
  hqCountry: string;
  founders: string[];
}

export const EMPTY_FORM: FormState = {
  legalName: '', brand: '', website: '', contactEmail: '', contactPhone: '', declaredCategory: '',
  claimedEmployees: '', claimedFoundedYear: '', claimedMonthlyVolumeInr: '', hqCity: '', hqCountry: '', founders: [''],
};

/** Row shape of testset/cases.json (snake_case). */
export interface TestCaseRow {
  id: number;
  legal_name: string;
  brand?: string | null;
  website: string;
  contact_email: string;
  contact_phone?: string | null;
  declared_category: string;
  claimed_employees?: number | null;
  claimed_founded_year?: number | null;
  claimed_monthly_volume_inr?: number | null;
  hq_city?: string | null;
  hq_country?: string | null;
  founders?: { name: string }[];
}

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** Placeholder contact email for test cases that have none, so the form validates. */
export function withPlaceholderEmail(f: FormState): FormState {
  return f.contactEmail.trim() ? f : { ...f, contactEmail: `test-onboarding@${domainOf(f.website)}` };
}

function domainOf(website: string): string {
  return website.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#]/)[0] || 'example.com';
}

export function formFromTestCase(c: TestCaseRow): FormState {
  return {
    legalName: s(c.legal_name), brand: s(c.brand), website: s(c.website), contactEmail: s(c.contact_email),
    contactPhone: s(c.contact_phone), declaredCategory: s(c.declared_category),
    claimedEmployees: s(c.claimed_employees), claimedFoundedYear: s(c.claimed_founded_year),
    claimedMonthlyVolumeInr: s(c.claimed_monthly_volume_inr), hqCity: s(c.hq_city), hqCountry: s(c.hq_country),
    founders: c.founders && c.founders.length ? c.founders.map((f) => f.name) : [''],
  };
}

export function validate(f: FormState): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.legalName.trim()) e.legalName = 'Legal name is required';
  if (!f.website.trim()) e.website = 'Website is required';
  if (!f.contactEmail.trim()) e.contactEmail = 'Contact email is required';
  else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.contactEmail.trim())) e.contactEmail = 'Enter a valid email';
  if (!f.declaredCategory.trim()) e.declaredCategory = 'Declared category is required';
  return e;
}

const num = (v: string): number | null => {
  const n = Number(v.replace(/,/g, ''));
  return v.trim() === '' || Number.isNaN(n) ? null : n;
};

export function toApplication(f: FormState): Application {
  return {
    legalName: f.legalName.trim(),
    brand: f.brand.trim() || undefined,
    website: f.website.trim(),
    contactEmail: f.contactEmail.trim(),
    contactPhone: f.contactPhone.trim() || undefined,
    declaredCategory: f.declaredCategory.trim(),
    claimedEmployees: num(f.claimedEmployees),
    claimedFoundedYear: num(f.claimedFoundedYear),
    claimedMonthlyVolumeInr: num(f.claimedMonthlyVolumeInr),
    hqCity: f.hqCity.trim() || undefined,
    hqCountry: f.hqCountry.trim() || undefined,
    founders: f.founders.map((n) => n.trim()).filter(Boolean).map((name) => ({ name })),
  };
}
