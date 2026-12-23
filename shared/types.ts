// The contract between the page, the Worker, the MCP server and the tests.
// Times are minutes after midnight. Dates are "YYYY-MM-DD". There are no time zones.

export const SLOT_MIN = 30;
export const MAX_DATES = 31;
export const MAX_NAME = 60;
export const MAX_PASTE_CHARS = 10_000;
export const VISITOR_DAILY_LIMIT = 5;
export const TOTAL_DAILY_LIMIT = 100;

export interface EventInput {
  name: string;
  dates: string[];
  start_min: number;
  end_min: number;
  duration_min: number;
  /** An id from shared/themes.ts. Missing or unknown means Classic. */
  theme?: string;
}

export interface EventData extends EventInput {
  id: string;
  slot_min: number;
}

/** avail has one character per slot, index = dateIndex * slotsPerDay + slot: "0" no, "1" if needed (old events only), "2" available. */
export interface ResponseRow {
  name: string;
  avail: string;
  /** false while the times came from a pasted chat and the person hasn't checked them. Missing means true. */
  checked?: boolean;
}

export interface EventPayload {
  event: EventData;
  responses: ResponseRow[];
}

/** POST /api/parse */
export interface ParseRequest {
  text: string;
  /** The visitor's local date, used to resolve "Tuesday" or "tomorrow". */
  today: string;
}

export interface TimeWindow {
  date: string;
  start_min: number;
  end_min: number;
  /** Exact text from the paste that this came from. Checked by code. */
  quote: string;
}

export interface UnclearItem {
  /** Exact text from the paste, or "" when what was read couldn't be matched to it. */
  quote: string;
  /** Plain words for the organizer, e.g. "No specific time given". */
  reason: string;
}

export interface ParsedPerson {
  name: string;
  /** Final free times, after later messages replace earlier ones and busy times are removed. */
  free: TimeWindow[];
  /** Times they said they can't make, kept so the organizer can see why. An open edge is 0 or 1440. */
  busy: TimeWindow[];
  /** True when they only said when they can't meet, so `free` is everything else. The organizer must confirm it. */
  assumed_free: boolean;
  unclear: UnclearItem[];
}

export interface ParseResult {
  /** Ready to send to POST /api/events once confirmed. duration_min is 60 when duration_stated is false. */
  event: EventInput;
  duration_stated: boolean;
  people: ParsedPerson[];
}

/** What the agent did (POST /api/agent). Everyone it added is saved as not checked. */
export interface AgentResult {
  id: string;
  link: string;
  added: { name: string; times: number }[];
  unclear: { person: string; quote: string; reason: string }[];
  /** Times the agent tried to add that the guardrails refused, with why. */
  refused: { person: string; reason: string }[];
  /** What the second agent, which checks the first one's work, found. "skipped" or "failed": it didn't run or didn't answer. */
  checker: "agreed" | "flagged" | "failed" | "skipped";
  /** Saved times or people the checker questioned, for the organizer to check. */
  flagged: { person: string; date: string; reason: string; quote: string }[];
}

export type ErrorCode =
  | "empty"
  | "too_long"
  | "nothing_found"
  | "limit_visitor"
  | "limit_total"
  | "unavailable"
  | "bad_request"
  | "not_found";

export interface ApiError {
  error: string;
  code?: ErrorCode;
}

/** One ranked time, from shared/schedule.ts. */
export interface BestTime {
  date: string;
  start_min: number;
  end_min: number;
  can: string[];
  if_needed: string[];
  missing: string[];
}
