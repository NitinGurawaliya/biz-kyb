// Case-summary narrator (T08). Writes from signal data only; never changes the decision.
import { z } from 'zod';
import type { CaseFile } from '@/lib/types';
import { generateStructured } from './vertex';

export type NarrateInput = Pick<CaseFile, 'application' | 'signals' | 'decision' | 'trustScore' | 'humanChecklist'>;

const narrateSchema = z.object({ summary: z.string().min(1) });
const MAX_FALLBACK_REASONS = 3;

function compactObserved(v: unknown): unknown {
  const s = JSON.stringify(v);
  return s && s.length > 300 ? s.slice(0, 300) + '...' : v;
}

export function fallbackSummary(c: NarrateInput): string {
  const name = c.application.brand || c.application.legalName || 'This applicant';
  const bad = c.signals.filter((s) => s.status === 'FAIL').concat(c.signals.filter((s) => s.status === 'WARN'));
  const parts = [`${name}: decision ${c.decision} with trust score ${c.trustScore}/100.`];
  if (bad.length) {
    parts.push(
      'Main findings: ' +
        bad
          .slice(0, MAX_FALLBACK_REASONS)
          .map((s) => `${s.id} ${s.status} (${s.reason})`)
          .join('; ') +
        '.',
    );
  } else {
    parts.push('No failed or warning checks were recorded.');
  }
  if (c.humanChecklist.length) parts.push(`Reviewer should check: ${c.humanChecklist.slice(0, 3).join('; ')}.`);
  return parts.join(' ');
}

/** AI never decides: drop a summary that states another decision or another trust score (T21 guard). */
function consistent(text: string, c: NarrateInput): boolean {
  const otherDecision = (['APPROVE', 'REFER', 'REJECT'] as const).some((d) => d !== c.decision && new RegExp(`\\b${d}\\b`).test(text));
  if (otherDecision) return false;
  for (const m of text.matchAll(/(\d{1,3})\s*(?:\/\s*100|out of 100)/gi)) {
    if (Number(m[1]) !== c.trustScore) return false;
  }
  return true;
}

export async function narrate(c: NarrateInput): Promise<string> {
  try {
    const data = {
      business: c.application.brand || c.application.legalName,
      declaredCategory: c.application.declaredCategory,
      decision: c.decision,
      trustScore: c.trustScore,
      signals: c.signals.map((s) => ({
        id: s.id,
        status: s.status,
        severity: s.severity,
        reason: s.reason,
        observed: compactObserved(s.observed),
      })),
      humanChecklist: c.humanChecklist,
    };
    const r = await generateStructured({
      schema: narrateSchema,
      schemaName: 'narrative.v2',
      system:
        'You write a short case summary for a human reviewer. Use ONLY the JSON data given. Never invent facts, numbers or sources. The decision is already made by rules from the signals (FAIL and WARN results), not from the trust score: state it as given, never argue with or change it, and never say it was caused by the score. Write 3 to 5 plain sentences, mentioning signal ids for the key findings. No markdown.',
      prompt: `CASE DATA:\n${JSON.stringify(data)}\n\nWrite the summary in the "summary" field.`,
      model: 'flash',
      endpoint: '/narrate',
      fixtureSlug: (c.application.website || '').replace(/^https?:\/\/(www\.)?/, '').split(/[./]/)[0]?.toLowerCase(),
    });
    const text = r?.summary.trim();
    return text && consistent(text, c) ? text : fallbackSummary(c);
  } catch {
    return fallbackSummary(c);
  }
}
