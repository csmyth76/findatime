// MCP server at /mcp: streamable HTTP with no sessions, so each request gets its own server.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { MAX_DATES, MAX_NAME } from "../shared/types.ts";
import { bestTimes, windowsToAvail } from "../shared/schedule.ts";
import { THEMES } from "../shared/themes.ts";
import { createEvent, getEvent, saveResponse } from "./events.ts";
import { formatClock, isRealDate, parseClock, slotCeil, slotFloor, weekday } from "./time.ts";

const date = z.string().refine(isRealDate, "Use a real date as YYYY-MM-DD").describe("YYYY-MM-DD");
const clock = (what: string) =>
  z.string().refine((s) => parseClock(s) !== null, 'Use 24-hour "HH:MM"').describe(`${what}, 24-hour "HH:MM". Midnight at the end of the day is "24:00".`);
const eventRef = z.string().min(1).max(300).describe("The event's link or id, as returned by create_event");

const idOf = (ref: string): string => /\/e\/([^/?#]+)/.exec(ref)?.[1] ?? ref.trim();

const done = (text: string, data: Record<string, unknown>): CallToolResult =>
  ({ content: [{ type: "text", text }], structuredContent: data });
const failed = (error: string): CallToolResult => ({ content: [{ type: "text", text: error }], isError: true });

const when = (t: { date: string; start_min: number; end_min: number }) =>
  `${weekday(t.date)} ${t.date}, ${formatClock(t.start_min)}-${formatClock(t.end_min)}`;

function buildServer(db: D1Database, origin: string): McpServer {
  const server = new McpServer({ name: "better-when2meet", version: "1.0.0" }, {
    instructions:
      "Find a time a group can meet. Create an event, add each person's free times, then ask for the best times. " +
      "If you work out times from messages, check them with the user before saving, and ask about vague ones instead of guessing. " +
      "Events have no time zone: use the group's local times.",
  });

  server.registerTool("create_event", {
    title: "Create event",
    description:
      "Creates a group event and returns its link. Anyone with the link can see it and add their times. " +
      "The dates and hours must cover every time people might meet, because they can't be changed later.",
    inputSchema: {
      name: z.string().trim().min(1).max(100).describe("What the event is, e.g. \"Team dinner\""),
      dates: z.array(date).min(1).max(MAX_DATES).describe(`The dates to choose between, up to ${MAX_DATES}`),
      earliest: clock("Earliest time to meet on any date, on the hour or half hour"),
      latest: clock("Latest time the meeting can end on any date, on the hour or half hour"),
      duration_minutes: z.number().int().min(30).multipleOf(30).describe("Meeting length in minutes, in steps of 30"),
      theme: z.enum(THEMES.map((t) => t.id) as [string, ...string[]]).optional()
        .describe(`How the event page looks: ${THEMES.map((t) => `${t.id} (${t.name})`).join(", ")}. Leave out for classic.`),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ name, dates, earliest, latest, duration_minutes, theme }) => {
    const made = await createEvent(db, {
      name, dates, start_min: parseClock(earliest), end_min: parseClock(latest), duration_min: duration_minutes, theme,
    });
    if (!made.ok) return failed(made.error);
    const link = `${origin}/e/${made.value.id}`;
    return done(`Created "${name}": ${link}`, { id: made.value.id, link });
  });

  server.registerTool("add_availability", {
    title: "Add a person's times",
    description:
      "Saves when one person can meet. Anything not listed counts as not free. " +
      "This replaces any times already saved under the same name, so send all of the person's free times at once.",
    inputSchema: {
      event: eventRef,
      person: z.string().trim().min(1).max(MAX_NAME).describe("The person's name. Use the same spelling each time."),
      times: z.array(z.object({ date, start: clock("When they become free"), end: clock("When they stop being free") }))
        .max(500).describe("Every time the person is free. An empty list means they can't make any."),
      unconfirmed: z.boolean().optional()
        .describe("True when you worked the times out from messages and the person hasn't confirmed them. The page then asks them to check."),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ event, person, times, unconfirmed }) => {
    const free = times.map((t) => ({ date: t.date, start_min: slotCeil(parseClock(t.start)!), end_min: slotFloor(parseClock(t.end)!) }));
    const backwards = times.find((t) => parseClock(t.start)! >= parseClock(t.end)!);
    if (backwards) return failed(`On ${backwards.date}, ${backwards.end} isn't after ${backwards.start}. Split times that pass midnight into two dates.`);

    const id = idOf(event);
    const found = await getEvent(db, id);
    if (!found.ok) return failed(found.error);
    const ev = found.value.event;
    const outside = free.filter((t) => !ev.dates.includes(t.date)).map((t) => t.date);
    if (outside.length)
      return failed(`Not dates in this event: ${[...new Set(outside)].join(", ")}. Its dates are ${ev.dates.join(", ")}. Nothing was saved.`);

    const saved = await saveResponse(db, id, person, (e) => windowsToAvail(e, free), !unconfirmed);
    if (!saved.ok) return failed(saved.error);
    const hours = (saved.value.avail.split("2").length - 1) * ev.slot_min / 60;
    return done(
      `Saved ${saved.value.name}: ${hours} free hours between ${formatClock(ev.start_min)} and ${formatClock(ev.end_min)}, the hours this event covers.`,
      { person: saved.value.name, free_hours: hours },
    );
  });

  server.registerTool("get_best_times", {
    title: "Get the best times",
    description:
      "Ranks the times when the whole meeting fits, most people first, and names who can come and who's missing at each. " +
      "Only people who have added times are counted.",
    inputSchema: {
      event: eventRef,
      limit: z.number().int().min(1).max(20).default(5).describe("How many times to return"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ event, limit }) => {
    const found = await getEvent(db, idOf(event));
    if (!found.ok) return failed(found.error);
    const { event: ev, responses } = found.value;
    const best = bestTimes(ev, responses, limit).map((t) => ({
      date: t.date, weekday: weekday(t.date), start: formatClock(t.start_min), end: formatClock(t.end_min),
      can: t.can, if_needed: t.if_needed, missing: t.missing,
      text: `${when(t)}: ${t.can.length} of ${responses.length} can` +
        (t.if_needed.length ? ` (only if needed: ${t.if_needed.join(", ")})` : "") +
        (t.missing.length ? `, missing ${t.missing.join(", ")}` : ", everyone"),
    }));
    const text = !responses.length ? "Nobody has added times yet."
      : !best.length ? "No time works for anyone who has answered."
      : best.map((b, i) => `${i + 1}. ${b.text}`).join("\n");
    return done(`${ev.name}\n${text}`, {
      event: ev.name, people: responses.map((r) => r.name), best_times: best.map(({ text: _, ...rest }) => rest),
    });
  });

  return server;
}

export async function handleMcp(request: Request, db: D1Database): Promise<Response> {
  if (request.method !== "POST") {
    // No sessions, so there is no stream to open with GET and nothing to end with DELETE.
    return Response.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null }, { status: 405, headers: { allow: "POST" } });
  }
  const server = buildServer(db, new URL(request.url).origin);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
