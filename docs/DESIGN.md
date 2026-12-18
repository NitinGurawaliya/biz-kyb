# TrustGate design doc (v4)

> **Overrides for the build (read first):**
> - Sanctions data comes from the **OFAC SDN list and the UN consolidated list** in `/data`, not OpenSanctions. Matching stays the same (pg_trgm in Neon).
> - Section 12 (multi-agent build plan) is **replaced by `PLAN.md`** and the orchestration rules in `CLAUDE.md`.
> - Where this doc and `PLAN.md` disagree on task order or file ownership, `PLAN.md` wins.

*Design doc v4 · ContextCon Build, Bengaluru · 19 December 2026*

*v4 adds a caching and rate-limit plan sized for Firecrawl's free plan.
v3 locked the final stack: Next.js + TypeScript, Neon Postgres with
Prisma, Crustdata, Firecrawl and Gemini on Vertex. v2 added sanctions
screening, the dead-company takeover check, industry risk tiers,
fraud-ring linking, a follow-up investigation agent, monitoring, demo
safeguards, a test set and a multi-agent build plan.*

# 1. The product

**One line:** a verification layer platforms plug into. It investigates
every business that applies to onboard, using Crustdata's live company
and people data, the business's website, the news and sanctions lists,
then returns approve, refer to a human or reject, with evidence behind
every reason.

**Pitch opener:** "I signed up on Dodo Payments for a small personal
project and waited 3 days. Dodo's own blog says manual review is
triggered by ambiguity (an unclear product, a thin registry record, high
projected volume) and typically takes one to three business days. Our
agent resolves that ambiguity in under a minute."

**Headline feature:** catching fraud that passes basic checks. Example:
a dead company that has been revived with a brand-new website. Only
Crustdata's history data (years of headcount) makes this visible.

**What makes it more than a script:** it links applications to find
fraud rings, a follow-up agent investigates unclear cases, it keeps
watching after approval, and its accuracy is measured on a labelled test
set.

# 2. How existing products verify, and what we cover

| **Company**   | **How it verifies**                                                                                                                                                                               | **What we take from it**                                                            |
|---------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------|
| Middesk       | Registry-first: tax ID match, state filings, addresses, name, web presence, watchlists, industry classification, phone.                                                                           | One insight per check (status + label + message); watchlist screening.              |
| TrueBiz (YC)  | Web presence: website content, policies, domain structure, design, web server setup, transaction-laundering signals, reviews, locations, owners. Under 30 seconds. Graph links between merchants. | "Is the merchant's story internally consistent?"; closure signals; network linking. |
| Parcha        | AI agents for due diligence: sanctions and watchlists, adverse media, ID and address checks, cross-referencing sources for inconsistencies.                                                       | Follow-up investigation agent; case file as the output.                             |
| LegitScript   | 60+ high-risk categories, transaction laundering, reason icons plus written explanation.                                                                                                          | Industry risk tiers; reason display.                                                |
| Sardine       | Merchant as an evolving entity; links domains, devices and entities.                                                                                                                              | Monitoring and linking.                                                             |
| Ballerine     | Open-source (Apache 2.0) rules engine and case management.                                                                                                                                        | Review-queue UI reference. Declare any reuse at the demo.                           |
| Dodo Payments | Entity docs, owner ID, product and live website, policies, delivery method, volume, history, prior processing.                                                                                    | The checklist a real platform uses.                                                 |

## Coverage map

| **Check**                             | **Middesk** | **TrueBiz** | **Parcha** | **TrustGate**           |
|---------------------------------------|-------------|-------------|------------|-------------------------|
| Government registry / tax ID          | Yes         | –           | Yes        | No (out of scope)       |
| Website and policies                  | Partial     | Yes         | Partial    | Yes                     |
| Claims vs real company data           | Partial     | Partial     | Partial    | Yes (Crustdata)         |
| Founders are real and at this company | KYC         | Partial     | Yes        | Yes (Crustdata people)  |
| Sanctions / watchlists                | Yes         | –           | Yes        | Yes                     |
| Adverse media                         | Yes         | Reviews     | Yes        | Yes                     |
| Dead-company takeover                 | –           | Partial     | –          | Yes (headcount history) |
| Fraud-ring linking                    | –           | Yes         | –          | Yes                     |
| Monitoring after approval             | Yes         | Yes         | Partial    | Yes                     |
| Callable by AI agents                 | –           | –           | –          | Yes (API + MCP)         |

# 3. Architecture

Six layers. Each layer only talks to the next, so one failing source
never breaks the whole run.

<table>
<colgroup>
<col style="width: 24%" />
<col style="width: 75%" />
</colgroup>
<thead>
<tr class="header">
<th><strong>Layer</strong></th>
<th><strong>What it does</strong></th>
</tr>
</thead>
<tbody>
<tr class="odd">
<td>1. Intake</td>
<td>Validate the form, normalise names, domains, emails and phones.
Resolve the company with Crustdata /company/identify (domain first, then
name). Record match confidence.</td>
</tr>
<tr class="even">
<td>2. Evidence collectors (parallel)</td>
<td><p>Company: Crustdata /company/enrich (headcount and its history,
web traffic, funding, founders, reviews, description, founding year,
HQ).</p>
<p>Website: Firecrawl /map lists the site's pages, then /scrape reads
home, about, contact, refund, terms and privacy; extract text, tracking
IDs (Google Analytics, GTM, Meta pixel) and contact details. Domain age
via RDAP.</p>
<p>Founders: Crustdata /person/search by name plus company.</p>
<p>News: Crustdata /web/search/live with 4 fixed queries, plus a
Reddit-filtered search.</p>
<p>Sanctions: pg_trgm similarity match against the OpenSanctions list
stored in Neon.</p>
<p>Network: look up this application's fingerprints in Neon.</p></td>
</tr>
<tr class="odd">
<td>3. Judgement</td>
<td>signals.ts turns evidence into ~28 fixed signals (section 4);
rules.ts decides approve, refer or reject (section 5). No AI makes the
decision.</td>
</tr>
<tr class="even">
<td>4. Investigation agent</td>
<td>Runs only on REFER cases or low-confidence matches. Does up to 3
targeted searches and fetches on the open flags, adds new evidence, and
signals and rules run again (section 7).</td>
</tr>
<tr class="odd">
<td>5. Output</td>
<td>Narrator writes the summary from signals only. Results go to the
JSON API, a live-streaming case-file UI, the review queue and an MCP
tool for agents.</td>
</tr>
<tr class="even">
<td>6. Monitoring</td>
<td>Approved businesses are re-checked on a schedule and via Crustdata
watchers; changes raise alerts (section 8).</td>
</tr>
</tbody>
</table>

## Where AI is used, and where it is not

- **AI reads:** Gemini (Flash) runs the website classifier (actual
  category, prohibited items, policies present, placeholder site, risk
  tier) and the news classifier (is this article about this business, is
  it adverse, how severe). Both return strict JSON validated by zod, at
  temperature 0, and must quote the exact text they relied on. Keep zod
  schemas flat (objects, enums, strings, numbers) because Gemini
  structured output can reject complex schemas.

- **AI writes:** the case summary, using only signal data (Gemini
  Flash).

- **AI investigates:** the follow-up agent (Gemini Pro), which only
  gathers new evidence.

- **AI never decides.** Fixed rules decide. The same input always gives
  the same decision, and every decision traces back to named signals.

## Data sources

| **Collector**       | **Source**                  | **How, and backup**                                                                                                                              |
|---------------------|-----------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------|
| Company             | Crustdata identify + enrich | fetch with the API key. No match → UNKNOWN.                                                                                                      |
| Founders            | Crustdata person search     | Name plus company filter.                                                                                                                        |
| News                | Crustdata web search        | 4 fixed queries. Backup: Firecrawl /search with news sources.                                                                                    |
| Complaints / Reddit | Search results only         | Query: site:reddit.com "brand" scam OR fraud OR refund. Use titles and snippets; do not scrape Reddit pages. Test with one known brand at 11:00. |
| Website             | Firecrawl                   | /map to find pages, /scrape for clean text (handles JavaScript sites). Backup: Crustdata web fetch. Blocked → UNKNOWN.                           |
| Domain age          | RDAP (public, no key)       | fetch https://rdap.org/domain/\<domain\> for the registration date.                                                                              |
| Sanctions           | OpenSanctions list in Neon  | Loaded tonight; matched with pg_trgm similarity(). Check licence terms first.                                                                    |
| Network             | Our own Neon tables         | Fingerprints from every past application.                                                                                                        |
| AI reading          | Gemini on Vertex            | Vercel AI SDK @ai-sdk/google-vertex, generateObject + zod. One retry, then UNKNOWN.                                                              |

**Why Crustdata for search and Firecrawl for websites:** Crustdata ties
search results to the right company, and the judges are Crustdata's
team. Firecrawl is better at reading full websites. Each does what it is
best at.

**Crustdata access:** a self-serve account can use Web Search and Web
Fetch; the live Company and Person endpoints are plan-gated. This design
uses identify, enrich, person search, web search and web fetch, so it
needs none of the gated live endpoints. Confirm with /account/endpoints.

# 4. Signals by source

Each signal returns PASS, WARN, FAIL or UNKNOWN, plus observed value,
expected value, reason and evidence (a URL or a quoted line). Severity H
means one FAIL is enough to reject. All thresholds are starting points;
tune them on the test set.

## Entity (Crustdata identify)

| **ID** | **Signal**             | **Pass when**                    | **Otherwise**                                        |
|--------|------------------------|----------------------------------|------------------------------------------------------|
| E1     | Company found          | Domain or name resolves          | Nothing found → UNKNOWN (thin footprint)             |
| E2     | Name and domain agree  | Both resolve to the same company | Different companies → FAIL (H)                       |
| E3     | Email matches business | Email domain = website domain    | Free email → WARN; other company's domain → FAIL (H) |

## Alive (Crustdata enrich + website)

| **ID** | **Signal**                       | **Pass when**                                   | **Otherwise**                                                                                                                                                                      |
|--------|----------------------------------|-------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| A1     | Website live                     | HTTP 200, valid SSL, no off-site redirect       | Down → FAIL (H); blocked (403) → UNKNOWN                                                                                                                                           |
| A2     | Domain age (RDAP)                | Older than 6 months                             | \< 90 days → WARN                                                                                                                                                                  |
| A3     | Real headcount                   | Headcount \> 0, no collapse                     | 0 → WARN; down \> 30% in 6 months → WARN                                                                                                                                           |
| A4     | Real web traffic                 | Monthly visits above a small floor              | Near zero → WARN                                                                                                                                                                   |
| A5     | Recent activity                  | Jobs, news or social posts in the last 6 months | None → WARN                                                                                                                                                                        |
| A6     | Dead-company takeover (headline) | No dormant-then-revived pattern                 | Company 3+ years old AND headcount ≤ 2 for 12+ months AND (domain \< 6 months old OR website story differs from Crustdata's description) → WARN; plus a category change → FAIL (H) |

## Claims vs reality

| **ID** | **Signal**          | **Pass when**                                                      | **Otherwise**                                                      |
|--------|---------------------|--------------------------------------------------------------------|--------------------------------------------------------------------|
| C1     | Employees           | Claimed ÷ observed ≤ 3                                             | \> 3× → WARN; \> 10× → FAIL                                        |
| C2     | Founding year       | Within 2 years                                                     | Off by more → WARN; claims 2+ years with a \< 90-day domain → FAIL |
| C3     | Location            | Claimed HQ country = observed                                      | Mismatch → WARN                                                    |
| C4     | Volume plausibility | Claimed monthly volume ÷ monthly visits ≤ ₹5,000 (D2C start value) | Above → WARN; 10× above → FAIL                                     |
| C5     | Founders real       | Found, currently at this company                                   | Not found → WARN; only at another company → WARN                   |

## Business model (website, read by AI)

| **ID** | **Signal**             | **Pass when**                                                       | **Otherwise**                                                                                                                 |
|--------|------------------------|---------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| B1     | Sells what it declared | Website category matches declared category                          | Clear mismatch → FAIL (H); partial → WARN                                                                                     |
| B2     | No prohibited items    | No gambling, drugs, weapons, adult content, counterfeits or schemes | Found → FAIL (H)                                                                                                              |
| B3     | Required policies      | Refund, terms, privacy and contact pages present                    | Any missing → WARN                                                                                                            |
| B4     | Contact details        | Email or phone plus an address                                      | Missing → WARN                                                                                                                |
| B5     | Real site, not a shell | Products or prices visible; no "coming soon" or lorem ipsum         | Placeholder → FAIL                                                                                                            |
| B6     | Industry risk tier     | Low-risk category                                                   | Medium (subscriptions, travel, digital goods, supplements) → note; high (crypto, betting, forex, pharma, adult) → force REFER |

## Reputation and compliance

| **ID** | **Signal**                 | **Pass when**                                                                              | **Otherwise**                                                                                     |
|--------|----------------------------|--------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------|
| R1     | Adverse media              | No confirmed article about this business alleging fraud, scam, lawsuit or regulator action | Severe → FAIL (H); minor → WARN                                                                   |
| R2     | Review sentiment           | Reviews not overwhelmingly negative                                                        | Very low or a non-delivery pattern → WARN                                                         |
| R3     | Complaint pattern          | No repeated scam complaints                                                                | Repeated → WARN                                                                                   |
| S1     | Business on sanctions list | No match                                                                                   | Strong match (score ≥ 0.9, country agrees) → FAIL (H); possible match (0.7–0.9) → WARN plus REFER |
| S2     | Founder on sanctions list  | No match                                                                                   | Same rule as S1                                                                                   |

## Network (our own application database)

| **ID** | **Signal**             | **Pass when**                                                  | **Otherwise**                                                                       |
|--------|------------------------|----------------------------------------------------------------|-------------------------------------------------------------------------------------|
| N1     | Shared contact details | Phone, email, founder name and address are unique              | Shared with another application → WARN; shared with a rejected one → FAIL (H)       |
| N2     | Shared tracking IDs    | GA, GTM and Meta pixel IDs not seen on other applicants' sites | Same rule as N1 (one operator running several sites)                                |
| N3     | Copy-paste website     | Website text is unique                                         | \> 80% overlap with another applicant's site → WARN; with a rejected one → FAIL (H) |

## Fixed news queries

- "{legal_name}" fraud OR scam

- "{brand or domain}" complaint OR "refund not received"

- "{legal_name}" lawsuit OR court OR penalty OR regulator

- "{founder_name}" "{brand}"

# 5. Decision rules

| **Decision** | **Rule**                                                                                                                                                                                |
|--------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| REJECT       | Any FAIL with severity H (E2, E3, A1, A6-H, B1, B2, R1, S1, S2, N1–N3 linked to a rejected case), or any two other FAILs.                                                               |
| REFER        | Any other FAIL, 2+ WARNs, UNKNOWN on a core check (E1, A3, B1), a high-risk industry tier (B6), or a possible sanctions match. The case file lists exactly what the human should check. |
| APPROVE      | Everything else.                                                                                                                                                                        |

**After the investigation agent:** signals and rules simply run again
with the new evidence. The agent can resolve a WARN (for example by
finding the founder) but cannot overrule a rule.

**Trust score (display only):** 100, minus 25 per high-severity FAIL, 15
per other FAIL, 5 per WARN.

# 6. Fraud-ring linking

Fraudsters rarely apply once. They reuse phones, emails, founders,
website templates and analytics accounts. Checking each application
alone misses this; linking them catches it.

- **Fingerprints stored per application:** normalised phone, email,
  email domain, founder names, address, website domain, tracking IDs
  found in the HTML (GA "G-…" or "UA-…", GTM "GTM-…", Meta pixel ID),
  and a text fingerprint of the website (word shingles).

- **Matching:** exact match on identifiers; overlap similarity on
  website text (above 0.8 counts as a link).

- **Storage:** Neon tables "Application" and "Fingerprint"
  (applicationId, type, value), indexed on (type, value); website-text
  similarity via pg_trgm.

- **UI:** a "Linked applications" panel on the case file with a small
  graph: this application in the middle, linked applications around it,
  each edge labelled with what they share.

- **Demo:** submit a fake brand that reuses the phone number and
  analytics ID of an application rejected earlier. It is flagged
  instantly as linked to a rejected case.

# 7. Follow-up investigation agent

- **Trigger:** decision is REFER, or the company match confidence is
  low.

- **Tools:** Crustdata web search, Crustdata person search, Firecrawl
  scrape. At most 3 tool calls and 30 seconds.

- **Task:** given the open flags (for example "C5: founder not found",
  "E1: match uncertain"), look for evidence that resolves each one.

- **Rules:** every finding must include a URL and a quoted line.
  Findings become new evidence, and signals and rules run again. The
  agent never sets the decision.

- **Built with:** Vercel AI SDK tool calling with Gemini Pro on Vertex.
  No agent framework needed.

- **UI:** an "Agent investigation" timeline on the case file showing
  each search, what it found, and which flag it resolved.

# 8. Monitoring after approval

| **Part**           | **How**                                                                                                                                                                                                                                                                              |
|--------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Scheduled re-check | A "Re-check" job re-runs the collectors for approved businesses, compares with the stored snapshot, and raises alerts.                                                                                                                                                               |
| Alert signals      | M1 headcount down \> 30%; M2 website down; M3 website category changed; M4 new adverse media; M5 founder left the company; M6 new sanctions match.                                                                                                                                   |
| Crustdata watchers | Register a company watch (headcount, funding, news) and a person watch (founder job change) with a webhook to /api/watch. A webhook needs a public URL: deploy to Vercel (Neon works there) or use a tunnel (cloudflared or ngrok). Snapshots are stored in the Neon Snapshot table. |
| Honest demo        | Use Crustdata's real headcount history to replay a company from 6 months ago to today: "here are the alerts TrustGate would have raised." Real data, not staged.                                                                                                                     |
| UI                 | Portfolio page: approved businesses with a status dot and an alert feed.                                                                                                                                                                                                             |

# 9. API and streaming

## Shared types (write these first; every workstream depends on them)

type Status = 'PASS' \| 'WARN' \| 'FAIL' \| 'UNKNOWN';

type Decision = 'APPROVE' \| 'REFER' \| 'REJECT';

interface Evidence { source: string; url?: string; quote?: string; }

interface Signal {

id: string; group: 'E'\|'A'\|'C'\|'B'\|'R'\|'S'\|'N'\|'M';

status: Status; severity: 'H'\|'M'\|'L';

observed?: unknown; expected?: unknown;

reason: string; evidence: Evidence\[\];

}

interface CaseFile {

id: string; application: Application; entity: EntityMatch;

signals: Signal\[\]; decision: Decision; trustScore: number;

summary: string; humanChecklist: string\[\];

investigation?: AgentStep\[\]; links?: NetworkLink\[\];

creditsUsed: number; timingsMs: Record\<string, number\>;

}

## Endpoints

| **Endpoint**                   | **Purpose**                                                                                                       |
|--------------------------------|-------------------------------------------------------------------------------------------------------------------|
| POST /api/verify               | Returns the full CaseFile JSON (for platforms).                                                                   |
| GET /api/verify/stream?id=     | Server-sent events: stage_started, signal, agent_step, decision, summary, done. The UI lights up each check live. |
| GET /api/cases, /api/cases/:id | Review queue and case file.                                                                                       |
| POST /api/cases/:id/review     | A human approves or overrides, with a note (audit trail).                                                         |
| POST /api/recheck/:id          | Monitoring re-check.                                                                                              |
| POST /api/watch                | Crustdata watcher webhook.                                                                                        |
| MCP tool: verify_business      | "Can I trust this business?" for any AI agent; returns decision, score and top reasons.                           |

# 10. Live-demo safeguards

| **Risk**                       | **Safeguard**                                                                                                                                   |
|--------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------|
| Key lacks some endpoints       | Call /account/endpoints at 11:00. Firecrawl covers website reading and backup search.                                                           |
| Slow calls                     | 8–10 second timeout per call; stream progress so each check appears as it finishes.                                                             |
| Website blocks the fetch       | UNKNOWN, never FAIL; retry via Crustdata web fetch.                                                                                             |
| Wi-Fi fails                    | Neon needs internet. Also save each demo case's final CaseFile as a JSON file in /demo; replay mode reads these if the database is unreachable. |
| Rate limits                    | Per-provider limiters and retry on 429 (section 10b).                                                                                           |
| Broken AI JSON                 | zod schema, temperature 0, one retry, then UNKNOWN.                                                                                             |
| Vertex auth fails              | Set up the service account tonight and make one test call. On Vercel, pass the service-account JSON as an env var.                              |
| Prisma migration fails on Neon | Use the pooled URL for the app and the direct URL (directUrl) for migrations.                                                                   |
| Demo company has no data       | Pick 2 candidates per demo case tonight.                                                                                                        |

# 10b. Caching and rate limits

Every external call goes through one helper, cachedCall(provider,
endpoint, params, ttl). Nothing in the app calls Crustdata, Firecrawl or
Gemini directly.

## How the cache works

1.  **Key:** provider + endpoint + a hash of the normalised params
    (lowercased domain, trimmed name).

2.  **Read first:** if a row exists in ApiCache and is younger than its
    TTL, return it. No credits spent.

3.  **Otherwise call, then save:** store the raw response, status,
    fetchedAt and credits used.

4.  **Force refresh:** a refresh=true flag skips the cache (used by
    monitoring re-checks).

5.  **Failures are cached briefly:** a 404 or a blocked site is cached
    for 1 hour so it is not retried in a loop.

## Prisma model

model ApiCache {

key String @id // provider:endpoint:hash

provider String // crustdata \| firecrawl \| gemini \| rdap

endpoint String

params Json

response Json

status Int

creditsUsed Float @default(0)

fetchedAt DateTime @default(now())

expiresAt DateTime

@@index(\[provider, expiresAt\])

}

## Time-to-live by source

| **Source**                        | **TTL**                | **Why**                                                                    |
|-----------------------------------|------------------------|----------------------------------------------------------------------------|
| Crustdata identify / enrich       | 7 days                 | Company data changes slowly                                                |
| Crustdata person search           | 7 days                 | Founders rarely change within a week                                       |
| Crustdata / Firecrawl news search | 24 hours               | News changes daily                                                         |
| Firecrawl map and scrape          | 24 hours               | Websites change, but not by the hour                                       |
| RDAP domain age                   | 30 days                | Registration date never changes                                            |
| Gemini classifier output          | Same as its input page | Keyed on a hash of the page text, so identical text is never re-classified |
| Sanctions list                    | Static                 | Loaded once into Neon                                                      |

## Rate limits per provider

| **Provider**          | **Limit to respect**                                                                        | **How**                                                                                                                   |
|-----------------------|---------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------|
| Firecrawl (free plan) | 1,000 credits a month; 2 concurrent requests; about 10 scrape, map or search calls a minute | p-limit(2) plus a token bucket of 10 per minute; at most 4 pages per site (home, contact, refund, terms, chosen via /map) |
| Crustdata             | Rate-limited per API key                                                                    | p-limit(3); read the 429 response and back off                                                                            |
| Gemini on Vertex      | Project quota                                                                               | p-limit(4); Flash for classifiers                                                                                         |

- **On 429 (too many requests):** wait for the Retry-After header (or 3
  seconds), retry once, then return UNKNOWN for that signal.

- **Spread the load:** if Firecrawl is rate-limited, fetch remaining
  pages with Crustdata web fetch.

- **Budget meter:** sum creditsUsed per provider and show it in the UI
  footer. This is also the "credits per check" number for the pitch.

## Budget (Firecrawl free plan)

About 8 Firecrawl credits per business (1 map, up to 4 scrapes, 1
search) ≈ 120 uncached checks per 1,000 credits. Throughput is about 1–2
businesses a minute uncached, so caching and fixtures are required.
Hobby (about \$16–19 a month, 5,000 credits, 5 concurrent browsers)
removes the limit if needed.

## Fixtures, warm-up and replay

- **Development:** USE_FIXTURES=1 makes cachedCall read
  fixtures/\*.json, so coding agents never hit live APIs while building.

- **Warm-up at 3:30 PM:** run scripts/run-testset.ts once to fill the
  cache for all 15 test cases and the demo cases.

- **Replay:** save each demo CaseFile to demo/\*.json. If Neon or the
  Wi-Fi fails, REPLAY=1 serves these files.

- **One live run on stage:** check one new company live to prove it is
  real; everything else comes from the warm cache.

# 11. Tech stack and code layout

| **Layer**               | **Choice**                                                                                                                      |
|-------------------------|---------------------------------------------------------------------------------------------------------------------------------|
| App                     | Next.js (App Router) + TypeScript; Tailwind + shadcn/ui                                                                         |
| Database                | Neon (Postgres) with Prisma ORM; pg_trgm extension for fuzzy matching                                                           |
| Company, people, news   | Crustdata API                                                                                                                   |
| Websites, backup search | Firecrawl (/map, /scrape, /search)                                                                                              |
| AI                      | Gemini on Vertex via Vercel AI SDK (@ai-sdk/google-vertex): Flash for classifiers and narrator, Pro for the investigation agent |
| Decisions               | Deterministic signals and rules in plain TypeScript                                                                             |
| Other                   | zod (schemas), p-limit (concurrency), RDAP via fetch, @modelcontextprotocol/sdk (MCP tool)                                      |
| Hosting                 | Local for the demo; Vercel if you need a public URL for watcher webhooks                                                        |

## Deterministic vs AI

- **Plain code:** company match, email-domain match, website live,
  domain age, headcount and traffic checks, claims-vs-reality math,
  policy pages found, tracking-ID extraction, fraud-ring matching,
  sanctions similarity, the rules and the score.

- **Gemini:** what the website actually sells, prohibited items,
  placeholder detection, news relevance and severity, the summary, and
  the investigation agent.

## Prisma and Neon notes

- DATABASE_URL = Neon pooled connection; DIRECT_URL = Neon direct
  connection, set as directUrl in schema.prisma for migrations.

- Run once: CREATE EXTENSION IF NOT EXISTS pg_trgm; plus trigram indexes
  on Sanctions.name and Application.websiteText.

- Prisma cannot call similarity() natively: use prisma.\$queryRaw for
  sanctions and website-text matching.

- Models: ApiCache, Application, Fingerprint, CaseFile, Signal (or JSON
  on CaseFile), Review, Snapshot, Alert, Sanction.

## Environment variables

DATABASE_URL Neon pooled

DIRECT_URL Neon direct

CRUSTDATA_API_KEY event key (self-serve key for testing tonight)

FIRECRAWL_API_KEY

GOOGLE_VERTEX_PROJECT

GOOGLE_VERTEX_LOCATION

GOOGLE_APPLICATION_CREDENTIALS (or service-account JSON env var on
Vercel)

## Code layout

prisma/schema.prisma all tables (owner: WS1)

lib/types.ts shared contracts (owner: you)

lib/db.ts Prisma client

lib/cache.ts cachedCall(): cache, TTLs, limiters, 429 retry, credit
meter

lib/collectors/crust.ts identify, enrich, person search, web search

lib/collectors/website.ts Firecrawl map + scrape, tracking IDs, RDAP

lib/collectors/sanctions.ts pg_trgm match

lib/collectors/network.ts fingerprints + lookup

lib/signals/\*.ts one file per group (E, A, C, B, R, S, N, M)

lib/rules.ts decision + score

lib/llm/vertex.ts Gemini model setup

lib/llm/classify.ts website + news classifiers

lib/llm/narrator.ts summary

lib/agent/investigate.ts follow-up agent

lib/pipeline.ts runs everything, emits stream events

app/api/... endpoints (section 9)

app/(ui)/... form, case file, queue, portfolio, accuracy

mcp/server.ts MCP tool

fixtures/\*.json real API responses saved at 11:15

demo/\*.json final demo case files for replay

scripts/load-sanctions.ts load OpenSanctions into Neon

scripts/run-testset.ts accuracy run

# 12. Multi-agent build plan

With several coding agents you can build all of this in parallel, but
only if they do not collide. Three rules:

1.  **Contracts first.** You write lib/types.ts and save real API
    responses to fixtures/ before anyone else starts. Only you change
    types.ts.

2.  **One agent, one folder.** No two agents edit the same file. Each
    works on its own git branch; merge every 45 minutes.

3.  **Build against fixtures.** The signals and UI agents use saved
    JSON, so they never wait on the collectors or burn credits.

| **Workstream** | **Owns**                                                                       | **Delivers**                                                                                                                 |
|----------------|--------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------|
| WS0 · You      | types.ts, fixtures, pipeline.ts, merging                                       | Contracts by 11:40; integration; final say on thresholds.                                                                    |
| WS1 · Data     | prisma/, lib/db.ts, lib/cache.ts, lib/collectors/\*, scripts/load-sanctions.ts | Prisma schema and migration, cachedCall() first (by 12:15), then all collectors with timeouts and fallbacks, sanctions load. |
| WS2 · Brain    | lib/signals/\*, rules.ts                                                       | All signals plus unit tests on fixtures; network matching logic.                                                             |
| WS3 · AI       | lib/llm/\*, lib/agent/\*                                                       | Gemini setup, classifiers, narrator, investigation agent.                                                                    |
| WS4 · UI       | app/(ui)/\*                                                                    | Form, streaming case file, review queue, links graph, portfolio, accuracy panel.                                             |
| WS5 · Ops      | app/api/\*, mcp/, scripts/                                                     | Endpoints, SSE, replay mode, watcher webhook, MCP server, test-set runner.                                                   |

## Timeline (11:00–5:00)

| **Time**    | **Milestone**                                                                                      |
|-------------|----------------------------------------------------------------------------------------------------|
| 11:00–11:40 | WS0: check endpoint access, save fixtures, write types.ts. Hand each agent its brief and this doc. |
| 11:40–1:30  | WS1–WS5 build in parallel against fixtures.                                                        |
| 1:30        | Checkpoint 1: one real company end to end (ring the bell).                                         |
| 1:30–3:00   | Network, sanctions, investigation agent, monitoring, MCP.                                          |
| 3:00        | Checkpoint 2: feature complete. Nothing new after this.                                            |
| 3:00–3:30   | Fix bugs from checkpoint 2.                                                                        |
| 3:30–4:00   | Warm-up: run the test set once to fill the cache; tune thresholds.                                 |
| 4:00–4:30   | Cache the demo cases, check replay mode, polish the UI.                                            |
| 4:30–5:00   | Freeze. Rehearse the demo twice.                                                                   |

# 13. Test set and accuracy

Prepare tonight (planning, not code): 15 applications with the expected
answer for each.

| **Type**              | **Count** | **How to make it (honest test data)**                                                            |
|-----------------------|-----------|--------------------------------------------------------------------------------------------------|
| Genuine businesses    | 6         | Real Indian D2C brands and startups with true details → APPROVE                                  |
| Inflated claims       | 2         | Real small companies with 10× claimed headcount and volume → REFER                               |
| Thin footprint        | 1         | A real tiny business with almost no data → REFER                                                 |
| Category mismatch     | 2         | Declared category differs from what the real website sells → REJECT                              |
| Dead-company takeover | 2         | A real dormant company's name paired with a different, newly registered domain → REFER or REJECT |
| Sanctions hit         | 1         | A business name taken from the sanctions list → REJECT                                           |
| Fraud ring            | 1         | Re-uses contact details from a rejected test case → REJECT                                       |

**Show on stage:** "15 test cases: X correct, 0 genuine businesses
wrongly rejected, average Y seconds and Z credits per check." Put this
on an Accuracy page in the UI.

# 14. Demo script (3 minutes)

| **Time** | **What you show**                                                                                                                    |
|----------|--------------------------------------------------------------------------------------------------------------------------------------|
| 0:00     | Dodo story and the problem (one sentence each).                                                                                      |
| 0:20     | Case 1, genuine brand: checks light up live → APPROVE in under a minute.                                                             |
| 0:45     | Case 2, category mismatch: B1 fails with the website quote → REJECT.                                                                 |
| 1:05     | Case 3, dead-company takeover: years of near-zero headcount plus a new domain → caught. "Only possible with Crustdata's history."    |
| 1:30     | Case 4, fraud ring: shares a phone number and analytics ID with case 2 → linked graph appears.                                       |
| 1:50     | Case 5, REFER: the investigation agent resolves one flag live, timeline visible.                                                     |
| 2:15     | Monitoring replay plus the MCP tool: an AI agent asks "can I trust this business?"                                                   |
| 2:35     | Accuracy slide line, then the close: "Every platform onboarding businesses needs this, and soon every AI agent paying one will too." |

# 15. Tonight's checklist (planning and setup only, no project code)

1.  Crustdata: sign up for a self-serve account (free credits), call
    /account/endpoints, run identify + enrich on 2 demo companies, and
    note exact field names (especially headcount history, web traffic,
    founders, description). Keep it to 10–15 calls.

2.  Neon: create the project, run CREATE EXTENSION pg_trgm, keep both
    connection strings.

3.  Vertex: set up the service account, project and region; make one
    Gemini test call.

4.  Firecrawl: get the key; try /map and /scrape on one brand site in
    their playground, and one site:reddit.com search.

5.  OpenSanctions: download the sanctions dataset after checking the
    licence terms.

6.  Pick 2 candidate companies per demo case and fill in the 15 test
    applications.

7.  Write a short brief for each coding agent: workstream, owned files,
    doc sections to follow, and the Crustdata field names you noted.

8.  Sketch the case-file screen. Rehearse the Dodo opener once. Sleep.

# 16. Judge questions

- **"No government registry checks?"** By design. Registry checks are a
  solved commodity (Middesk, Signzy). We automate the manual
  investigation on top. Registry APIs plug in as more signals.

- **"Tiny businesses with no data?"** A thin footprint goes to REFER
  with a checklist, never auto-approve. The agent looks for other proof
  first.

- **"Isn't the AI a black box?"** The AI reads and writes; fixed rules
  decide; every signal links to evidence.

- **"How accurate is it?"** Point to the test-set result.

- **"How is this different from TrueBiz?"** Live people and company
  history (dead-company takeover), fraud-ring linking, and one API or
  MCP call that any AI agent can use.

- **"Why no agent framework?"** The pipeline is fixed, so plain code is
  faster and auditable. LangGraph becomes useful in production for
  long-running cases and retries.

- **"What did you reuse?"** List the open-source libraries used (event
  rule).

# Sources

- Middesk review insights: docs.middesk.com/review-insights

- TrueBiz Web Presence Review:
  truebiz.io/blog/web-presence-review-launch

- TrueBiz graph networks: truebiz.io/blog/graph-network

- TrueBiz Visa case study: truebiz.io/blog/visa-case-study

- Parcha on Alloy: alloy.com/partners/parcha

- LegitScript merchant monitoring:
  legitscript.com/solutions/merchant-monitoring

- Sardine merchant risk: sardine.ai/merchant-risk

- Ballerine (open source):
  techcrunch.com/2023/05/23/ballerine-brings-open-source-to-banks-risk-and-identity-decision-making

- Dodo Payments, Merchant Underwriting Explained:
  dodopayments.com/blogs/merchant-underwriting-explained

- Stripe website checklist:
  docs.stripe.com/get-started/checklist/website

- OpenSanctions free and non-commercial use:
  opensanctions.org/docs/commercial/exemption

- OpenSanctions matching API: opensanctions.org/docs/api/matching

- Crustdata credits and self-serve access:
  docs.crustdata.com/general/credits, docs.crustdata.com/general/pricing

- Firecrawl search endpoint:
  docs.firecrawl.dev/api-reference/endpoint/search

- Firecrawl pricing and rate limits: firecrawl.dev/pricing,
  docs.firecrawl.dev/rate-limits

- Crustdata API reference:
  docs.crustdata.com/openapi-specs/2025-11-01/introduction

- Crustdata watchers:
  docs.crustdata.com/watcher-docs/discovery/introduction

- Crustdata credit costs: usagepricing.com/blueprint/crustdata
