import { describe, it, expect } from 'vitest';
import { normaliseDomain, rootDomain, normalisePhone, companyNameKey, normaliseApplication, slugify } from '@/lib/normalize';

describe('normalize', () => {
  it('domains', () => {
    expect(normaliseDomain('https://www.Mamaearth.in/x?y')).toBe('mamaearth.in');
    expect(normaliseDomain('wakefit.co')).toBe('wakefit.co');
    expect(rootDomain('in.sugarcosmetics.com')).toBe('sugarcosmetics.com');
    expect(rootDomain('shop.example.co.in')).toBe('example.co.in');
  });
  it('phones', () => {
    expect(normalisePhone('+91-90000-00001')).toBe('+919000000001');
    expect(normalisePhone('9000000001')).toBe('+919000000001');
  });
  it('names', () => {
    expect(companyNameKey('Honasa Consumer Limited')).toBe('honasa consumer');
    expect(slugify('The Whole Truth')).toBe('thewholetruth');
  });
  it('application', () => {
    const n = normaliseApplication({ legalName: 'X Pvt Ltd', website: 'https://www.x.com', contactEmail: 'A@Gmail.com', declaredCategory: 'c', founders: [{ name: ' A  B ' }] });
    expect(n.domain).toBe('x.com');
    expect(n.isFreeEmail).toBe(true);
    expect(n.founders[0].name).toBe('A B');
  });
});
