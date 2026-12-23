// The one model call. Everything it returns is checked by src/check.ts before anyone sees it.
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { signHeaders } from "../shared/sign.ts";
import { prompt, SYSTEM } from "./rules.ts";

const quote = z.string().describe("Copied character for character from the messages. The shortest part that shows this.");
const window = z.object({
  date: z.string().describe("YYYY-MM-DD, from the calendar"),
  start: z.string().describe('24-hour "HH:MM", or "open" if no start was given'),
  end: z.string().describe('24-hour "HH:MM", "open" if no end was given, or "meeting" if they named only the moment it would start'),
  quote,
});

export const reading = z.object({
  event_name: z.string().describe("Short name for the get-together, from the messages"),
  duration_min: z.number().nullable().describe("Meeting length in minutes, or null if nobody said"),
  duration_quote: z.string().nullable().describe("The exact text that gives the length, or null"),
  candidate_dates: z.array(z.string()).describe("Every YYYY-MM-DD the group says it is choosing between, or an empty list"),
  people: z.array(z.object({
    name: z.string(),
    free: z.array(window),
    busy: z.array(window),
    unclear: z.array(z.object({
      quote,
      reason: z.string().describe('What is missing, in plain words, e.g. "No specific time given"'),
      dates: z.array(z.string()).describe("The YYYY-MM-DD dates this is about, or an empty list"),
    })),
  })),
});
export type Reading = z.infer<typeof reading>;

export interface ThreadModel {
  read(text: string, today: string): Promise<Reading>;
}

/** "truncated": the answer didn't fit. "refused" and "failed" are both no answer. Never carries pasted text. */
export class ModelError extends Error {
  constructor(readonly kind: "truncated" | "refused" | "failed", detail = "") {
    super(`Model ${kind}${detail && `: ${detail}`}`);
  }
}

export interface ModelEnv {
  AWS_BEARER_TOKEN_BEDROCK?: string;
  AWS_REGION?: string;
  ANTHROPIC_API_KEY?: string;
  MODEL_BASE_URL?: string;
  /** The AWS Lambda that calls Bedrock with its IAM role (aws/agent). Used first when both are set. */
  AGENT_URL?: string;
  AGENT_SECRET?: string;
}

/** Sends one signed request to the Lambda. Returns its status and JSON. */
export async function callLambda(env: ModelEnv, payload: Record<string, unknown>, timeoutMs: number): Promise<{ status: number; data: any }> {
  const body = JSON.stringify(payload);
  const res = await fetch(env.AGENT_URL!, {
    method: "POST",
    headers: { "content-type": "application/json", ...await signHeaders(env.AGENT_SECRET!, body) },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

/** The Messages "create" call, made by the Lambda instead of from here. */
const lambdaMessages = (env: ModelEnv): Pick<Anthropic["messages"], "create"> => ({
  create: (async (params: Record<string, unknown>) => {
    const { status, data } = await callLambda(env, { op: "invoke", body: params }, 50_000);
    if (status !== 200 || !data) throw new ModelError("failed", `Lambda HTTP ${status}`);
    return data;
  }) as unknown as Anthropic["messages"]["create"],
});

const MAX_TOKENS = 8000;

/** The AWS Lambda when it is set, else Bedrock with its key, else Claude's API, else null. */
export function modelFromEnv(env: ModelEnv): ThreadModel | null {
  // The Lambda fixes the model (Claude Haiku 4.5 on Bedrock) and calls it with its IAM role.
  if (env.AGENT_URL && env.AGENT_SECRET)
    return new ClaudeModel(lambdaMessages(env), { model: "fixed-by-lambda", thinking: { type: "enabled", budget_tokens: 4000 } });
  // No retries: one counted paste is one model call.
  const shared = { timeout: 45_000, maxRetries: 0, logLevel: "off" as const, ...(env.MODEL_BASE_URL && { baseURL: env.MODEL_BASE_URL }) };
  if (env.AWS_BEARER_TOKEN_BEDROCK) {
    const client = new AnthropicBedrock({
      apiKey: env.AWS_BEARER_TOKEN_BEDROCK, awsRegion: env.AWS_REGION || "us-east-2", ...shared,
      // Bedrock takes the SDK's newer default version only for Claude 4.7 and later.
      defaultHeaders: { "anthropic-version": "bedrock-2023-05-31" },
    });
    // Haiku 4.5 has no effort setting; it takes a thinking budget instead.
    return new ClaudeModel(client.messages, { model: "us.anthropic.claude-haiku-4-5-20251001-v1:0", thinking: { type: "enabled", budget_tokens: 4000 } });
  }
  if (env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, ...shared });
    return new ClaudeModel(client.messages, { model: "claude-haiku-5-5" }, "medium");
  }
  return null;
}

class ClaudeModel implements ThreadModel {
  constructor(
    private messages: Pick<Anthropic["messages"], "create">,
    private settings: Pick<Anthropic.MessageCreateParamsNonStreaming, "model" | "thinking">,
    private effort?: "medium",
  ) {}

  async read(text: string, today: string): Promise<Reading> {
    let message: Anthropic.Message;
    try {
      message = await this.messages.create({
        ...this.settings,
        max_tokens: MAX_TOKENS,
        system: SYSTEM,
        messages: [{ role: "user", content: prompt(text, today) }],
        output_config: { ...(this.effort && { effort: this.effort }), format: zodOutputFormat(reading) },
      });
    } catch (e) {
      if (e instanceof ModelError) throw e;
      // Only the status: an SDK error message can repeat part of the request.
      throw new ModelError("failed", e instanceof Anthropic.APIError && e.status ? `HTTP ${e.status}` : "no response");
    }
    if (message.stop_reason === "refusal") throw new ModelError("refused");
    if (message.stop_reason === "max_tokens") throw new ModelError("truncated");
    const out = message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    let data: unknown;
    try { data = JSON.parse(out); } catch { throw new ModelError("failed", "not JSON"); }
    const parsed = reading.safeParse(data);
    if (!parsed.success) throw new ModelError("failed", "wrong shape");
    return parsed.data;
  }
}
