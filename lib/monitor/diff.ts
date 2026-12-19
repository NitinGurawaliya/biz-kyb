// Pure snapshot diff → M1..M6 alerts (T17, DESIGN 8).
import { M1_HEADCOUNT_DROP } from '@/lib/config/thresholds';
import type { Alert, Evidence } from '@/lib/types';
import type { MonitorSnapshot } from './snapshot';

export function diffSnapshots(prev: MonitorSnapshot, next: MonitorSnapshot, applicationId = '', at = new Date().toISOString()): Alert[] {
  const out: Alert[] = [];
  const add = (signalId: Alert['signalId'], message: string, evidence: Evidence[]) =>
    out.push({ applicationId, signalId, message, evidence: evidence.length ? evidence : [{ source: 'trustgate:monitor', quote: message }], at });

  // M1 headcount drop
  if (prev.headcount && next.headcount !== null && next.headcount !== undefined && prev.headcount > 0) {
    const drop = (prev.headcount - next.headcount) / prev.headcount;
    if (drop > M1_HEADCOUNT_DROP) {
      const pct = Math.round(drop * 100);
      add('M1', `Headcount fell ${pct}% since approval (${prev.headcount} to ${next.headcount})`, [
        { source: 'crustdata:/company/enrich', quote: `headcount ${prev.headcount} (${prev.takenAt.slice(0, 10)}) -> ${next.headcount} (${next.takenAt.slice(0, 10)})` },
      ]);
    }
  }
  // M2 website down
  if (prev.websiteUp === true && next.websiteUp === false) {
    add('M2', 'Website was live at approval and is now down', next.notes?.website ?? []);
  }
  // M3 website category changed
  if (prev.websiteCategory && next.websiteCategory && prev.websiteCategory.toLowerCase() !== next.websiteCategory.toLowerCase()) {
    add('M3', `Website category changed from "${prev.websiteCategory}" to "${next.websiteCategory}"`, [
      { source: 'gemini:classifyWebsite', quote: `${prev.websiteCategory} -> ${next.websiteCategory}` },
    ]);
  }
  // M4 new adverse media
  const seen = new Set(prev.adverseIds ?? []);
  const fresh = (next.adverseIds ?? []).filter((u) => !seen.has(u));
  if (fresh.length) {
    const ev = (next.notes?.adverse ?? []).filter((e) => e.url && fresh.includes(e.url));
    add('M4', `${fresh.length} new adverse article(s) since approval`, ev.length ? ev : fresh.map((url) => ({ source: 'news', url })));
  }
  // M5 founder left
  const prevIn = new Set((prev.founders ?? []).filter((f) => f.currentlyAtCompany).map((f) => f.name.toLowerCase()));
  const left = (next.founders ?? []).filter((f) => !f.currentlyAtCompany && prevIn.has(f.name.toLowerCase()));
  if (left.length) {
    add('M5', `Founder no longer at the company: ${left.map((f) => f.name).join(', ')}`, left.map((f) => ({ source: 'crustdata:/person/search', quote: `${f.name} is no longer listed at this company` })));
  }
  // M6 new sanctions match
  if (!prev.sanctionsHit && next.sanctionsHit) {
    add('M6', 'New sanctions list match since approval', next.notes?.sanctions ?? []);
  }
  return out;
}
