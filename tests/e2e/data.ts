// One pasted thread and the /api/parse reply for it, built from shared/types.ts. Dates are always upcoming.
import type { ApiError, EventPayload, ParseResult } from "../../shared/types.ts";

const pad = (n: number) => String(n).padStart(2, "0");
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const inDays = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return iso(d); };
export const today = () => inDays(0);
export const [d1, d2] = [inDays(3), inDays(5)] as [string, string];
export const weekday = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });

export const lines = {
  maya: `Maya: I can do the ${d1.slice(8)}th 6-9pm or two days later 7-10pm`,
  devon: "Devon: only the second one, 7-9pm",
  sam: "Sam: I can't do that second day",
  lee: "Lee: maybe later in the week",
  ana: "Ana: can't wait to see everyone!",
};
export const thread = Object.values(lines).join("\n");

/** Maya and Devon are clear, Sam is assumed free, Lee is unclear, Ana gave no times. */
export const reply = (): ParseResult => ({
  event: { name: "Board game night", dates: [d1, d2], start_min: 1020, end_min: 1320, duration_min: 60 },
  duration_stated: false,
  people: [
    { name: "Maya", assumed_free: false, busy: [], unclear: [], free: [
      { date: d1, start_min: 1080, end_min: 1260, quote: lines.maya },
      { date: d2, start_min: 1140, end_min: 1320, quote: lines.maya },
    ] },
    { name: "Devon", assumed_free: false, busy: [], unclear: [], free: [{ date: d2, start_min: 1140, end_min: 1260, quote: lines.devon }] },
    { name: "Sam", assumed_free: true, unclear: [], busy: [{ date: d2, start_min: 1020, end_min: 1320, quote: lines.sam }],
      free: [{ date: d1, start_min: 1020, end_min: 1320, quote: lines.sam }] },
    { name: "Lee", assumed_free: false, free: [], busy: [], unclear: [{ quote: "maybe later in the week", reason: "No specific time given" }] },
    { name: "Ana", assumed_free: false, free: [], busy: [], unclear: [] },
  ],
});

/** Only clear people, for tests that aren't about confirming anything. */
export const clearReply = (): ParseResult => { const r = reply(); r.people = r.people.slice(0, 2); return r; };

/** Availability as it should be saved: 10 half hours from 5 PM on d1, then 10 on d2. Written out, not computed by app code. */
export const saved = {
  Maya: "00222222000000222222",
  Devon: "00000000000000222200",
  Sam: "22222222220000000000",
  Lee: "00000000000000000000",
  Ana: "00000000000000000000",
};

export const errors: { code: NonNullable<ApiError["code"]>; status: number; says?: RegExp }[] = [
  { code: "nothing_found", status: 422 },
  { code: "limit_visitor", status: 429, says: /limit|today|tomorrow/i },
  { code: "limit_total", status: 429, says: /limit|today|tomorrow/i },
  { code: "unavailable", status: 503 },
  { code: "bad_request", status: 400 },
  { code: "too_long", status: 413, says: /10,?000|too long|shorter/i },
];

export const asMap = (p: EventPayload) => Object.fromEntries(p.responses.map((r) => [r.name, r.avail]));
export const HTML_NAME = `<img src=x onerror="window.__xss=1">`;
