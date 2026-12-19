import Link from 'next/link';
import { Link2 } from 'lucide-react';
import type { NetworkLink } from '@/lib/types';
import { LinkGraph } from '@/components/network/LinkGraph';

export function LinkedApplications({ links, centerLabel = 'This application' }: { links: NetworkLink[]; centerLabel?: string }) {
  return (
    <section className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
      <h3 className="flex items-center gap-2 font-semibold text-slate-900">
        <Link2 className="size-5 text-indigo-600" /> Linked applications
      </h3>
      {links.length === 0 ? (
        <p className="mt-2 text-sm text-slate-400">No shared identifiers with other applications.</p>
      ) : (
        <>
        <div className="mt-2 flex justify-center">
          <LinkGraph centerLabel={centerLabel} links={links} />
        </div>
        <ul className="mt-2 divide-y text-sm">
          {links.map((l, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link href={`/cases/${l.otherApplicationId}`} className="font-medium text-indigo-600 hover:underline">
                {l.otherName ?? l.otherApplicationId}
              </Link>
              <span className="text-xs text-slate-600">
                shared {l.sharedType}: <span className="font-mono">{l.sharedValue}</span>
                {l.similarity !== undefined && ` (${Math.round(l.similarity * 100)}%)`}
              </span>
              {l.otherDecision && <span className="text-xs font-semibold text-slate-700">{l.otherDecision}</span>}
            </li>
          ))}
        </ul>
        </>
      )}
    </section>
  );
}
