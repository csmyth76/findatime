import { afterAll, beforeAll, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { app, startDb } from "./helpers.ts";

let stop: () => Promise<void>;
let client: Client;
let call: ReturnType<typeof app>;
beforeAll(async () => {
  const started = await startDb();
  stop = started.stop;
  call = app(started.db);
  client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://w2m.test/mcp"), {
    fetch: async (url, init) => call(init?.method ?? "GET", new URL(url).pathname, init?.body ?? undefined, Object.fromEntries(new Headers(init?.headers))),
  }));
}, 60_000);
afterAll(async () => { await client.close(); await stop(); });

const tool = async (name: string, args: Record<string, unknown>) => await client.callTool({ name, arguments: args }) as any;
const EVENT = { name: "Team dinner", dates: ["2027-01-05", "2027-01-06"], earliest: "17:00", latest: "21:00", duration_minutes: 60 };

it("lists the three tools", async () => {
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["create_event", "add_availability", "get_best_times"]);
});

it("goes from a new event to ranked times, and the page sees the same event", async () => {
  const { link, id } = (await tool("create_event", EVENT)).structuredContent;
  expect(link).toBe(`https://w2m.test/e/${id}`);
  await tool("add_availability", { event: link, person: "Ana", times: [{ date: "2027-01-05", start: "17:15", end: "19:10" }] });
  await tool("add_availability", { event: id, person: "Ben", times: [{ date: "2027-01-05", start: "18:00", end: "24:00" }] });
  const none = await tool("add_availability", { event: id, person: "Cy", times: [] });
  expect(none.structuredContent).toEqual({ person: "Cy", free_hours: 0 });
  const best = await tool("get_best_times", { event: link, limit: 2 });
  expect(best.structuredContent.best_times[0]).toEqual(
    { date: "2027-01-05", weekday: "Tuesday", start: "18:00", end: "19:00", can: ["Ana", "Ben"], if_needed: [], missing: ["Cy"] });
  expect(best.structuredContent.best_times).toHaveLength(2);
  const page = await (await call("GET", `/api/events/${id}`)).json() as any;
  expect(page.responses[0]).toEqual({ name: "Ana", avail: "0222000000000000", checked: true });
});

it("explains bad input without saving", async () => {
  const { id } = (await tool("create_event", EVENT)).structuredContent;
  const bad = async (name: string, args: Record<string, unknown>) => {
    const r = await tool(name, args);
    expect(r.isError).toBe(true);
    return r.content[0].text as string;
  };
  expect(await bad("create_event", { ...EVENT, dates: ["2027-02-30"] })).toMatch(/real date/);
  expect(await bad("create_event", { ...EVENT, earliest: "17:10" })).toMatch(/time range/);
  expect(await bad("create_event", { ...EVENT, duration_minutes: 300 })).toMatch(/Meeting length/);
  expect(await bad("add_availability", { event: id, person: "Ana", times: [{ date: "2027-01-09", start: "17:00", end: "18:00" }] })).toMatch(/Not dates in this event: 2027-01-09/);
  expect(await bad("add_availability", { event: id, person: "Ana", times: [{ date: "2027-01-05", start: "22:00", end: "01:00" }] })).toMatch(/isn't after/);
  expect(await bad("get_best_times", { event: "nope" })).toBe("Event not found");
  expect((await tool("get_best_times", { event: id })).content[0].text).toMatch(/Nobody has added times/);
});

it("answers only POST", async () => {
  expect((await call("GET", "/mcp")).status).toBe(405);
  expect((await call("DELETE", "/mcp")).status).toBe(405);
});
