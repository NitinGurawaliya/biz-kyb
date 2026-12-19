import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { NavLinks } from './NavLinks';

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <div className="min-h-screen bg-slate-50">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/85 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
                <ShieldCheck className="size-5" />
              </span>
              <span className="leading-tight">
                <span className="block font-semibold tracking-tight text-slate-900">TrustGate</span>
                <span className="block text-[11px] text-slate-500">Business verification</span>
              </span>
            </Link>
            <NavLinks />
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>
      </div>
    </TooltipProvider>
  );
}
