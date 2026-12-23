/** The organizer's working copy of a parsed thread. Pure data and rules, no page code. */
import { hidePhoneNumber } from "../shared/names.ts";
import { windowsToAvail } from "../shared/schedule.ts";
import { MAX_DATES, SLOT_MIN } from "../shared/types.ts";
import type { EventInput, ParseResult, ResponseRow, TimeWindow, UnclearItem } from "../shared/types.ts";

export interface DraftTime extends TimeWindow { id: number }
export interface DraftUnclear extends UnclearItem { id: number }

export interface DraftPerson {
  id: number;
  name: string;
  times: DraftTime[];
  busy: TimeWindow[];
  unclear: DraftUnclear[];
  assumed: boolean;
  confirmed: boolean;
  /** For assumed people: dates they were vague about or can't make, never filled in as free. */
  notFree: string[];
  /** True once the organizer changes this person's times, so event edits stop recalculating them. */
  edited: boolean;
}

export interface Draft {
  event: EventInput;
  durationStated: boolean;
  people: DraftPerson[];
}

let nextId = 1;
const newId = (): number => nextId++;

export function newPerson(): DraftPerson {
  return { id: newId(), name: "", times: [], busy: [], unclear: [], assumed: false, confirmed: false, notFree: [], edited: true };
}

export function toDraft(r: ParseResult): Draft {
  return {
    event: { ...r.event, dates: [...r.event.dates].sort() },
    durationStated: r.duration_stated,
    people: r.people.map((p) => ({
      id: newId(),
      name: p.name,
      times: sortTimes(p.free.map((t) => ({ ...t, id: newId() }))),
      busy: p.busy,
      unclear: p.unclear.map((u) => ({ ...u, id: newId() })),
      assumed: p.assumed_free,
      confirmed: false,
      notFree: p.assumed_free ? r.event.dates.filter((d) => !p.free.some((t) => t.date === d)) : [],
      edited: false,
    })),
  };
}

const sortTimes = <T extends TimeWindow>(times: T[]): T[] =>
  [...times].sort((a, b) => a.date.localeCompare(b.date) || a.start_min - b.start_min);

/** Adds a time and stretches the event's dates and hours to hold it. */
export function addTime(draft: Draft, person: DraftPerson, t: Omit<TimeWindow, "quote">): void {
  const ev = draft.event;
  if (!ev.dates.includes(t.date)) ev.dates = [...ev.dates, t.date].sort();
  ev.start_min = Math.min(ev.start_min, t.start_min);
  ev.end_min = Math.max(ev.end_min, t.end_min);
  // Join touching times the organizer added, so they read as one.
  const touching = person.times.filter((x) => !x.quote && x.date === t.date && x.start_min <= t.end_min && x.end_min >= t.start_min);
  person.times = sortTimes([
    ...person.times.filter((x) => !touching.includes(x)),
    {
      id: newId(), date: t.date, quote: "",
      start_min: Math.min(t.start_min, ...touching.map((x) => x.start_min)),
      end_min: Math.max(t.end_min, ...touching.map((x) => x.end_min)),
    },
  ]);
  person.edited = true;
}

/**
 * Someone who only said when they're busy is free for the rest, including dates or hours added later.
 * Any change needs confirming again.
 */
export function refreshAssumed(draft: Draft): void {
  const { dates, start_min, end_min } = draft.event;
  for (const p of draft.people) {
    if (!p.assumed || p.edited) continue;
    const quote = p.times[0]?.quote ?? p.busy[0]?.quote ?? "";
    const times = dates.filter((d) => !p.notFree.includes(d)).flatMap((date) => {
      const out: DraftTime[] = [];
      let from = start_min;
      for (const b of sortTimes(p.busy.filter((w) => w.date === date))) {
        if (b.start_min > from) out.push({ id: newId(), date, start_min: from, end_min: Math.min(b.start_min, end_min), quote });
        from = Math.max(from, b.end_min);
      }
      if (from < end_min) out.push({ id: newId(), date, start_min: from, end_min, quote });
      return out.filter((t) => t.start_min < t.end_min);
    });
    const key = (ts: DraftTime[]) => ts.map((t) => `${t.date} ${t.start_min} ${t.end_min}`).join();
    if (key(times) === key(p.times)) continue;
    p.times = times;
    p.confirmed = false;
  }
}

/** How much of a time lands inside the event's dates and hours. */
export function coverage(ev: EventInput, t: TimeWindow): "all" | "part" | "none" {
  if (!ev.dates.includes(t.date)) return "none";
  const start = Math.max(ev.start_min, t.start_min), end = Math.min(ev.end_min, t.end_min);
  if (end - start < SLOT_MIN) return "none";
  return start === t.start_min && end === t.end_min ? "all" : "part";
}

export const toResponses = (draft: Draft): ResponseRow[] =>
  draft.people.map((p) => ({ name: p.name.trim(), avail: windowsToAvail(draft.event, p.times) }));

export interface Problem {
  field: "name" | "dates" | "hours" | "person" | "assumed";
  message: string;
  personId?: number;
}

/** The first thing that has to be fixed before the event can be created. */
export function firstProblem(draft: Draft): Problem | null {
  const ev = draft.event;
  if (!ev.name.trim()) return { field: "name", message: "Give the event a name." };
  if (!ev.dates.length) return { field: "dates", message: "Pick at least one date." };
  if (ev.dates.length > MAX_DATES) return { field: "dates", message: `Pick ${MAX_DATES} dates or fewer.` };
  if (ev.start_min >= ev.end_min) return { field: "hours", message: "The latest time has to be after the earliest." };
  if (ev.duration_min > ev.end_min - ev.start_min) return { field: "hours", message: "The meeting is longer than the hours you picked." };
  const seen = new Set<string>();
  for (const p of draft.people) {
    const name = p.name.trim();
    if (!name) return { field: "person", personId: p.id, message: "Add a name, or remove this person." };
    // Phone numbers show as "Someone (…1234)", so two with the same last digits would collide.
    const shown = hidePhoneNumber(name);
    if (seen.has(shown.toLowerCase())) return { field: "person", personId: p.id, message: `Two people would show as ${shown}. Change one name.` };
    seen.add(shown.toLowerCase());
  }
  const open = draft.people.find((p) => p.assumed && !p.confirmed);
  return open ? { field: "assumed", personId: open.id, message: `Confirm ${open.name.trim()}'s times first.` } : null;
}
