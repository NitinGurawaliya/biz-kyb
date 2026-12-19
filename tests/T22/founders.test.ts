import { describe, expect, it } from 'vitest';
import { mergeFounderNames, sameFounderName } from '@/lib/pipeline';
import { ledCompanies, mentionsCompany, mentionsPerson } from '@/lib/collectors/founders';
import { C5, C6 } from '@/lib/signals/claims';
import { decide } from '@/lib/rules';
import type { EvidenceBundle, NormalisedApplication, PersonMatch, Signal } from '@/lib/types';

const app = { legalName: 'Honasa Consumer Ltd', brand: 'Mamaearth', domain: 'mamaearth.in', founders: [] } as unknown as NormalisedApplication;

const person = (p: Partial<PersonMatch>): PersonMatch => ({
  queryName: 'Varun Alagh', found: true, currentlyAtCompany: true, evidence: [{ source: 'crustdata:/person/search', quote: 'x' }], ...p,
});

describe('founder names', () => {
  it('treats spelling variants of one person as the same name', () => {
    expect(sameFounderName('Ghazal Alagh', 'Ghajal alagh')).toBe(true);
    expect(sameFounderName('Varun Alagh', 'Ghazal Alagh')).toBe(false);
    expect(sameFounderName('Mr. Varun Alagh', 'varun alagh')).toBe(true);
  });
  it('merges sources per person, applicant/website first, skips single-word names', () => {
    const m = mergeFounderNames([
      ['application', []],
      ['website', ['Ghazal Alagh']],
      ['crustdata', ['Ghajal alagh', 'Varun Alagh', 'Suvarna']],
    ]);
    expect(m).toEqual([
      { name: 'Ghazal Alagh', sources: ['website', 'crustdata'] },
      { name: 'Varun Alagh', sources: ['crustdata'] },
    ]);
  });
});

describe('wrong-person guard', () => {
  it('needs every part of the name as whole words', () => {
    expect(mentionsPerson('SEBI bars Varun Alagh of Mamaearth', 'Varun Alagh')).toBe(true);
    expect(mentionsPerson('Alagh, Varun named in case', 'Varun Alagh')).toBe(true);
    expect(mentionsPerson('Varun Sharma arrested', 'Varun Alagh')).toBe(false);
  });
  it('matches company names without legal suffixes', () => {
    expect(mentionsCompany('Fraud at Service Bay exposed', 'Service Bay Private Limited')).toBe(true);
    expect(mentionsCompany('Bay area startup fraud', 'Service Bay Private Limited')).toBe(false);
  });
  it('past companies led excludes the applicant company and non-leadership roles', () => {
    const f = person({
      currentCompany: 'Honasa Consumer Ltd.',
      pastRoles: [
        { company: 'Mamaearth', leadership: true },
        { company: 'Coca-Cola', title: 'Brand Manager', leadership: false },
        { company: 'OldCo Pvt Ltd', title: 'Co-founder', leadership: true, status: 'closed' },
      ],
    });
    expect(ledCompanies(f, app).map((r) => r.company)).toEqual(['OldCo Pvt Ltd']);
  });
});

describe('C5 founders real', () => {
  it('Crustdata alone naming the founders is not independent proof', () => {
    const ev: EvidenceBundle = { foundersSource: 'crustdata', founders: [person({ sources: ['crustdata'], title: 'CEO' })] };
    const s = C5(app, ev);
    expect(s.status).toBe('UNKNOWN');
    expect(s.reason).toMatch(/not independently confirmed/);
  });
  it('website-named founder with a profile at the company is verified', () => {
    const ev: EvidenceBundle = { foundersSource: 'website', founders: [person({ sources: ['website', 'crustdata'], title: 'CEO', matchedBy: 'company_id' })] };
    const s = C5(app, ev);
    expect(s.status).toBe('PASS');
    expect(s.reason).toMatch(/their website and Crustdata/);
  });
  it('an ambiguous name is never reported as working elsewhere', () => {
    const ev: EvidenceBundle = { foundersSource: 'application', founders: [person({ sources: ['application'], currentlyAtCompany: false, ambiguous: true })] };
    const s = C5(app, ev);
    expect(s.status).toBe('UNKNOWN');
    expect(s.reason).toMatch(/several people share the name/);
  });
  it('a named founder whose single profile shows another company warns', () => {
    const ev: EvidenceBundle = { foundersSource: 'application', founders: [person({ sources: ['application'], currentlyAtCompany: false, currentCompany: 'Other Co' })] };
    expect(C5(app, ev).status).toBe('WARN');
  });
});

describe('C6 founder track record', () => {
  const base: EvidenceBundle = { foundersSource: 'website', founders: [person({ sources: ['website'] })], founderHistoryChecked: true };
  it('nothing found passes with what was checked', () => {
    const s = C6(app, { ...base, founderHistory: [] });
    expect(s.status).toBe('PASS');
    expect(s.evidence.length).toBeGreaterThan(0);
  });
  it('a closed past company alone is information, not a flag', () => {
    const s = C6(app, { ...base, founderHistory: [{ person: 'Varun Alagh', kind: 'past_company_closed', company: 'OldCo', severity: 'info', summary: 'closed', evidence: [{ source: 'crustdata:/person/search', quote: 'closed' }] }] });
    expect(s.status).toBe('PASS');
    expect(s.reason).toMatch(/closed/);
  });
  it('a serious finding warns and only ever refers', () => {
    const s = C6(app, { ...base, founderHistory: [{ person: 'Varun Alagh', kind: 'adverse_news', severity: 'severe', summary: 'arrested', evidence: [{ source: 'gemini:classifyPersonNews', url: 'https://news.example/a', quote: 'arrested' }] }] });
    expect(s.status).toBe('WARN');
    const pass = (id: string): Signal => ({ id, group: id[0] as Signal['group'], status: 'PASS', severity: 'M', reason: '', evidence: [] } as unknown as Signal);
    const r = decide([pass('E1'), pass('A3'), pass('B1'), s]);
    expect(r.decision).toBe('REFER');
    expect(r.humanChecklist[0]).toMatch(/same person/);
  });
  it('no founders anywhere is not applicable', () => {
    expect(C6(app, {}).notApplicable).toBe(true);
  });
});

describe('C6 when a founder search failed', () => {
  it('is UNKNOWN, not a clean PASS', async () => {
    const { CLAIMS_SIGNALS } = await import('@/lib/signals/claims');
    const C6 = CLAIMS_SIGNALS.find((x) => x.id === 'C6')!.fn;
    const app = { legalName: 'X Pvt Ltd', brand: 'X', website: 'https://x.in', domain: 'x.in', declaredCategory: 'retail', country: 'IN', founders: ['Asha Rao'] } as never;
    const ev = {
      foundersSource: 'application',
      founders: [{ queryName: 'Asha Rao', found: true, currentlyAtCompany: true, evidence: [{ source: 'crustdata:/person/search', url: 'https://linkedin.com/in/a' }] }],
      founderHistory: [],
      founderHistoryChecked: true,
      founderHistoryGaps: ['Asha Rao'],
    } as never;
    const s = await C6(app, ev);
    expect(s.status).toBe('UNKNOWN');
    expect(s.reason).toMatch(/Could not search the news for Asha Rao/);
  });
});

describe('C5 when only Crustdata knows the founders', () => {
  const app = { legalName: 'X Pvt Ltd', brand: 'X', website: 'https://x.in', domain: 'x.in', declaredCategory: 'retail', country: 'IN', founders: [] } as never;
  const run = async (founders: unknown[]) => {
    const { CLAIMS_SIGNALS } = await import('@/lib/signals/claims');
    return CLAIMS_SIGNALS.find((x) => x.id === 'C5')!.fn(app, { foundersSource: 'crustdata', founders } as never);
  };
  it('every founder has left → needs a look, with who and when', async () => {
    const s = await run([
      { queryName: 'Ashwin S', found: true, currentlyAtCompany: false, leftAt: '2024-01-31', matchedBy: 'name', currentCompany: 'Stealth', sources: ['crustdata'], evidence: [{ source: 'crustdata:/person/search', url: 'https://linkedin.com/in/a' }] },
      { queryName: 'Rajat Gupta', found: true, currentlyAtCompany: false, leftAt: '2024-10-31', matchedBy: 'name', sources: ['crustdata'], evidence: [] },
    ]);
    expect(s.status).toBe('WARN');
    expect(s.reason).toMatch(/No founder is still at the company.*Ashwin S \(left in 2024-01, now at Stealth\), Rajat Gupta \(left in 2024-10\)/);
  });
  it('founders still there → one source only, unknown (unchanged)', async () => {
    const s = await run([{ queryName: 'Asha Rao', found: true, currentlyAtCompany: true, title: 'Founder', sources: ['crustdata'], evidence: [] }]);
    expect(s.status).toBe('UNKNOWN');
  });
});

describe('C6 does not recount the company’s own articles', () => {
  const app = { legalName: 'G Pvt Ltd', brand: 'G', website: 'https://g.in', domain: 'g.in', declaredCategory: 'auto', country: 'IN', founders: [] } as never;
  const founder = { queryName: 'Kushal Karwa', found: true, currentlyAtCompany: false, leftAt: '2023-02-01', matchedBy: 'name', sources: ['application'], evidence: [{ source: 'crustdata:/person/search', url: 'https://linkedin.com/in/k' }] };
  const article = (url: string, title: string) => ({ person: 'Kushal Karwa', kind: 'adverse_news', severity: 'severe', summary: title, evidence: [{ source: 'gemini:classifyPersonNews', url, title, quote: title }] });
  const run = async (history: unknown[]) => {
    const { CLAIMS_SIGNALS } = await import('@/lib/signals/claims');
    return CLAIMS_SIGNALS.find((x) => x.id === 'C6')!.fn(app, {
      foundersSource: 'application', founders: [founder], founderHistoryChecked: true, founderHistory: history,
      news: [{ url: 'u1', title: 'G founders booked for cheating', query: '', source: 'crustdata' }],
      newsClass: [{ url: 'u1', aboutThisBusiness: true, adverse: true, severity: 'severe', quote: 'booked' }],
    } as never);
  };
  it('only shared articles: one finding pointing at Adverse media', async () => {
    const s = await run([article('u1', 'G founders booked for cheating')]);
    expect(s.status).toBe('WARN');
    expect(s.reason).toMatch(/^No separate findings, but Kushal Karwa is named in 1 of the company's adverse articles/);
  });
  it('same story under another link (matched by title) is still not recounted', async () => {
    const s = await run([article('u-other', 'G Founders Booked For Cheating')]);
    expect(s.reason).toMatch(/^No separate findings/);
  });
  it('a personal finding still counts, and the shared one is mentioned once', async () => {
    const s = await run([article('u1', 'G founders booked for cheating'), article('u2', 'Kushal Karwa jailed')]);
    expect(s.reason).toMatch(/^1 serious finding about Kushal Karwa.*Kushal Karwa jailed\. Also, Kushal Karwa is named in 1 of the company's adverse articles/);
  });
});
