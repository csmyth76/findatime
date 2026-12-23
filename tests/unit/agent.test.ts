import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runAgent } from "../../aws/agent/agent.ts";
import type { ContentBlock, ModelResponse } from "../../aws/agent/agent.ts";
import { handler, mcpCaller } from "../../aws/agent/handler.ts";
import { runChecker, runTeam } from "../../aws/agent/checker.ts";
import type { SavedRecord } from "../../aws/agent/agent.ts";
import { signHeaders, verifySignature } from "../../shared/sign.ts";
import { app, startDb } from "./helpers.ts";

let stop: () => Promise<void>;
let call: ReturnType<typeof app>;
beforeAll(async () => { const s = await startDb(); stop = s.stop; call = app(s.db); }, 60_000);
afterAll(async () => { await stop(); });

const TEXT = "Ana: I'm free Tuesday 6-8pm\nBen: tue after 7 works\nCy: maybe some time next week?";
const TODAY = "2027-01-01";
const appFetch = (async (url: string, init: RequestInit) =>
  call("POST", new URL(url).pathname, init.body as string, Object.fromEntries(new Headers(init.headers)))) as unknown as typeof fetch;

/** A model that plays back tool calls, one turn at a time, and records what it was sent. */
function scripted(turns: ContentBlock[][]) {
  const sent: any[] = [];
  let i = 0;
  const invoke = async (body: Record<string, unknown>): Promise<ModelResponse> => {
    sent.push(structuredClone(body));
    const content = turns[i++] ?? [{ type: "text", text: "Done." }];
    return { content, stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn" };
  };
  return { invoke, sent };
}
const use = (id: string, name: string, input: Record<string, unknown>): ContentBlock => ({ type: "tool_use", id, name, input });
const EVENT = { name: "Dinner", dates: ["2027-01-05"], earliest: "18:00", latest: "22:00", duration_minutes: 60 };

describe("the agent", () => {
  it("creates the event and adds everyone as not checked, through the MCP tools", async () => {
    const m = scripted([
      [use("1", "create_event", EVENT)],
      [
        use("2", "add_person", { person: "Ana", times: [{ date: "2027-01-05", start: "18:00", end: "20:00", quote: "Tuesday 6-8pm" }] }),
        use("3", "add_person", { person: "Ben", times: [{ date: "2027-01-05", start: "19:00", end: "22:00", quote: "tue after 7" }] }),
        use("4", "note_unclear", { person: "Cy", quote: "maybe some time next week?", reason: "No specific time given" }),
      ],
    ]);
    const { result: r } = await runAgent({ text: TEXT, today: TODAY, theme: "dnd", invoke: m.invoke, callTool: mcpCaller("https://w2m.test", appFetch) });
    expect(r.link).toBe(`https://w2m.test/e/${r.id}`);
    expect(r.added).toEqual([{ name: "Ana", times: 1 }, { name: "Ben", times: 1 }]);
    expect(r.unclear).toEqual([{ person: "Cy", quote: "maybe some time next week?", reason: "No specific time given" }]);
    expect(r.refused).toEqual([]);

    const page = await (await call("GET", `/api/events/${r.id}`)).json() as any;
    expect(page.event.theme).toBe("dnd");
    expect(page.responses.map((p: any) => [p.name, p.checked])).toEqual([["Ana", false], ["Ben", false]]);
    // The model saw every tool result, in order.
    expect(m.sent[2].messages.at(-1).content.map((c: any) => c.tool_use_id)).toEqual(["2", "3", "4"]);
  });

  it("drops times whose quote isn't in the chat or whose date has passed, and tells the model", async () => {
    const m = scripted([
      [use("1", "create_event", EVENT)],
      [use("2", "add_person", { person: "Ana", times: [
        { date: "2027-01-05", start: "18:00", end: "20:00", quote: "Tuesday 6-8pm" },
        { date: "2027-01-05", start: "20:00", end: "22:00", quote: "and later too" },
      ] })],
    ]);
    const { result: r } = await runAgent({ text: TEXT, today: TODAY, invoke: m.invoke, callTool: mcpCaller("https://w2m.test", appFetch) });
    expect(r.added).toEqual([{ name: "Ana", times: 1 }]);
    expect(r.refused[0]).toMatchObject({ person: "Ana", reason: expect.stringMatching(/quote isn't in the messages/) });
    expect(m.sent[2].messages.at(-1).content[0].content).toMatch(/Guardrail: left out/);
  });

  it("refuses past dates and a second event", async () => {
    const m = scripted([
      [use("1", "create_event", { ...EVENT, dates: ["2026-12-30"] })],
      [use("2", "create_event", EVENT)],
      [use("3", "create_event", EVENT)],
    ]);
    const { result: r } = await runAgent({ text: TEXT, today: TODAY, invoke: m.invoke, callTool: mcpCaller("https://w2m.test", appFetch) });
    const results = m.sent.slice(1).map((b) => b.messages.at(-1).content[0]);
    expect(results[0]).toMatchObject({ is_error: true, content: expect.stringMatching(/2026-12-30/) });
    expect(results[1].is_error).toBeUndefined();
    expect(results[2]).toMatchObject({ is_error: true, content: expect.stringMatching(/already exists/) });
    expect(r.added).toEqual([]);
  });

  it("fails with nothing_found when no event was made, and stops after 10 turns", async () => {
    const forever = Array.from({ length: 20 }, (_, i) => [use(String(i), "add_person", { person: "Ana", times: [] })]);
    const m = scripted(forever);
    await expect(runAgent({ text: TEXT, today: TODAY, invoke: m.invoke, callTool: mcpCaller("https://w2m.test", appFetch) }))
      .rejects.toMatchObject({ code: "nothing_found" });
    expect(m.sent).toHaveLength(10);
  });
});

describe("the checker", () => {
  const record = (): SavedRecord => ({
    event: { name: "Dinner", dates: ["2027-01-05"], earliest: "18:00", latest: "22:00", duration_minutes: 60 },
    people: new Map([
      ["Ana", [{ date: "2027-01-05", start: "18:00", end: "20:00", quote: "Tuesday 6-8pm" }]],
      ["Ben", [{ date: "2027-01-05", start: "19:00", end: "22:00", quote: "tue after 7" }]],
    ]),
  });
  const base = { id: "x", link: "l", added: [], unclear: [], refused: [], checker: "skipped" as const, flagged: [] };
  const answering = (problems: unknown[]) => {
    const sent: any[] = [];
    return { sent, invoke: async (b: any) => { sent.push(b); return { content: [{ type: "text", text: JSON.stringify({ problems }) }], stop_reason: "end_turn" }; } };
  };

  it("sees the messages and what was saved, not the reader's reasoning", async () => {
    const m = answering([]);
    const out = await runChecker({ text: TEXT, today: TODAY, record: record(), result: base, invoke: m.invoke });
    expect(out).toEqual({ checker: "agreed", flagged: [], dropped: 0 });
    const asked = m.sent[0].messages[0].content as string;
    expect(asked).toContain("Ana: Tue 2027-01-05 18:00-20:00 (from \"Tuesday 6-8pm\")");
    expect(asked).toContain("Cy: maybe some time next week?");
    expect(m.sent[0].messages).toHaveLength(1);
    expect(m.sent[0].tools).toBeUndefined();
  });

  it("passes on only problems the messages back and that point at something saved", async () => {
    const m = answering([
      { kind: "wrong_time", person: "Ben", date: "2027-01-05", quote: "tue after 7", reason: "Starts at 7, not earlier" },
      { kind: "missed_person", person: "Cy", date: "", quote: "maybe some time next week?", reason: "Cy wrote but isn't listed" },
      { kind: "wrong_time", person: "Ben", date: "2027-01-05", quote: "tue after 8", reason: "made-up quote" },
      { kind: "wrong_time", person: "Ana", date: "2027-01-07", quote: "Tuesday 6-8pm", reason: "no time saved that day" },
      { kind: "missed_person", person: "Ana", date: "", quote: "Tuesday 6-8pm", reason: "Ana is already saved" },
      { kind: "missed_time", person: "Ana", date: "2026-12-01", quote: "Tuesday 6-8pm", reason: "date has passed" },
      { kind: "anything", person: "Ana", date: "2027-01-05", quote: "Tuesday 6-8pm", reason: "unknown kind" },
    ]);
    const out = await runChecker({ text: TEXT, today: TODAY, record: record(), result: base, invoke: m.invoke });
    expect(out.checker).toBe("flagged");
    expect(out.flagged).toEqual([
      { person: "Ben", date: "2027-01-05", reason: "Starts at 7, not earlier", quote: "tue after 7" },
      { person: "Cy", date: "", reason: "Cy wrote but isn't listed", quote: "maybe some time next week?" },
    ]);
    expect(out.dropped).toBe(5);
  });

  it("leaves the reader's work standing if it fails", async () => {
    for (const invoke of [
      async () => { throw new Error("down"); },
      async () => ({ content: [{ type: "text", text: "not json" }], stop_reason: "end_turn" }),
      async () => ({ content: [], stop_reason: "max_tokens" }),
    ]) {
      expect(await runChecker({ text: TEXT, today: TODAY, record: record(), result: base, invoke })).toEqual({ checker: "failed", flagged: [], dropped: 0 });
    }
  });

  it("runs after the reader, as a separate call, on what was really saved", async () => {
    const m = scripted([
      [use("1", "create_event", EVENT)],
      [use("2", "add_person", { person: "Ana", times: [{ date: "2027-01-05", start: "18:00", end: "20:00", quote: "Tuesday 6-8pm" }] })],
    ]);
    const invoke = async (b: any) => b.output_config
      ? { content: [{ type: "text", text: JSON.stringify({ problems: [{ kind: "missed_person", person: "Ben", date: "", quote: "tue after 7", reason: "Ben isn't listed" }] }) }], stop_reason: "end_turn" }
      : m.invoke(b);
    const r = await runTeam({ text: TEXT, today: TODAY, invoke, callTool: mcpCaller("https://w2m.test", appFetch) });
    expect(r.added).toEqual([{ name: "Ana", times: 1 }]);
    expect(r).toMatchObject({ checker: "flagged", flagged: [{ person: "Ben", date: "", reason: "Ben isn't listed", quote: "tue after 7" }] });
  });
});

describe("signing", () => {
  it("accepts only the right secret, body and a fresh time", async () => {
    const h = await signHeaders("s3cret", "{}", 1_000_000);
    const [ts, sig] = [h["x-fat-timestamp"], h["x-fat-signature"]];
    expect(await verifySignature("s3cret", "{}", ts, sig, 1_000_000)).toBe(true);
    expect(await verifySignature("other", "{}", ts, sig, 1_000_000)).toBe(false);
    expect(await verifySignature("s3cret", "{ }", ts, sig, 1_000_000)).toBe(false);
    expect(await verifySignature("s3cret", "{}", ts, sig, 1_000_000 + 6 * 60_000)).toBe(false);
    expect(await verifySignature("", "{}", ts, sig, 1_000_000)).toBe(false);
  });

  it("the Lambda refuses unsigned requests and origins it doesn't know", async () => {
    vi.stubEnv("SHARED_SECRET", "s3cret");
    vi.stubEnv("ALLOWED_ORIGINS", "https://w2m.test");
    expect((await handler({ body: "{}", headers: {} })).statusCode).toBe(401);
    const body = JSON.stringify({ op: "agent", text: TEXT, today: TODAY, origin: "https://evil.test" });
    expect((await handler({ body, headers: await signHeaders("s3cret", body) })).statusCode).toBe(400);
    const odd = JSON.stringify({ op: "nope" });
    expect((await handler({ body: odd, headers: await signHeaders("s3cret", odd) })).statusCode).toBe(400);
    vi.unstubAllEnvs();
  });
});

describe("POST /api/agent", () => {
  it("is unavailable without the Lambda, after the usual paste checks", async () => {
    expect((await call("POST", "/api/agent", { text: "", today: TODAY })).status).toBe(400);
    const r = await call("POST", "/api/agent", { text: TEXT, today: TODAY });
    expect(r.status).toBe(503);
    expect(((await r.json()) as any).code).toBe("unavailable");
  });
});
