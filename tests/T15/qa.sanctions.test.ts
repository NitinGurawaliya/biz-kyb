import { describe, it, expect, vi, afterAll, beforeAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';
import { parseSdnCsv, parseUnXml, parseCsv } from '../../scripts/load-sanctions';
import { S1, S2 } from '@/lib/signals/sanctions';
import { decide } from '@/lib/rules';
import type { NormalisedApplication, Signal } from '@/lib/types';

if (!process.env.DATABASE_URL) config({ path: '.env.local' });
const HAS_DB = Boolean(process.env.DATABASE_URL);
const fx = (f: string) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');

const base: NormalisedApplication = {
  legalName: 'Mamaearth Pvt Ltd', brand: 'Mamaearth', website: 'https://mamaearth.in',
  contactEmail: 'a@mamaearth.in', declaredCategory: 'beauty', hqCountry: 'India',
  founders: [], domain: 'mamaearth.in', emailDomain: 'mamaearth.in', isFreeEmail: false,
};
const mk = (over: Partial<NormalisedApplication>): NormalisedApplication => ({ ...base, ...over });

const okSig = (id: string, group: Signal['group'] = 'E'): Signal => ({
  id, group, status: 'PASS', severity: 'M', reason: 'ok', evidence: [{ source: 't', quote: 'q' }],
});

describe('QA parsers', () => {
  it('SDN: quoted commas, -0- empties, aliases from Remarks', () => {
    const rows = parseSdnCsv(fx('sdn.csv'));
    const bank = rows.filter((r) => r.sourceId === '306');
    expect(bank).toHaveLength(1);
    expect(bank[0].name).toBe('BANCO NACIONAL DE CUBA, S.A.');
    const aero = rows.filter((r) => r.sourceId === '36').map((r) => r.name).sort();
    expect(aero).toEqual(['AERO-CARIBBEAN', 'AEROCARIBBEAN AIRLINES']);
    const doe = rows.filter((r) => r.sourceId === '1234');
    expect(doe.map((r) => r.name).sort()).toEqual(['DOE, John', 'JOHNNY DOE']);
    expect(doe.every((r) => r.country === 'Iran' && r.type === 'individual')).toBe(true);
    // '-0-' never leaks into any field
    for (const r of rows) {
      for (const v of Object.values(r)) expect(v).not.toBe('-0-');
    }
    expect(rows.find((r) => r.sourceId === '306')!.country).toBeNull();
  });
  it('csv: CRLF and trailing newline', () => {
    expect(parseCsv('a,b\r\nc,"d,e"\r\n')).toEqual([['a', 'b'], ['c', 'd,e']]);
  });
  it('UN XML: individuals + entities + aliases, types and lists', () => {
    const rows = parseUnXml(fx('un.xml'));
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.list === 'UN')).toBe(true);
    expect(rows.filter((r) => r.type === 'individual').map((r) => r.name).sort()).toEqual(['S. P. One', 'SAMPLE PERSON ONE']);
    expect(rows.filter((r) => r.type === 'entity').map((r) => r.name).sort()).toEqual(['SAMPLE TRADING COMPANY', 'STC Ltd']);
    expect(rows.find((r) => r.name === 'S. P. One')!.sourceId).toBe('6908555');
  });
});

describe('QA signal contract', () => {
  it('UNKNOWN when lists not loaded, with evidence-free reason, never PASS/FAIL; no REJECT from UNKNOWN alone', () => {
    const ev = { sanctions: { business: [], founders: [], listsLoaded: false } };
    const a = mk({ founders: [{ name: 'Someone Else' }] });
    const s1 = S1(a, ev);
    const s2 = S2(a, ev);
    expect(s1.status).toBe('UNKNOWN');
    expect(s2.status).toBe('UNKNOWN');
    const d = decide([okSig('E1'), okSig('A1', 'A'), s1, s2]);
    expect(d.decision).not.toBe('REJECT');
  });
  it('S2 with no founders is UNKNOWN, not PASS', () => {
    const s = S2(mk({ founders: [] }), { sanctions: { business: [], founders: [], listsLoaded: true } });
    expect(s.status).toBe('UNKNOWN');
  });
  it('PASS and FAIL always carry evidence', () => {
    const pass = S1(base, { sanctions: { business: [], founders: [], listsLoaded: true } });
    expect(pass.status).toBe('PASS');
    expect(pass.evidence.length).toBeGreaterThan(0);
    const fail = S1(base, {
      sanctions: { business: [{ listName: 'UN', matchedName: 'X', queryName: 'X', score: 1 }], founders: [], listsLoaded: true },
    });
    expect(fail.status).toBe('FAIL');
    expect(fail.evidence[0].url).toBeTruthy();
    expect(fail.evidence[0].quote).toBeTruthy();
  });
});

describe('QA screenSanctions resilience (mocked DB)', () => {
  afterEach(() => vi.restoreAllMocks());
  it('never throws on DB error and reports listsLoaded=false', async () => {
    const { prisma } = await import('@/lib/db');
    const { screenSanctions, resetSanctionsCache } = await import('@/lib/collectors/sanctions');
    resetSanctionsCache();
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('connection refused'));
    const r = await screenSanctions(base);
    expect(r).toEqual({ business: [], founders: [], listsLoaded: false });
    resetSanctionsCache();
  });
  it('empty table (count 0) -> listsLoaded false -> S1/S2 UNKNOWN', async () => {
    const { prisma } = await import('@/lib/db');
    const { screenSanctions, resetSanctionsCache } = await import('@/lib/collectors/sanctions');
    resetSanctionsCache();
    vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ n: BigInt(0) }] as never);
    const a = mk({ founders: [{ name: 'Ivan Petrov' }] });
    const r = await screenSanctions(a);
    expect(r.listsLoaded).toBe(false);
    expect(S1(a, { sanctions: r }).status).toBe('UNKNOWN');
    expect(S2(a, { sanctions: r }).status).toBe('UNKNOWN');
    resetSanctionsCache();
  });
});

describe.skipIf(!HAS_DB)('QA acceptance against Neon', () => {
  const P = 'qa_t15_';
  let prisma: typeof import('@/lib/db').prisma;
  let screen: typeof import('@/lib/collectors/sanctions').screenSanctions;
  let reset: typeof import('@/lib/collectors/sanctions').resetSanctionsCache;

  beforeAll(async () => {
    ({ prisma } = await import('@/lib/db'));
    ({ screenSanctions: screen, resetSanctionsCache: reset } = await import('@/lib/collectors/sanctions'));
    await prisma.sanction.deleteMany({ where: { list: 'QATEST' } });
    await prisma.sanction.createMany({
      data: [
        { list: 'QATEST', sourceId: `${P}1`, name: 'GOLDEN CRESCENT TRADING FZE', type: 'entity', country: 'United Arab Emirates' },
        { list: 'QATEST', sourceId: `${P}2`, name: 'IVAN TESTOVICH PETROV', type: 'individual', country: 'Russia' },
        { list: 'QATEST', sourceId: `${P}3`, name: 'NORTHERN LANTERN SHIPPING LLC', type: 'entity', country: 'Iran' },
      ],
    });
  }, 60_000);
  afterAll(async () => {
    if (!prisma) return;
    await prisma.sanction.deleteMany({ where: { list: 'QATEST' } });
    await prisma.$disconnect();
  });

  const run = async (a: NormalisedApplication) => {
    reset();
    const sanctions = await screen(a);
    expect(sanctions.listsLoaded).toBe(true);
    const s1 = S1(a, { sanctions });
    const s2 = S2(a, { sanctions });
    return { sanctions, s1, s2 };
  };
  const mine = (hits: { sourceId?: string }[]) => hits.filter((h) => h.sourceId?.startsWith(P));

  it('exact listed business name -> S1 FAIL H -> REJECT', async () => {
    const a = mk({ legalName: 'GOLDEN CRESCENT TRADING FZE', brand: undefined, hqCountry: 'United Arab Emirates' });
    const { s1, sanctions } = await run(a);
    expect(mine(sanctions.business).length).toBeGreaterThan(0);
    expect(s1.status).toBe('FAIL');
    expect(s1.severity).toBe('H');
    expect(s1.evidence.length).toBeGreaterThan(0);
    expect(decide([okSig('E1'), s1]).decision).toBe('REJECT');
  }, 60_000);

  it('exact name with hqCountry unset -> FAIL', async () => {
    const a = mk({ legalName: 'Golden Crescent Trading FZE', brand: undefined, hqCountry: undefined });
    const { s1 } = await run(a);
    expect(s1.status).toBe('FAIL');
  }, 60_000);

  it('near name (one word changed / misspelt) -> WARN -> REFER', async () => {
    for (const name of ['GOLDEN CRESCENT TRADERS FZE', 'Golden Cresent Trading FZE']) {
      const a = mk({ legalName: name, brand: undefined, hqCountry: 'United Arab Emirates' });
      const { s1, sanctions } = await run(a);
      const best = mine(sanctions.business)[0] as { score: number } | undefined;
      console.log(`near "${name}" -> status=${s1.status} score=${best?.score?.toFixed(3)}`);
      expect(s1.status, `near name "${name}"`).toBe('WARN');
      expect(decide([okSig('E1'), s1]).decision).toBe('REFER');
    }
  }, 60_000);

  it('normal brand Mamaearth -> PASS (S1 and S2)', async () => {
    const a = mk({ founders: [{ name: 'Varun Alagh' }, { name: 'Ghazal Alagh' }] });
    const { s1, s2 } = await run(a);
    expect(s1.status).toBe('PASS');
    expect(s2.status).toBe('PASS');
    expect(s1.evidence.length).toBeGreaterThan(0);
  }, 60_000);

  it('founder exact individual name -> S2 FAIL H -> REJECT', async () => {
    const a = mk({ founders: [{ name: 'IVAN TESTOVICH PETROV' }], hqCountry: 'Russia' });
    const { s1, s2 } = await run(a);
    expect(s1.status).toBe('PASS');
    expect(s2.status).toBe('FAIL');
    expect(s2.severity).toBe('H');
    expect(decide([okSig('E1'), s1, s2]).decision).toBe('REJECT');
  }, 60_000);

  it('founder name reversed order still matches', async () => {
    const a = mk({ founders: [{ name: 'Petrov Ivan Testovich' }], hqCountry: 'Russia' });
    const { s2 } = await run(a);
    expect(['FAIL', 'WARN']).toContain(s2.status);
  }, 60_000);

  it('individual list entries do not hit the business query, entity entries do not hit founders', async () => {
    const { sanctions: b } = await run(mk({ legalName: 'IVAN TESTOVICH PETROV', brand: undefined }));
    expect(mine(b.business)).toHaveLength(0);
    const { sanctions: f } = await run(mk({ founders: [{ name: 'GOLDEN CRESCENT TRADING FZE' }] }));
    expect(mine(f.founders)).toHaveLength(0);
  }, 60_000);

  it('strong match but country disagrees -> WARN not FAIL -> REFER', async () => {
    const a = mk({ legalName: 'NORTHERN LANTERN SHIPPING LLC', brand: undefined, hqCountry: 'India' });
    const { s1, sanctions } = await run(a);
    expect(mine(sanctions.business)[0]).toBeTruthy();
    expect(s1.status).toBe('WARN');
    expect(decide([okSig('E1'), s1]).decision).toBe('REFER');
  }, 60_000);

  it('does not throw when DB errors after lists were cached', async () => {
    reset();
    const spy = vi.spyOn(prisma, '$queryRaw').mockResolvedValueOnce([{ n: BigInt(1) }] as never)
      .mockRejectedValue(new Error('boom'));
    const r = await screen(mk({ founders: [{ name: 'Ivan Petrov' }] }));
    expect(r.listsLoaded).toBe(false);
    spy.mockRestore();
    reset();
  });
});
