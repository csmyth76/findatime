// POST /api/parse: limits, then one model call, then code checks. The pasted text is never stored or logged.
import { MAX_PASTE_CHARS, TOTAL_DAILY_LIMIT, VISITOR_DAILY_LIMIT } from "../shared/types.ts";
import type { ErrorCode, ParseResult } from "../shared/types.ts";
import { checkReading } from "./check.ts";
import { countPaste, hashVisitor } from "./limits.ts";
import { ModelError } from "./model.ts";
import type { ThreadModel } from "./model.ts";
import { isRealDate } from "./time.ts";

export type ParseOutcome = { ok: true; value: ParseResult } | { ok: false; status: number; code: ErrorCode; error: string };

export type Failed = Extract<ParseOutcome, { ok: false }>;
const fail = (status: number, code: ErrorCode, error: string): Failed => ({ ok: false, status, code, error });
const unavailable = () => fail(503, "unavailable", "Reading messages isn't working right now. You can still pick dates by hand.");

/** A JSON body this big can't hold an allowed paste, even with every character escaped. */
const MAX_BODY_BYTES = MAX_PASTE_CHARS * 6 + 1_000;

/** Checks a pasted chat and counts it against the daily limits. Shared by reading (/api/parse) and the agent (/api/agent). */
export async function takePaste(request: Request, env: { DB: D1Database; IP_SALT?: string }, ready: boolean):
  Promise<{ ok: true; text: string; today: string; body: Record<string, unknown> } | Failed> {
  const tooLong = () => fail(413, "too_long", `That's too long. Paste up to ${MAX_PASTE_CHARS.toLocaleString("en-US")} characters.`);
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return tooLong();

  let body: unknown;
  try { body = await request.json(); } catch { return fail(400, "bad_request", "Invalid JSON"); }
  const fields = (body ?? {}) as Record<string, unknown>;
  const { text, today } = fields;
  if (typeof text !== "string") return fail(400, "bad_request", "Text is required");
  if (!isRealDate(today)) return fail(400, "bad_request", "Today's date is required");
  if (!text.trim()) return fail(400, "empty", "Paste some messages first.");
  if (text.length > MAX_PASTE_CHARS) return tooLong();

  if (!ready) return unavailable();
  try {
    if (!env.IP_SALT) throw new Error("IP_SALT is not set");
    const visitor = await hashVisitor(request.headers.get("cf-connecting-ip") ?? "unknown", env.IP_SALT);
    const counted = await countPaste(env.DB, visitor, new Date().toISOString().slice(0, 10));
    if (counted === "limit_visitor")
      return fail(429, counted, `You've used your ${VISITOR_DAILY_LIMIT} pastes for today. You can still pick dates by hand.`);
    if (counted === "limit_total")
      return fail(429, counted, `All ${TOTAL_DAILY_LIMIT} pastes for today are used up. You can still pick dates by hand.`);
  } catch (e) {
    // Without a working count there is no cap on cost, so don't call the model.
    console.error("Paste limit check failed:", e instanceof Error ? e.message : "unknown");
    return unavailable();
  }
  return { ok: true, text, today, body: fields };
}

export async function parseThread(request: Request, env: { DB: D1Database; IP_SALT?: string }, model: ThreadModel | null): Promise<ParseOutcome> {
  const paste = await takePaste(request, env, model !== null);
  if (!paste.ok) return paste;
  const { text, today } = paste;
  try {
    const result = checkReading(text, today, await model!.read(text, today));
    return result ? { ok: true, value: result } : fail(422, "nothing_found", "No times found in those messages.");
  } catch (e) {
    console.error("Paste failed:", e instanceof ModelError ? e.message : "check error");
    if (e instanceof ModelError && e.kind === "truncated")
      return fail(422, "too_long", "Those messages have too many times to read at once. Try pasting fewer.");
    return unavailable();
  }
}
