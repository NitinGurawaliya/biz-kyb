# API notes (T02, measured 19 Dec 2026 with the real keys)

Fixtures live in `fixtures/<provider>.<endpoint-slug>.<company-slug>.json`. Every file has this shape (no auth headers are ever stored):

> **Naming (orchestrator, 04:35 IST):** file = `<provider>.<endpointSlug>.<fixtureSlug>.json`; endpointSlug = the endpoint passed to `cachedCall` with the leading slash dropped and `/` → `-` (`/company/identify` → `company-identify`, `/v2/scrape` → `v2-scrape`). Identify variants use a fixtureSlug suffix: `<company>` = by domain, `<company>-name` = by legal name, `<company>-brand` = by brand name (e.g. `crustdata.company-identify.mamaearth-brand.json`). Firecrawl files are `firecrawl.v2-map|v2-scrape|v2-search.<company>.json`. Gemini calls use endpoint `/generate-object` (or their own function name, e.g. `/classify-website`). Older names elsewhere in this doc (`company-identify-domain`, `firecrawl.map` …) were renamed to this scheme.

```json
{ "_request": {"method","url","body"}, "_meta": {"status","elapsedMs","creditsUsed","headers":{...}}, "response": <raw body> }
```

`cachedCall()` in fixture mode should return `.response`. Big fixtures: enrich is ~700 KB each (long timeseries); Firecrawl `rawHtml` and Crustdata fetch `content` are truncated (noted in `_meta.note`). `scripts/discover.ts` regenerates them (stages: account identify identify2 enrich person news fetch fcmap fcscrape fcsearch rdap gemini sites).

Companies used: Mamaearth (`mamaearth.in`, legal name Honasa Consumer Limited) and The Whole Truth (`thewholetruthfoods.com`, legal name Fitshit Health Solutions Private Limited). No third company was needed.

## 1. Crustdata

Base `https://api.crustdata.com`. Headers: `Authorization: Bearer $CRUSTDATA_API_KEY`, `x-api-version: 2025-11-01`, `content-type: application/json`.
Docs are available as markdown: `https://docs.crustdata.com/<path>.md`, index at `/llms.txt`.

### Access (`GET /account/endpoints`, free; fixture `crustdata.account-endpoints.account`)
Enabled: `/company/identify` (0.2 cr per matched identifier, 5 rpm), `/company/enrich` (2 cr, 5 rpm), `/company/search` (0.03, 5 rpm), `/person/search` (0.03 per result + 0.1 for experience/education, 5 rpm), `/person/enrich` (1, 5 rpm), `/person/identify` (1, 5 rpm), `/web/search/live` (1 per source queried, 10 rpm), `/web/enrich/live` (1 per page, 10 rpm), `/job/search` (0.03, 5 rpm), `/social_post/search` (0.5, 30 rpm), `/agent/query` (6 rpm).
Disabled: every `*/professional_network/*/live`, `/employee_review/enrich`, all `/batch/*` except contact enrich.
Field-level: on `/company/enrich` these are DISABLED for our key: `hiring.recent_openings.*`, `maps.*`, `social_posts.*`, `technographics.*`. Everything else we asked for works.
Rate limits come back on every response: `x-ratelimit-limit` (5 or 10), `x-ratelimit-remaining`, `x-ratelimit-reset` (seconds). Credits per call: header `x-credits-used`. Sleep >= 13 s between calls to the 5-rpm endpoints (identify, enrich, person search).

### 1.1 `POST /company/identify` (0.2 cr only when something matches; no-match is free)
Request: exactly ONE of `{ "domains": ["mamaearth.in"] }`, `{ "names": ["Mamaearth"] }`, `{ "professional_network_profile_urls": [...] }`, `{ "crustdata_company_ids": [5844] }`. Optional `exact_match: true`.
Response: top-level array, one row per input: `[ { matched_on, match_type, matches: [ { confidence_score, company_data: { crustdata_company_id, basic_info: {name, primary_domain, all_domains[], website, professional_network_url, profile_name, description, company_type, year_founded, employee_count_range, markets[], industries[]}, social_profiles: null } } ] } ]`.
Fixtures: `crustdata.company-identify-{domain,name,brandname}.{mamaearth,thewholetruth}`, `...brandname.nomatch`.

SURPRISES that drive E1/E2:
- Domain lookup is exact: `confidence_score 1`, one match (`mamaearth.in` -> id 5844 "Mamaearth"; `thewholetruthfoods.com` -> id 622950).
- Name lookup is FUZZY and always returns up to 25 candidates. A garbage name ("Zzqx Glorptek Nonexistent Holdings") still returns 25 rows at `confidence_score 0.6`. So treat `confidence_score < 1` (or < 0.8) as NO MATCH. Nothing returned `matches: []` in our tests.
- LEGAL name is a poor key: "Honasa Consumer Limited" -> `Honasa Consumer Ltd.` (id 1132667, domain `honasa.in`, conf 0.6): a DIFFERENT Crustdata record than the brand record (5844). "Fitshit Health Solutions Private Limited" -> junk (conf 0.6, no Whole Truth). BRAND name works: "Mamaearth" -> id 5844 conf 1 (plus junk rows at 1.0 with null domain: filter on `primary_domain != null`); "The Whole Truth Foods" -> id 622950 conf 1.
- E2 rule to implement: query by domain AND by brand name (fallback legal name). "Same company" if ids are equal, OR the name-match's `primary_domain` appears in the domain-match's `basic_info.all_domains` (Mamaearth's `all_domains` = `honasa.in, mamaearth.com, mamaearth.in`, which links it to the Honasa record), OR the other way round. Only FAIL (H) when a confident (score >= 0.8, domain non-null) name match resolves to an unrelated company (different id AND domains not in each other's `all_domains`). Low-confidence-only name results -> do not fail, E2 UNKNOWN/PASS-by-domain.

### 1.2 `POST /company/enrich` (2 cr per company, 5 rpm, ~2 s)
Request used (fixtures `crustdata.company-enrich.{mamaearth,thewholetruth}`):
```json
{ "domains": ["mamaearth.in"], "fields": ["basic_info","headcount","web_traffic","funding","people","employee_reviews","software_reviews","reviews","locations","taxonomy","hiring","news","followers","social_profiles","metadata"] }
```
Response: array; take `R = response[0].matches[0].company_data` (confidence on `response[0].matches[0].confidence_score`). If `response[0].matches` is empty -> no data. Paths below are relative to `R`.

| Need | Path | Notes |
|---|---|---|
| Crustdata id | `R.crustdata_company_id` | |
| Name | `R.basic_info.name` | |
| Description (A6 story compare) | `R.basic_info.description` | long marketing text, can be null |
| Founding year (C2) | `R.basic_info.year_founded` | number (Mamaearth 2016, TWT 2019) |
| Status | `R.basic_info.status` | `"active"` |
| Domains | `R.basic_info.primary_domain`, `R.basic_info.all_domains[]` | |
| Headcount now (A3, C1) | `R.headcount.total` | Mamaearth 921, TWT 335. Prefer this over `basic_info.employee_count_range`, which is stale/wrong ("51-200" for both) |
| Headcount history (A3, A6, M1, replay) | `R.headcount.timeseries[] = {date: "YYYY-MM-DD", employee_count}` | ~weekly early, 361 points (Mamaearth from 2019-10), 204 (TWT from 2022-10); irregular recent spacing |
| Headcount growth | `R.headcount.growth_percent.{mom,qoq,six_months,yoy,two_years}` and `growth_absolute.*` | precomputed, percent numbers (4.42 = +4.42%). A3 "down > 30% in 6 months" = `growth_percent.six_months < -30` (cross-check with timeseries) |
| Web traffic (A4, C4) | `R.web_traffic.domain_traffic[<domain>].monthly_visitors` | `domain_traffic` is an OBJECT KEYED BY DOMAIN (Mamaearth has keys `honasa.in`, `mamaearth.com`, `mamaearth.in`). Pick the key equal to the applicant's website domain, else `basic_info.primary_domain`, else UNKNOWN. mamaearth.in = 1,802,006; TWT = 1,430,208 |
| Traffic history | `R.web_traffic.domain_traffic[<domain>].monthly_visitors_timeseries[] = {date: ISO, monthly_visitors}` | 27-29 monthly points |
| Funding | `R.funding.total_investment_usd`, `last_fundraise_date`, `last_round_type`, `num_funding_rounds`, `investors[]` | Mamaearth shows `total_investment_usd: 0` despite 14 investors: do not trust the total |
| Founders | `R.people.founders[]` | each: `basic_profile.name`, `basic_profile.current_title`, `experience.employment_details.current[].{employer_name, employee_title, employer_company_id[], employer_website[], employee_end_date}`, `social_handles.professional_network_identifier.profile_url` |
| CXOs | `R.people.cxos[]`, `R.people.decision_makers[]` | same shape |
| HQ country (C3) | `R.locations.country` | ISO3 code `"IND"` (not "India"). Map ISO3 <-> claimed country. Also `locations.headquarters`, `city`, `state`, `street_address` |
| Reviews | `R.employee_reviews.overall_rating.{rating,total_count}` | EMPLOYEE reviews only (Glassdoor-style). `R.reviews` is `{}` and `R.software_reviews.*` is null. There is NO customer review data in Crustdata for our key. R2 must use Firecrawl search (Trustpilot / Reddit snippets) or return UNKNOWN |
| Recent news (A5) | `R.news[] = {source, article_url, article_title, article_publish_date: "YYYY-MM-DD", publisher_domain, confidence_score}` | 71-100 items, dated. Best A5 evidence: max `article_publish_date` within 6 months. Items with `confidence_score` null/low may be off-topic |
| Followers (A5) | `R.followers.count`, `timeseries[] = {date, follower_count}` | weekly |
| Hiring (A5) | `R.hiring.openings_count` | null in both fixtures (recent_openings field disabled) |
| Taxonomy (B6/A6) | `R.taxonomy.categories[]`, `professional_network_industry`, `primary_naics_detail.industry` | e.g. Mamaearth: "Toilet Preparation Manufacturing", categories Baby, E-Commerce ... |
| Social | `R.social_profiles.twitter_url` | |
| Timestamps | `R.metadata.*` | all null |

A5 "last activity" = newest of `news[].article_publish_date`, last `followers.timeseries` date, last `headcount.timeseries` date. (None of these is a job/social post; `/job/search` and `/social_post/search` are enabled but were not called.)

### 1.3 `POST /person/search` (0.03/result + 0.1 experience = 0.33 for 1 result, 5 rpm, <1 s)
Request (fixture `crustdata.person-search.mamaearth`):
```json
{ "filters": { "op": "and", "conditions": [
    { "field": "basic_profile.name", "type": "=", "value": "Varun Alagh" },
    { "field": "experience.employment_details.current.company_name", "type": "(.)", "value": "Honasa" } ] }, "limit": 3 }
```
Response: `{ profiles[], next_cursor, total_count, total_count_relation, remarks }`. Profile paths: `basic_profile.name`, `basic_profile.current_title`, `basic_profile.location.country`, `experience.employment_details.current[] = {name, title, start_date, end_date, crustdata_company_id, company_website, company_status, seniority_level, company_headcount_latest}`, `experience.employment_details.past[]`, `social_handles.professional_network_identifier.profile_url`.
C5 SURPRISE: Varun's current employer is `Honasa Consumer Ltd.` (id 1132667, `company_website` honasa.in), NOT the Mamaearth record (5844). Match the founder to the applicant when `current[].crustdata_company_id` is in {domain-match id, brand-name-match id, name-match ids} OR `company_website` host is in the company's `all_domains`, OR fuzzy company-name overlap with brand/legal name. Also note `R.people.founders` in enrich is incomplete/noisy for Mamaearth (lists "Suvarna Marmat" as founder, Ghazal as "Ghajal alagh" CEO, Varun missing): use person search by name as the primary C5 source, `people.founders/cxos` only as a second source. Filter by company name alone (without the name filter) was not tested.

### 1.4 `POST /web/search/live` (1 cr per source, 10 rpm, ~6.6 s: slow)
Request (fixture `crustdata.web-search-live.mamaearth`): `{ "query": "\"Mamaearth\" fraud OR scam", "sources": ["news","web"] }` -> cost 2 credits. Use `["news"]` alone for 1 credit. Optional `site`, `start_date`/`end_date` (unix seconds), `location` (ISO2), `page`.
Response: `{ success?, query, results: [ {position, source: "web"|"news", title, url, snippet} ], metadata: {total_results, failed_pages, empty_pages} }`.
SURPRISES: results have NO date field. Many urls are `https://www.google.com/goto?url=...` redirect wrappers (use title+snippet as the quote; URL is still a valid evidence link). Some `news` items are off-topic (a Rosada investment story for a Mamaearth query), so the classifier must check `aboutThisBusiness`. Reddit/LinkedIn show up under `web`.

### 1.5 `POST /web/enrich/live` (1 cr per page, failures free, 10 rpm, ~8 s)
Request: `{ "urls": ["https://mamaearth.in"] }` (max 10). Response: ARRAY, one per url: `{ success, url, timestamp (seconds), title, content (raw HTML), http_status }`; failure rows: `{ success:false, error, message, status_code, source, retryable }`. Content was 1.6 MB for the Mamaearth home page (fixture truncated). It is raw HTML, so strip with cheerio. Use as the fallback when Firecrawl fails.

## 2. Firecrawl (v2)

Base `https://api.firecrawl.dev/v2`, header `Authorization: Bearer $FIRECRAWL_API_KEY`. No credit/rate headers returned. Credits: `/scrape` 1 (reported at `data.metadata.creditsUsed`), `/search` 2 per call returned as top-level `creditsUsed`, `/map` 1 (not reported, assumed). Total spent in discovery: about 4 credits.

### 2.1 `POST /map` (~1.6 s)
Request: `{ "url": "https://mamaearth.in", "limit": 30 }`. Response: `{ success, id, links: [ {url, title, description} ] }` (v2: objects, not strings). Mamaearth's 30 links were mostly `/products/...` and `/blogs/...`; only `/pages/our-story`, `/pages/terms-conditions`, `/pages/privacy-policy` matched; NO refund or contact page surfaced in the first 30. T06: pass `search` (e.g. `"refund return contact terms privacy"`) in the map request to bias results (untested, documented Firecrawl param), and ALWAYS also try well-known paths directly (`/pages/contact-us`, `/policies/refund-policy`, `/refund-policy`, `/contact`, `/terms`, `/privacy-policy`) before concluding a policy is missing. Shopify sites use `/policies/*` and `/pages/*`.

### 2.2 `POST /scrape` (1 credit, ~3 s)
Request: `{ "url": "https://mamaearth.in", "formats": ["markdown","rawHtml"], "onlyMainContent": false }`. Response: `{ success, data: { markdown, rawHtml, metadata } }`.
- `data.metadata.statusCode` (200), `data.metadata.url` (final URL, `https://mamaearth.in/`), `data.metadata.sourceURL`, `data.metadata.title`, `ogTitle`, `description`, `contentType`, `creditsUsed`, `cacheState`.
- `data.metadata.jsonLd[]` (parsed JSON-LD): Mamaearth's `Organization` entry has `address.{streetAddress,addressLocality,addressRegion,postalCode,addressCountry}`, `contactPoint[].{email,telephone}`, `founder[].name`, `foundingDate`. Excellent source for B4 (contact) and C2/C5 cross-checks.
- `rawHtml` is huge (2.2 MB for the Shopify home page; tracking IDs sit deep in it at offset ~560k-590k). Extract IDs with regex on `rawHtml`: GA4 `\bG-[A-Z0-9]{8,12}\b` (found `G-NEB3G7SX9B`), GTM `\bGTM-[A-Z0-9]{4,8}\b` (found `GTM-WDWCQM8X`), UA `UA-\d+-\d+` (none), Meta pixel `fbq\('init',\s*'(\d+)'` (the simple regex did not match on Mamaearth: pixel may be loaded through GTM; N2 will only get GA/GTM for such sites). The fixture rawHtml is truncated to ~610k chars so these IDs are still inside it.
- Markdown (110 kB) is usable text for the classifier (truncate to a token budget before Gemini).

### 2.3 `POST /search` (2 credits per call, ~2.3 s)
Request: `{ "query": "site:reddit.com \"Mamaearth\" scam OR fraud OR refund", "limit": 5 }`. Response: `{ success, data: { web: [ {url, title, description, position} ] }, id, creditsUsed: 2, lane, maxCredits, maxCreditsReached }`. All 5 results were reddit.com threads (title + description snippet, no dates). Use titles/snippets only for R3.

## 3. RDAP (no key, free)
`GET https://rdap.org/domain/<domain>` with header `accept: application/rdap+json` and a `user-agent` (e.g. `TrustGate/1.0`). SURPRISE: without a User-Agent it answers `403` (Cloudflare HTML page). It 302-redirects to the registry's RDAP; send `redirect: follow`.
Registration date (A2): `response.events[]` where `eventAction === "registration"` -> `.eventDate` (ISO). mamaearth.in = `2016-07-20T08:28:45.690Z`; thewholetruthfoods.com = `2020-05-05T10:23:02Z`. Domain not found = 404. Some ccTLDs have no RDAP (UNKNOWN, never FAIL). Fixtures: `rdap.domain.{mamaearth,thewholetruth}`.

## 4. Gemini on Vertex (works)
Packages: `ai` 7.1.15, `@ai-sdk/google-vertex` 5.0.169. Working setup (fixture `gemini.generate-object.mamaearth`, ~3.9 s for a tiny call):
```ts
import { createVertex } from '@ai-sdk/google-vertex';
import { generateObject } from 'ai';
const vertex = createVertex({ project: process.env.GOOGLE_VERTEX_PROJECT, location: process.env.GOOGLE_VERTEX_LOCATION /* "global" */ });
const r = await generateObject({ model: vertex(process.env.GEMINI_FLASH_MODEL), temperature: 0, schema: z.object({...}), prompt });
```
- NO explicit `baseURL` needed for `location: "global"`; the SDK handles it. Credentials come from `GOOGLE_APPLICATION_CREDENTIALS` (service-account file) automatically. The explicit-baseURL variant was never needed (not tested, first attempt succeeded).
- Flash model id in use: `gemini-3-flash-preview` (from env). It is a thinking model: a 13-token answer used 313 reasoning tokens (`usage.outputTokenDetails.reasoningTokens`), so budget `maxOutputTokens` generously and expect 2-6 s per call.
- `generateObject` prints a deprecation warning ("Use generateText with an output setting") on v7 but still works. Set `AI_SDK_LOG_WARNINGS=false` to silence it. The usage object has `inputTokens`, `outputTokens`, `totalTokens` for the credit meter.
- Pro model not tested (only Flash was requested).

## 5. Test-set websites (final URLs, `curl`-style follow redirects with a browser UA; do NOT edit cases.json)
| # | website in cases.json | status | final URL | proposed change |
|---|---|---|---|---|
| 1 | https://mamaearth.in | 200 | https://mamaearth.in/ | none |
| 2 | https://thesleepcompany.in | 200 | https://thesleepcompany.in/ | none |
| 3 | https://wakefit.co | 403 (bot block) | https://www.wakefit.co/ | change to `https://www.wakefit.co` (apex redirects to www; bot protection 403 for plain fetch, so A1 should treat 403 as UNKNOWN and rely on Firecrawl) |
| 4 | https://in.sugarcosmetics.com | 200 | https://www.sugarcosmetics.com/ | change to `https://www.sugarcosmetics.com` (regional host redirects to the main site, an off-domain-ish redirect: A1 must allow same-registrable-domain redirects) |
| 5 | https://www.boat-lifestyle.com | 200 | https://www.boat-lifestyle.com/ | none |
| 6 | https://www.bombayshavingcompany.com | 200 | same | none |
| 7 | https://beminimalist.co | 200 | https://beminimalist.co/ | none |
| 8 | https://thewholetruthfoods.com | 200 | https://thewholetruthfoods.com/ | none |
| 10 | https://www.bewakoof.com | 200 | same | none |
| 11 | https://www.lenskart.com | 200 | same | none |
| 9, 12, 13, 14, 15 | placeholders / `.example` / fixture-only | skipped | n/a | case 9 still needs the real side-project URL |

## 6. Field path per DESIGN section 4 signal
- E1: `identify(domain)[0].matches[0].confidence_score == 1` and `.company_data.crustdata_company_id`. Else UNKNOWN.
- E2: `identify(domain)` vs `identify(brand name, fallback legal name)`: `matches[].company_data.basic_info.{primary_domain, all_domains}`, `crustdata_company_id`, `confidence_score` (rule in 1.1).
- E3: no API; application email domain vs website domain.
- A1: Firecrawl `data.metadata.statusCode`, `data.metadata.url` (final URL); SSL from the https fetch itself; fallback Crustdata fetch `[0].http_status`. 403/blocked -> UNKNOWN.
- A2: RDAP `events[eventAction=registration].eventDate`.
- A3: `R.headcount.total`, `R.headcount.growth_percent.six_months`, `R.headcount.timeseries[]`.
- A4: `R.web_traffic.domain_traffic[<site domain>].monthly_visitors`.
- A5: `R.news[].article_publish_date`, `R.followers.timeseries[-1].date`, `R.headcount.timeseries[-1].date` (jobs/social are gated).
- A6: `R.basic_info.year_founded`, `R.headcount.timeseries[]` (flat <= 2 for 12+ months), RDAP registration date, `R.basic_info.description` vs website text (classifier), `R.taxonomy.*` for category change.
- C1: claimed employees / `R.headcount.total`.
- C2: claimed year vs `R.basic_info.year_founded` (plus RDAP age for the < 90-day rule).
- C3: claimed HQ country vs `R.locations.country` (ISO3, map to country name/ISO2 before comparing).
- C4: claimed monthly volume / `R.web_traffic.domain_traffic[<site domain>].monthly_visitors`.
- C5: `person/search` profiles `experience.employment_details.current[]` (see 1.3), second source `R.people.founders[]/cxos[]`.
- B1, B2, B5: Gemini classifier over Firecrawl `data.markdown` (home page + chosen pages).
- B3: pages found from `/map` `links[].url` plus direct path probes; B4: `data.metadata.jsonLd[].contactPoint/address`, plus regex over markdown.
- B6: classifier category + `R.taxonomy.categories` (rules in thresholds).
- R1: `/web/search/live` `results[].{title,snippet,url}` (4 fixed queries, `sources: ["news"]` first, `web` as extra) -> classifier. No dates in results.
- R2: no customer-review field in Crustdata (see 1.2); use Firecrawl `/search` for Trustpilot/Reddit or UNKNOWN. `R.employee_reviews` is employee sentiment only and must not be used as R2.
- R3: Firecrawl `/search` `data.web[].{url,title,description}` for the reddit query.
- N1-N3: our own DB; tracking IDs from Firecrawl `rawHtml` (2.2), contacts from jsonLd/markdown.

## 7. Credits spent in discovery
Crustdata about 8.7 credits (identify 7 x 0.2 = 1.4; enrich 2 x 2 = 4; person search 0.33; web search 2; web fetch 1; account 0). Firecrawl about 4 credits (map 1 assumed, scrape 1, search 2). RDAP and Vertex: free / negligible.
Typical full pipeline cost per applicant (live): identify x2 0.4 + enrich 2 + person search ~0.33 per founder + 4 news queries x 1-2 + fetch fallback 1 + Firecrawl map 1 + scrape 4 x 1 + search 2 = roughly 14-20 credits mixed. Cache aggressively.
