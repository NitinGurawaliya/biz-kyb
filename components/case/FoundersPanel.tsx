import { ArrowDownRight, ExternalLink, UserRound } from 'lucide-react';
import type { Signal } from '@/lib/types';

interface FounderRow {
  name: string;
  namedBy?: string[];
  found?: boolean;
  ambiguous?: boolean;
  currentlyAtCompany?: boolean;
  matchedBy?: string | null;
  currentCompany?: string | null;
  title?: string | null;
  leftAt?: string | null;
  profileUrl?: string | null;
}

interface Finding {
  person: string;
  kind: string;
  company?: string | null;
  severity: string;
  summary: string;
  /** The same article is counted against the company (R1); shown as one line, not as a finding. */
  inCompanyNews?: boolean;
}

const SOURCE: Record<string, string> = { application: 'application', website: 'website', crustdata: 'Crustdata' };

function standing(f: FounderRow): { text: string; cls: string } {
  if (!f.found) return { text: 'No profile found', cls: 'bg-slate-100 text-slate-600 ring-slate-200' };
  if (f.ambiguous) return { text: 'Can’t tell which person', cls: 'bg-slate-100 text-slate-600 ring-slate-200' };
  if (f.currentlyAtCompany) return { text: 'At the company', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' };
  if (f.leftAt || f.matchedBy) return { text: f.leftAt ? `Left in ${f.leftAt.slice(0, 7)}` : 'Has left', cls: 'bg-amber-50 text-amber-800 ring-amber-200' };
  return { text: 'Profile shows another company', cls: 'bg-amber-50 text-amber-800 ring-amber-200' };
}

function profileFrom(c5: Signal, name: string): string | undefined {
  const first = name.split(/\s+/)[0]?.toLowerCase();
  return c5.evidence.find((e) => e.url && /linkedin\.com\/in\//.test(e.url) && (!e.quote || e.quote.toLowerCase().includes(first)))?.url;
}

/** Who runs the business: each founder found, where they are now, and anything serious in their history. */
export function FoundersPanel({ signals }: { signals: Signal[] }) {
  const c5 = signals.find((s) => s.id === 'C5');
  const c6 = signals.find((s) => s.id === 'C6');
  const rows = ((c5?.observed as { founders?: FounderRow[] } | null)?.founders ?? []).filter((f) => f?.name);
  if (!c5 || rows.length === 0) return null;
  const findings = ((c6?.observed as { findings?: Finding[] } | null)?.findings ?? []).filter((h) => h.severity === 'severe' || h.severity === 'regulatory');
  const historyChecked = !!c6 && c6.status !== 'UNKNOWN';

  return (
    <section aria-label="Founders">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-500">Who runs it</h2>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {rows.map((f) => {
          const st = standing(f);
          const mine = findings.filter((h) => h.person === f.name);
          const seen = new Set<string>();
          const uniq = mine.filter((h) => !h.inCompanyNews).filter((h) => (seen.has(h.summary) ? false : (seen.add(h.summary), true)));
          const inCo = new Set(mine.filter((h) => h.inCompanyNews).map((h) => h.summary)).size;
          const url = f.profileUrl ?? (c5 ? profileFrom(c5, f.name) : undefined);
          return (
            <article key={f.name} className="flex flex-col rounded-xl bg-white p-4 ring-1 ring-slate-200">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                  <UserRound className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-slate-900">{f.name}</h3>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${st.cls}`}>{st.text}</span>
                  </div>
                  <p className="mt-0.5 text-sm text-slate-600">
                    {f.title ?? (f.currentlyAtCompany ? 'Founder' : 'Founder (former)')}
                    {!f.currentlyAtCompany && f.currentCompany ? ` · now at ${f.currentCompany}` : ''}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Named by: {(f.namedBy ?? ['application']).map((s) => SOURCE[s] ?? s).join(', ')}
                  </p>
                </div>
              </div>
              <div className="mt-3 border-t border-slate-100 pt-3 text-sm">
                {inCo > 0 && (
                  <p className="mb-1 text-slate-700">
                    Named in {inCo} of the company&apos;s adverse articles{' '}
                    <a href="#check-R1" className="text-indigo-600 hover:underline">
                      (see Adverse media)
                    </a>
                  </p>
                )}
                {uniq.length > 0 ? (
                  <>
                    <p className="font-medium text-amber-800">
                      {uniq.length} serious finding{uniq.length === 1 ? '' : 's'} about them
                    </p>
                    <ul className="mt-1 space-y-1 text-slate-700">
                      {uniq.slice(0, 2).map((h) => (
                        <li key={h.summary} className="line-clamp-2">
                          {h.summary}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : inCo > 0 ? null : historyChecked && f.found && !f.ambiguous ? (
                  <p className="text-slate-600">No fraud, enforcement or insolvency found</p>
                ) : (
                  <p className="text-slate-400">Track record not checked</p>
                )}
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs">
                {url ? (
                  <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
                    Profile <ExternalLink className="size-3" />
                  </a>
                ) : (
                  <span />
                )}
                <a href={uniq.length ? '#check-C6' : '#check-C5'} className="inline-flex items-center gap-0.5 text-slate-400 hover:text-indigo-600">
                  Details <ArrowDownRight className="size-3" />
                </a>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
