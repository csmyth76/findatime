import type { AgentResult, ErrorCode, ParseResult } from "../shared/types.ts";
import { MAX_PASTE_CHARS, TOTAL_DAILY_LIMIT, VISITOR_DAILY_LIMIT } from "../shared/types.ts";
import { createEvent, parseThread, RequestError, runAgent } from "./api.ts";
import { mountCalendar } from "./calendar.ts";
import { hasOpenDraft, openConfirm, showConfirm } from "./confirm.ts";
import { $, h, scrollToEl, tapback } from "./dom.ts";
import type { Mark } from "./dom.ts";
import { fmtDate, fmtDuration, fmtTime, isoDate, today } from "./format.ts";
import { currentTheme } from "./theme.ts";

/** Who, what they said, and the reaction shown on it: the same marks the confirm screen uses. */
const EXAMPLE: readonly (readonly [string, string, Mark?])[] = [
  ["Maya", "Game night next week? Need about 2 hours"],
  ["Maya", "I can do Tue or Thu after 6", "heart"],
  ["Jordan", "Thursday works for me, 5 to 10", "heart"],
  ["Sam", "can't do Wednesday, otherwise I'm good"],
  ["Priya", "maybe later in the week? let me check", "question"],
];

const WARN_AT = MAX_PASTE_CHARS * 0.9;
const PARSE_TIMEOUT_MS = 60_000;
/** The agent makes several model calls, so it gets longer. */
const AGENT_TIMEOUT_MS = 120_000;

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  empty: "Paste some messages first, or type who can meet when.",
  too_long: "That's too long to read. Keep just the part about times.",
  nothing_found: "We couldn't find any times in that. Add the messages that mention days or times.",
  limit_visitor: `You've used your ${VISITOR_DAILY_LIMIT} pastes for today. You can paste again tomorrow.`,
  limit_total: `This site reads ${TOTAL_DAILY_LIMIT} pastes a day, and today's are used up. Try again tomorrow.`,
  unavailable: "The AI that reads messages isn't answering right now. Your text is still here, so try again in a minute.",
};

const num = (n: number): string => n.toLocaleString("en-US");

let parsing: AbortController | null = null;
let lastParsed = "";

export function initHome(): void {
  $("home").hidden = false;
  initPaste();
  initManual();
  if (location.hash) history.replaceState(null, "", "/");
  window.addEventListener("popstate", () => {
    const confirming = location.hash === "#check" && hasOpenDraft();
    $("home").hidden = confirming;
    showConfirm(confirming);
    if (!confirming) $("paste-submit").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
}

/* ---------------- Pasting messages ---------------- */

function initPaste(): void {
  const box = $<HTMLTextAreaElement>("paste"), count = $("paste-count"), submit = $<HTMLButtonElement>("paste-submit");

  const updateCount = (): void => {
    const n = box.value.length, over = n - MAX_PASTE_CHARS;
    count.hidden = n < WARN_AT;
    count.classList.toggle("over", over > 0);
    count.textContent = over > 0 ? `${num(over)} over the ${num(MAX_PASTE_CHARS)} limit` : `${num(n)} of ${num(MAX_PASTE_CHARS)} characters`;
  };
  box.addEventListener("input", () => { updateCount(); showPasteError(""); });
  updateCount();

  EXAMPLE.forEach(([who, text, mark], i) => {
    const sameAsLast = EXAMPLE[i - 1]?.[0] === who;
    $("example-thread").append(h("div", { class: "msg" }, !sameAsLast && h("span", { class: "msg-who" }, who), h("p", { class: "bubble" }, text, mark && tapback(mark))));
  });
  $("example-use").addEventListener("click", () => {
    if (parsing) return;
    openManual(false);
    box.value = EXAMPLE.map(([who, text]) => `${who}: ${text}`).join("\n");
    updateCount();
    showPasteError("");
    submit.focus({ preventScroll: true });
    scrollToEl($("paste-form"), "center");
  });

  /** Checks the text, then reads it ("read") or has the agent set the event up ("agent"). */
  const start = async (mode: "read" | "agent"): Promise<void> => {
    if (parsing) return;
    const text = box.value;
    if (!text.trim()) { showPasteError(MESSAGES.empty); return; }
    if (text.length > MAX_PASTE_CHARS) {
      showPasteError(`That's too long by ${num(text.length - MAX_PASTE_CHARS)}. The limit is ${num(MAX_PASTE_CHARS)} characters, so keep just the part about times.`);
      return;
    }
    showPasteError("");
    showAgentResult(null);
    // Same text as the draft they came back from: reopen it, without spending another read.
    if (mode === "read" && text === lastParsed && hasOpenDraft()) { goToConfirm(); return; }

    const ctl = (parsing = new AbortController());
    const timer = setTimeout(() => ctl.abort("timeout"), mode === "agent" ? AGENT_TIMEOUT_MS : PARSE_TIMEOUT_MS);
    setWorking(true, mode);
    try {
      const body = { text, today: isoDate(today()) };
      if (mode === "agent") {
        showAgentResult(await runAgent({ ...body, theme: currentTheme().id }, ctl.signal));
        return;
      }
      const result = await parseThread(body, ctl.signal);
      if (!result.people?.length) { showPasteError(MESSAGES.nothing_found); return; }
      lastParsed = text;
      goToConfirm(result);
    } catch (err) {
      if (ctl.signal.aborted) {
        if (ctl.signal.reason === "timeout") showPasteError(MESSAGES.unavailable);
      } else if (err instanceof RequestError) {
        showPasteError((err.code && MESSAGES[err.code]) ?? (err.status >= 500 ? MESSAGES.unavailable : err.message));
      } else {
        showPasteError(MESSAGES.unavailable);
      }
    } finally {
      clearTimeout(timer);
      parsing = null;
      setWorking(false, mode);
    }
  };
  $("paste-form").addEventListener("submit", (e) => { e.preventDefault(); void start("read"); });
  $("agent-submit").addEventListener("click", () => void start("agent"));
}

/** What the agent did, and the link to the event it made. */
function showAgentResult(r: AgentResult | null): void {
  const el = $("agent-result");
  el.hidden = !r;
  el.replaceChildren();
  if (!r) return;
  const times = (n: number) => (n === 1 ? "1 time" : `${n} times`);
  el.append(...[
    h("h2", {}, "Your event is ready"),
    h("p", {}, "The AI made the event and added everyone's times from your messages. Each person's times show as not checked until they open the link and check them."),
    r.added.length > 0 && h("div", {}, h("h3", {}, "Added"),
      h("ul", {}, ...r.added.map((p) => h("li", {}, `${p.name}: `, p.times ? times(p.times) : "no times they can make")))),
    r.unclear.length > 0 && h("div", {}, h("h3", {}, "Ask about"),
      h("ul", {}, ...r.unclear.map((u) => h("li", {}, `${u.person}: "${u.quote}" (${u.reason})`)))),
    r.checker === "agreed" && h("p", { class: "checked-by" }, "A second AI checked every time against your messages and found no problems."),
    r.checker === "flagged" && h("div", {}, h("h3", {}, "A second AI questioned these"),
      h("ul", {}, ...r.flagged.map((f) => h("li", {}, `${f.person}${f.date ? `, ${fmtDate(f.date)}` : ""}: ${f.reason} ("${f.quote}")`)))),
    r.refused.length > 0 && h("div", {}, h("h3", {}, "Left out"),
      h("ul", {}, ...r.refused.map((x) => h("li", {}, `${x.person}: ${x.reason}`)))),
    h("a", { class: "button primary big", href: `/e/${encodeURIComponent(r.id)}`, "data-testid": "agent-open" }, "Open the event"),
  ].filter((x) => x !== false) as HTMLElement[]);
  el.focus({ preventScroll: true });
  scrollToEl(el, "start");
}

function goToConfirm(result?: ParseResult): void {
  if (result) openConfirm(result);
  history.pushState(null, "", "#check");
  $("home").hidden = true;
  showConfirm(true);
  window.scrollTo(0, 0);
}

function setWorking(on: boolean, mode: "read" | "agent"): void {
  const submit = $<HTMLButtonElement>(mode === "agent" ? "agent-submit" : "paste-submit");
  $<HTMLTextAreaElement>("paste").readOnly = on;
  $("paste-form").classList.toggle("working", on);
  submit.setAttribute("aria-disabled", String(on));
  submit.replaceChildren(...(on
    ? [mode === "agent" ? "Setting it up" : "Reading messages", h("span", { class: "typing", "aria-hidden": "true" }, h("i"), h("i"), h("i"))]
    : [mode === "agent" ? "Or let the AI set the event up for you" : "Find our times"]));
  $("paste-status").textContent = !on ? "" : mode === "agent"
    ? "The AI is setting up your event. This can take up to a minute." : "Reading your messages. This can take a few seconds.";
}

function showPasteError(message: string | undefined): void {
  const el = $("paste-error");
  el.replaceChildren();
  el.hidden = !message;
  if (!message) return;
  el.append(h("p", {}, message), h("button", { type: "button", class: "link", onclick: () => openManual(true) }, "Pick dates myself"));
  scrollToEl($("paste-submit"), "nearest");
}

/* ---------------- Picking dates by hand ---------------- */

/** The two ways to start, side by side at the top: from a group chat, or picking dates yourself. */
function openManual(open: boolean): void {
  $("manual-toggle").setAttribute("aria-pressed", String(open));
  $("choose-chat").setAttribute("aria-pressed", String(!open));
  $("create-form").hidden = !open;
  $("paste-form").hidden = open;
  if (!open) { $("paste").focus({ preventScroll: true }); return; }
  parsing?.abort("manual");
  $("ev-name").focus({ preventScroll: true });
}

function initManual(): void {
  const picked = new Set<string>();
  const error = $("create-error"), submit = $<HTMLButtonElement>("create-submit");
  const start = $<HTMLSelectElement>("ev-start"), end = $<HTMLSelectElement>("ev-end"), dur = $<HTMLSelectElement>("ev-duration");

  $("manual-toggle").addEventListener("click", () => openManual(true));
  $("choose-chat").addEventListener("click", () => openManual(false));
  mountCalendar($("cal"), picked, () => { error.textContent = ""; });
  for (let m = 0; m <= 1440; m += 60) {
    if (m < 1440) start.add(new Option(fmtTime(m), String(m)));
    if (m > 0) end.add(new Option(m === 1440 ? "Midnight" : fmtTime(m), String(m)));
  }
  start.value = "540"; end.value = "1020";
  for (const m of [30, 60, 90, 120, 150, 180, 240]) dur.add(new Option(fmtDuration(m), String(m)));
  dur.value = "60";

  $("create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    error.textContent = "";
    if (!picked.size) { error.textContent = "Pick at least one date."; return; }
    submit.disabled = true;
    try {
      const { id } = await createEvent({
        name: $<HTMLInputElement>("ev-name").value,
        dates: [...picked].sort(),
        start_min: Number(start.value),
        end_min: Number(end.value),
        duration_min: Number(dur.value),
        theme: currentTheme().id,
      });
      location.href = `/e/${id}`;
    } catch (err) {
      error.textContent = err instanceof Error ? err.message : "Something went wrong. Try again.";
    } finally {
      submit.disabled = false;
    }
  });
}
