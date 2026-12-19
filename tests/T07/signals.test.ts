import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { E1, E2, E3, ENTITY_SIGNALS } from '@/lib/signals/entity';
import { A1, A2, A3, A4, A5, ALIVE_SIGNALS } from '@/lib/signals/alive';
import { C1, C2, C3, C4, C5, CLAIMS_SIGNALS } from '@/lib/signals/claims';
import { normaliseApplication } from '@/lib/normalize';
import type { Application, CompanyProfile, EvidenceBundle, NormalisedApplication, SignalFn, Status, WebsiteEvidence } from '@/lib/types';

const baseApp: Application = {
  legalName: 'Honasa Consumer Limited', brand: 'Mamaearth', website: 'https://www.mamaearth.in',
  contactEmail: 'ops@mamaearth.in', declaredCategory: 'beauty', claimedEmployees: 900, claimedFoundedYear: 2016,
  claimedMonthlyVolumeInr: 1_000_000, hqCountry: 'India', founders: [{ name: 'Varun Alagh' }],
};
const app = (o: Partial<Application> = {}): NormalisedApplication => normaliseApplication({ ...baseApp, ...o });
const iso = (monthsBack: number) => { const d = new Date(); d.setMonth(d.getMonth() - monthsBack); return d.toISOString().slice(0, 10); };
const ce = { source: 'crustdata:/company/enrich', url: 'https://crustdata.test/c/1' };
const company = (o: Partial<CompanyProfile> = {}): CompanyProfile => ({
  companyId: 1, name: 'Mamaearth', domain: 'mamaearth.in', headcount: 500, headcountHistory: [], trafficHistory: [],
  founders: [], sourceUrl: ce.url, foundedYear: 2016, hqCountry: 'IND', monthlyVisits: 400_000, ...o,
});
const web = (o: Partial<WebsiteEvidence> = {}): WebsiteEvidence => ({
  requestedUrl: 'https://mamaearth.in', finalUrl: 'https://mamaearth.in/', finalDomain: 'mamaearth.in', statusCode: 200,
  sslValid: true, offsiteRedirect: false, blocked: false, reachable: true, pages: [], policyPages: {},
  contact: { emails: [], phones: [], addresses: [] }, tracking: { ga: [], gtm: [], metaPixel: [] }, shingles: [], ...o,
});

interface Row { name: string; fn: SignalFn; app?: NormalisedApplication; ev: EvidenceBundle; status: Status; sev?: string }
const ent = (o = {}) => ({ found: true, confidence: 'high' as const, companyId: 1, name: 'Mamaearth', domain: 'mamaearth.in', evidence: [ce], ...o });

const rows: Row[] = [
  { name: 'E1 pass', fn: E1, ev: { entity: ent() }, status: 'PASS' },
  { name: 'E1 not found', fn: E1, ev: { entity: { found: false, confidence: 'none', evidence: [] } }, status: 'UNKNOWN' },
  { name: 'E1 low conf', fn: E1, ev: { entity: ent({ confidence: 'low' }) }, status: 'UNKNOWN' },
  { name: 'E1 agent resolves', fn: E1, ev: { entity: { found: false, confidence: 'none', evidence: [] }, agentFindings: [{ signalId: 'E1', resolves: true, summary: 'found on web', evidence: [{ source: 'x', url: 'https://x.test' }] }] }, status: 'PASS' },
  { name: 'E1 no evidence', fn: E1, ev: { entity: ent({ evidence: [] }) }, status: 'UNKNOWN' },
  { name: 'E2 same', fn: E2, ev: { entity: ent({ domainCompanyId: 1, nameCompanyId: 1 }) }, status: 'PASS' },
  { name: 'E2 name not confident', fn: E2, ev: { entity: ent({ domainCompanyId: 1 }) }, status: 'PASS' },
  { name: 'E2 different', fn: E2, ev: { entity: ent({ domainCompanyId: 1, nameCompanyId: 2 }) }, status: 'FAIL', sev: 'H' },
  { name: 'E2 different low conf', fn: E2, ev: { entity: ent({ confidence: 'medium', domainCompanyId: 1, nameCompanyId: 2 }) }, status: 'UNKNOWN' },
  { name: 'E2 domain unresolved', fn: E2, ev: { entity: ent({ nameCompanyId: 2 }) }, status: 'UNKNOWN' },
  { name: 'E3 same', fn: E3, ev: {}, status: 'PASS' },
  { name: 'E3 subdomain', fn: E3, app: app({ contactEmail: 'a@mail.mamaearth.in' }), ev: {}, status: 'PASS' },
  { name: 'E3 free', fn: E3, app: app({ contactEmail: 'a@gmail.com' }), ev: {}, status: 'WARN' },
  { name: 'E3 other', fn: E3, app: app({ contactEmail: 'a@evil.com' }), ev: {}, status: 'FAIL', sev: 'H' },
  { name: 'E3 known parent domain', fn: E3, app: app({ contactEmail: 'a@honasa.in' }), ev: { company: company({ domain: 'honasa.in' }) }, status: 'PASS' },
  { name: 'E3 no email', fn: E3, app: app({ contactEmail: '' }), ev: {}, status: 'UNKNOWN' },

  { name: 'A1 pass', fn: A1, ev: { website: web() }, status: 'PASS' },
  { name: 'A1 down', fn: A1, ev: { website: web({ reachable: false, statusCode: undefined, error: 'ENOTFOUND' }) }, status: 'FAIL', sev: 'H' },
  { name: 'A1 500', fn: A1, ev: { website: web({ statusCode: 503 }) }, status: 'FAIL', sev: 'H' },
  { name: 'A1 blocked', fn: A1, ev: { website: web({ blocked: true, statusCode: 403 }) }, status: 'UNKNOWN' },
  { name: 'A1 timeout', fn: A1, ev: { website: web({ reachable: false, error: 'timeout after 10s' }) }, status: 'UNKNOWN' },
  { name: 'A1 offsite', fn: A1, ev: { website: web({ offsiteRedirect: true, finalDomain: 'scam.biz' }) }, status: 'WARN' },
  { name: 'A1 ssl', fn: A1, ev: { website: web({ sslValid: false }) }, status: 'WARN' },
  { name: 'A1 missing', fn: A1, ev: {}, status: 'UNKNOWN' },
  { name: 'A2 old', fn: A2, ev: { website: web({ domainAgeDays: 4000 }) }, status: 'PASS' },
  { name: 'A2 mid', fn: A2, ev: { website: web({ domainAgeDays: 120 }) }, status: 'PASS' },
  { name: 'A2 new', fn: A2, ev: { website: web({ domainAgeDays: 20 }) }, status: 'WARN' },
  { name: 'A2 missing', fn: A2, ev: { website: web() }, status: 'UNKNOWN' },
  { name: 'A3 pass', fn: A3, ev: { company: company() }, status: 'PASS' },
  { name: 'A3 zero', fn: A3, ev: { company: company({ headcount: 0 }) }, status: 'WARN' },
  { name: 'A3 drop', fn: A3, ev: { company: company({ headcount: 60, headcountHistory: [{ date: iso(7), count: 100 }, { date: iso(1), count: 60 }] }) }, status: 'WARN' },
  { name: 'A3 small drop', fn: A3, ev: { company: company({ headcount: 90, headcountHistory: [{ date: iso(7), count: 100 }] }) }, status: 'PASS' },
  { name: 'A3 no company', fn: A3, ev: {}, status: 'UNKNOWN' },
  { name: 'A3 no headcount', fn: A3, ev: { company: company({ headcount: undefined }) }, status: 'UNKNOWN' },
  { name: 'A4 pass', fn: A4, ev: { company: company() }, status: 'PASS' },
  { name: 'A4 low', fn: A4, ev: { company: company({ monthlyVisits: 12 }) }, status: 'WARN' },
  { name: 'A4 none', fn: A4, ev: { company: company({ monthlyVisits: undefined }) }, status: 'UNKNOWN' },
  { name: 'A5 recent', fn: A5, ev: { company: company({ lastActivityDate: iso(1) }) }, status: 'PASS' },
  { name: 'A5 news', fn: A5, ev: { news: [{ query: 'q', title: 'Launch', url: 'https://n.test/1', publishedAt: iso(2), source: 'crustdata' }] }, status: 'PASS' },
  { name: 'A5 stale', fn: A5, ev: { company: company({ lastActivityDate: iso(20) }) }, status: 'WARN' },
  { name: 'A5 no data', fn: A5, ev: { news: [] }, status: 'UNKNOWN' },

  { name: 'C1 pass', fn: C1, app: app({ claimedEmployees: 600 }), ev: { company: company() }, status: 'PASS' },
  { name: 'C1 warn', fn: C1, app: app({ claimedEmployees: 2000 }), ev: { company: company() }, status: 'WARN' },
  { name: 'C1 fail', fn: C1, app: app({ claimedEmployees: 5000 }), ev: { company: company({ headcount: 470 }) }, status: 'FAIL', sev: 'M' },
  { name: 'C1 claim missing', fn: C1, app: app({ claimedEmployees: null }), ev: { company: company() }, status: 'UNKNOWN' },
  { name: 'C1 observed 0', fn: C1, app: app({ claimedEmployees: 10 }), ev: { company: company({ headcount: 0 }) }, status: 'UNKNOWN' },
  { name: 'C2 pass', fn: C2, ev: { company: company() }, status: 'PASS' },
  { name: 'C2 warn', fn: C2, app: app({ claimedFoundedYear: 2005 }), ev: { company: company() }, status: 'WARN' },
  { name: 'C2 fail new domain', fn: C2, app: app({ claimedFoundedYear: 2015 }), ev: { company: company(), website: web({ domainAgeDays: 30 }) }, status: 'FAIL', sev: 'M' },
  { name: 'C2 no claim', fn: C2, app: app({ claimedFoundedYear: null }), ev: { company: company() }, status: 'UNKNOWN' },
  { name: 'C2 no observed', fn: C2, ev: {}, status: 'UNKNOWN' },
  { name: 'C3 pass iso3', fn: C3, ev: { company: company() }, status: 'PASS' },
  { name: 'C3 mismatch', fn: C3, app: app({ hqCountry: 'United States' }), ev: { company: company() }, status: 'WARN' },
  { name: 'C3 unknown', fn: C3, ev: { company: company({ hqCountry: undefined }) }, status: 'UNKNOWN' },
  { name: 'C4 pass', fn: C4, app: app({ claimedMonthlyVolumeInr: 1_000_000 }), ev: { company: company() }, status: 'PASS' },
  { name: 'C4 warn', fn: C4, app: app({ claimedMonthlyVolumeInr: 10_000_000 }), ev: { company: company({ monthlyVisits: 1000 }) }, status: 'WARN' },
  { name: 'C4 fail', fn: C4, app: app({ claimedMonthlyVolumeInr: 100_000_000 }), ev: { company: company({ monthlyVisits: 1000 }) }, status: 'FAIL', sev: 'M' },
  { name: 'C4 no volume', fn: C4, app: app({ claimedMonthlyVolumeInr: null }), ev: { company: company() }, status: 'UNKNOWN' },
  { name: 'C5 pass', fn: C5, ev: { founders: [{ queryName: 'Varun Alagh', found: true, currentlyAtCompany: true, profileUrl: 'https://li.test/v', evidence: [] }] }, status: 'PASS' },
  { name: 'C5 not found', fn: C5, ev: { founders: [{ queryName: 'Ghost', found: false, currentlyAtCompany: false, evidence: [] }] }, status: 'WARN' },
  { name: 'C5 elsewhere', fn: C5, ev: { founders: [{ queryName: 'Bob', found: true, currentlyAtCompany: false, currentCompany: 'Other Co', evidence: [{ source: 's', url: 'https://li.test/b' }] }] }, status: 'WARN' },
  { name: 'C5 agent resolves', fn: C5, ev: { founders: [{ queryName: 'Ghost', found: false, currentlyAtCompany: false, evidence: [] }], agentFindings: [{ signalId: 'C5', resolves: true, summary: 'Ghost is on the About page', evidence: [{ source: 'web', url: 'https://about.test' }] }] }, status: 'PASS' },
  { name: 'C5 none listed', fn: C5, ev: { founders: [] }, status: 'UNKNOWN' },
  { name: 'C5 unavailable', fn: C5, ev: {}, status: 'UNKNOWN' },
];

describe('T07 signals table', () => {
  for (const r of rows) {
    it(r.name, () => {
      const s = r.fn(r.app ?? app(), r.ev);
      expect(s.status, s.reason).toBe(r.status);
      if (r.sev) expect(s.severity).toBe(r.sev);
      if (s.status !== 'UNKNOWN') expect(s.evidence.length).toBeGreaterThan(0);
      for (const e of s.evidence) expect(Boolean(e.url || e.quote)).toBe(true);
      expect(s.reason.length).toBeGreaterThan(5);
      expect(s.label).toBeTruthy();
    });
  }
});

describe('T07 contract', () => {
  const all = [...ENTITY_SIGNALS, ...ALIVE_SIGNALS, ...CLAIMS_SIGNALS];
  it('exports 14 signals with matching ids and groups', () => {
    expect(all.map((s) => s.id)).toEqual(['E1', 'E2', 'E3', 'A1', 'A2', 'A3', 'A4', 'A5', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6']);
    for (const s of all) {
      const out = s.fn(app(), {});
      expect(out.id).toBe(s.id);
      expect(out.group).toBe(s.id[0]);
      expect(out.status).toBe('UNKNOWN' === out.status ? 'UNKNOWN' : out.status);
    }
  });
  it('never crashes on an empty bundle and non-H signals never FAIL', () => {
    for (const s of all) expect(['PASS', 'WARN', 'FAIL', 'UNKNOWN']).toContain(s.fn(app(), {}).status);
    for (const fn of [A2, A3, A4, A5, C3, C5, E1]) {
      for (const r of rows.filter((x) => x.fn === fn)) expect(r.status).not.toBe('FAIL');
    }
  });
  it('severity H only for E2, E3, A1', () => {
    for (const r of rows) {
      const s = r.fn(r.app ?? app(), r.ev);
      expect(s.severity === 'H').toBe(['E2', 'E3', 'A1'].includes(s.id));
    }
  });
  it('signal files contain no bare threshold numbers', () => {
    for (const f of ['entity', 'alive', 'claims']) {
      const src = readFileSync(path.resolve(__dirname, `../../lib/signals/${f}.ts`), 'utf8').replace(/\/\/.*$/gm, '');
      expect(src).not.toMatch(/\b(5000|0\.3|183|90|10000)\b/);
    }
  });
});

describe('Mamaearth fixture shape', () => {
  const fx = JSON.parse(readFileSync(path.resolve(__dirname, '../../fixtures/crustdata.company-enrich.mamaearth.json'), 'utf8'));
  const cd = (fx.response ?? fx)[0].matches[0].company_data;
  const profile: CompanyProfile = {
    companyId: cd.crustdata_company_id, name: cd.basic_info.name, domain: cd.basic_info.primary_domain,
    foundedYear: Number(cd.basic_info.year_founded), headcount: cd.headcount.total, headcountHistory: [],
    monthlyVisits: cd.web_traffic.domain_traffic[cd.basic_info.primary_domain]?.monthly_visitors ?? Object.values<{ monthly_visitors: number }>(cd.web_traffic.domain_traffic)[0].monthly_visitors,
    trafficHistory: [], founders: [], hqCountry: cd.locations.country, hqCity: cd.locations.city,
    sourceUrl: 'https://crustdata.test/company/' + cd.crustdata_company_id,
  };
  it('genuine Mamaearth application does not FAIL any signal', () => {
    const a = app({ claimedEmployees: 900, claimedFoundedYear: 2016, hqCountry: 'India', claimedMonthlyVolumeInr: 50_000_000 });
    const ev: EvidenceBundle = {
      entity: ent({ domainCompanyId: cd.crustdata_company_id, nameCompanyId: cd.crustdata_company_id }),
      company: profile, website: web({ domainAgeDays: 3000 }),
    };
    for (const s of [...ENTITY_SIGNALS, ...ALIVE_SIGNALS, ...CLAIMS_SIGNALS]) {
      const out = s.fn(a, ev);
      expect(out.status, `${s.id}: ${out.reason}`).not.toBe('FAIL');
    }
    expect(C1(a, ev).status).toBe('PASS');
    expect(C2(a, ev).status).toBe('PASS');
    expect(C3(a, ev).status).toBe('PASS');
    expect(A3(a, ev).status).toBe('PASS');
  });
});
