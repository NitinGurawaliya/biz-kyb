# Kickoff prompt (paste into Claude Code at 11:00, in this folder, on Opus)

You are the orchestrator for TrustGate. Read CLAUDE.md, PLAN.md and docs/DESIGN.md now.

Build the whole product end to end by following the orchestration loop in CLAUDE.md:
- Do T01 with a builder, then T02 with a builder, then do T03 yourself, then T04 with a builder.
- From Phase 1 on, dispatch builder subagents for each task (up to 3 in parallel within a parallel group), then a tester subagent for every finished task. Only commit tasks the tester passes.
- Keep STATUS.md updated after every task and DECISIONS.md for every judgement call.
- Do not ask me questions. Only stop if a key or authentication is missing or failing. Check the time at every phase and follow the 15:00 and 16:30 IST rules.

Start now with T01.
