# Demo cases and replay mode

`REPLAY=1` makes TrustGate serve the CaseFiles in this folder instead of the database or live APIs.
Use it when Wi-Fi or Neon is down during the demo. The case page still streams: `lib/replay.ts`
simulates the SSE events (stages, signals 150-400 ms apart, agent steps, decision, summary, done)
over about 8-12 s. Set `REPLAY_SPEED=3` to play faster.

Cases are found by case id, file name (slug) or website domain.

## Export real cases

```
npx tsx scripts/export-demo.ts <caseId> [<caseId> ...]
npx tsx scripts/export-demo.ts --latest-per-domain
npx tsx scripts/export-demo.ts --testset      # latest case for every testset/cases.json domain
```

This writes `demo/<brand-or-domain>.json` and `demo/index.json`. Fields named like key/token/secret
are stripped. `sample-approve.json` and `sample-reject.json` are static samples that make replay work
before any real export; delete them once real cases are exported.
