'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

interface NewAlert {
  signalId: string;
  message: string;
}

export function RecheckButton({ applicationId }: { applicationId: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ alerts: NewAlert[]; decision: string; trustScore: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/recheck/${applicationId}`, { method: 'POST' });
      if (!res.ok) throw new Error(res.status === 404 ? 'Unknown application' : 'Re-check unavailable');
      setResult(await res.json());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <Button size="sm" variant="outline" onClick={run} disabled={busy}>
        {busy ? 'Checking...' : 'Re-check'}
      </Button>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {result && (
        <div className="text-xs text-slate-600">
          <p>
            Now {result.decision} ({result.trustScore}). {result.alerts.length === 0 ? 'No new alerts.' : `${result.alerts.length} new alert(s):`}
          </p>
          <ul className="list-disc pl-4">
            {result.alerts.map((a, i) => (
              <li key={i}>
                <span className="font-mono">{a.signalId}</span> {a.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
