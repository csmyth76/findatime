import { MAX_DATES, SLOT_MIN } from "../shared/types.ts";
import type { EventInput } from "../shared/types.ts";

export const DAY_MIN = 1440;

/** True for a "YYYY-MM-DD" that exists on the calendar. */
export function isRealDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const weekday = (date: string): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

/** "17:30" to 1050. "24:00" is the end of the day. Null when it isn't a clock time. */
export function parseClock(s: string): number | null {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(s.trim());
  if (!m) return null;
  const min = Number(m[1]) * 60 + Number(m[2]);
  return min <= DAY_MIN ? min : null;
}

export const formatClock = (min: number): string =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export const slotFloor = (min: number): number => Math.floor(min / SLOT_MIN) * SLOT_MIN;
export const slotCeil = (min: number): number => Math.ceil(min / SLOT_MIN) * SLOT_MIN;

/** The rules every new event must meet. Returns what's wrong, or null. */
export function eventProblem(ev: EventInput): string | null {
  const { name, dates, start_min: start, end_min: end, duration_min: duration } = ev;
  if (!name) return "Event name is required";
  if (dates.length < 1 || dates.length > MAX_DATES) return `Pick 1 to ${MAX_DATES} dates`;
  if (!dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) return "Bad date";
  if (!(start >= 0 && end <= DAY_MIN && start < end) || start % SLOT_MIN || end % SLOT_MIN) return "Bad time range";
  if (!(duration >= SLOT_MIN && duration % SLOT_MIN === 0 && duration <= end - start))
    return "Meeting length must fit inside the time range";
  return null;
}
