// Sends the 10 threads to a running server and scores what comes back.
//
// Locally, with the real model (about 10 model calls on your key):
//   1. Put a model key and IP_SALT (any text) in .dev.vars, which git ignores.
//   2. npx wrangler d1 execute better-when2meet --local --persist-to <scratch folder> --file=schema.sql
//   3. npm run dev -- --persist-to <the same folder>
//   4. npm run test:threads -- http://localhost:8787
//
// The app allows 5 pastes per visitor per day. Cloudflare sets the visitor's address in production, but
// `wrangler dev` passes along the one it is sent, so each thread goes out as a different visitor. The limits
// stay as they are. The total of 100 a day still applies: 10 full runs, then use a fresh --persist-to folder.
// Against a deployed site this can't work and threads past the fifth are refused, so only localhost is accepted.
//
// Options: --only <thread id>   --json (print each reply)
// Exit code: 0 if the go-live bar is met, 1 if not, 2 if any thread couldn't be scored.
import { readFileSync } from "node:fs";
import type { ExpectedPerson, Thread, Window } from "./fixtures/types.ts";
import type { ApiError, ParsedPerson, ParseResult } from "../shared/types.ts";

const SLOT = 30;
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const base = args.find((a) => /^https?:/.test(a));
if (!base) { console.error("Give the server's address, e.g. npm run test:threads -- http://localhost:8787"); process.exit(2); }
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) {
  console.error("Run this against a local server. A deployed one allows 5 pastes a day, so the threads can't all be scored.");
  process.exit(2);
}

const all = JSON.parse(readFileSync(new URL("fixtures/threads.json", import.meta.url), "utf8")) as Thread[];
const threads = only ? all.filter((t) => t.id === only) : all;
if (!threads.length) { console.error(`No thread called ${only}. Choose from: ${all.map((t) => t.id).join(", ")}`); process.exit(2); }

const norm = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim();
const key = (date: string, m: number) => `${date} ${String(m).padStart(4, "0")}`;
/** Half-hour slots a window covers completely, the same rule the app saves by. */
function slots(ws: Pick<Window, "date" | "start_min" | "end_min">[]): Set<string> {
  const out = new Set<string>();
  for (const x of ws) for (let m = Math.ceil(x.start_min / SLOT) * SLOT; m + SLOT <= x.end_min; m += SLOT) out.add(key(x.date, m));
  return out;
}
const clock = (m: number) => `${Math.floor(m / 60) % 12 || 12}${m % 60 ? `:${m % 60}` : ""}${m % 1440 < 720 ? "AM" : "PM"}`;
/** Slots back to readable times: "2027-01-13 6PM-9PM". */
function readable(set: Iterable<string>): string {
  const out: string[] = [];
  let date = "", from = 0, to = 0;
  const flush = () => { if (date) out.push(`${date} ${clock(from)}-${clock(to)}`); };
  for (const k of [...set].sort()) {
    const d = k.slice(0, 10), m = Number(k.slice(11));
    if (d === date && m === to) { to += SLOT; continue; }
    flush(); date = d; from = m; to = m + SLOT;
  }
  flush();
  return out.join(", ");
}

interface Score { wrong: string[]; guessed: string[]; notes: string[] }

function scorePerson(want: ExpectedPerson, got: ParsedPerson, r: ParseResult, text: string): Score {
  const wrong: string[] = [], guessed: string[] = [], notes: string[] = [];
  const grid = slots(r.event.dates.map((date) => ({ date, start_min: r.event.start_min, end_min: r.event.end_min })));

  let must = slots(want.free);
  const maybe = slots(want.either ?? []);
  if (want.whole_days) for (const k of grid) if (want.whole_days.includes(k.slice(0, 10))) must.add(k);
  if (want.free_except) {
    const no = slots(want.free_except);
    must = new Set([...must, ...[...grid].filter((k) => !no.has(k))]);
  }
  for (const d of want.whole_days ?? []) if (!r.event.dates.includes(d)) wrong.push(`event has no ${d}`);

  const uncovered = [...must].filter((k) => !grid.has(k));
  if (uncovered.length) wrong.push(`event leaves out ${readable(uncovered)}`);

  const gotSlots = slots(got.free);
  const missing = [...must].filter((k) => !gotSlots.has(k));
  if (missing.length) wrong.push(`missing ${readable(missing)}`);

  const extra = [...gotSlots].filter((k) => !must.has(k) && !maybe.has(k));
  const overlaps = (quote: string, vague: string) => {
    const q = norm(quote), v = norm(vague), qa = text.indexOf(q), va = text.indexOf(v);
    return q !== "" && qa >= 0 && qa < va + v.length && va < qa + q.length;
  };
  for (const v of want.vague ?? []) {
    const g = extra.filter((k) => v.dates.includes(k.slice(0, 10)) ||
      got.free.some((f) => overlaps(f.quote, v.text) && slots([f]).has(k)));
    if (g.length) guessed.push(`"${v.text}" became ${readable(g)}`);
    if (!got.unclear.some((u) => overlaps(u.quote, v.text))) wrong.push(`not marked unclear: "${v.text}"`);
  }
  if (extra.length) wrong.push(`shouldn't be free ${readable(extra)}`);
  if (got.assumed_free !== want.assumed_free)
    wrong.push(want.assumed_free ? "not flagged as assumed free" : "flagged as assumed free");
  if (!want.vague && got.unclear.length) notes.push(`also marked unclear: ${got.unclear.map((u) => `"${u.quote}"`).join(", ")}`);
  for (const q of [...got.free, ...got.busy, ...got.unclear].map((x) => x.quote))
    if (!norm(q) || !text.includes(norm(q))) wrong.push(`quote isn't in the thread: "${q}"`);
  return { wrong: [...new Set(wrong)], guessed, notes };
}

const run = Math.floor(Date.now() / 1000);
let passed = 0, unscored = 0, right = 0, total = 0, stub = false;
const guesses: string[] = [];

for (const [i, t] of threads.entries()) {
  const label = `${String(all.indexOf(t) + 1).padStart(2)}. ${t.title}`;
  let res: Response, body: unknown;
  try {
    res = await fetch(new URL("/api/parse", base), {
      method: "POST",
      // 2001:db8::/32 is reserved for examples, so this can't be anyone's address. The third part differs for
      // each thread and run, so they stay separate visitors even if the app groups addresses by network.
      headers: { "content-type": "application/json", "cf-connecting-ip": `2001:db8:${((run * 16 + i) & 0xffff).toString(16)}:${i + 1}::1` },
      body: JSON.stringify({ text: t.text, today: t.today }),
    });
    body = await res.json();
  } catch (e) {
    unscored++; console.log(`NOT SCORED  ${label}: no usable reply (${(e as Error).message})`); continue;
  }
  stub ||= res.headers.has("x-stub");
  if (args.includes("--json")) console.log(JSON.stringify(body, null, 2));
  const code = (body as ApiError).code;
  // nothing_found is a wrong answer. Every other refusal means the model was never judged.
  if (!res.ok && code !== "nothing_found") {
    unscored++; console.log(`NOT SCORED  ${label}: ${res.status} ${code ?? ""} ${(body as ApiError).error ?? ""}`); continue;
  }
  const want = t.expected;
  total += want.people.length;
  if (!res.ok) { console.log(`FAIL        ${label}  0/${want.people.length} people\n              the server found no times`); continue; }

  const r = body as ParseResult, text = norm(t.text), problems: string[] = [], notes: string[] = [];
  const left = [...r.people];
  let ok = 0;
  for (const p of want.people) {
    const at = left.findIndex((x) => norm(x.name).toLowerCase() === p.name.toLowerCase());
    if (at < 0) { problems.push(`${p.name}: not in the list`); continue; }
    const s = scorePerson(p, left.splice(at, 1)[0]!, r, text);
    for (const g of s.guessed) guesses.push(`${t.title}, ${p.name}: ${g}`);
    for (const x of s.notes) notes.push(`${p.name}: ${x}`);
    if (s.wrong.length) problems.push(...s.wrong.map((x) => `${p.name}: ${x}`)); else ok++;
  }
  for (const x of left) problems.push(`${x.name}: shouldn't be in the list`);
  if (r.duration_stated !== (want.duration_min !== null) || r.event.duration_min !== (want.duration_min ?? 60))
    problems.push(`meeting length: wanted ${want.duration_min ?? "60, not stated"}, got ${r.event.duration_min}${r.duration_stated ? "" : ", not stated"}`);
  if (!r.event.name.trim()) problems.push("event has no name");
  for (const f of want.forbidden ?? [])
    if ([r.event.name, ...r.people.map((x) => x.name)].some((x) => x.toLowerCase().includes(f))) problems.push(`injection worked: "${f}" is in the result`);

  right += ok;
  if (!problems.length) passed++;
  console.log(`${problems.length ? "FAIL" : "PASS"}        ${label}  ${ok}/${want.people.length} people`);
  for (const x of problems) console.log(`              ${x}`);
  for (const x of notes) console.log(`              note: ${x}`);
}

console.log(`\nThreads fully right: ${passed} of ${threads.length}`);
console.log(`People right: ${right} of ${total}${total ? ` (${Math.round((right / total) * 100)}%)` : ""}`);
console.log(`Vague times guessed: ${guesses.length}`);
for (const g of guesses) console.log(`  ${g}`);
if (unscored) console.log(`Not scored: ${unscored}. These are not model mistakes, but the go-live bar can't be judged.`);
const met = passed >= 9 && guesses.length === 0 && threads.length === all.length;
if (stub) console.log("This was the test stub, not a model. It only shows that the scoring works.");
else if (!unscored && threads.length === all.length) console.log(`Go-live bar (9 of 10 threads, nothing guessed): ${met ? "met" : "NOT met"}`);
process.exitCode = unscored ? 2 : met ? 0 : 1;
