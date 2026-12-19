import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import { config } from 'dotenv';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import type { EvidenceBundle, NetworkLink, NormalisedApplication, WebsiteEvidence } from '@/lib/types';

config({ path: '.env.local', quiet: true });

const PFX = 'test_qa14_';

function app(over: Partial<NormalisedApplication> = {}): NormalisedApplication {
  return {
    legalName: 'QA Co', website: 'https://qa-a.example', contactEmail: 'Ops@QAco.IN', contactPhone: '+91-98765-41410',
    declaredCategory: 'retail', founders: [], domain: 'qa-a.example', emailDomain: 'qaco.in', isFreeEmail: false,
    ...over,
  };
}
function site(over: Partial<WebsiteEvidence> = {}, text = ''): WebsiteEvidence {
  return {
    requestedUrl: 'x', blocked: false, reachable: true,
    pages: text ? [{ url: 'https://x', kind: 'home', text }] : [],
    policyPages: {}, contact: { emails: [], phones: [], addresses: [] },
    tracking: { ga: [], gtm: [], metaPixel: [] }, shingles: [], ...over,
  };
}
const link = (t: NetworkLink['sharedType'], d: NetworkLink['otherDecision']): NetworkLink => ({
  applicationId: 'me', otherApplicationId: 'o1', otherName: 'Other', otherDecision: d, sharedType: t, sharedValue: 'v',
});

describe('fingerprintsOf', () => {
  it('normalises phones, lowercases emails, skips free-mail domains, extracts tracking', async () => {
    const { fingerprintsOf } = await import('@/lib/collectors/network');
    const a = fingerprintsOf(app({ contactPhone: '+91-98765-41410', phoneE164: undefined }), { website: site() });
    const b = fingerprintsOf(app({ contactPhone: '9876541410', phoneE164: undefined }), { website: site() });
    const pa = a.find((f) => f.type === 'phone')!.value;
    expect(pa).toBe(b.find((f) => f.type === 'phone')!.value);
    expect(a.find((f) => f.type === 'email')!.value).toBe('ops@qaco.in');
    expect(a.some((f) => f.type === 'email_domain' && f.value === 'qaco.in')).toBe(true);
    const free = fingerprintsOf(app({ contactEmail: 'Bob@Gmail.com' }), {});
    expect(free.some((f) => f.type === 'email_domain')).toBe(false);
    expect(free.some((f) => f.type === 'email' && f.value === 'bob@gmail.com')).toBe(true);
    const tr = fingerprintsOf(app(), {
      website: site({ tracking: { ga: ['g-abc123'], gtm: ['GTM-XY1'], metaPixel: ['12345'] } }),
    });
    expect(tr.filter((f) => ['ga', 'gtm', 'meta_pixel'].includes(f.type)).map((f) => f.type).sort()).toEqual(['ga', 'gtm', 'meta_pixel']);
  });
});

describe('N1/N2/N3 signals', () => {
  it('statuses', async () => {
    const { N1, N2, N3 } = await import('@/lib/signals/network');
    const a = app();
    for (const fn of [N1, N2, N3]) {
      const none = fn(a, { links: [] });
      expect(none.status).toBe('PASS');
      expect(none.evidence.length).toBeGreaterThan(0);
      expect(none.group).toBe('N');
      expect(fn(a, {}).status).toBe('UNKNOWN');
    }
    for (const d of ['APPROVE', 'REFER', null] as const) {
      const s = N1(a, { links: [link('phone', d)] });
      expect(s.status).toBe('WARN');
      expect(s.severity).toBe('M');
      expect(s.evidence.length).toBeGreaterThan(0);
    }
    const f1 = N1(a, { links: [link('phone', 'REJECT')] });
    expect([f1.status, f1.severity]).toEqual(['FAIL', 'H']);
    const f2 = N2(a, { links: [link('ga', 'REJECT')] });
    expect([f2.status, f2.severity]).toEqual(['FAIL', 'H']);
    const f3 = N3(a, { links: [{ ...link('text', 'REJECT'), similarity: 0.9 }] });
    expect([f3.status, f3.severity]).toEqual(['FAIL', 'H']);
    // type routing
    expect(N1(a, { links: [link('ga', 'REJECT')] }).status).toBe('PASS');
    expect(N2(a, { links: [link('phone', 'REJECT')] }).status).toBe('PASS');
  });
  it('single N1 FAIL(H) -> REJECT via decide()', async () => {
    const { N1 } = await import('@/lib/signals/network');
    const { decide } = await import('@/lib/rules');
    const r = decide([N1(app(), { links: [link('phone', 'REJECT')] })]);
    expect(r.decision).toBe('REJECT');
  });
});

describe('LinkGraph render', () => {
  it('renders labels / empty state', async () => {
    const { LinkGraph } = await import('@/components/network/LinkGraph');
    const html = renderToString(createElement(LinkGraph, { centerLabel: 'Me', links: [link('phone', 'REJECT')] }));
    expect(html).toContain('phone');
    expect(html).toContain('Other');
    expect(renderToString(createElement(LinkGraph, { centerLabel: 'Me', links: [] }))).toContain('No linked');
  });
});

describe('links route', () => {
  it('unknown id -> 404 (or 503 if DB unreachable)', async () => {
    const { GET } = await import('@/app/api/cases/[id]/links/route');
    const res = await GET(new Request('http://x/api/cases/nope/links'), { params: Promise.resolve({ id: PFX + 'nope' }) });
    expect(res.status).toBe(404);
  });
});

// ---------- Real Neon ----------
const words = (seed: number, n: number) => {
  let s = seed;
  const out: string[] = [];
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; out.push('w' + (s % 5000).toString(36) + 'x' + i); }
  return out.join(' ');
};

describe.skipIf(!process.env.DATABASE_URL)('Neon acceptance', () => {
  let prisma: typeof import('@/lib/db').prisma;
  const ids = { A: PFX + 'A', B: PFX + 'B', C: PFX + 'C', D: PFX + 'D' };
  const mk = (id: string, domain: string, decision: string | null) =>
    prisma.application.create({
      data: { id, legalName: id, website: 'https://' + domain, domain, contactEmail: `x@${domain}`, declaredCategory: 'retail', founders: [], decision },
    });
  const cleanup = () => prisma.application.deleteMany({ where: { id: { startsWith: PFX } } });

  beforeAll(async () => {
    ({ prisma } = await import('@/lib/db'));
    await cleanup();
    await mk(ids.A, 'qa14-a.example', 'REJECT');
    await mk(ids.B, 'qa14-b.example', null);
    await mk(ids.C, 'qa14-c.example', 'APPROVE');
    await mk(ids.D, 'qa14-d.example', null);
  }, 60000);
  afterAll(async () => { await cleanup(); await prisma?.$disconnect(); }, 60000);

  it('phone + GA shared -> linked, N1/N2 FAIL(H)', async () => {
    const { storeFingerprints, findLinks } = await import('@/lib/collectors/network');
    const { N1, N2, N3 } = await import('@/lib/signals/network');
    const evA: EvidenceBundle = { website: site({ tracking: { ga: ['G-QA14SHARED'], gtm: [], metaPixel: [] } }) };
    await storeFingerprints(ids.A, app({ domain: 'qa14-a.example', contactEmail: 'a@qa14-a.example', contactPhone: '+91-98765-41410' }), evA);
    const bApp = app({ domain: 'qa14-b.example', contactEmail: 'b@qa14-b.example', contactPhone: '9876541410' });
    const evB: EvidenceBundle = { website: site({ tracking: { ga: ['g-qa14shared'], gtm: [], metaPixel: [] } }) };
    const links = await findLinks(bApp, evB, ids.B);
    expect(links).not.toBeNull();
    const types = links!.map((l) => l.sharedType);
    expect(types).toContain('phone');
    expect(types).toContain('ga');
    for (const l of links!) { expect(l.otherApplicationId).toBe(ids.A); expect(l.otherDecision).toBe('REJECT'); }
    const ev = { ...evB, links: links! };
    const n1 = N1(bApp, ev), n2 = N2(bApp, ev), n3 = N3(bApp, ev);
    expect([n1.status, n1.severity]).toEqual(['FAIL', 'H']);
    expect([n2.status, n2.severity]).toEqual(['FAIL', 'H']);
    expect(n3.status).toBe('PASS');
    // not linked to itself / to unrelated C
    expect(links!.some((l) => l.otherApplicationId === ids.B || l.otherApplicationId === ids.C)).toBe(false);
  }, 60000);

  it('N3: near-identical text on different domains links; different text does not', async () => {
    const { storeFingerprints, findLinks } = await import('@/lib/collectors/network');
    const text = words(7, 400);
    const evC: EvidenceBundle = { website: site({}, text) };
    await storeFingerprints(ids.C, app({ domain: 'qa14-c.example', contactEmail: 'c@qa14-c.example', contactPhone: '+91 80000 00099' }), evC);
    const dApp = app({ domain: 'qa14-d.example', contactEmail: 'd@qa14-d.example', contactPhone: '+91 70000 00077' });
    const same = await findLinks(dApp, { website: site({}, text) }, ids.D);
    const t = same!.filter((l) => l.sharedType === 'text');
    expect(t.length).toBe(1);
    expect(t[0].otherApplicationId).toBe(ids.C);
    expect(t[0].similarity!).toBeGreaterThan(0.8);
    expect(t[0].otherDecision).toBe('APPROVE');
    const diff = await findLinks(dApp, { website: site({}, words(99991, 400)) }, ids.D);
    expect(diff!.filter((l) => l.sharedType === 'text')).toHaveLength(0);
  }, 60000);

  it('same-domain text is not N3-linked', async () => {
    const { findLinks } = await import('@/lib/collectors/network');
    const text = words(7, 400);
    const sameDomain = app({ domain: 'qa14-c.example', contactEmail: 'z@zz.example', contactPhone: '+91 60000 00055' });
    const l = await findLinks(sameDomain, { website: site({}, text) }, ids.D);
    expect(l!.filter((x) => x.sharedType === 'text')).toHaveLength(0);
  }, 60000);
});

describe('DB down', () => {
  it('findLinks returns null, storeFingerprints does not throw', async () => {
    vi.resetModules();
    vi.doMock('@/lib/db', () => {
      const boom = () => Promise.reject(new Error('db down'));
      return { prisma: { fingerprint: { findMany: boom, createMany: boom }, application: { update: boom }, $queryRaw: boom } };
    });
    const m = await import('@/lib/collectors/network');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ev: EvidenceBundle = { website: site({}, words(3, 50)) };
    await expect(m.findLinks(app(), ev, 'x')).resolves.toBeNull();
    await expect(m.storeFingerprints('x', app(), ev)).resolves.toBeUndefined();
    err.mockRestore();
    vi.doUnmock('@/lib/db');
  });
});
