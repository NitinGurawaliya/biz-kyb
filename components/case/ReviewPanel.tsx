'use client';

import { useEffect, useState } from 'react';
import { Gavel } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ReviewRow } from './review';

type Action = 'APPROVE' | 'REJECT' | 'REFER';
const LABEL: Record<Action, string> = { APPROVE: 'Approve', REJECT: 'Reject', REFER: 'Refer' };

export function ReviewPanel({ caseId, initialReviews }: { caseId: string; initialReviews: ReviewRow[] }) {
  const [reviews, setReviews] = useState<ReviewRow[]>(initialReviews);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialReviews.length) return;
    fetch(`/api/cases/${caseId}/review`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.reviews && setReviews(d.reviews))
      .catch(() => {});
  }, [caseId, initialReviews.length]);

  async function submit(action: Action) {
    if (!note.trim()) {
      setError('A note is required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, note }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        setReviews(d.reviews ?? []);
        setNote('');
      } else setError(d.error ?? `Request failed (${res.status})`);
    } catch {
      setError('Could not reach the server.');
    }
    setBusy(false);
  }

  return (
    <section className="rounded-xl bg-white p-5 ring-1 ring-slate-200" aria-label="Reviewer panel">
      <h3 className="flex items-center gap-2 font-semibold text-slate-900">
        <Gavel className="size-5 text-indigo-600" /> Your decision
      </h3>
      <Textarea
        className="mt-3"
        placeholder="Required note explaining your decision"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        aria-label="Review note"
      />
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {(['APPROVE', 'REFER', 'REJECT'] as Action[]).map((a) => (
          <Button key={a} type="button" size="sm" variant={a === 'REJECT' ? 'destructive' : 'outline'} disabled={busy} onClick={() => submit(a)}>
            {LABEL[a]}
          </Button>
        ))}
      </div>
      <h4 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Audit trail</h4>
      {reviews.length === 0 ? (
        <p className="mt-1 text-sm text-slate-400">No reviewer actions yet.</p>
      ) : (
        <ul className="mt-1 divide-y text-sm">
          {reviews.map((r) => (
            <li key={r.id} className="py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-slate-800">{r.action}</span>
                <span>{r.reviewer}</span>
                <span>{new Date(r.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} IST</span>
              </div>
              <p className="text-slate-700">{r.note}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
