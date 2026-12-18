# Decisions log

- **2026-12-19 04:00 IST** — **User override:** ignore all timing rules in CLAUDE.md, PLAN.md, DESIGN.md and KICKOFF.md (no 15:00 feature freeze, no 16:30 stop, no kickoff times). Work through PLAN.md in order until done.
- **2026-12-19 04:10 IST** — **User request:** after the pipeline works, the orchestrator personally live-tests every company in `testset/cases.json` (Crustdata + Firecrawl + Gemini), compares with expected decisions, fixes/tunes, and records results in STATUS.md.
- **2026-12-19 04:00 IST** — Crustdata `/company/identify`, `/company/enrich` and `/person/search` are limited to 5 req/min on this key (web search/fetch 10 rpm). T04's Crustdata limiter must add a per-endpoint token bucket on top of p-limit(3), or the pipeline will hit 429s on parallel runs.
- **2026-12-19 04:00 IST** — Firecrawl key is on API v2 (`/v1/team/credit-usage` returns 410). Collectors use `https://api.firecrawl.dev/v2/*`.
- **2026-12-19 04:00 IST** — `/employee_review/enrich` is disabled on the Crustdata key; R2 (review sentiment) must rely on reviews inside `/company/enrich` if present, else UNKNOWN.
