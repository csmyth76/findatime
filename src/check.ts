// Checks what the model read against the pasted text, then works out everyone's times.
// Anything that fails a check becomes an unclear item or is dropped. Nothing here guesses.
import { MAX_DATES, MAX_NAME, SLOT_MIN } from "../shared/types.ts";
import type { ParsedPerson, ParseResult, TimeWindow, UnclearItem } from "../shared/types.ts";
import type { Reading } from "./model.ts";
import { addDays, DAY_MIN, eventProblem, isRealDate, parseClock, slotCeil, slotFloor } from "./time.ts";

const DEFAULT_DURATION = 60;
const UNMATCHED = "We couldn't match something they said to the messages";
// Used for an edge nobody gave, as in "after 5" or "any time Tuesday".
const DEFAULT_START = 9 * 60;
const DEFAULT_END = 21 * 60;

type RawWindow = Reading["people"][number]["free"][number];

/** A checked window on slot lines. Null is an edge they left open. */
interface Span {
  date: string;
  start: number | null;
  end: number | null;
  quote: string;
}

const isSpace = (c: string) => /\s/.test(c);
const plain = (c: string) => (/[‘’‚‛]/.test(c) ? "'" : /[“”„‟]/.test(c) ? '"' : c);

/** Finds a quote in the text, ignoring only whitespace runs and curly quotes. Returns the text's own version of it. */
export function quoteFinder(text: string): (quote: string) => string | null {
  const squash = (s: string) => {
    let out = "";
    const at: number[] = [];
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (isSpace(c) && (out === "" || out.endsWith(" "))) continue;
      out += isSpace(c) ? " " : plain(c);
      at.push(i);
    }
    return { out, at };
  };
  const hay = squash(text);
  return (quote) => {
    const needle = squash(quote).out.trimEnd();
    if (!/[\p{L}\p{N}]/u.test(needle)) return null;
    const i = hay.out.indexOf(needle);
    return i < 0 ? null : text.slice(hay.at[i]!, hay.at[i + needle.length - 1]! + 1);
  };
}

/** Moves the edges onto slot lines: inward for free times, outward for busy ones. A string is the reason it failed. */
function toSpan(w: RawWindow, quote: string, kind: "free" | "busy", today: string, duration: number): Span | string {
  if (!isRealDate(w.date)) return "Can't tell which date this is";
  if (w.date < today) return "That date has already passed";
  const start = w.start === "open" ? null : parseClock(w.start);
  const end = w.end === "open" || (w.end === "meeting" && start === null) ? null
    : w.end === "meeting" ? Math.min(start! + duration, DAY_MIN) : parseClock(w.end);
  if ((start === null && w.start !== "open") || (end === null && w.end !== "open" && w.end !== "meeting"))
    return "Can't tell what time this is";
  if ((start ?? 0) >= (end ?? DAY_MIN)) return "The end time isn't after the start time";
  const [s, e] = kind === "free"
    ? [start && slotCeil(start), end && slotFloor(end)]
    : [start && slotFloor(start), end && slotCeil(end)];
  if ((s ?? 0) >= (e ?? DAY_MIN)) return `Shorter than ${SLOT_MIN} minutes`;
  return { date: w.date, start: s, end: e, quote };
}

/** The hours the event must show for this window. An open edge reaches the usual day, or past it if the other edge does. */
function reach(w: Span): [number, number] {
  return [
    w.start ?? [DEFAULT_START, 6 * 60, 0].find((m) => m < (w.end ?? DAY_MIN))!,
    w.end ?? [DEFAULT_END, DAY_MIN].find((m) => m > (w.start ?? 0))!,
  ];
}

function subtract(free: TimeWindow[], busy: TimeWindow[]): TimeWindow[] {
  return busy.reduce((left, b) => left.flatMap((f) => {
    if (f.date !== b.date || b.end_min <= f.start_min || b.start_min >= f.end_min) return [f];
    return [{ ...f, end_min: b.start_min }, { ...f, start_min: b.end_min }].filter((p) => p.start_min < p.end_min);
  }), free);
}

/** Monday to Sunday around a date, from today on. */
function weekOf(date: string, today: string): string[] {
  const sinceMonday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => addDays(date, i - sinceMonday)).filter((d) => d >= today);
}

interface Draft {
  name: string;
  free: Span[];
  busy: Span[];
  unclear: UnclearItem[];
  /** They said something about free times, even if it failed a check. */
  saidFree: boolean;
  /** Dates to leave out of assumed free times, because something about them is unclear. */
  doubtful: Set<string>;
  /** Dates where something they said they can't make failed a check. */
  lostBusy: Set<string>;
  /** Something they can't make failed a check and we don't know the date, so assume nothing. */
  lostBusyAnywhere: boolean;
}

/** Returns null when the messages hold no times to work with. */
export function checkReading(text: string, today: string, reading: Reading): ParseResult | null {
  const find = quoteFinder(text);
  const upcoming = (d: string) => isRealDate(d) && d >= today;

  const minutes = reading.duration_min ?? 0;
  const duration_stated = minutes > 0 && minutes <= DAY_MIN && find(reading.duration_quote ?? "") !== null;
  let duration = duration_stated ? slotCeil(minutes) : DEFAULT_DURATION;

  const drafts = new Map<string, Draft>();
  const hinted: string[] = [];
  for (const p of reading.people) {
    const name = p.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const d: Draft = drafts.get(key) ?? {
      name, free: [], busy: [], unclear: [], saidFree: false, doubtful: new Set(), lostBusy: new Set(), lostBusyAnywhere: false,
    };
    drafts.set(key, d);
    d.saidFree ||= p.free.length > 0;

    for (const w of p.free) {
      const quote = find(w.quote);
      if (quote === null) { d.unclear.push({ quote: "", reason: UNMATCHED }); continue; }
      const span = toSpan(w, quote, "free", today, duration);
      if (typeof span === "string") d.unclear.push({ quote, reason: span });
      else d.free.push(span);
    }
    for (const w of p.busy) {
      const quote = find(w.quote);
      const span = quote === null ? null : toSpan(w, quote, "busy", today, duration);
      if (span && typeof span !== "string") { d.busy.push(span); continue; }
      d.unclear.push(quote === null ? { quote: "", reason: UNMATCHED } : { quote, reason: span as string });
      if (isRealDate(w.date)) d.lostBusy.add(w.date);
      else d.lostBusyAnywhere = true;
    }
    for (const u of p.unclear) {
      const quote = find(u.quote);
      d.unclear.push(quote === null ? { quote: "", reason: UNMATCHED } : { quote, reason: u.reason.trim().slice(0, 200) || "Not clear when this is" });
      for (const date of u.dates.filter(upcoming)) { d.doubtful.add(date); hinted.push(date); }
    }
  }
  const people = [...drafts.values()];
  if (!people.some((p) => p.free.length || p.busy.length || p.unclear.length)) return null;

  // Dates people gave come first, in case there are more than the event can hold.
  const freeDates = people.flatMap((p) => p.free.map((w) => w.date));
  const busyDates = people.flatMap((p) => p.busy.map((w) => w.date));
  const candidates = reading.candidate_dates.filter(upcoming);
  // "I can't do Thursday" alone leaves nothing to pick from, so offer the rest of that week.
  const rest = freeDates.length || candidates.length ? [] : busyDates.flatMap((d) => weekOf(d, today));
  const dates = [...new Set([...freeDates, ...busyDates, ...hinted, ...candidates, ...rest])].slice(0, MAX_DATES).sort();
  if (!dates.length) return null;

  for (const p of people) {
    const fits = (w: Span) => {
      if (dates.includes(w.date)) return true;
      p.unclear.push({ quote: w.quote, reason: `The event can't hold more than ${MAX_DATES} dates` });
      return false;
    };
    p.free = p.free.filter(fits).filter((w) => {
      if (!p.lostBusyAnywhere && !p.lostBusy.has(w.date)) return true;
      p.unclear.push({ quote: w.quote, reason: "Something else they said may rule this out" });
      return false;
    });
    p.busy = p.busy.filter(fits);
  }

  // A day someone is out says nothing about which hours to show.
  const spans = people.flatMap((p) => [...p.free, ...p.busy.filter((w) => w.start !== null || w.end !== null)]).map(reach);
  let start_min = spans.length ? Math.min(...spans.map(([s]) => s)) : DEFAULT_START;
  let end_min = spans.length ? Math.max(...spans.map(([, e]) => e)) : DEFAULT_END;
  end_min = Math.min(DAY_MIN, Math.max(end_min, start_min + duration));
  start_min = Math.max(0, Math.min(start_min, end_min - duration));
  duration = Math.min(duration, end_min - start_min);

  // An open busy edge runs to the end of the day, so it still holds if the organizer widens the hours.
  const toWindow = (w: Span, lo: number, hi: number): TimeWindow =>
    ({ date: w.date, start_min: w.start ?? lo, end_min: w.end ?? hi, quote: w.quote });
  const inOrder = (a: TimeWindow, b: TimeWindow) => a.date.localeCompare(b.date) || a.start_min - b.start_min;

  const event = {
    name: reading.event_name.replace(/\s+/g, " ").trim().slice(0, 100) || "Get-together",
    dates, start_min, end_min, duration_min: duration,
  };
  const problem = eventProblem(event);
  if (problem) throw new Error(`Bad event from a checked reading: ${problem}`);

  return {
    event,
    duration_stated,
    people: people.map((p): ParsedPerson => {
      const busy = p.busy.map((w) => toWindow(w, 0, DAY_MIN)).sort(inOrder);
      const assumed_free = !p.saidFree && busy.length > 0 && !p.lostBusyAnywhere;
      const said = assumed_free
        ? dates.filter((d) => !p.doubtful.has(d) && !p.lostBusy.has(d))
          .map((date) => ({ date, start_min, end_min, quote: busy[0]!.quote }))
        : p.free.map((w) => toWindow(w, start_min, end_min));
      for (const w of assumed_free ? [] : said) {
        if (!subtract([w], busy).length) p.unclear.push({ quote: w.quote, reason: "They also said they can't make this time" });
      }
      const seen = new Set<string>();
      return {
        name: p.name,
        free: subtract(said, busy).sort(inOrder),
        busy,
        assumed_free,
        unclear: p.unclear.filter((u) => !seen.has(u.quote + "\n" + u.reason) && seen.add(u.quote + "\n" + u.reason)),
      };
    }),
  };
}
