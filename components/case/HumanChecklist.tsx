import { ClipboardCheck } from 'lucide-react';

/** "investigate dormant company takeover (Likely dead-company …)" → a short action and its context. */
function split(item: string): { action: string; detail: string | null; id: string | null } {
  const m = item.match(/^([A-Z]\d):\s*(.*)$/);
  const id = m ? m[1] : null;
  const rest = m ? m[2] : item;
  const p = rest.indexOf(' (');
  if (p > 0 && rest.endsWith(')')) return { id, action: rest.slice(0, p), detail: rest.slice(p + 2, -1) };
  return { id, action: rest, detail: null };
}

export function HumanChecklist({ items }: { items: string[] }) {
  return (
    <section className="rounded-xl bg-white p-5 ring-1 ring-slate-200">
      <h3 className="flex items-center gap-2 font-semibold text-slate-900">
        <ClipboardCheck className="size-5 text-indigo-600" /> For the reviewer
      </h3>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">Nothing for a reviewer to do.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {items.map((it, i) => {
            const { action, detail, id } = split(it);
            return (
              <li key={i} className="flex gap-3">
                <span className="mt-0.5 size-4 shrink-0 rounded border-2 border-slate-300" aria-hidden />
                <div className="min-w-0 text-sm">
                  {id ? (
                    <a href={`#check-${id}`} className="font-medium text-slate-900 first-letter:uppercase hover:text-indigo-700">
                      {action.charAt(0).toUpperCase() + action.slice(1)}
                    </a>
                  ) : (
                    <span className="font-medium text-slate-900">{action.charAt(0).toUpperCase() + action.slice(1)}</span>
                  )}
                  {detail && <p className="mt-0.5 text-slate-500">{detail}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
