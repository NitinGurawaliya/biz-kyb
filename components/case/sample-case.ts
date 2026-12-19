import type { CaseFile, Signal } from '@/lib/types';

const S = (s: Signal): Signal => s;

const approveSignals: Signal[] = [
  S({ id: 'E1', group: 'E', status: 'PASS', severity: 'M', label: 'Company found', observed: 'Honasa Consumer Limited (mamaearth.in)', expected: 'Domain or name resolves', reason: 'Company resolved in Crustdata by domain and name.', evidence: [{ source: 'crustdata:/company/identify', url: 'https://www.crustdata.com/company/honasa-consumer' }] }),
  S({ id: 'E2', group: 'E', status: 'PASS', severity: 'H', label: 'Name and domain agree', observed: 'same company id', expected: 'Name and domain resolve to the same company', reason: 'Legal name and brand domain point to one company record.', evidence: [{ source: 'crustdata:/company/identify', quote: 'Honasa Consumer Limited, domain mamaearth.in' }] }),
  S({ id: 'E3', group: 'E', status: 'PASS', severity: 'H', label: 'Email matches business', observed: 'mamaearth.in', expected: 'mamaearth.in', reason: 'Contact email uses the business domain.', evidence: [{ source: 'intake', quote: 'test-onboarding@mamaearth.in' }] }),
  S({ id: 'A1', group: 'A', status: 'PASS', severity: 'H', label: 'Website live', observed: 'HTTP 200, valid SSL', expected: 'HTTP 200, valid SSL, no off-site redirect', reason: 'Site responds normally with a valid certificate.', evidence: [{ source: 'firecrawl:/scrape', url: 'https://mamaearth.in' }] }),
  S({ id: 'A2', group: 'A', status: 'PASS', severity: 'M', label: 'Domain age', observed: '3,400 days', expected: '> 180 days', reason: 'Domain registered in 2017.', evidence: [{ source: 'rdap', quote: 'Registration: 2017-03-14' }] }),
  S({ id: 'A3', group: 'A', status: 'PASS', severity: 'M', label: 'Real headcount', observed: 1020, expected: '> 0, no collapse', reason: 'Headcount stable over six months.', evidence: [{ source: 'crustdata:/company/enrich', url: 'https://www.crustdata.com/company/honasa-consumer' }] }),
  S({ id: 'A4', group: 'A', status: 'PASS', severity: 'L', label: 'Real web traffic', observed: '6.1M visits / month', expected: 'Above floor', reason: 'Strong organic traffic.', evidence: [{ source: 'crustdata:/company/enrich', url: 'https://www.crustdata.com/company/honasa-consumer' }] }),
  S({ id: 'A5', group: 'A', status: 'PASS', severity: 'L', label: 'Recent activity', observed: '2026-11-28', expected: 'Activity in last 6 months', reason: 'Recent press and job postings found.', evidence: [{ source: 'crustdata:/web/search', url: 'https://economictimes.indiatimes.com/honasa-consumer' }] }),
  S({ id: 'C1', group: 'C', status: 'PASS', severity: 'M', label: 'Employees', observed: '900 claimed vs 1020 observed', expected: 'ratio <= 3', reason: 'Claimed headcount is consistent with data.', evidence: [{ source: 'crustdata:/company/enrich', url: 'https://www.crustdata.com/company/honasa-consumer' }] }),
  S({ id: 'C2', group: 'C', status: 'PASS', severity: 'M', label: 'Founding year', observed: '2016 vs 2016', expected: 'Within 2 years', reason: 'Founding year matches.', evidence: [{ source: 'crustdata:/company/enrich', quote: 'Founded 2016' }] }),
  S({ id: 'C4', group: 'C', status: 'UNKNOWN', severity: 'M', label: 'Volume plausibility', reason: 'No monthly volume was declared.', evidence: [] }),
  S({ id: 'C5', group: 'C', status: 'PASS', severity: 'M', label: 'Founders real', observed: 'Varun Alagh, Ghazal Alagh', expected: 'Found, currently at company', reason: 'Both founders found at Honasa.', evidence: [{ source: 'crustdata:/person/search', url: 'https://www.linkedin.com/in/ghazal-alagh' }] }),
  S({ id: 'B1', group: 'B', status: 'PASS', severity: 'H', label: 'Sells what it declared', observed: 'Beauty & personal care', expected: 'Beauty & personal care', reason: 'Website sells skincare, haircare and baby care.', evidence: [{ source: 'website', quote: 'Natural skincare, haircare and baby care products' }] }),
  S({ id: 'B2', group: 'B', status: 'PASS', severity: 'H', label: 'No prohibited items', observed: 'none', expected: 'none', reason: 'No prohibited goods detected.', evidence: [{ source: 'gemini:classifyWebsite', url: 'https://mamaearth.in' }] }),
  S({ id: 'B3', group: 'B', status: 'WARN', severity: 'L', label: 'Required policies', observed: 'refund, privacy, contact', expected: 'refund, terms, privacy, contact', reason: 'Terms page was not found at a standard path.', evidence: [{ source: 'firecrawl:/map', url: 'https://mamaearth.in/policies' }] }),
  S({ id: 'R1', group: 'R', status: 'PASS', severity: 'H', label: 'Adverse media', observed: '0 confirmed', expected: 'none', reason: 'No confirmed adverse article about this business.', evidence: [{ source: 'crustdata:/web/search', url: 'https://www.google.com/search?q=mamaearth+fraud' }] }),
  S({ id: 'R2', group: 'R', status: 'PASS', severity: 'M', label: 'Review sentiment', observed: '4.2 / 5', expected: 'Not overwhelmingly negative', reason: 'Average rating is healthy.', evidence: [{ source: 'crustdata:/company/enrich', quote: 'Rating 4.2 from 18,400 reviews' }] }),
  S({ id: 'S1', group: 'S', status: 'PASS', severity: 'H', label: 'Business on sanctions list', observed: 'best score 0.21', expected: '< 0.7', reason: 'No match on OFAC SDN or UN lists.', evidence: [{ source: 'sanctions-db', quote: 'OFAC SDN + UN lists loaded; no candidate above 0.7' }] }),
  S({ id: 'S2', group: 'S', status: 'PASS', severity: 'H', label: 'Founder on sanctions list', observed: 'best score 0.18', expected: '< 0.7', reason: 'No founder matches.', evidence: [{ source: 'sanctions-db', quote: 'Checked: Varun Alagh, Ghazal Alagh' }] }),
  S({ id: 'N1', group: 'N', status: 'PASS', severity: 'M', label: 'Shared contact details', observed: 'unique', expected: 'unique', reason: 'No other application shares these identifiers.', evidence: [{ source: 'trustgate-db', quote: 'phone, email, founders, address: 0 matches' }] }),
];

const approveInvestigation: CaseFile['investigation'] = [
  { index: 1, tool: 'firecrawl_scrape', input: { url: 'https://mamaearth.in/policies' }, flag: 'B3', found: 'Terms and conditions are published under /policies/terms-of-service.', evidence: [{ source: 'firecrawl:/scrape', url: 'https://mamaearth.in/policies/terms-of-service' }], ms: 2100 },
  { index: 2, tool: 'none', input: {}, found: 'No further flags worth pursuing.', evidence: [], ms: 12 },
];

export const sampleApprove: CaseFile = {
  id: 'sample-approve',
  application: {
    id: 'sample-approve', legalName: 'Honasa Consumer Limited', brand: 'Mamaearth', website: 'https://mamaearth.in',
    contactEmail: 'test-onboarding@mamaearth.in', contactPhone: '+91-90000-00001',
    declaredCategory: 'Beauty & personal care (skincare, haircare, baby care)', claimedEmployees: 900, claimedFoundedYear: 2016,
    claimedMonthlyVolumeInr: null, hqCity: 'Gurugram', hqCountry: 'India',
    founders: [{ name: 'Varun Alagh' }, { name: 'Ghazal Alagh' }],
  },
  entity: { found: true, confidence: 'high', companyId: 1001, name: 'Honasa Consumer Limited', domain: 'mamaearth.in', matchedBy: 'both', evidence: [{ source: 'crustdata:/company/identify', url: 'https://www.crustdata.com/company/honasa-consumer' }] },
  signals: approveSignals,
  decision: 'APPROVE',
  trustScore: 91,
  summary: 'Honasa Consumer Limited (Mamaearth) is a well-established Indian beauty company. Entity, website, headcount and founders all check out, and no sanctions or adverse media were found. The only soft spot is a terms page at a non-standard path, which the investigation resolved.',
  humanChecklist: [],
  reasons: [],
  investigation: approveInvestigation,
  links: [],
  creditsUsed: 14,
  creditsByProvider: { crustdata: 9, firecrawl: 5 },
  timingsMs: { identify: 820, website: 3400, founders: 1500, classify: 2200, total: 9800 },
  createdAt: '2026-12-19T09:30:00.000Z',
};

const rejectSignals: Signal[] = [
  S({ id: 'E1', group: 'E', status: 'UNKNOWN', severity: 'M', label: 'Company found', reason: 'Nothing found in Crustdata for this name or domain (thin footprint).', evidence: [] }),
  S({ id: 'E3', group: 'E', status: 'WARN', severity: 'H', label: 'Email matches business', observed: 'gmail.com', expected: 'shopfast-deals.shop', reason: 'Applicant uses a free email provider.', evidence: [{ source: 'intake', quote: 'shopfastdeals99@gmail.com' }] }),
  S({ id: 'A1', group: 'A', status: 'PASS', severity: 'H', label: 'Website live', observed: 'HTTP 200', expected: 'HTTP 200, valid SSL', reason: 'Site responds.', evidence: [{ source: 'firecrawl:/scrape', url: 'https://shopfast-deals.shop' }] }),
  S({ id: 'A2', group: 'A', status: 'WARN', severity: 'M', label: 'Domain age', observed: '21 days', expected: '> 180 days', reason: 'Domain registered 21 days ago.', evidence: [{ source: 'rdap', quote: 'Registration: 2026-11-28' }] }),
  S({ id: 'A3', group: 'A', status: 'UNKNOWN', severity: 'M', label: 'Real headcount', reason: 'No company profile available.', evidence: [] }),
  S({ id: 'C2', group: 'C', status: 'FAIL', severity: 'H', label: 'Founding year', observed: 'Claims 2015, domain 21 days old', expected: 'Within 2 years', reason: 'Claims 11 years of operation with a domain under 90 days old.', evidence: [{ source: 'rdap', quote: 'Registration: 2026-11-28' }] }),
  S({ id: 'C4', group: 'C', status: 'FAIL', severity: 'M', label: 'Volume plausibility', observed: 'INR 25,000,000 / month vs ~300 visits', expected: '<= INR 5,000 per visit', reason: 'Declared volume is far above what the traffic could support.', evidence: [{ source: 'crustdata:/company/enrich', quote: 'Monthly visits: 312' }] }),
  S({ id: 'B2', group: 'B', status: 'FAIL', severity: 'H', label: 'No prohibited items', observed: 'replica watches', expected: 'none', reason: 'Site sells counterfeit luxury goods.', evidence: [{ source: 'website', quote: '1:1 replica Rolex, AAA quality, ships worldwide', url: 'https://shopfast-deals.shop/watches' }] }),
  S({ id: 'B5', group: 'B', status: 'WARN', severity: 'M', label: 'Real site, not a shell', observed: 'template text', expected: 'Real products and prices', reason: 'Parts of the site use template placeholder text.', evidence: [{ source: 'website', quote: 'Your store description goes here' }] }),
  S({ id: 'R1', group: 'R', status: 'FAIL', severity: 'H', label: 'Adverse media', observed: '1 severe article', expected: 'none', reason: 'Consumer forum thread alleges non-delivery scam.', evidence: [{ source: 'crustdata:/web/search', url: 'https://www.reddit.com/r/IndiaInvestments/comments/shopfast', quote: 'Paid 12k, never got my order, site is a scam' }] }),
  S({ id: 'S1', group: 'S', status: 'PASS', severity: 'H', label: 'Business on sanctions list', observed: 'best score 0.12', expected: '< 0.7', reason: 'No sanctions match.', evidence: [{ source: 'sanctions-db', quote: 'No candidate above 0.7' }] }),
  S({ id: 'N1', group: 'N', status: 'FAIL', severity: 'H', label: 'Shared contact details', observed: 'phone shared with a rejected application', expected: 'unique', reason: 'Phone number matches a previously rejected applicant.', evidence: [{ source: 'trustgate-db', quote: 'phone +91-90000-00099 also on application "LuxeKart Traders" (REJECT)' }] }),
  S({ id: 'N2', group: 'N', status: 'WARN', severity: 'M', label: 'Shared tracking IDs', observed: 'GTM-5XK2LQ', expected: 'unique', reason: 'Same Tag Manager ID seen on another applicant site.', evidence: [{ source: 'website', quote: 'GTM-5XK2LQ' }] }),
];

export const sampleReject: CaseFile = {
  id: 'sample-reject',
  application: {
    id: 'sample-reject', legalName: 'ShopFast Deals Traders', brand: 'ShopFast Deals', website: 'https://shopfast-deals.shop',
    contactEmail: 'shopfastdeals99@gmail.com', contactPhone: '+91-90000-00099', declaredCategory: 'General retail',
    claimedEmployees: 120, claimedFoundedYear: 2015, claimedMonthlyVolumeInr: 25000000, hqCity: 'Mumbai', hqCountry: 'India',
    founders: [{ name: 'Rakesh Menon' }],
  },
  entity: { found: false, confidence: 'none', evidence: [] },
  signals: rejectSignals,
  decision: 'REJECT',
  trustScore: 12,
  summary: 'ShopFast Deals has no company footprint, a 21-day-old domain contradicting its claimed 2015 founding, and sells counterfeit watches. Its phone number matches a previously rejected application and a forum thread alleges non-delivery fraud.',
  humanChecklist: ['Confirm the linked rejected application (LuxeKart Traders) belongs to the same operator.'],
  reasons: ['B2', 'C2', 'R1', 'N1'],
  investigation: [
    { index: 1, tool: 'crustdata_web_search', input: { query: 'ShopFast Deals scam' }, flag: 'R1', found: 'Forum thread confirms non-delivery complaints about this domain.', evidence: [{ source: 'crustdata:/web/search', url: 'https://www.reddit.com/r/IndiaInvestments/comments/shopfast' }], ms: 1800 },
    { index: 2, tool: 'crustdata_person_search', input: { name: 'Rakesh Menon' }, flag: 'C5', found: 'No matching person profile at any company with this name.', evidence: [{ source: 'crustdata:/person/search', quote: '0 results' }], ms: 1400 },
  ],
  links: [
    { applicationId: 'sample-reject', otherApplicationId: 'luxekart-traders', otherName: 'LuxeKart Traders', otherDecision: 'REJECT', sharedType: 'phone', sharedValue: '+91-90000-00099' },
    { applicationId: 'sample-reject', otherApplicationId: 'dealzone-online', otherName: 'DealZone Online', otherDecision: 'REFER', sharedType: 'gtm', sharedValue: 'GTM-5XK2LQ' },
  ],
  creditsUsed: 11,
  creditsByProvider: { crustdata: 8, firecrawl: 3 },
  timingsMs: { identify: 640, website: 2900, news: 2100, total: 8700 },
  createdAt: '2026-12-19T09:45:00.000Z',
};

export const SAMPLE_CASES: Record<string, CaseFile> = {
  'sample-approve': sampleApprove,
  'sample-reject': sampleReject,
};

export function getSampleCase(id: string): CaseFile {
  return SAMPLE_CASES[id] ?? sampleApprove;
}
