# TrustGate agent kit

One Opus orchestrator plans and integrates; Sonnet builder agents implement one task each (up to 3 in parallel); a Sonnet tester agent independently checks every task before it is committed.

## What is in here
- `CLAUDE.md` — project rules + the orchestration loop (Claude Code loads this automatically)
- `PLAN.md` — 21 tasks in 6 phases with owned files and acceptance checks
- `docs/DESIGN.md` — the full product design (v4), with build overrides at the top
- `.claude/agents/builder.md`, `.claude/agents/tester.md` — the two subagents (model: sonnet)
- `.claude/settings.json` — orchestrator model (opus), edit auto-accept, allowed commands, and denies reading `.env*`, `git push` and `rm -rf`
- `KICKOFF.md` — the one prompt to start everything
- `TESTSET.md` + `testset/cases.json` — 15 ready test cases (fill in case 9 with your own side project)
- `.env.example`, `data/README.md` (sanctions files go in `data/`)

## Before 11:00
1. Unzip this folder where you will build. Copy `.env.example` to `.env.local` and fill in every key.
2. Put the service-account JSON **outside** this folder and point `GOOGLE_APPLICATION_CREDENTIALS` at it.
3. Download the OFAC SDN CSV and UN consolidated XML into `data/` (see `data/README.md`). Optional.
4. Fill in case 9 in `testset/cases.json` (and `TESTSET.md`) with your own side project.
5. Make sure Node 20+ is installed, Claude Code is updated, and you are signed in.

## At 11:00
1. Open a terminal in this folder and run `claude`. Check `/model` shows Opus (or switch to Fable for the orchestrator if you prefer).
2. Paste the prompt from `KICKOFF.md`.
3. Leave it running. Every 30–45 minutes, read `STATUS.md`. If it has stopped, type `continue from STATUS.md`.

## If it asks for permission a lot
The allow-list covers npm, npx, node, git and curl. If a prompt still appears for a safe command, choose "always allow". For a fully unattended run you can start Claude Code in auto mode if your setup offers it, but keep the deny rules in place.

## Your job during the day
- Watch `STATUS.md`, answer key or auth problems, and check the 1:30 checkpoint (one real company end to end).
- At 15:00 the orchestrator switches to QA by itself. At 16:30 it stops changing code.
- Rehearse the demo (DESIGN section 14) while it finishes.

Note: this kit contains specs and agent instructions only, no product code. All code is written on the day by the agents.
