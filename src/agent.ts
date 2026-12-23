// POST /api/agent: the same checks and daily limits as reading a paste, then the AWS Lambda's agent sets the event up
// itself through the app's MCP tools. The pasted text is never stored or logged here.
import type { AgentResult, ErrorCode } from "../shared/types.ts";
import { cleanThemeId } from "../shared/themes.ts";
import { callLambda } from "./model.ts";
import type { ModelEnv } from "./model.ts";
import { takePaste } from "./parse.ts";
import type { Failed } from "./parse.ts";

const fail = (status: number, code: ErrorCode, error: string): Failed => ({ ok: false, status, code, error });

export async function runAgentRoute(request: Request, env: ModelEnv & { DB: D1Database; IP_SALT?: string }):
  Promise<{ ok: true; value: AgentResult } | Failed> {
  const ready = Boolean(env.AGENT_URL && env.AGENT_SECRET);
  const paste = await takePaste(request, env, ready);
  if (!paste.ok) return paste;
  try {
    const { status, data } = await callLambda(env, {
      op: "agent", text: paste.text, today: paste.today, origin: new URL(request.url).origin, theme: cleanThemeId(paste.body.theme),
    }, 110_000);
    if (status === 422) return fail(422, "nothing_found", "No times found in those messages.");
    if (status !== 200 || !data?.link) throw new Error(`Lambda HTTP ${status}`);
    return { ok: true, value: data as AgentResult };
  } catch (e) {
    console.error("Agent failed:", e instanceof Error ? e.message : "unknown");
    return fail(503, "unavailable", "Setting it up for you isn't working right now. Use \"Find our times\" instead.");
  }
}
