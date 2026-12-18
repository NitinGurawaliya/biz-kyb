# TrustGate build status

_Orchestrator keeps this current. Source of truth if a session restarts._

> **Timing rules suspended by the user** (no 15:00 freeze / 16:30 stop). Work through PLAN.md in order. See DECISIONS.md.

## Environment check (2026-12-19 ~04:00 IST)
- Vertex: SA token OK; `GEMINI_FLASH_MODEL` and `GEMINI_PRO_MODEL` both answer (location `global`).
- Crustdata: key valid. Enabled: `/company/identify` (0.2 cr, 5 rpm), `/company/enrich` (2 cr, 5 rpm), `/company/search`, `/person/search` (0.03 cr, 5 rpm), `/person/enrich`, `/web/search/live` (1 cr, 10 rpm), `/web/enrich/live` (1 cr, 10 rpm), `/job/search`, `/social_post/search`. Disabled: all `*/professional_network/*/live`, `/employee_review/enrich`, batch endpoints.
- Firecrawl: 1,400 credits remaining (v2 API).
- Neon: pooled and direct hosts reachable (sslmode=require). Migration auth checked in T03.

## Tasks
| Task | Status | Notes |
|---|---|---|
| T01 Scaffold | IN PROGRESS | |
| T02 API discovery | TODO | |
| T03 Contracts | TODO | orchestrator |
| T04 cachedCall | TODO | |
| T05 Crustdata collector | TODO | |
| T06 Website collector | TODO | |
| T07 Signals E/A/C | TODO | |
| T08 AI layer | TODO | |
| T09 UI shell | TODO | |
| T10 Signals B/R + rules | TODO | |
| T11 Pipeline + API | TODO | |
| T12 Live UI | TODO | |
| T13 Takeover + industry | TODO | |
| T14 Fraud-ring linking | TODO | |
| T15 Sanctions | TODO | |
| T16 Investigation agent | TODO | |
| T17 Monitoring | TODO | |
| T18 MCP tool | TODO | |
| T19 Test set + Accuracy | TODO | |
| T20 Replay + demo export | TODO | |
| T21 QA | TODO | |

## Credits used (live)
- Crustdata: 0 (account/endpoints only)
- Firecrawl: 0
- Gemini: 2 tiny test calls
