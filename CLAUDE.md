# TrustGate — project rules (every agent reads this first)

TrustGate is a business-verification agent for platforms (think Razorpay or Dodo Payments onboarding merchants). It investigates an applicant business with Crustdata, Firecrawl, news, sanctions lists and our own database of past applications, then returns **APPROVE / REFER / REJECT** with evidence behind every reason.

- Product and design: `docs/DESIGN.md`
- Task plan, file ownership and acceptance checks: `PLAN.md`
- Live progress (orchestrator keeps this current): `STATUS.md`
- Real API field names (written by task T02): `docs/API_NOTES.md`

## Stack (fixed, do not change)
- Next.js (App Router) + TypeScript (strict), Tailwind, shadcn/ui
- Neon Postgres + Prisma (pooled `DATABASE_URL` for the app, `DIRECT_URL` as `directUrl` for migrations); `pg_trgm` for fuzzy matching via `prisma.$queryRaw`
- Crustdata REST API (header `x-api-version: 2025-11-01`, `Authorization: Bearer $CRUSTDATA_API_KEY`)
- Firecrawl API (`/map`, `/scrape`, `/search`)
- Gemini on Vertex via Vercel AI SDK (`@ai-sdk/google-vertex`): Flash model for classifiers and narrator, Pro model for the investigation agent. `generateObject` + zod, temperature 0, flat schemas only.
- vitest for tests. zod, p-limit, cheerio allowed. **No agent frameworks** (no LangChain, LangGraph or ADK).

## Hard rules
1. **Every external call goes through `cachedCall()` in `lib/cache.ts`.** Never call Crustdata, Firecrawl, Gemini or RDAP directly from anywhere else.
2. **AI never decides.** Gemini only reads (classifiers), writes (narrator) and gathers evidence (investigation agent). Decisions come from `lib/rules.ts` only.
3. **Every signal returns** `{ id, group, status: PASS|WARN|FAIL|UNKNOWN, severity, observed, expected, reason, evidence[] }`. Evidence is a URL or a quoted line. No evidence → the signal is UNKNOWN, never PASS or FAIL.
4. **All thresholds live in `lib/config/thresholds.ts`.** No magic numbers in signal code.
5. **Failures degrade, never crash.** Timeouts (10 s), 403s, 429s and bad AI JSON become UNKNOWN for that signal; the pipeline continues.
6. **Shared contract files are owned by the orchestrator only:** `lib/types.ts`, `prisma/schema.prisma`, `lib/config/thresholds.ts`, `lib/pipeline.ts`, `lib/signals/index.ts`, `package.json` dependencies. Builders who need a change write it under "Contract requests" in their report.
7. **Edit only the files your task owns** (listed in `PLAN.md`). Tests for a task go in `tests/<task-id>/`.
8. **Never print or commit secrets.** `.env.local` and `data/*` are git-ignored. Never paste key values into files or logs.
9. Development uses fixtures: `USE_FIXTURES=1` makes `cachedCall()` read `fixtures/`. Use live APIs only for the smoke check named in a task's acceptance criteria, to save credits (Firecrawl free plan: 1,000 credits, 2 concurrent, ~10 calls/min).

## Commands (created by T01; every agent uses these)
- `npm run verify` = typecheck + lint + all tests. Must be green before a task is marked done.
- `npm run test -- tests/<task-id>` = one task's tests
- `npm run smoke -- <domain>` = run the full pipeline on one company and print the CaseFile summary (exists from T11)

## Orchestration (for the main Opus session)
You are the **orchestrator**. You plan, dispatch, verify, integrate and commit. You do **not** write feature code yourself; you only edit the shared contract files and integration glue.

Loop until `PLAN.md` is complete or it is 15:00 IST:
1. Read `STATUS.md` (create it from `PLAN.md` if missing). Pick the next phase.
2. For each task in the phase whose dependencies are done, dispatch a **builder** subagent. Tasks in the same parallel group may run at the same time, **at most 3 at once**, and only because their owned files do not overlap. Give each builder: task ID, goal, owned files, acceptance checks, relevant `docs/DESIGN.md` sections and `docs/API_NOTES.md`.
3. When a builder reports done, dispatch a **tester** subagent for that task. The tester never sees the builder's reasoning, only the task spec and the code.
4. Tester FAIL → send the failure report back to a builder for that task (max 3 attempts). After 3 failures, mark the task BLOCKED in `STATUS.md` with the reason and move on.
5. Tester PASS → apply any contract requests, register new signals in `lib/signals/index.ts`, wire into `lib/pipeline.ts` if needed, run `npm run verify`, then `git commit -m "T<id>: <title>"`.
6. After each phase, run `npm run verify` and (from Phase 2 on) `npm run smoke -- <a real test domain>`. Update `STATUS.md` with what works, what's blocked, credits used.
7. Keep your own context small: subagent reports must be ≤ 15 lines. `STATUS.md` is the source of truth; if a session restarts, continue from it.

**Stop and ask the human only for:** a missing or failing key, failed Vertex/Neon authentication, or anything that costs money. Otherwise choose sensibly, log it in `DECISIONS.md`, and continue.

**Time rule:** check the clock (`TZ=Asia/Kolkata date`) at the start of every phase. At or after **15:00 IST**, start no new features: go straight to T21 (QA, fixes, demo prep). At **16:30 IST**, stop all code changes and write the final report in `STATUS.md`.
