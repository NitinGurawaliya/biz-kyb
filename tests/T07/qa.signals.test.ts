import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { EvidenceBundle, NormalisedApplication, Signal, PersonMatch } from '@/lib/types';
import { E1, E2, E3 } from '@/lib/signals/entity';
import { A1, A2, A3, A4, A5 } from '@/lib/signals/alive';
import { C1, C2, C3, C4, C5 } from '@/lib/signals/claims';

const NOW = new Date('2026-06-15T12:00:00Z');
beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

const ev1 = [{ source: 'crustdata:/company/enrich', url: 'https://crustdata.example/c/1' }];
const app = (o: Partial<NormalisedApplication> = {}): NormalisedApplication => ({
  legalName: 'Acme Pvt Ltd', website: 'https://acme.in', contactEmail: 'a@acme.in', declaredCategory: 'x',
  founders: [], domain: 'acme.in', emailDomain: 'acme.in', isFreeEmail: false, ...o,
});
const company = (o: Record<string, unknown> = {}) => ({
  companyId: 1, domain: 'acme.in', sourceUrl: 'https://crustdata.example/c/1', headcountHistory: [], trafficHistory: [], founders: [], ...o,
});
const bundle = (o: Partial<EvidenceBundle> = {}): EvidenceBundle => o;
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString().slice(0, 10);

function check(s: Signal, id: string, group: string, status: string) {
  expect(s.id).toBe(id);
  expect(s.group).toBe(group);
  expect(s.status).toBe(status);
  expect(['H', 'M', 'L']).toContain(s.severity);
  expect(typeof s.reason).toBe('string');
  expect(Array.isArray(s.evidence)).toBe(true);
  if (s.status !== 'UNKNOWN') expect(s.evidence.length).toBeGreaterThanOrEqual(1);
  for (const e of s.evidence) expect(e.url || e.quote).toBeTruthy();
}

describe('E1', () => {
  const ent = (o = {}) => ({ found: true, confidence: 'high' as const, name: 'Acme', domain: 'acme.in', evidence: ev1, ...o });
  it('PASS', () => check(E1(app(), bundle({ entity: ent() })), 'E1', 'E', 'PASS'));
  it('UNKNOWN not found', () => check(E1(app(), bundle({ entity: ent({ found: false, confidence: 'none', evidence: [] }) })), 'E1', 'E', 'UNKNOWN'));
  it('UNKNOWN missing', () => check(E1(app(), bundle()), 'E1', 'E', 'UNKNOWN'));
  it('PASS with no evidence degrades to UNKNOWN', () => check(E1(app(), bundle({ entity: ent({ evidence: [] }) })), 'E1', 'E', 'UNKNOWN'));
});

describe('E2', () => {
  const ent = (o = {}) => ({ found: true, confidence: 'high' as const, name: 'Honasa', domainCompanyId: 5, nameCompanyId: 5, evidence: ev1, ...o });
  it('PASS same', () => check(E2(app(), bundle({ entity: ent() })), 'E2', 'E', 'PASS'));
  it('FAIL H different', () => {
    const s = E2(app(), bundle({ entity: ent({ nameCompanyId: 9 }) }));
    check(s, 'E2', 'E', 'FAIL'); expect(s.severity).toBe('H');
  });
  it('UNKNOWN missing entity / not found', () => {
    check(E2(app(), bundle()), 'E2', 'E', 'UNKNOWN');
    check(E2(app(), bundle({ entity: ent({ found: false }) })), 'E2', 'E', 'UNKNOWN');
  });
  it('UNKNOWN domain unresolved', () => check(E2(app(), bundle({ entity: ent({ domainCompanyId: undefined }) })), 'E2', 'E', 'UNKNOWN'));
  it('Mamaearth brand vs Honasa legal name does not FAIL (same company ids)', () => {
    const a = app({ brand: 'Mamaearth', legalName: 'Honasa Consumer Limited', domain: 'mamaearth.in', emailDomain: 'mamaearth.in', contactEmail: 'x@mamaearth.in' });
    const s = E2(a, bundle({ entity: ent({ name: 'Honasa Consumer', domain: 'mamaearth.in' }) }));
    expect(s.status).not.toBe('FAIL');
    // name lookup not confident -> still not FAIL
    expect(E2(a, bundle({ entity: ent({ nameCompanyId: undefined }) })).status).not.toBe('FAIL');
  });
});

describe('E3', () => {
  it('PASS same domain', () => check(E3(app(), bundle()), 'E3', 'E', 'PASS'));
  it('PASS www/subdomain-equal root', () => check(E3(app({ emailDomain: 'mail.acme.in' }), bundle()), 'E3', 'E', 'PASS'));
  it('WARN free email', () => {
    const s = E3(app({ emailDomain: 'gmail.com', contactEmail: 'a@gmail.com', isFreeEmail: true }), bundle());
    check(s, 'E3', 'E', 'WARN');
  });
  it('FAIL H other domain', () => {
    const s = E3(app({ emailDomain: 'other.com', contactEmail: 'a@other.com' }), bundle());
    check(s, 'E3', 'E', 'FAIL'); expect(s.severity).toBe('H');
  });
  it('Mamaearth: email on parent honasa domain known to Crustdata not FAIL', () => {
    const a = app({ domain: 'mamaearth.in', emailDomain: 'honasa.in', contactEmail: 'a@honasa.in', brand: 'Mamaearth', legalName: 'Honasa Consumer Limited' });
    const s = E3(a, bundle({ company: company({ domain: 'honasa.in' }) as never }));
    expect(s.status).not.toBe('FAIL');
  });
  it('UNKNOWN no email', () => check(E3(app({ emailDomain: '', contactEmail: '' }), bundle()), 'E3', 'E', 'UNKNOWN'));
});

describe('A1', () => {
  const web = (o = {}) => ({ requestedUrl: 'https://acme.in', finalUrl: 'https://acme.in/', finalDomain: 'acme.in', statusCode: 200, sslValid: true, blocked: false, reachable: true, pages: [], policyPages: {}, contact: { emails: [], phones: [], addresses: [] }, tracking: { ga: [], gtm: [], metaPixel: [] }, shingles: [], ...o });
  it('PASS', () => check(A1(app(), bundle({ website: web() })), 'A1', 'A', 'PASS'));
  it('FAIL H down 404 / 500 / unreachable', () => {
    for (const o of [{ statusCode: 404 }, { statusCode: 500 }, { reachable: false, statusCode: undefined, error: 'ENOTFOUND' }]) {
      const s = A1(app(), bundle({ website: web(o) }));
      check(s, 'A1', 'A', 'FAIL'); expect(s.severity).toBe('H');
    }
  });
  it('UNKNOWN blocked flag and 403', () => {
    check(A1(app(), bundle({ website: web({ blocked: true, reachable: false, statusCode: 403 }) })), 'A1', 'A', 'UNKNOWN');
    check(A1(app(), bundle({ website: web({ blocked: true }) })), 'A1', 'A', 'UNKNOWN');
    check(A1(app(), bundle({ website: web({ statusCode: 403 }) })), 'A1', 'A', 'UNKNOWN');
  });
  it('UNKNOWN missing website', () => check(A1(app(), bundle()), 'A1', 'A', 'UNKNOWN'));
  it('off-site redirect is not PASS', () => {
    const s = A1(app(), bundle({ website: web({ offsiteRedirect: true, finalDomain: 'evil.com' }) }));
    expect(['WARN', 'FAIL']).toContain(s.status);
  });
});

describe('A2 boundaries', () => {
  const w = (d?: number) => bundle({ website: { domainAgeDays: d } as never });
  it('89 WARN', () => check(A2(app(), w(89)), 'A2', 'A', 'WARN'));
  it('0 WARN', () => check(A2(app(), w(0)), 'A2', 'A', 'WARN'));
  it('90 not WARN', () => expect(A2(app(), w(90)).status).toBe('PASS'));
  it('183 and 184 PASS', () => { check(A2(app(), w(183)), 'A2', 'A', 'PASS'); check(A2(app(), w(184)), 'A2', 'A', 'PASS'); });
  it('UNKNOWN missing', () => { check(A2(app(), w(undefined)), 'A2', 'A', 'UNKNOWN'); check(A2(app(), bundle()), 'A2', 'A', 'UNKNOWN'); });
});

describe('A3', () => {
  const c = (headcount: number | undefined, hist: { date: string; count: number }[] = []) => bundle({ company: company({ headcount, headcountHistory: hist }) as never });
  it('PASS stable', () => check(A3(app(), c(100, [{ date: daysAgo(300), count: 100 }])), 'A3', 'A', 'PASS'));
  it('PASS with no history', () => check(A3(app(), c(50)), 'A3', 'A', 'PASS'));
  it('WARN zero', () => check(A3(app(), c(0)), 'A3', 'A', 'WARN'));
  it('WARN 31% drop in 6 months', () => check(A3(app(), c(69, [{ date: daysAgo(200), count: 100 }])), 'A3', 'A', 'WARN'));
  it('exactly 30% drop is PASS', () => expect(A3(app(), c(70, [{ date: daysAgo(200), count: 100 }])).status).toBe('PASS'));
  it('drop older than 6 months window start but baseline taken before cutoff', () => {
    check(A3(app(), c(60, [{ date: daysAgo(400), count: 100 }, { date: daysAgo(190), count: 100 }])), 'A3', 'A', 'WARN');
  });
  it('UNKNOWN missing headcount / company', () => {
    check(A3(app(), c(undefined)), 'A3', 'A', 'UNKNOWN');
    check(A3(app(), bundle()), 'A3', 'A', 'UNKNOWN');
  });
});

describe('A4', () => {
  const v = (n?: number) => bundle({ company: company({ monthlyVisits: n }) as never });
  it('PASS 1000', () => check(A4(app(), v(1000)), 'A4', 'A', 'PASS'));
  it('WARN 999', () => check(A4(app(), v(999)), 'A4', 'A', 'WARN'));
  it('WARN 0 (zero visits is data, not missing)', () => check(A4(app(), v(0)), 'A4', 'A', 'WARN'));
  it('UNKNOWN missing', () => check(A4(app(), v(undefined)), 'A4', 'A', 'UNKNOWN'));
});

describe('A5', () => {
  const l = (d?: string) => bundle({ company: company({ lastActivityDate: d }) as never });
  it('PASS recent', () => check(A5(app(), l(daysAgo(30))), 'A5', 'A', 'PASS'));
  it('PASS via recent news', () => check(A5(app(), bundle({ company: company() as never, news: [{ query: 'q', title: 't', url: 'https://n.example/1', publishedAt: daysAgo(20), source: 'firecrawl' }] })), 'A5', 'A', 'PASS'));
  it('WARN stale', () => check(A5(app(), l(daysAgo(400))), 'A5', 'A', 'WARN'));
  it('UNKNOWN no data', () => { check(A5(app(), l(undefined)), 'A5', 'A', 'UNKNOWN'); check(A5(app(), bundle()), 'A5', 'A', 'UNKNOWN'); });
});

describe('C1 boundaries', () => {
  const run = (claimed: number | null | undefined, obs?: number) => C1(app({ claimedEmployees: claimed }), bundle({ company: company({ headcount: obs }) as never }));
  it('exactly 3 PASS', () => check(run(300, 100), 'C1', 'C', 'PASS'));
  it('3.01 WARN', () => check(run(301, 100), 'C1', 'C', 'WARN'));
  it('exactly 10 WARN', () => check(run(1000, 100), 'C1', 'C', 'WARN'));
  it('10.01 FAIL (M)', () => { const s = run(1001, 100); check(s, 'C1', 'C', 'FAIL'); expect(s.severity).toBe('M'); });
  it('claimed null UNKNOWN (TESTSET case 6)', () => { check(run(null, 100), 'C1', 'C', 'UNKNOWN'); check(run(undefined, 100), 'C1', 'C', 'UNKNOWN'); });
  it('no observed headcount UNKNOWN (also 0)', () => { check(run(50, undefined), 'C1', 'C', 'UNKNOWN'); expect(run(50, 0).status).not.toBe('FAIL'); });
  it('no company UNKNOWN', () => check(C1(app({ claimedEmployees: 5 }), bundle()), 'C1', 'C', 'UNKNOWN'));
});

describe('C2', () => {
  const run = (claimed: number | null | undefined, obs?: number, domAge?: number) =>
    C2(app({ claimedFoundedYear: claimed }), bundle({ company: company({ foundedYear: obs }) as never, website: domAge === undefined ? undefined : ({ domainAgeDays: domAge } as never) }));
  it('PASS within 2', () => { check(run(2016, 2018), 'C2', 'C', 'PASS'); check(run(2016, 2016), 'C2', 'C', 'PASS'); });
  it('WARN off by 3', () => check(run(2016, 2019), 'C2', 'C', 'WARN'));
  it('FAIL claims 2018 with 30-day domain', () => check(run(2018, 2018, 30), 'C2', 'C', 'FAIL'));
  it('FAIL even without company data', () => check(C2(app({ claimedFoundedYear: 2015 }), bundle({ website: { domainAgeDays: 10 } as never })), 'C2', 'C', 'FAIL'));
  it('domain 90 days is not FAIL', () => expect(run(2018, 2018, 90).status).not.toBe('FAIL'));
  it('claims 1 year old with new domain is not FAIL', () => expect(run(2025, 2025, 10).status).not.toBe('FAIL'));
  it('UNKNOWN missing claim / observed', () => { check(run(null, 2018), 'C2', 'C', 'UNKNOWN'); check(run(2018, undefined), 'C2', 'C', 'UNKNOWN'); });
});

describe('C3', () => {
  const run = (claim?: string, obs?: string) => C3(app({ hqCountry: claim }), bundle({ company: company({ hqCountry: obs }) as never }));
  it('PASS', () => { check(run('India', 'IN'), 'C3', 'C', 'PASS'); check(run('IN', 'India'), 'C3', 'C', 'PASS'); });
  it('WARN mismatch', () => check(run('India', 'US'), 'C3', 'C', 'WARN'));
  it('UNKNOWN missing', () => { check(run(undefined, 'IN'), 'C3', 'C', 'UNKNOWN'); check(run('IN', undefined), 'C3', 'C', 'UNKNOWN'); });
});

describe('C4 boundaries', () => {
  const run = (vol: number | null | undefined, visits?: number) => C4(app({ claimedMonthlyVolumeInr: vol }), bundle({ company: company({ monthlyVisits: visits }) as never }));
  it('exactly 5000/visit PASS', () => check(run(5_000_000, 1000), 'C4', 'C', 'PASS'));
  it('5001/visit WARN', () => check(run(5_001_000, 1000), 'C4', 'C', 'WARN'));
  it('exactly 50000/visit WARN', () => check(run(50_000_000, 1000), 'C4', 'C', 'WARN'));
  it('50001/visit FAIL', () => check(run(50_001_000, 1000), 'C4', 'C', 'FAIL'));
  it('UNKNOWN no claim / no visits', () => { check(run(null, 1000), 'C4', 'C', 'UNKNOWN'); check(run(1e6, undefined), 'C4', 'C', 'UNKNOWN'); });
  it('zero visits is not FAIL / no crash', () => expect(run(1e6, 0).status).toBe('UNKNOWN'));
});

describe('C5', () => {
  const p = (o: Partial<PersonMatch> = {}): PersonMatch => ({ queryName: 'Jane', found: true, currentlyAtCompany: true, profileUrl: 'https://linkedin.com/in/jane', evidence: [{ source: 'crustdata:/person/search', url: 'https://linkedin.com/in/jane' }], ...o });
  it('PASS', () => check(C5(app(), bundle({ founders: [p()] })), 'C5', 'C', 'PASS'));
  it('WARN not found', () => check(C5(app(), bundle({ founders: [p({ found: false, currentlyAtCompany: false, profileUrl: undefined, evidence: [] })] })), 'C5', 'C', 'WARN'));
  it('WARN elsewhere', () => check(C5(app(), bundle({ founders: [p({ currentlyAtCompany: false, currentCompany: 'Other' })] })), 'C5', 'C', 'WARN'));
  it('UNKNOWN none/undefined', () => { check(C5(app(), bundle({ founders: [] })), 'C5', 'C', 'UNKNOWN'); check(C5(app(), bundle()), 'C5', 'C', 'UNKNOWN'); });
});

describe('contract-wide', () => {
  it('empty bundle never FAIL/WARN/PASS and never throws', () => {
    for (const fn of [E1, E2, A1, A2, A3, A4, C1, C2, C3, C4, C5]) {
      const s = fn(app({ claimedEmployees: 5, claimedFoundedYear: 2020, claimedMonthlyVolumeInr: 1e6, hqCountry: 'IN', founders: [{ name: 'x' }] }), bundle());
      expect(s.status).toBe('UNKNOWN');
    }
  });
  it('malformed history dates do not throw', () => {
    expect(() => A3(app(), bundle({ company: company({ headcount: 5, headcountHistory: [{ date: 'garbage', count: 9 }] }) as never }))).not.toThrow();
  });
  it('deterministic: same input twice gives same output', () => {
    const b = bundle({ company: company({ headcount: 5 }) as never });
    expect(A3(app(), b)).toEqual(A3(app(), b));
  });
  it('no signal file does network I/O or imports cache/fetch', () => {
    for (const f of ['entity', 'alive', 'claims']) {
      const src = readFileSync(join(process.cwd(), 'lib/signals', `${f}.ts`), 'utf8');
      expect(src).not.toMatch(/\bfetch\s*\(|cachedCall|from 'axios'|node:http/);
    }
  });
  it('thresholds are imported from config in signal files (no bare threshold literals)', () => {
    const bad: string[] = [];
    for (const f of ['entity', 'alive', 'claims']) {
      const lines = readFileSync(join(process.cwd(), 'lib/signals', `${f}.ts`), 'utf8').split('\n');
      lines.forEach((l, i) => {
        // display rounding (ratio * 10) / 10 is not a threshold
        const code = l.replace(/\/\/.*$/, '').replace(/Math\.round\(\w+ \* 10\) \/ 10/g, '').replace(/'[^']*'|`[^`]*`/g, '""');
        if (/\b(5000|1000|183|90|0\.3|10)\b/.test(code) && !/^\s*(import|const [A-Z_0-9]+ =)/.test(code)) bad.push(`${f}.ts:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
