import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'fixtures');
const load = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const enrich = (c: string): A => load(`crustdata.company-enrich.${c}.json`).response[0].matches[0].company_data;

describe('QA T02 field paths', () => {
  it('E1/E2 identify by domain', () => {
    for (const c of ['mamaearth', 'thewholetruth']) {
      const m = load(`crustdata.company-identify.${c}.json`).response[0].matches[0];
      expect(m.confidence_score).toBe(1);
      expect(typeof m.company_data.crustdata_company_id).toBe('number');
      expect(typeof m.company_data.basic_info.primary_domain).toBe('string');
      expect(Array.isArray(m.company_data.basic_info.all_domains)).toBe(true);
    }
    const n = load('crustdata.company-identify.mamaearth-brand.json').response[0].matches;
    expect(n.some((x: A) => x.company_data.crustdata_company_id === 5844 && x.confidence_score === 1)).toBe(true);
    expect(n[0].company_data.basic_info).toHaveProperty('name');
    const nm = load('crustdata.company-identify.nomatch-brand.json').response[0];
    expect(Array.isArray(nm.matches)).toBe(true);
  });

  for (const c of ['mamaearth', 'thewholetruth']) {
    it(`enrich paths (${c})`, () => {
      const R = enrich(c);
      expect(typeof R.crustdata_company_id).toBe('number');
      expect(typeof R.basic_info.name).toBe('string');
      expect(typeof R.basic_info.description).toBe('string');
      expect(typeof R.basic_info.year_founded).toBe('number');
      expect(typeof R.headcount.total).toBe('number');
      expect(typeof R.headcount.growth_percent.six_months).toBe('number');
      const ts = R.headcount.timeseries;
      expect(ts.length).toBeGreaterThan(50);
      expect(ts[ts.length - 1].date).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(typeof ts[0].employee_count).toBe('number');
      const dt = R.web_traffic.domain_traffic;
      const key = c === 'mamaearth' ? 'mamaearth.in' : 'thewholetruthfoods.com';
      expect(typeof dt[key].monthly_visitors).toBe('number');
      expect(dt[key].monthly_visitors_timeseries.length).toBeGreaterThan(5);
      expect(R.locations.country).toBe('IND');
      expect(Array.isArray(R.news)).toBe(true);
      expect(R.news[0].article_publish_date).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(typeof R.news[0].article_url).toBe('string');
      expect(Array.isArray(R.followers.timeseries)).toBe(true);
      expect(R.followers.timeseries.at(-1).date).toBeTruthy();
      expect(Array.isArray(R.taxonomy.categories)).toBe(true);
      expect(R.employee_reviews).toBeDefined();
      expect(Array.isArray(R.people.founders)).toBe(true);
    });
  }

  it('C5 person search paths', () => {
    const r = load('crustdata.person-search.mamaearth.json').response;
    const p = r.profiles[0];
    expect(typeof p.basic_profile.name).toBe('string');
    const cur = p.experience.employment_details.current[0];
    expect(typeof cur.crustdata_company_id).toBe('number');
    expect(cur).toHaveProperty('title');
    expect(cur).toHaveProperty('company_website');
    expect(p.social_handles.professional_network_identifier.profile_url).toMatch(/^https?:/);
  });

  it('R1 web search live', () => {
    const r = load('crustdata.web-search-live.mamaearth.json').response;
    expect(r.results.length).toBeGreaterThan(0);
    for (const x of r.results) {
      expect(typeof x.url).toBe('string');
      expect(typeof x.title).toBe('string');
      expect(x).toHaveProperty('snippet');
    }
  });

  it('web enrich live fallback (A1)', () => {
    const r = load('crustdata.web-enrich-live.mamaearth.json').response;
    expect(r[0].success).toBe(true);
    expect(r[0].http_status).toBe(200);
    expect(typeof r[0].content).toBe('string');
  });

  it('firecrawl scrape (A1, B*, N2)', () => {
    const d = load('firecrawl.v2-scrape.mamaearth.json').response.data;
    expect(d.markdown.length).toBeGreaterThan(1000);
    expect(d.metadata.statusCode).toBe(200);
    expect(d.metadata.url).toMatch(/^https:/);
    expect(Array.isArray(d.metadata.jsonLd)).toBe(true);
    expect(d.rawHtml).toMatch(/\bG-[A-Z0-9]{8,12}\b/);
    expect(d.rawHtml).toMatch(/\bGTM-[A-Z0-9]{4,8}\b/);
  });

  it('firecrawl map (B3)', () => {
    const l = load('firecrawl.v2-map.mamaearth.json').response.links;
    expect(l.length).toBeGreaterThan(0);
    expect(typeof l[0].url).toBe('string');
  });

  it('firecrawl search (R3)', () => {
    const w = load('firecrawl.v2-search.mamaearth.json').response.data.web;
    expect(w.length).toBeGreaterThan(0);
    for (const x of w) {
      expect(typeof x.url).toBe('string');
      expect(typeof x.title).toBe('string');
      expect(x).toHaveProperty('description');
    }
  });

  it('RDAP registration date (A2)', () => {
    for (const [c, y] of [['mamaearth', 2016], ['thewholetruth', 2020]] as const) {
      const ev = load(`rdap.domain.${c}.json`).response.events.find((e: A) => e.eventAction === 'registration');
      expect(new Date(ev.eventDate).getUTCFullYear()).toBe(y);
    }
  });

  it('gemini generateObject fixture', () => {
    const g = load('gemini.generate-object.mamaearth.json');
    expect(g.response).toHaveProperty('category');
    expect(g.response).toHaveProperty('isEcommerce');
  });

  it('account endpoints fixture lists company/enrich', () => {
    const r = load('crustdata.account-endpoints.account.json').response;
    expect(JSON.stringify(r)).toContain('/company/enrich');
  });

  it('no secrets in fixtures', () => {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const raw = readFileSync(join(dir, f), 'utf8');
      expect(raw, f).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{8,}/);
      expect(raw, f).not.toMatch(/"(authorization|x-api-key|api[_-]?key|apikey)"\s*:/i);
      expect(raw, f).not.toMatch(/AIza[0-9A-Za-z_-]{20,}|fc-[0-9a-f]{24,}|-----BEGIN [A-Z ]*PRIVATE KEY/);
    }
  });
});
