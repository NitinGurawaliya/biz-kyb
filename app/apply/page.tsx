import { AppShell } from '@/components/layout/AppShell';
import { ApplyForm } from './ApplyForm';

export default function ApplyPage() {
  return (
    <AppShell>
      <h1 className="text-3xl font-semibold tracking-tight text-slate-900">New application</h1>
      <p className="mb-6 text-sm text-slate-600">Only the basics are needed. TrustGate reads the business&apos;s website, registry data and news, and verifies what the business claims about itself.</p>
      <ApplyForm />
    </AppShell>
  );
}
