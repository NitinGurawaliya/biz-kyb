import Link from 'next/link';
import { Eye, Network, Scale } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';

const POINTS = [
  { icon: Eye, title: 'Evidence behind every reason', body: 'Each check links to the page, record or quoted line it came from. No evidence, no verdict.' },
  { icon: Network, title: 'Fraud-ring linking', body: 'Shared phones, founders, tracking IDs and copied sites tie applications to past rejections.' },
  { icon: Scale, title: 'AI reads, rules decide', body: 'Models gather and summarise. Approve, refer or reject comes from fixed, auditable rules.' },
];

export default function Home() {
  return (
    <AppShell>
      <section className="py-12 text-center">
        <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight text-slate-900">
          Know who you are onboarding before the first payment.
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-lg text-slate-600">
          TrustGate investigates an applicant business across company data, its website, news, sanctions lists and your past
          applications, then returns Approve, Refer or Reject with proof.
        </p>
        <Button asChild size="lg" className="mt-8">
          <Link href="/apply">Verify a business</Link>
        </Button>
      </section>
      <section className="grid gap-4 md:grid-cols-3">
        {POINTS.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-xl bg-white ring-1 ring-slate-200 p-5">
            <Icon className="size-5 text-indigo-600" />
            <h3 className="mt-3 font-medium text-slate-900">{title}</h3>
            <p className="mt-1 text-sm text-slate-600">{body}</p>
          </div>
        ))}
      </section>
    </AppShell>
  );
}
