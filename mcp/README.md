# TrustGate MCP server

Exposes one tool, `verify_business`, over stdio. It runs the full TrustGate pipeline and returns
APPROVE / REFER / REJECT, trust score, top 3 reasons with evidence, human checklist and a case URL.

## Run
```
npx tsx mcp/server.ts          # stdio server (reads .env.local)
npx tsx scripts/mcp-demo.ts    # demo client, fixture mode
npx tsx scripts/mcp-demo.ts --live
```
Set `USE_FIXTURES=1` to use fixtures, `TRUSTGATE_BASE_URL` for the case link host (default http://localhost:3000).

## Claude Desktop / Claude Code config
```json
{
  "mcpServers": {
    "trustgate": {
      "command": "npx",
      "args": ["tsx", "mcp/server.ts"],
      "cwd": "C:/Users/USER/Desktop/projects/crustdata-kyb",
      "env": { "USE_FIXTURES": "1" }
    }
  }
}
```
Claude Code: `claude mcp add trustgate -- npx tsx mcp/server.ts` (run from the repo root).

## Input
`website`, `legal_name` (required); `brand`, `contact_email` (default `test-onboarding@<domain>`),
`declared_category` (default `Unknown`), `claimed_employees`, `claimed_founded_year`,
`claimed_monthly_volume_inr`, `hq_country`, `founders[]`.
