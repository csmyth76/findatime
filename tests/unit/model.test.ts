import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ModelError, modelFromEnv } from "../../src/model.ts";
import { reading } from "./helpers.ts";

// A stand-in for the model service, so the real SDK clients run.
let reply: { status?: number; stop_reason?: string; text?: string };
let calls = 0;
let seen: { url: string; auth: string; body: any };
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d)).on("end", () => {
    calls++;
    seen = { url: req.url!, auth: String(req.headers.authorization ?? req.headers["x-api-key"]), body: JSON.parse(raw) };
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.status ? { type: "error", error: { type: "x", message: seen.body.messages[0].content } } : {
      id: "m", type: "message", role: "assistant", model: "m", stop_reason: reply.stop_reason ?? "end_turn", stop_sequence: null,
      content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: reply.text ?? "" }], usage: { input_tokens: 1, output_tokens: 1 },
    }));
  });
});
let MODEL_BASE_URL: string;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  MODEL_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const good = JSON.stringify(reading());

it("uses Bedrock first, then Claude's API, then nothing", async () => {
  reply = { text: good };
  await modelFromEnv({ MODEL_BASE_URL, AWS_BEARER_TOKEN_BEDROCK: "bk", ANTHROPIC_API_KEY: "ak" })!.read("hi", "2026-12-21");
  expect(decodeURIComponent(seen.url)).toBe("/model/us.anthropic.claude-haiku-4-5-20251001-v1:0/invoke");
  expect(seen.body.anthropic_version).toBe("bedrock-2023-05-31");
  expect(seen.body.output_config).not.toHaveProperty("effort");
  expect(seen.auth).toBe("Bearer bk");
  await modelFromEnv({ MODEL_BASE_URL, ANTHROPIC_API_KEY: "ak" })!.read("hi", "2026-12-21");
  expect(seen.body.model).toBe("claude-haiku-5-5");
  expect(modelFromEnv({})).toBeNull();
});

it("sends a fixed format, the calendar, the delimited paste, and nothing the model rejects", async () => {
  reply = { text: good };
  expect(await modelFromEnv({ MODEL_BASE_URL, ANTHROPIC_API_KEY: "ak" })!.read("PASTE", "2026-12-21")).toEqual(reading());
  const { body } = seen;
  expect(body.output_config.format.type).toBe("json_schema");
  expect(body.messages).toHaveLength(1);
  expect(body.messages[0].content).toMatch(/<(messages-[0-9a-f-]+)>\nPASTE\n<\/\1>/);
  expect(body.messages[0].content).toContain("2026-12-22 Tuesday");
  expect(body.system).not.toContain("PASTE");
  for (const k of ["temperature", "top_p", "top_k", "thinking", "tools"]) expect(body).not.toHaveProperty(k);
});

it("turns every bad answer into a ModelError that doesn't repeat the paste", async () => {
  const model = modelFromEnv({ MODEL_BASE_URL, ANTHROPIC_API_KEY: "ak" })!;
  const kind = async (r: typeof reply) => {
    reply = r;
    const e = await model.read("SECRET PASTE", "2026-12-21").catch((x: unknown) => x) as ModelError;
    expect(e).toBeInstanceOf(ModelError);
    expect(String(e.stack)).not.toContain("SECRET");
    return e.kind;
  };
  expect(await kind({ stop_reason: "refusal" })).toBe("refused");
  expect(await kind({ stop_reason: "max_tokens", text: '{"event' })).toBe("truncated");
  expect(await kind({ text: "nope" })).toBe("failed");
  expect(await kind({ text: "{}" })).toBe("failed");
  expect(await kind({ status: 400 })).toBe("failed");
  calls = 0;
  expect(await kind({ status: 500 })).toBe("failed");
  expect(calls).toBe(1);
});
