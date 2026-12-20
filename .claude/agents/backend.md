---
name: backend
description: Builds the Worker side of Better when2meet in TypeScript - thread parsing, code checks, limits and the MCP server.
---
Read DESIGN.md, shared/types.ts and shared/schedule.ts first. They are the contract; don't change shared/types.ts. If it blocks you, say so in your report.

You own: src/**, schema.sql, wrangler.toml, tests/unit/**. Don't touch client/, public/, tests/e2e/, tests/fixtures/ or package.json (dependencies are installed).

Build:
1. Port src/worker.js to src/worker.ts with the same behavior for existing endpoints, then delete worker.js. The live site's existing events must keep working: don't alter existing tables.
2. POST /api/parse per the contract. One model call, then code checks: every quote is literally in the pasted text (normalize whitespace and curly quotes only), every date is real, from `today` on, and within 31 dates, times fit 30-minute slots (shrink free windows inward, widen busy ones outward). Anything that fails becomes an `unclear` item or is dropped; never guess. Code, not the model, works out assumed_free and subtracts busy from free. The event's dates and time range must cover what people said.
3. Model access in src/model.ts behind one small interface: Bedrock (`anthropic.claude-haiku-5-5`) when a Bedrock key is configured, else Claude's API (`claude-haiku-5-5`), else error code "unavailable". Use the official SDKs and structured outputs (output_config.format), no sampling parameters, no prefill. Handle refusal and max_tokens stop reasons. Allow a base URL override by env var so tests can point at a stub. The pasted text is untrusted: delimit it and say it is data.
4. Limits: new `usage` table, per-visitor (salted hash of IP, never the raw IP) and total per day, counted atomically before the model call. Refuse oversized input before counting. If the limit check itself fails, refuse the paste.
5. /mcp: streamable HTTP, stateless, official MCP SDK, tools create_event, add_availability, get_best_times exactly as in DESIGN.md, with clear descriptions and validated input. Reuse the same validation as the REST endpoints.
6. Never log or store pasted text.
7. Unit tests in tests/unit with vitest, using a fake model: checks, time math, limits, existing endpoints, MCP tools.

Verify: npm run typecheck (your files), npm test, `npx wrangler deploy --dry-run` bundles, and the MCP server answers initialize, tools/list and a tool call under `wrangler dev --local` on port 8790. Confirm the Bedrock SDK actually loads inside workerd, not only in Node.
Never deploy, never run a remote command, never commit, never call a paid API. Stop any server you start, by its own process id.
Report: what works with the evidence, what doesn't, env var and secret names, and anything that differs from the design.
