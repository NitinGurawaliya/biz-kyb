// Plain-English lines for the case dashboard, built from the checks themselves (no AI, no internal codes).
import type { CaseFile, Signal } from '@/lib/types';
import { byConcern, tidyEvidence } from './present';

/** Remove internal check codes such as "(E1, E2, E3)", "Signal R1" or a leading "R1: ". */
export function noCodes(s: string): string {
  return s
    .replace(/\s*\((?:[A-Z]\d(?:,\s*)?)+\)/g, '')
    .replace(/\b(?:signals?|checks?)\s+[A-Z]\d\b\s*/gi, '')
    .replace(/^[A-Z]\d:\s*/, '')
    .replace(/\s+([.,])/g, '$1')
    .trim();
}

export function firstSentence(s: string): string {
  const m = s.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : s).trim().replace(/[.!?]$/, '');
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const count = (s: Signal, re: RegExp) => Number(s.reason.match(re)?.[1] ?? 0);
const topTitle = (s: Signal) => tidyEvidence(s.evidence).find((e) => e.title)?.title?.replace(/^["“”'‘’\s]+|["“”'‘’\s]+$/g, '');
/** First person named in the founder findings (C6), if any. */
const founderName = (s: Signal) => {
  const f = (s.observed as { findings?: { person?: string; name?: string }[] } | null)?.findings ?? [];
  const n = f.find((x) => x.person || x.name);
  return n?.person ?? n?.name;
};
const afterColon = (s: string) => s.split(':').slice(1).join(':').trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A short phrase for one problem, used in the headline. */
export function problemPhrase(s: Signal): string {
  const n = (re: RegExp) => count(s, re);
  switch (s.id) {
    case 'R1': {
      const k = n(/(\d+)\s+severe/);
      return k ? `${k} serious news report${k === 1 ? '' : 's'} about the business` : 'negative news about the business';
    }
    case 'N1':
    case 'N2':
      return /reject/i.test(s.reason) ? 'linked to an application we already rejected' : 'shares details with an earlier application';
    case 'N3': return 'website text copied from another applicant';
    case 'C6': return "a founder's past company has serious findings";
    case 'C5': return s.status === 'FAIL' ? 'founders could not be confirmed' : 'no founder is confirmed at the company';
    case 'A1': return /down/i.test(s.reason) ? 'the website is down' : 'the website has problems';
    case 'A2': return 'the domain is very new';
    case 'A3': return 'no employees on record';
    case 'A6': return 'looks like a dormant company taken over';
    case 'A4': return 'almost no web traffic';
    case 'A5': return 'no recent activity';
    case 'B1': return s.status === 'FAIL' ? "the site doesn't sell what was declared" : 'the site only partly matches what was declared';
    case 'B2': return 'the site offers prohibited items';
    case 'B3': return `missing ${afterColon(s.reason) || 'policy'} page${afterColon(s.reason).includes(',') ? 's' : ''}`;
    case 'B4': return `no ${(s.reason.replace(/^Website is missing\s*/i, '') || 'contact details').replace(/^an?\s+/i, '')} on the site`;
    case 'B5': return 'the site is a placeholder';
    case 'B6': return 'a high-risk industry';
    case 'S1':
    case 'S2': return s.status === 'FAIL' ? 'on a sanctions list' : 'a possible sanctions match';
    case 'E1': return 'company not found in business records';
    case 'C1':
    case 'C2':
    case 'C4': return `${(s.label ?? 'a claim').toLowerCase()} doesn't match records`;
    default: return (s.label ?? firstSentence(s.reason)).toLowerCase();
  }
}

/** One sentence under the verdict. */
export function headline(c: CaseFile): string {
  const problems = c.signals.filter((s) => !s.notApplicable && (s.status === 'FAIL' || s.status === 'WARN')).sort(byConcern);
  if (c.decision === 'APPROVE' || problems.length === 0) {
    return 'No problems found: a real, active company that sells what it declared, with nothing in the news, sanctions lists or past applications.';
  }
  const phrases = [...new Set(problems.map(problemPhrase))];
  const shown = phrases.slice(0, 3);
  const more = phrases.length - shown.length;
  return `${cap(shown.join('; '))}${more > 0 ? `; and ${more} more` : ''}.`;
}

/** The line under a tile's answer: the strongest finding, in plain words. */
export function tileLine(signals: Signal[]): string {
  const real = signals.filter((s) => !s.notApplicable).sort(byConcern);
  if (real.length === 0) return 'Nothing was claimed to check';
  const top = real[0];
  const pass = real.filter((s) => s.status === 'PASS').length;
  const unknown = real.filter((s) => s.status === 'UNKNOWN').length;
  if (top.status === 'PASS') return pass === 1 ? 'The check passed' : `All ${pass} checks passed`;
  if (top.status === 'UNKNOWN') return pass ? `${pass} passed, ${unknown} couldn't be checked` : clip(noCodes(firstSentence(top.reason)), 110);
  if (top.id === 'R1') {
    const k = count(top, /(\d+)\s+severe/);
    const t = topTitle(top);
    return t ? `${k ? `${k} serious reports, e.g. ` : ''}“${clip(t, 70)}”` : clip(firstSentence(top.reason), 110);
  }
  if (top.id === 'C6') {
    const name = founderName(top);
    const t = topTitle(top);
    return clip(`${name ? `${name}: ` : ''}${t ? `“${t}”` : cap(problemPhrase(top))}`, 110);
  }
  return clip(cap(noCodes(firstSentence(top.reason))), 110);
}

/** What a reviewer should do about one finding, as a short instruction. */
function todo(s: Signal): string {
  if (s.status === 'UNKNOWN') return `Check by hand: ${(s.label ?? 'this check').toLowerCase()} (we couldn't confirm it automatically)`;
  switch (s.id) {
    case 'R1': {
      const k = count(s, /(\d+)\s+severe/);
      return `Read the ${k || ''} news report${k === 1 ? '' : 's'} and confirm they are about this business`.replace('the  ', 'the ');
    }
    case 'N1':
    case 'N2': return 'Open the linked earlier application and compare the details';
    case 'N3': return 'Compare the website with the other applicant it was copied from';
    case 'C6': {
      const name = founderName(s);
      return `Confirm ${name ?? 'the founder'} is the same person named in the findings`;
    }
    case 'C5': return 'Ask the applicant who runs the company today';
    case 'A1': return 'Open the website yourself and check it works';
    case 'A2': return 'Ask why the domain is so new';
    case 'A3': return 'Check the real team size: the headcount on record is low or falling';
    case 'A4': return 'Check whether the business has real customers: its site gets almost no visitors';
    case 'A5': return 'Ask for proof the business is still trading (recent orders, invoices or posts)';
    case 'A6': return 'Check whether the company changed hands: it looks dormant with a new website';
    case 'C1': return 'Ask for proof of team size: the claimed headcount does not match records';
    case 'C2': return 'Ask for the incorporation date: the founding year does not match records';
    case 'C4': return 'Ask for proof of the claimed monthly volume';
    case 'B1': return 'Confirm what the business actually sells';
    case 'B2': return 'Check the prohibited items listed on the site';
    case 'B3': return `Ask them to add the missing pages: ${afterColon(s.reason) || 'policies'}`;
    case 'B4': return `Ask for their ${s.reason.replace(/^Website is missing\s*/i, '').replace(/^an?\s+/i, '') || 'contact details'}`;
    case 'B6': return 'Confirm licences for this high-risk industry';
    case 'S1':
    case 'S2': return 'Confirm or clear the possible sanctions match';
    default: return `Look into: ${(s.label ?? 'this check').toLowerCase()}. ${clip(noCodes(firstSentence(s.reason)), 120)}`;
  }
}

/** "Check before deciding": one instruction per driver of the decision, in the rules' order. */
export function checklist(c: CaseFile): string[] {
  const byId = new Map(c.signals.map((s) => [s.id, s]));
  const ids = c.reasons?.length ? c.reasons : c.signals.filter((s) => s.status === 'FAIL' || s.status === 'WARN').sort(byConcern).map((s) => s.id);
  const out = ids.map((id) => byId.get(id)).filter((s): s is Signal => !!s && !s.notApplicable).map(todo);
  return [...new Set(out)].slice(0, 6);
}
