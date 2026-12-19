import { describe, expect, it } from 'vitest';
import type { EvidenceBundle, NormalisedApplication, WebsiteClassification, WebsiteEvidence } from '@/lib/types';
import { B1, B2, B3, B4, B5 } from '@/lib/signals/business';
import { R1, R2, R3 } from '@/lib/signals/reputation';

const app: NormalisedApplication = {
  legalName: 'Acme Gadgets Pvt Ltd', brand: 'Acme', website: 'https://acme.in', contactEmail: 'a@acme.in',
  declaredCategory: 'electronics', founders: [], domain: 'acme.in', emailDomain: 'acme.in', isFreeEmail: false,
};
const cls = (o: Partial<WebsiteClassification> = {}): WebsiteClassification => ({
  actualCategory: 'electronics', matchesDeclared: 'yes', prohibitedItems: [],
  policiesPresent: { refund: true, terms: true, privacy: true, contact: true },
  isPlaceholder: false, riskTier: 'low', quotes: ['Buy phones online'], ...o,
});
const web = (o: Partial<WebsiteEvidence> = {}): WebsiteEvidence => ({
  requestedUrl: 'https://acme.in', finalUrl: 'https://acme.in/', blocked: false, reachable: true, pages: [],
  policyPages: {}, contact: { emails: [], phones: [], addresses: [] },
  tracking: { ga: [], gtm: [], metaPixel: [] }, shingles: [], ...o,
});
const ev = (o: Partial<EvidenceBundle> = {}): EvidenceBundle => ({ website: web(), websiteClass: cls(), ...o });

describe('B1', () => {
  it('yes PASS', () => expect(B1(app, ev()).status).toBe('PASS'));
  it('partial WARN', () => expect(B1(app, ev({ websiteClass: cls({ matchesDeclared: 'partial' }) })).status).toBe('WARN'));
  it('no FAIL H', () => {
    const s = B1(app, ev({ websiteClass: cls({ matchesDeclared: 'no' }) }));
    expect([s.status, s.severity]).toEqual(['FAIL', 'H']);
    expect(s.evidence.some((e) => e.source === 'gemini:classifyWebsite')).toBe(true);
  });
  it('null class UNKNOWN', () => expect(B1(app, ev({ websiteClass: null })).status).toBe('UNKNOWN'));
  it('blocked UNKNOWN', () => expect(B1(app, ev({ website: web({ blocked: true, reachable: false }) })).status).toBe('UNKNOWN'));
});

describe('B2', () => {
  it('prohibited FAIL H', () => {
    const s = B2(app, ev({ websiteClass: cls({ prohibitedItems: ['casino'] }) }));
    expect([s.status, s.severity]).toEqual(['FAIL', 'H']);
  });
  it('clean PASS', () => expect(B2(app, ev()).status).toBe('PASS'));
  it('null UNKNOWN', () => expect(B2(app, ev({ websiteClass: undefined })).status).toBe('UNKNOWN'));
});

describe('B3', () => {
  it('all via classifier PASS', () => expect(B3(app, ev()).status).toBe('PASS'));
  it('policyPages fills gaps', () => {
    const s = B3(app, ev({
      websiteClass: cls({ policiesPresent: { refund: false, terms: true, privacy: true, contact: true } }),
      website: web({ policyPages: { refund: 'https://acme.in/refund' } }),
    }));
    expect(s.status).toBe('PASS');
    expect(s.evidence[0].url).toBe('https://acme.in/refund');
  });
  it('missing WARN lists which', () => {
    const s = B3(app, ev({ websiteClass: cls({ policiesPresent: { refund: false, terms: true, privacy: false, contact: true } }) }));
    expect(s.status).toBe('WARN');
    expect(s.reason).toContain('refund');
    expect(s.reason).toContain('privacy');
  });
  it('nothing UNKNOWN', () => expect(B3(app, {}).status).toBe('UNKNOWN'));
});

describe('B4', () => {
  it('PASS', () => expect(B4(app, ev({ website: web({ contact: { emails: ['a@acme.in'], phones: [], addresses: ['1 Main St'] } }) })).status).toBe('PASS'));
  it('missing address WARN', () => expect(B4(app, ev({ website: web({ contact: { emails: ['a@acme.in'], phones: [], addresses: [] } }) })).status).toBe('WARN'));
  it('missing email+phone WARN', () => expect(B4(app, ev({ website: web({ contact: { emails: [], phones: [], addresses: ['x'] } }) })).status).toBe('WARN'));
  it('blocked UNKNOWN', () => expect(B4(app, ev({ website: web({ blocked: true }) })).status).toBe('UNKNOWN'));
  it('no website UNKNOWN', () => expect(B4(app, {}).status).toBe('UNKNOWN'));
});

describe('B5', () => {
  it('placeholder FAIL M', () => {
    const s = B5(app, ev({ websiteClass: cls({ isPlaceholder: true }) }));
    expect([s.status, s.severity]).toEqual(['FAIL', 'M']);
  });
  it('real PASS', () => expect(B5(app, ev()).status).toBe('PASS'));
  it('null UNKNOWN', () => expect(B5(app, ev({ websiteClass: null })).status).toBe('UNKNOWN'));
});

const item = (title: string, url: string, extra = {}) => ({ query: 'Acme scam', title, url, source: 'crustdata' as const, ...extra });

describe('R1', () => {
  const news = [item('Acme fraud exposed', 'https://n.com/1')];
  const c = (severity: 'minor' | 'severe' | 'none', about = true) => [{ url: 'https://n.com/1', aboutThisBusiness: about, adverse: severity !== 'none', severity, quote: 'quote' }];
  it('severe FAIL H', () => {
    const s = R1(app, ev({ news, newsClass: c('severe') }));
    expect([s.status, s.severity]).toEqual(['FAIL', 'H']);
  });
  it('minor WARN', () => expect(R1(app, ev({ news, newsClass: c('minor') })).status).toBe('WARN'));
  it('not about this business PASS', () => expect(R1(app, ev({ news, newsClass: c('severe', false) })).status).toBe('PASS'));
  it('empty news PASS with query evidence', () => {
    const s = R1(app, ev({ news: [], newsClass: [] }));
    expect(s.status).toBe('PASS');
    expect(s.evidence[0].source).toBe('crustdata:/web/search/live');
  });
  it('undefined UNKNOWN', () => expect(R1(app, ev()).status).toBe('UNKNOWN'));
});

describe('R2', () => {
  it('low rating WARN', () => expect(R2(app, ev({ company: { headcountHistory: [], trafficHistory: [], founders: [], reviewRating: 1.9, reviewCount: 40, domain: 'acme.in' } })).status).toBe('WARN'));
  it('good rating PASS', () => expect(R2(app, ev({ company: { headcountHistory: [], trafficHistory: [], founders: [], reviewRating: 4.2, reviewCount: 40, domain: 'acme.in' } })).status).toBe('PASS'));
  it('few reviews UNKNOWN', () => expect(R2(app, ev({ company: { headcountHistory: [], trafficHistory: [], founders: [], reviewRating: 1, reviewCount: 2, domain: 'acme.in' } })).status).toBe('UNKNOWN'));
  it('non-delivery complaint WARN', () => expect(R2(app, ev({ complaints: [item('Acme order never received', 'https://r.com/1', { isReddit: true })] })).status).toBe('WARN'));
  it('no data UNKNOWN', () => expect(R2(app, ev()).status).toBe('UNKNOWN'));
});

describe('R3', () => {
  it('two scam complaints WARN', () => {
    const s = R3(app, ev({ complaints: [item('Acme is a scam', 'https://r.com/1'), item('Cheated by Acme', 'https://r.com/2')] }));
    expect(s.status).toBe('WARN');
    expect(s.evidence).toHaveLength(2);
  });
  it('duplicates count once', () => {
    expect(R3(app, ev({ complaints: [item('Acme scam', 'https://r.com/1'), item('Acme scam', 'https://r.com/1')] })).status).toBe('PASS');
  });
  it('other brand not counted', () => {
    expect(R3(app, ev({ complaints: [item('Zed is a scam', 'https://r.com/1'), item('Zed fraud', 'https://r.com/2')] })).status).toBe('PASS');
  });
  it('empty PASS', () => expect(R3(app, ev({ complaints: [] })).status).toBe('PASS'));
  it('undefined UNKNOWN', () => expect(R3(app, ev()).status).toBe('UNKNOWN'));
});
