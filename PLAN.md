# TrustGate build plan

Tasks run in phases. Within a phase, tasks in the same **parallel group** have no overlapping files and may run at the same time (max 3). Every task is done only when its acceptance checks pass **and** `npm run verify` is green.

Signal IDs, thresholds and decision rules: `docs/DESIGN.md` sections 4–5. Caching: section 10b. API endpoints and streaming: section 9.

---

## Phase 0 — Foundation (sequential)

### T01 · Scaffold
- **Owns:** project root config, `app/layout.tsx`, `app/globals.css`, `components/ui/*` (shadcn), `vitest.config.ts`, `.gitignore`, `package.json` scripts
- **Do:** Next.js App Router + TS strict, Tailwind, shadcn/ui, vitest, Prisma client, `@ai-sdk/google-vertex`, `ai`, zod, p-limit, cheerio, `@modelcontextprotocol/sdk`. Scripts: `dev`, `build`, `typecheck`, `lint`, `test`, `verify`, `smoke` (placeholder until T11). `.gitignore` covers `.env*`, `data/*` (except `data/README.md`), `node_modules`.
- **Accept:** `npm run verify` green; `npm run dev` serves a placeholder home page; `git init` done with a first commit.

### T02 · API discovery
- **Owns:** `fixtures/*`, `docs/API_NOTES.md`, `scripts/discover.ts`
- **Do:** with real keys, call once each: Crustdata `/account/endpoints`, `/company/identify`, `/company/enrich` (fields: basic info, headcount incl. history, web traffic, funding, founders/CXOs, reviews, description, founding year, HQ), `/person/search` (name + company), `/web/search/live` (one news query), `/web/enrich/live`; Firecrawl `/map`, `/scrape` (one page), `/search` (one `site:reddit.com` query); RDAP for one domain; one Gemini Flash `generateObject` call. Use 2 real Indian D2C companies. Save each raw response to `fixtures/<provider>.<endpoint>.<slug>.json`.
- **Write `docs/API_NOTES.md`:** which endpoints the key can access, exact request shapes, the **exact response field paths** each signal will read (especially headcount history, web traffic, founders, description, founding year, HQ country), credit cost per call if returned, and anything that surprised you.
- **Accept:** a fixture for every call above (or a note saying why one is unavailable); API_NOTES lists a field path for every signal in DESIGN section 4 that reads Crustdata or Firecrawl.

### T03 · Contracts (orchestrator does this one directly)
- **Owns:** `lib/types.ts`, `prisma/schema.prisma`, `lib/config/thresholds.ts`, `lib/signals/index.ts` (empty registry), `lib/db.ts`
- **Do:** types from DESIGN section 9 (Status, Decision, Severity, Evidence, Signal, Application, EntityMatch, CaseFile, AgentStep, NetworkLink, StreamEvent union). Prisma models: ApiCache (section 10b), Application, Fingerprint (indexed on type+value), CaseFile (signals as Json), Review, Snapshot, Alert, Sanction (name + trigram index). Migration with `CREATE EXTENSION IF NOT EXISTS pg_trgm`. Every threshold from DESIGN sections 4–5 as a named constant.
- **Accept:** `prisma migrate dev` succeeds on Neon; `npm run verify` green.

### T04 · cachedCall
- **Owns:** `lib/cache.ts`, `lib/http.ts`
- **Do:** `cachedCall({provider, endpoint, params, ttlSeconds, fetcher, refresh?})` per DESIGN 10b: normalised key + hash; read-through cache in ApiCache; TTLs per provider; failures cached 1 hour; per-provider limiters (Firecrawl p-limit(2) + 10/min token bucket; Crustdata p-limit(3); Gemini p-limit(4)); 10 s timeout; 429 → wait Retry-After (or 3 s), retry once, then throw a typed `ProviderUnavailable`; credit meter (sum `creditsUsed` per provider); `USE_FIXTURES=1` maps calls to fixture files.
- **Accept:** unit tests (mocked fetch + test DB or in-memory adapter) for: cache hit, TTL expiry, refresh flag, 429 retry then success, 429 twice → ProviderUnavailable, timeout, fixture mode.

---

## Phase 1 — Building blocks (parallel group A, after T04)

### T05 · Crustdata collector
- **Owns:** `lib/collectors/crust.ts`
- **Do:** `identifyCompany(app)`, `enrichCompany(id)`, `searchFounders(names, company)`, `searchNews(name, domain, founder)` (the 4 fixed queries from DESIGN 4 + Reddit query via Firecrawl `/search` as fallback/extra), all through cachedCall, returning typed evidence objects using API_NOTES field paths.
- **Accept:** tests in fixture mode for each function, including "no match" and "provider unavailable" paths.

### T06 · Website collector
- **Owns:** `lib/collectors/website.ts`
- **Do:** Firecrawl `/map` → choose at most 4 pages (home, contact, refund/returns, terms) by URL/path heuristics → `/scrape` → text; fallback to Crustdata web fetch when Firecrawl fails; extract: liveness (status, SSL, final domain), contact details (emails, phones, address), policy pages found, tracking IDs (GA `G-`/`UA-`, `GTM-`, Meta pixel), word shingles for similarity; domain age via RDAP.
- **Accept:** fixture-mode tests for page picking, extraction of each item, blocked-site → UNKNOWN path.

### T07 · Signals E, A1–A5, C
- **Owns:** `lib/signals/entity.ts`, `lib/signals/alive.ts`, `lib/signals/claims.ts`
- **Do:** pure functions `(application, evidence, thresholds) => Signal` for E1–E3, A1–A5, C1–C5 exactly as DESIGN section 4.
- **Accept:** table-driven tests: at least one PASS, WARN, FAIL and UNKNOWN case per signal, using fixtures.

### T08 · AI layer
- **Owns:** `lib/llm/vertex.ts`, `lib/llm/classify.ts`, `lib/llm/narrator.ts`
- **Do:** Vertex model setup (Flash + Pro ids from env with sensible defaults). `classifyWebsite(text)` → `{actualCategory, matchesDeclared: yes|partial|no, prohibitedItems[], policiesPresent{refund,terms,privacy,contact}, isPlaceholder, riskTier: low|medium|high, quotes[]}`. `classifyNewsItem(item, business)` → `{aboutThisBusiness, adverse, severity: none|minor|severe, quote}`. `narrate(caseFile)` → 3–5 sentences using only signal data. Flat zod schemas, temperature 0, one retry then null. All via cachedCall keyed on a hash of the input text.
- **Accept:** tests with a mocked model (valid JSON, invalid JSON → retry → null); one live smoke call per function recorded in the task report.

### T09 · UI shell (static)
- **Owns:** `app/page.tsx`, `app/apply/*`, `app/cases/*`, `app/queue/*`, `components/case/*`, `components/layout/*`
- **Do:** application form (fields from DESIGN section 3 input example); case-file page rendering a CaseFile from a static fixture: decision banner with trust score, check list grouped by signal group with ✅/⚠️/❌/❔, reasons and evidence links/quotes, human checklist, credits and timings footer; review-queue table. Clean, professional look.
- **Accept:** pages render with the fixture; `npm run build` succeeds.

---

## Phase 2 — First end to end (sequential)

### T10 · Signals B1–B5, R1–R3 + rules
- **Owns:** `lib/signals/business.ts`, `lib/signals/reputation.ts`, `lib/rules.ts`
- **Do:** B and R signals from classifier outputs; `decide(signals)` → `{decision, trustScore, humanChecklist}` exactly per DESIGN section 5.
- **Accept:** tests per signal; rule tests covering every REJECT/REFER/APPROVE branch.

### T11 · Pipeline + API (orchestrator integrates; builder implements routes)
- **Owns (builder):** `app/api/verify/route.ts`, `app/api/verify/stream/route.ts`, `app/api/cases/*`, `scripts/smoke.ts`
- **Do:** `lib/pipeline.ts` (orchestrator): normalise → identify → collectors in parallel (`Promise.allSettled`) with early stop when the site is dead → signals → rules → narrator → persist Application + CaseFile; emits StreamEvents. Routes per DESIGN section 9; SSE events `stage_started, signal, decision, summary, done`. `npm run smoke -- <domain>` prints the summary.
- **Accept:** integration test in fixture mode produces a full CaseFile; **live smoke on 1 real company** completes in < 60 s with no crash. → **Checkpoint 1.**

### T12 · Live UI
- **Owns:** `components/case/*`, `app/apply/*`, `app/cases/*`, `app/queue/*`, `app/api/cases/[id]/review/route.ts`
- **Do:** form submits to verify and opens the case page, which subscribes to the SSE stream so checks appear one by one; queue reads from DB; reviewer can approve/override with a note.
- **Accept:** tester runs the dev server, submits one fixture-mode application, and confirms the case page fills and the queue updates.

---

## Phase 3 — Differentiators (parallel group B)

### T13 · A6 dead-company takeover + B6 industry tier
- **Owns:** `lib/signals/takeover.ts`, `lib/signals/industry.ts`
- **Accept:** tests with a crafted dormant-company fixture (old founding year, flat ~0 headcount history, new domain) → WARN, plus category change → FAIL(H); B6 high tier forces REFER via rules.

### T14 · Fraud-ring linking
- **Owns:** `lib/collectors/network.ts`, `lib/signals/network.ts`, `components/network/*`, `app/api/cases/[id]/links/route.ts`
- **Do:** store fingerprints per application; N1–N3 per DESIGN section 6; links panel with a small graph (application in the middle, linked ones around, edges labelled by what they share).
- **Accept:** test: two applications sharing a phone and tracking ID → linked; linked to a rejected case → FAIL(H).

### T15 · Sanctions
- **Owns:** `scripts/load-sanctions.ts`, `lib/collectors/sanctions.ts`, `lib/signals/sanctions.ts`
- **Do:** load OFAC SDN (CSV) and UN consolidated list (XML) from `/data` into Sanction; S1/S2 with `similarity()` via `$queryRaw` and DESIGN thresholds.
- **Accept:** test: an exact listed name → FAIL(H); a near name → WARN; a normal brand → PASS. If `/data` files are missing, log it and make S1/S2 return UNKNOWN.

### T16 · Investigation agent
- **Owns:** `lib/agent/investigate.ts`, `components/agent/*`
- **Do:** runs only for REFER or low-confidence matches; Gemini Pro with tools (Crustdata web search, Crustdata person search, Firecrawl scrape); max 3 tool calls, 30 s; every finding has URL + quote; returns new evidence; pipeline re-runs signals and rules. Timeline UI.
- **Accept:** mocked-model test of the loop and limits; one live run on a REFER case recorded in the report.

---

## Phase 4 — Platform features (parallel group C)

### T17 · Monitoring
- **Owns:** `lib/monitor/*`, `app/api/recheck/[id]/route.ts`, `app/api/watch/route.ts`, `app/portfolio/*`
- **Do:** Snapshot on approval; re-check with `refresh=true` and diff → M1–M6 alerts; history replay using Crustdata headcount history ("alerts we would have raised over the last 6 months"); watcher webhook endpoint; portfolio page.
- **Accept:** test: a snapshot diff with a 40% headcount drop raises M1; replay produces a timeline from fixture history.

### T18 · MCP tool
- **Owns:** `mcp/server.ts`
- **Do:** `verify_business` tool wrapping the pipeline; returns decision, score, top 3 reasons with evidence.
- **Accept:** a script calls the tool against a fixture company and prints the result.

### T19 · Test set + Accuracy page
- **Owns:** `scripts/run-testset.ts`, `testset/*`, `app/accuracy/*`
- **Do:** read `testset/cases.json` (readable version: `TESTSET.md`); run case 10 before case 15; run all cases; compare with expected; show correct count, genuine businesses wrongly rejected, average seconds and credits per check.
- **Accept:** runs end to end in fixture mode; Accuracy page renders the latest run.

### T20 · Replay mode + demo export
- **Owns:** `lib/replay.ts`, `scripts/export-demo.ts`, `demo/*`
- **Do:** export chosen CaseFiles to `demo/*.json`; `REPLAY=1` serves them (including a simulated stream with realistic delays) if the DB or network is unavailable.
- **Accept:** with `REPLAY=1` and no DB, the case page still streams a demo case.

---

## Phase 5 — QA and demo (from 15:00 IST at the latest)

### T21 · End-to-end QA
- **Owns:** bug fixes anywhere (orchestrator assigns each fix to a builder with explicit files)
- **Do:** warm the cache by running the full test set live; tune thresholds in `thresholds.ts`; tester runs a UI walkthrough of the demo script (DESIGN section 14) and lists bugs; fix in priority order; export demo cases.
- **Accept:** test set run recorded on the Accuracy page; every demo case works from a warm cache and in replay mode.
