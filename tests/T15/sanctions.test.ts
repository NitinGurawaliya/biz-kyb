import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseSdnCsv, parseUnXml, loadSanctions, parseCsv } from '../../scripts/load-sanctions';
import { S1, S2, SANCTIONS_SIGNALS } from '@/lib/signals/sanctions';
import type { NormalisedApplication, SanctionHit } from '@/lib/types';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');

const app: NormalisedApplication = {
  legalName: 'Mamaearth Pvt Ltd', brand: 'Mamaearth', website: 'https://mamaearth.in',
  contactEmail: 'a@mamaearth.in', declaredCategory: 'beauty', hqCountry: 'India',
  founders: [{ name: 'Varun Alagh' }], domain: 'mamaearth.in', emailDomain: 'mamaearth.in', isFreeEmail: false,
};
const hit = (score: number, country?: string): SanctionHit => ({
  listName: 'OFAC_SDN', matchedName: 'X TRADING LLC', queryName: 'X Trading', score, country,
});

describe('parsers', () => {
  it('csv handles quoted commas', () => {
    expect(parseCsv('1,"A, B",x\n2,"C ""q""",y')).toEqual([['1', 'A, B', 'x'], ['2', 'C "q"', 'y']]);
  });
  it('parses SDN with aliases and empty markers', () => {
    const rows = parseSdnCsv(fx('sdn.csv'));
    const names = rows.map((r) => r.name);
    expect(names).toContain('BANCO NACIONAL DE CUBA, S.A.');
    expect(names).toContain('AERO-CARIBBEAN');
    expect(names).toContain('JOHNNY DOE');
    const bank = rows.find((r) => r.sourceId === '306')!;
    expect(bank.type).toBe('entity');
    expect(bank.program).toBe('CUBA');
    expect(rows.find((r) => r.name === 'JOHNNY DOE')!.country).toBe('Iran');
    expect(rows.find((r) => r.name === 'SYNTHETIC VESSEL ONE')!.type).toBe('vessel');
  });
  it('parses UN XML', () => {
    const rows = parseUnXml(fx('un.xml'));
    expect(rows.map((r) => r.name).sort()).toEqual(['S. P. One', 'SAMPLE PERSON ONE', 'SAMPLE TRADING COMPANY', 'STC Ltd'].sort());
    const ent = rows.find((r) => r.name === 'STC Ltd')!;
    expect(ent).toMatchObject({ type: 'entity', country: 'Afghanistan', sourceId: '110001', list: 'UN' });
    expect(rows.find((r) => r.name === 'SAMPLE PERSON ONE')).toMatchObject({ type: 'individual', country: 'Yemen' });
  });
  it('loader uses mocked prisma, batches and logs missing files', async () => {
    const db = { sanction: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) } };
    const log = vi.fn();
    const tmp = fs.mkdtempSync(path.join(__dirname, 'tmp-'));
    try {
      fs.copyFileSync(path.join(__dirname, 'fixtures', 'sdn.csv'), path.join(tmp, 'sdn.csv'));
      const counts = await loadSanctions(db, tmp, log);
      expect(counts.OFAC_SDN).toBeGreaterThan(0);
      expect(counts.UN).toBe(0);
      expect(db.sanction.deleteMany).toHaveBeenCalledWith({ where: { list: 'OFAC_SDN' } });
      expect(db.sanction.createMany).toHaveBeenCalledTimes(1);
      expect(log.mock.calls.flat().join('\n')).toContain('missing:');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('signals', () => {
  const ev = (business: SanctionHit[], founders: SanctionHit[] = [], listsLoaded = true) => ({
    sanctions: { business, founders, listsLoaded },
  });
  it('exact match -> FAIL H', () => {
    const s = S1(app, ev([hit(1)]));
    expect(s.status).toBe('FAIL');
    expect(s.severity).toBe('H');
    expect(s.evidence[0].quote).toContain('OFAC SDN, score 1.00');
    expect(s.evidence[0].url).toContain('ofac');
  });
  it('near match -> WARN', () => expect(S1(app, ev([hit(0.8)])).status).toBe('WARN'));
  it('strong but country differs -> WARN', () => expect(S1(app, ev([hit(0.95, 'Iran')])).status).toBe('WARN'));
  it('strong and country agrees or empty -> FAIL', () => {
    expect(S1(app, ev([hit(0.95, 'India')])).status).toBe('FAIL');
    expect(S1(app, ev([hit(0.95)])).status).toBe('FAIL');
  });
  it('no hits -> PASS with evidence', () => {
    const s = S1(app, ev([]));
    expect(s.status).toBe('PASS');
    expect(s.evidence[0].quote).toMatch(/No match above 0\.7 in OFAC SDN \/ UN lists \(\d+ names checked\)/);
  });
  it('founders use S2', () => {
    expect(S2(app, ev([], [hit(1)])).status).toBe('FAIL');
    expect(S2(app, ev([hit(1)], [])).status).toBe('PASS');
  });
  it('lists not loaded or missing -> UNKNOWN', () => {
    expect(S1(app, ev([], [], false)).status).toBe('UNKNOWN');
    expect(S2(app, {}).status).toBe('UNKNOWN');
  });
  it('exports', () => expect(SANCTIONS_SIGNALS.map((x) => x.id)).toEqual(['S1', 'S2']));
});

describe('integration (Neon)', async () => {
  const dotenv = await import('dotenv');
  if (!process.env.DATABASE_URL) dotenv.config({ path: '.env.local' });
  const has = Boolean(process.env.DATABASE_URL);
  const run = has ? it : it.skip;
  afterAll(async () => {
    if (!has) return;
    const { prisma } = await import('@/lib/db');
    await prisma.sanction.deleteMany({ where: { list: 'TEST' } });
    await prisma.$disconnect();
  });
  run('screens against pg_trgm', async () => {
    const { prisma } = await import('@/lib/db');
    const { screenSanctions, resetSanctionsCache } = await import('@/lib/collectors/sanctions');
    await prisma.sanction.deleteMany({ where: { list: 'TEST' } });
    await prisma.sanction.createMany({
      data: [
        { list: 'TEST', sourceId: 'test_t15_1', name: 'Zarkonia Maritime Trading Company', type: 'entity' },
        { list: 'TEST', sourceId: 'test_t15_2', name: 'Qorvanex Holdings International', type: 'entity' },
        { list: 'TEST', sourceId: 'test_t15_3', name: 'Tavrenko Bashirov Quelmann', type: 'individual' },
      ],
    });
    resetSanctionsCache();
    const mk = (legalName: string, founders: string[] = []): NormalisedApplication => ({
      ...app, legalName, brand: undefined, founders: founders.map((name) => ({ name })),
    });
    const exact = await screenSanctions(mk('Zarkonia Maritime Trading Company'));
    expect(exact.listsLoaded).toBe(true);
    expect(exact.business[0].score).toBeGreaterThanOrEqual(0.9);
    const near = await screenSanctions(mk('Zarkonia Maritime Trading Co'));
    const nb = near.business.find((h) => h.sourceId === 'test_t15_1');
    expect(nb).toBeTruthy();
    const none = await screenSanctions(mk('Mamaearth'));
    expect(none.business.filter((h) => h.sourceId?.startsWith('test_t15_'))).toHaveLength(0);
    const f = await screenSanctions(mk('Mamaearth', ['Tavrenko Bashirov Quelmann']));
    expect(f.founders[0].score).toBeGreaterThanOrEqual(0.9);
    // individuals never match the business query
    const bi = await screenSanctions(mk('Tavrenko Bashirov Quelmann'));
    expect(bi.business.find((h) => h.sourceId === 'test_t15_3')).toBeUndefined();
  }, 60_000);
});
