'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Application } from '@/lib/types';
import cases from '@/testset/cases.json';
import { EMPTY_FORM, formFromTestCase, toApplication, validate, withPlaceholderEmail, type FormState, type TestCaseRow } from './form-utils';

const rows = cases as unknown as (TestCaseRow & { type?: string })[];

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

export function ApplyForm() {
  const [f, setF] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  function loadCase(v: string) {
    setErrors({});
    setApiError(null);
    const row = rows.find((r) => String(r.id) === v);
    setF(row ? withPlaceholderEmail(formFromTestCase(row)) : EMPTY_FORM);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(f);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const app: Application = toApplication(f);
    setSubmitting(true);
    setApiError(null);
    try {
      const res = await fetch('/api/verify?async=1', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(app),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 202 && data.caseId) {
        router.push(`/cases/${data.caseId}?live=1`);
        return;
      }
      const issues = Array.isArray(data.issues)
        ? data.issues.map((i: { path?: (string | number)[]; message?: string }) => `${(i.path ?? []).join('.')}: ${i.message}`).join('; ')
        : '';
      setApiError([data.error ?? `Request failed (${res.status})`, issues].filter(Boolean).join(' - '));
    } catch {
      setApiError('Could not reach the server. Try again.');
    }
    setSubmitting(false);
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-xl bg-white ring-1 ring-slate-200 p-6" noValidate>
      <div className="flex flex-wrap items-center gap-3 rounded-md bg-slate-50 p-3">
        <Label htmlFor="testcase">Load test case</Label>
        <select
          id="testcase"
          defaultValue=""
          onChange={(e) => loadCase(e.target.value)}
          className="h-9 min-w-64 rounded-md border bg-white px-2 text-sm"
        >
          <option value="">— blank form —</option>
          {rows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id}. {r.brand || r.legal_name} {r.type ? `(${r.type})` : ''}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Field id="legalName" label="Legal name *" error={errors.legalName}>
          <Input id="legalName" value={f.legalName} onChange={set('legalName')} />
        </Field>
        <Field id="brand" label="Brand">
          <Input id="brand" value={f.brand} onChange={set('brand')} />
        </Field>
        <Field id="website" label="Website *" error={errors.website}>
          <Input id="website" placeholder="https://" value={f.website} onChange={set('website')} />
        </Field>
        <Field id="contactEmail" label="Contact email *" error={errors.contactEmail}>
          <Input id="contactEmail" type="email" value={f.contactEmail} onChange={set('contactEmail')} />
        </Field>
        <Field id="contactPhone" label="Phone">
          <Input id="contactPhone" value={f.contactPhone} onChange={set('contactPhone')} />
        </Field>
        <Field id="declaredCategory" label="Declared category *" error={errors.declaredCategory}>
          <Input id="declaredCategory" value={f.declaredCategory} onChange={set('declaredCategory')} />
        </Field>
        <Field id="hqCountry" label="Country of registration">
          <Input id="hqCountry" value={f.hqCountry} onChange={set('hqCountry')} />
        </Field>
      </div>

      <div className="space-y-2">
        <Label>Directors or founders (optional)</Label>
        <p className="text-xs text-slate-500">
          If left empty, TrustGate checks the founders the business names on its own website.
        </p>
        {f.founders.map((name, i) => (
          <div key={i} className="flex gap-2">
            <Input
              aria-label={`Founder ${i + 1}`}
              placeholder="Founder name"
              value={name}
              onChange={(e) => setF({ ...f, founders: f.founders.map((n, j) => (j === i ? e.target.value : n)) })}
            />
            {f.founders.length > 1 && (
              <Button type="button" variant="outline" size="icon" aria-label="Remove founder" onClick={() => setF({ ...f, founders: f.founders.filter((_, j) => j !== i) })}>
                <X className="size-4" />
              </Button>
            )}
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => setF({ ...f, founders: [...f.founders, ''] })}>
          <Plus className="size-4" /> Add founder
        </Button>
      </div>

      <details className="group rounded-md ring-1 ring-slate-200">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-slate-700">
          Optional details <span className="font-normal text-slate-500">(only if your onboarding already collects them)</span>
        </summary>
        <div className="grid gap-4 border-t border-slate-100 p-4 md:grid-cols-2">
          <p className="text-xs text-slate-500 md:col-span-2">
            Not needed: TrustGate reads team size, founding year and head office from the business&apos;s own website and
            verifies those claims. Fill these only to verify what the applicant told you directly.
          </p>
          <Field id="claimedMonthlyVolumeInr" label="Expected monthly volume (INR)">
            <Input id="claimedMonthlyVolumeInr" inputMode="numeric" value={f.claimedMonthlyVolumeInr} onChange={set('claimedMonthlyVolumeInr')} />
          </Field>
          <Field id="hqCity" label="City">
            <Input id="hqCity" value={f.hqCity} onChange={set('hqCity')} />
          </Field>
          <Field id="claimedEmployees" label="Employees">
            <Input id="claimedEmployees" inputMode="numeric" value={f.claimedEmployees} onChange={set('claimedEmployees')} />
          </Field>
          <Field id="claimedFoundedYear" label="Founded year">
            <Input id="claimedFoundedYear" inputMode="numeric" value={f.claimedFoundedYear} onChange={set('claimedFoundedYear')} />
          </Field>
        </div>
      </details>

      {apiError && (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">{apiError}</div>
      )}
      <Button type="submit" disabled={submitting}>{submitting ? 'Starting...' : 'Verify business'}</Button>
    </form>
  );
}
