import { describe, expect, it, vi } from 'vitest';

const profiles: Record<string, unknown[]> = {
  // Two people share the name; the first works at the applicant (legal name differs in suffix only).
  'Varun Alagh': [
    { basic_profile: { name: 'Varun Alagh' }, experience: { employment_details: { current: [{ name: 'Honasa Consumer Ltd.', title: 'Co-Founder and CEO', crustdata_company_id: 1132667, company_website: 'https://honasa.in/' }], past: [] } } },
    { basic_profile: { name: 'Varun Alagh' }, experience: { employment_details: { current: [], past: [] } } },
  ],
  // Two same-name strangers, neither tied to the applicant: ambiguous.
  'Ankit Garg': [
    { basic_profile: { name: 'Ankit Garg' }, experience: { employment_details: { current: [{ name: 'Other Co' }], past: [] } } },
    { basic_profile: { name: 'Ankit Garg' }, experience: { employment_details: { current: [{ name: 'Third Co' }], past: [] } } },
  ],
  // Left the applicant: found through past jobs.
  'Kushal Karwa': [
    { basic_profile: { name: 'Kushal Karwa' }, experience: { employment_details: { current: [{ name: 'Morsebiz', title: 'Founder' }], past: [{ name: 'GoMechanic', title: 'Co-founder', end_date: '2023-02-01T00:00:00' }] } } },
    { basic_profile: { name: 'Kushal Karwa' }, experience: { employment_details: { current: [], past: [] } } },
  ],
  'Shoba Test': [
    { basic_profile: { name: 'Shoba Test' }, experience: { employment_details: { current: [{ name: 'BYJUS', title: 'Founder', company_website: 'https://byjus.com' }], past: [{ name: 'Myntra', title: 'Office Manager - Founder\'s Office' }, { name: 'Flipkart', title: 'Director, Operations' }] } } },
  ],
  // Search by company + title "founder" (discoverFounders): real founders, a founder's-office hire, and
  // a founder of a different company that merely mentions the name.
  Mojocare: [
    { basic_profile: { name: 'Ashwin S' }, experience: { employment_details: { current: [], past: [{ name: 'Mojocare', title: 'Founder', start_date: '2020-01-01' }] } } },
    { basic_profile: { name: 'Rajat Gupta' }, experience: { employment_details: { current: [], past: [{ name: 'Mojocare', title: 'Co-Founder', start_date: '2020-08-01' }] } } },
    { basic_profile: { name: 'Yatharth Rathi' }, experience: { employment_details: { current: [], past: [{ name: 'Mojocare', title: 'Founders’ Office', start_date: '2022-07-01' }] } } },
    { basic_profile: { name: 'Other Person' }, experience: { employment_details: { current: [{ name: 'Mojocare Labs Foundation', title: 'Founder' }], past: [] } } },
  ],
};

vi.mock('@/lib/cache', async (orig) => {
  const real = await orig<typeof import('@/lib/cache')>();
  return {
    ...real,
    cachedCall: async (o: { params: { filters: { conditions: { value: string }[] } } }) => ({
      data: { profiles: profiles[o.params.filters.conditions[0].value] ?? [] },
      cached: true,
    }),
  };
});

describe('searchFounders with same-name profiles', () => {
  it('verifies the profile tied to the company instead of calling it ambiguous (regression)', async () => {
    const { searchFounders } = await import('@/lib/collectors/crust');
    const [m] = await searchFounders(['Varun Alagh'], 'Mamaearth', 'mamaearth.in', 'x', { names: ['Honasa Consumer Limited'] });
    expect(m).toMatchObject({ found: true, currentlyAtCompany: true, matchedBy: 'name' });
    expect(m.ambiguous).toBeFalsy();
  });
  it('flags strangers sharing a name as ambiguous, never as working elsewhere', async () => {
    const { searchFounders } = await import('@/lib/collectors/crust');
    const [m] = await searchFounders(['Ankit Garg'], 'Wakefit', 'wakefit.co', 'x');
    expect(m).toMatchObject({ ambiguous: true, currentlyAtCompany: false });
    expect(m.currentCompany).toBeUndefined();
  });
  it('finds a founder who left through their past jobs', async () => {
    const { searchFounders } = await import('@/lib/collectors/crust');
    const [m] = await searchFounders(['Kushal Karwa'], 'GoMechanic', 'gomechanic.in', 'x');
    expect(m).toMatchObject({ currentlyAtCompany: false, leftAt: '2023-02-01', currentCompany: 'Morsebiz' });
    expect(m.ambiguous).toBeFalsy();
  });
});

describe('discoverFounders (nobody named the founders)', () => {
  it('keeps real founders of this company, drops founder-office staff and other companies', async () => {
    const { discoverFounders } = await import('@/lib/collectors/crust');
    expect(await discoverFounders('Mojocare', 'x', { names: ['Alpha Digital Health Private Limited'] })).toEqual(['Ashwin S', 'Rajat Gupta']);
  });
  it('keeps a Crustdata name with an initial as surname, but not one typed on a form', async () => {
    const { mergeFounderNames } = await import('@/lib/pipeline');
    expect(mergeFounderNames([['application', ['Asha R']], ['crustdata', ['Ashwin S']]]).map((x) => x.name)).toEqual(['Ashwin S']);
  });
});

describe('leadership roles', () => {
  it('a "Founder\'s Office" job is not leading the company', async () => {
    const { searchFounders } = await import('@/lib/collectors/crust');
    const [m] = await searchFounders(['Shoba Test'], 'BYJUS', 'byjus.com', 'x');
    expect(m.pastRoles?.map((r) => [r.company, r.leadership])).toEqual([['Myntra', false], ['Flipkart', true]]);
  });
});
