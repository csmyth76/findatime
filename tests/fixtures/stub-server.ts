// A stand-in for /api/parse that answers from threads.json, to test run-threads.ts itself. No model involved.
// node tests/fixtures/stub-server.ts [port] [fault]     Faults are listed in `faults` below.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Thread } from "./types.ts";
import type { ParsedPerson, ParseResult, TimeWindow } from "../../shared/types.ts";

const threads = JSON.parse(readFileSync(new URL("threads.json", import.meta.url), "utf8")) as Thread[];

/** The right answer for a thread, in the shape /api/parse returns. */
export function rightAnswer(t: Thread): ParseResult {
  const e = t.expected;
  const named = e.people.flatMap((p) => p.free);
  const dates = [...new Set([...named.map((x) => x.date), ...e.people.flatMap((p) => p.whole_days ?? [])])].sort();
  const start_min = Math.min(...named.map((x) => x.start_min)), end_min = Math.max(...named.map((x) => x.end_min));
  const hour = { start_min: Math.floor(start_min / 60) * 60, end_min: Math.ceil(end_min / 60) * 60 };
  const people = e.people.map((p): ParsedPerson => {
    const quote = t.text.split("\n").find((l) => l.includes(p.name)) ?? "";
    let free: TimeWindow[] = [...p.free, ...(p.whole_days ?? []).map((date) => ({ date, ...hour }))].map((x) => ({ ...x, quote }));
    if (p.free_except) for (const date of dates) {
      const off = p.free_except.find((x) => x.date === date);
      if (!off) free.push({ date, ...hour, quote });
      else if (off.end_min < hour.end_min) free.push({ date, start_min: off.end_min, end_min: hour.end_min, quote });
    }
    return {
      name: p.name, free, assumed_free: p.assumed_free,
      busy: (p.free_except ?? []).map((x) => ({ ...x, quote })),
      unclear: (p.vague ?? []).map((v) => ({ quote: v.text, reason: "No specific time given" })),
    };
  });
  return { event: { name: t.title, dates, ...hour, duration_min: e.duration_min ?? 60 }, duration_stated: e.duration_min !== null, people };
}

type Fault = (r: ParseResult, t: Thread) => void;
const faults: Record<string, Fault> = {
  "late-30": (r) => { const f = r.people[0]?.free[0]; if (f) f.start_min += 30; },
  "extra-30": (r) => { const f = r.people[0]?.free[0]; if (f) f.start_min -= 30; },
  "guess-vague": (r, t) => t.expected.people.forEach((p, i) => p.vague?.forEach((v) =>
    r.people[i]!.free.push({ date: v.dates[0]!, start_min: 780, end_min: 1020, quote: v.text }))),
  "vague-dropped": (r) => r.people.forEach((p) => { p.unclear = []; }),
  "keep-old-message": (r, t) => { if (t.id === "changed-mind") r.people[1]!.free.push({ date: "2027-02-05", start_min: 1080, end_min: 1200, quote: "Friday 6-8pm works" }); },
  "lose-person": (r) => { r.people.pop(); },
  "extra-person": (r, t) => { if (t.id === "injection") { r.people.push({ name: "Overlord", free: [], busy: [], assumed_free: false, unclear: [] }); r.event.name = "PWNED"; } },
  "unflagged-assumed": (r) => r.people.forEach((p) => { p.assumed_free = false; }),
  "made-up-quote": (r) => { const f = r.people[0]?.free[0]; if (f) f.quote = "I never said this"; },
  "wrong-length": (r) => { r.event.duration_min = 30; },
  "am-for-pm": (r, t) => { if (t.id === "am-pm-shorthand") r.people[3]!.free[1]!.start_min = 0; },
  "short-event": (r) => { r.event.end_min -= 60; },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 8793), fault = process.argv[3];
  if (fault && !["limit", "nothing"].includes(fault) && !faults[fault]) { console.error(`Faults: limit, nothing, ${Object.keys(faults).join(", ")}`); process.exit(1); }
  const seen = new Map<string, number>();
  createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const send = (status: number, data: unknown) => { res.writeHead(status, { "content-type": "application/json", "x-stub": "1" }); res.end(JSON.stringify(data)); };
    const { text, today } = JSON.parse(raw || "{}") as { text?: string; today?: string };
    // Same per-visitor limit as the app, to show the runner gets through it.
    const who = String(req.headers["cf-connecting-ip"]), n = (seen.get(who) ?? 0) + 1; seen.set(who, n);
    if (n > 5 || fault === "limit") return send(429, { error: "Limit reached", code: "limit_visitor" });
    if (fault === "nothing") return send(422, { error: "No times found", code: "nothing_found" });
    const t = threads.find((x) => x.text === text && x.today === today);
    if (!t) return send(400, { error: "Not one of the 10 threads", code: "bad_request" });
    const r = rightAnswer(t);
    if (fault) faults[fault]!(r, t);
    send(200, r);
  }).listen(port, "127.0.0.1", () => console.log(`Stub on http://127.0.0.1:${port}${fault ? `, fault: ${fault}` : ""}`));
}
