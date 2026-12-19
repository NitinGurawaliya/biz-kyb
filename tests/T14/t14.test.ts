import { describe, it, expect, afterAll } from 'vitest';
import { config } from 'dotenv';
if (!process.env.DATABASE_URL) config({ path: '.env.local' });
import { fingerprintsOf } from '@/lib/collectors/network';
import { N1, N2, N3 } from '@/lib/signals/network';
import type { EvidenceBundle, NetworkLink, NormalisedApplication, WebsiteEvidence } from '@/lib/types';

function app(over: Partial<NormalisedApplication> = {}): NormalisedApplication {
  return {
    legalName: 'X', website: 'https://www.x.example', contactEmail: 'Boss@X.example', declaredCategory: 'Stationery',
    founders: [{ name: '  Asha   Rao ' }], domain: 'x.example', emailDomain: 'x.example', isFreeEmail: false,
    phoneE164: '+919000000010', address: '12 MG Road,  Pune', ...over,
  };
}
const site = {
  contact: { emails: ['help@x.example'], phones: ['090000 00011'], addresses: ['5 Park St.'] },
  tracking: { ga: ['g-abc123'], gtm: ['GTM-XYZ'], metaPixel: ['12345'] },
  pages: [], shingles: [],
} as unknown as WebsiteEvidence;

describe('fingerprintsOf', () => {
  const fps = fingerprintsOf(app(), { website: site });
  const has = (type: string, value: string) => fps.some((f) => f.type === type && f.value === value);
  it('extracts normalised values', () => {
    expect(has('phone', '+919000000010')).toBe(true);
    expect(has('phone', '+919000000011')).toBe(true);
    expect(has('email', 'boss@x.example')).toBe(true);
    expect(has('email_domain', 'x.example')).toBe(true);
    expect(has('founder', 'asha rao')).toBe(true);
    expect(has('address', '12 mg road pune')).toBe(true);
    expect(has('domain', 'x.example')).toBe(true);
    expect(has('ga', 'G-ABC123')).toBe(true);
    expect(has('gtm', 'GTM-XYZ')).toBe(true);
    expect(has('meta_pixel', '12345')).toBe(true);
  });
  it('skips free-mail domains and empties', () => {
    const f = fingerprintsOf(app({ contactEmail: 'a@gmail.com', founders: [{ name: '' }], address: '' }), {});
    expect(f.some((x) => x.type === 'email_domain')).toBe(false);
    expect(f.some((x) => x.type === 'founder' || x.type === 'address')).toBe(false);
  });
});

const link = (over: Partial<NetworkLink>): NetworkLink => ({
  applicationId: 'me', otherApplicationId: 'case_x', otherName: 'Bewakoof Brands', otherDecision: 'APPROVE',
  sharedType: 'phone', sharedValue: '+919000000010', ...over,
});

describe('network signals', () => {
  const a = app();
  it('no links -> PASS with evidence', () => {
    const s = N1(a, { links: [] });
    expect(s.status).toBe('PASS');
    expect(s.evidence[0].source).toBe('trustgate:network');
  });
  it('shared with non-rejected -> WARN M', () => {
    const s = N1(a, { links: [link({})] });
    expect([s.status, s.severity]).toEqual(['WARN', 'M']);
    expect(s.evidence[0].url).toBe('/cases/case_x');
    expect(s.evidence[0].quote).toContain('Shares phone +919000000010 with application case_x (Bewakoof Brands, APPROVE)');
  });
  it('shared with REJECT -> FAIL H', () => {
    const s = N2(a, { links: [link({ sharedType: 'ga', sharedValue: 'G-ABC', otherDecision: 'REJECT' })] });
    expect([s.status, s.severity]).toEqual(['FAIL', 'H']);
  });
  it('signals only consider their own types', () => {
    expect(N2(a, { links: [link({})] }).status).toBe('PASS');
    expect(N3(a, { links: [link({ sharedType: 'text', sharedValue: '90%', similarity: 0.9 })] }).status).toBe('WARN');
  });
  it('undefined links -> UNKNOWN', () => {
    const ev: EvidenceBundle = {};
    for (const f of [N1, N2, N3]) expect(f(a, ev).status).toBe('UNKNOWN');
  });
});

const P = 'test_t14_';
const dbIt = process.env.DATABASE_URL ? it : it.skip;

describe('real DB linking', () => {
  afterAll(async () => {
    if (!process.env.DATABASE_URL) return;
    const { prisma } = await import('@/lib/db');
    await prisma.application.deleteMany({ where: { id: { startsWith: P } } });
  });

  dbIt('links two applications sharing phone and GA id; REJECT -> N1/N2 FAIL(H)', async () => {
    const { prisma } = await import('@/lib/db');
    const { storeFingerprints, findLinks } = await import('@/lib/collectors/network');
    const mk = (id: string, decision: string | null) =>
      prisma.application.create({
        data: { id, legalName: id, website: 'https://' + id + '.example', domain: id + '.example', contactEmail: `o@${id}.example`,
          declaredCategory: 'x', founders: [], decision },
      });
    await prisma.application.deleteMany({ where: { id: { startsWith: P } } });
    await mk(P + 'a', 'REJECT');
    await mk(P + 'b', null);
    const tracking = { ga: ['G-T14SHARED1'], gtm: [], metaPixel: [] };
    const evOf = { website: { contact: { emails: [], phones: [], addresses: [] }, tracking, pages: [], shingles: [] } as unknown as WebsiteEvidence };
    const aApp = app({ domain: P + 'a.example', contactEmail: `o@${P}a.example`, phoneE164: '+919876500014', founders: [], address: undefined });
    const bApp = app({ domain: P + 'b.example', contactEmail: `o@${P}b.example`, phoneE164: '+919876500014', founders: [], address: undefined });
    await storeFingerprints(P + 'a', aApp, evOf);
    const links = await findLinks(bApp, evOf, P + 'b');
    expect(links).not.toBeNull();
    const types = (links ?? []).map((l) => l.sharedType).sort();
    expect(types).toEqual(['ga', 'phone']);
    expect((links ?? []).every((l) => l.otherDecision === 'REJECT' && l.otherApplicationId === P + 'a')).toBe(true);
    const ev = { links: links ?? [] };
    expect(N1(bApp, ev).status).toBe('FAIL');
    expect(N1(bApp, ev).severity).toBe('H');
    expect(N2(bApp, ev).status).toBe('FAIL');
  }, 60_000);
});
