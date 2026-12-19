import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'fixtures');
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('T02 fixtures', () => {
  it('has fixtures for every discovery call', () => {
    for (const prefix of [
      'crustdata.account-endpoints', 'crustdata.company-identify.mamaearth.json', 'crustdata.company-identify.mamaearth-name',
      'crustdata.company-enrich', 'crustdata.person-search', 'crustdata.web-search-live', 'crustdata.web-enrich-live',
      'firecrawl.v2-map', 'firecrawl.v2-scrape', 'firecrawl.v2-search', 'rdap.domain', 'gemini.generate-object',
    ]) {
      expect(files.some((f) => f.startsWith(prefix)), prefix).toBe(true);
    }
  });

  it.each(files)('%s parses and has the fixture envelope without secrets', (f) => {
    const raw = readFileSync(join(dir, f), 'utf8');
    const j = JSON.parse(raw);
    expect(j).toHaveProperty('_request');
    expect(j).toHaveProperty('response');
    expect(raw.toLowerCase()).not.toContain('"authorization"');
  });

  it('enrich fixtures expose the documented field paths', () => {
    const j = JSON.parse(readFileSync(join(dir, 'crustdata.company-enrich.mamaearth.json'), 'utf8'));
    const R = j.response[0].matches[0].company_data;
    expect(typeof R.headcount.total).toBe('number');
    expect(R.headcount.timeseries[0]).toHaveProperty('employee_count');
    expect(R.basic_info.year_founded).toBe(2016);
    expect(R.web_traffic.domain_traffic['mamaearth.in'].monthly_visitors).toBeGreaterThan(0);
    expect(R.locations.country).toBe('IND');
  });
});
