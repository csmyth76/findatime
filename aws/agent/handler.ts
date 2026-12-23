// AWS Lambda behind a Function URL. It makes every Claude call for the app, through Bedrock with the function's
// IAM role, so no model key is stored anywhere. Only the Worker can call it: each request is signed (shared/sign.ts).
//   {op:"invoke", body}                     one Messages call, for reading a pasted chat
//   {op:"agent", text, today, origin, theme} two agents: one sets up the event through the app's MCP tools,
//                                            a second checks what it saved
import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from "../../shared/sign.ts";
import { AgentError } from "./agent.ts";
import { runTeam } from "./checker.ts";
import type { CallTool, Invoke, ModelResponse } from "./agent.ts";

interface UrlEvent { body?: string; isBase64Encoded?: boolean; headers?: Record<string, string | undefined> }
interface UrlResult { statusCode: number; headers: Record<string, string>; body: string }

const MODEL_ID = process.env.MODEL_ID || "us.anthropic.claude-haiku-4-5-20251001-v1:0";
const MAX_TOKENS = 8000;
const bedrock = new BedrockRuntimeClient({ region: process.env.AWS_REGION || "us-east-2", maxAttempts: 1 });

const reply = (statusCode: number, data: unknown): UrlResult =>
  ({ statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(data) });

/** One model call. The model and the output cap are fixed here, whatever the caller asks for. */
export const invokeBedrock: Invoke = async (body) => {
  const { model: _, stream: __, ...rest } = body;
  const out = await bedrock.send(new InvokeModelCommand({
    modelId: MODEL_ID,
    contentType: "application/json",
    accept: "application/json",
    body: JSON.stringify({
      ...rest,
      anthropic_version: "bedrock-2023-05-31",
      max_tokens: Math.min(Number(rest.max_tokens) || MAX_TOKENS, MAX_TOKENS),
    }),
  }));
  return JSON.parse(new TextDecoder().decode(out.body)) as ModelResponse;
};

/** Calls one of the app's MCP tools over plain JSON-RPC (the app's MCP server is stateless). */
export function mcpCaller(origin: string, fetchFn: typeof fetch = fetch): CallTool {
  let n = 0;
  return async (name, args) => {
    const res = await fetchFn(`${origin}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }),
    });
    const msg = await res.json() as { result?: { content?: { text?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean }; error?: { message: string } };
    if (msg.error || !msg.result) return { ok: false, text: msg.error?.message ?? `The app answered HTTP ${res.status}` };
    const text = (msg.result.content ?? []).map((c) => c.text ?? "").join("\n");
    return { ok: !msg.result.isError, text, data: msg.result.structuredContent };
  };
}

export async function handler(event: UrlEvent): Promise<UrlResult> {
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body ?? "";
  const h = event.headers ?? {};
  if (!await verifySignature(process.env.SHARED_SECRET ?? "", raw, h[TIMESTAMP_HEADER], h[SIGNATURE_HEADER]))
    return reply(401, { error: "Not signed" });

  let req: Record<string, unknown>;
  try { req = JSON.parse(raw); } catch { return reply(400, { error: "Invalid JSON" }); }

  try {
    if (req.op === "invoke" && req.body && typeof req.body === "object") {
      return reply(200, await invokeBedrock(req.body as Record<string, unknown>));
    }
    if (req.op === "agent") {
      const allowed = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const origin = String(req.origin ?? "");
      if (!allowed.includes(origin)) return reply(400, { error: "Origin not allowed" });
      const started = Date.now();
      const { dropped, ...result } = await runTeam({
        text: String(req.text ?? ""), today: String(req.today ?? ""), theme: typeof req.theme === "string" ? req.theme : undefined,
        invoke: invokeBedrock, callTool: mcpCaller(origin), thinking: true,
      });
      // Counts only: the pasted messages and names are never logged.
      console.log(JSON.stringify({ op: "agent", ms: Date.now() - started, people: result.added.length, unclear: result.unclear.length, refused: result.refused.length,
        checker: result.checker, flagged: result.flagged.length, checker_dropped: dropped }));
      return reply(200, result);
    }
    return reply(400, { error: "Unknown op" });
  } catch (e) {
    if (e instanceof AgentError) return reply(422, { error: e.message, code: e.code });
    const name = e instanceof Error ? e.name : "unknown";
    console.error(JSON.stringify({ op: req.op, failed: name }));
    return reply(502, { error: "Model call failed", detail: name });
  }
}
