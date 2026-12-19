'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV = [
  { href: '/apply', label: 'New check' },
  { href: '/queue', label: 'Review queue', also: '/cases' },
  { href: '/portfolio', label: 'Monitoring' },
  { href: '/accuracy', label: 'Accuracy' },
  { href: '/how-it-works', label: 'How it works' },
];

export function NavLinks() {
  const path = usePathname() ?? '';
  return (
    <nav className="flex items-center gap-1 text-sm">
      {NAV.map((n) => {
        const active = path.startsWith(n.href) || (n.also ? path.startsWith(n.also) : false);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-lg px-3 py-1.5 transition-colors ${active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}
          >
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
