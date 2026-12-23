// Reading and writing events. The REST endpoints and the MCP tools both go through here.
import { MAX_NAME, SLOT_MIN } from "../shared/types.ts";
import type { EventData, EventInput, EventPayload, ResponseRow } from "../shared/types.ts";
import { hidePhoneNumber } from "../shared/names.ts";
import { cleanThemeId } from "../shared/themes.ts";
import { slotsPerDay } from "../shared/schedule.ts";
import { eventProblem } from "./time.ts";

export type Result<T> = { ok: true; value: T } | { ok: false; status: 400 | 404; error: string };

const fail = (error: string, status: 400 | 404 = 400) => ({ ok: false, status, error }) as const;
const notFound = () => fail("Event not found", 404);

interface EventRow extends Omit<EventData, "dates"> {
  dates: string;
}

function newId(): string {
  const chars = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

async function findEvent(db: D1Database, id: string): Promise<EventData | null> {
  const row = await db.prepare("SELECT * FROM events WHERE id = ?").bind(id).first<EventRow>();
  return row && {
    id: row.id,
    name: row.name,
    dates: JSON.parse(row.dates) as string[],
    start_min: row.start_min,
    end_min: row.end_min,
    slot_min: row.slot_min,
    duration_min: row.duration_min,
    theme: cleanThemeId(row.theme),
  };
}

export async function createEvent(db: D1Database, body: Record<string, unknown>): Promise<Result<{ id: string }>> {
  const ev: EventInput = {
    name: String(body.name || "").trim().slice(0, 100),
    dates: Array.isArray(body.dates) ? [...new Set(body.dates as string[])].sort() : [],
    start_min: Number(body.start_min),
    end_min: Number(body.end_min),
    duration_min: Number(body.duration_min),
    theme: cleanThemeId(body.theme),
  };
  const problem = eventProblem(ev);
  if (problem) return fail(problem);

  const id = newId();
  await db.prepare(
    "INSERT INTO events (id, name, dates, start_min, end_min, slot_min, duration_min, created_at, theme) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, ev.name, JSON.stringify(ev.dates), ev.start_min, ev.end_min, SLOT_MIN, ev.duration_min, Date.now(), ev.theme).run();
  return { ok: true, value: { id } };
}

export async function getEvent(db: D1Database, id: string): Promise<Result<EventPayload>> {
  const event = await findEvent(db, id);
  if (!event) return notFound();
  const { results } = await db.prepare(
    "SELECT name, avail, checked FROM responses WHERE event_id = ? ORDER BY updated_at",
  ).bind(id).all<{ name: string; avail: string; checked: number }>();
  return { ok: true, value: { event, responses: results.map((r) => ({ name: r.name, avail: r.avail, checked: r.checked !== 0 })) } };
}

/**
 * Saves one person's times. `toAvail` gets the event, because the string's length depends on it.
 * `checked` is false only for times read from a pasted chat. A phone number is never saved as a name.
 */
export async function saveResponse(
  db: D1Database, id: string, rawName: unknown, toAvail: (ev: EventData) => string, checked = true,
): Promise<Result<{ event: EventData; name: string; avail: string }>> {
  const event = await findEvent(db, id);
  if (!event) return notFound();
  const name = hidePhoneNumber(String(rawName || "").trim()).slice(0, MAX_NAME);
  const avail = toAvail(event);
  if (!name) return fail("Name is required");
  if (avail.length !== event.dates.length * slotsPerDay(event) || !/^[012]*$/.test(avail)) return fail("Bad availability");

  await db.prepare(
    `INSERT INTO responses (event_id, name, avail, checked, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(event_id, name) DO UPDATE SET avail = excluded.avail, checked = excluded.checked, updated_at = excluded.updated_at`,
  ).bind(id, name, avail, checked ? 1 : 0, Date.now()).run();
  return { ok: true, value: { event, name, avail } };
}
