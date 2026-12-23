/** The event page: mark your own times, see everyone's, and the best times ranked. */
import { bestTimes, slotsPerDay } from "../shared/schedule.ts";
import type { EventData, ResponseRow } from "../shared/types.ts";
import { getEvent, RequestError, saveResponse } from "./api.ts";
import { $, h, icon, scrollToEl } from "./dom.ts";
import { dow, fmtDate, fmtDuration, fmtRange, fmtTime, monthDay, plural } from "./format.ts";
import { burst, startStroke } from "./fx.ts";
import { closeName, hidePhoneNumber, sameName } from "../shared/names.ts";
import { forgetName, rememberName, savedName } from "./me.ts";
import { applyTheme } from "./theme.ts";

const REFRESH_MS = 15_000;
const SAVE_DELAY_MS = 300;
const MAX_HEARTS = 12;

let ev: EventData;
let responses: ResponseRow[] = [];
let me: string | null = null;
let mine: number[] | null = null;
let selected: number | null = null;
let cells: HTMLElement[] = [];

const total = (): number => ev.dates.length * slotsPerDay(ev);
const slotStart = (s: number): number => ev.start_min + s * ev.slot_min;
const mineAt = (i: number): number => mine?.[i] ?? 0;

/* ---------------- The grid ---------------- */

// Columns are dates, rows are time slots.
// Cell index = date * slotsPerDay + slot, matching the stored availability string.
function buildGrid(el: HTMLElement): HTMLElement[] {
  const n = slotsPerDay(ev);
  el.replaceChildren(h("div", { class: "corner" }));
  el.style.gridTemplateColumns = `auto repeat(${ev.dates.length}, minmax(52px, 1fr))`;
  for (const d of ev.dates) el.append(h("div", { class: "hdr" }, h("span", {}, dow(d)), h("b", {}, monthDay(d))));
  const out = new Array<HTMLElement>(total());
  for (let s = 0; s < n; s++) {
    const min = slotStart(s), onHour = min % 60 === 0;
    el.append(h("div", { class: "t" }, onHour ? fmtTime(min) : ""));
    ev.dates.forEach((d, di) => {
      const i = di * n + s;
      const c = h("div", {
        class: `c${onHour ? " hour" : ""}`, "data-i": i, role: "button", tabindex: i === 0 ? 0 : -1,
        "aria-label": `${fmtDate(d)}, ${fmtTime(min)}`,
      });
      out[i] = c;
      el.append(c);
    });
  }
  return out;
}

function paintCell(i: number): void {
  const c = cells[i];
  if (!c) return;
  const v = mineAt(i);
  c.classList.remove("v1", "v2");
  if (v) c.classList.add(`v${v}`);
  if (me) c.setAttribute("aria-pressed", String(v !== 0));
  else c.removeAttribute("aria-pressed");
}

function paintMine(): void {
  cells.forEach((_, i) => paintCell(i));
  shadeMine();
}

// Times I haven't marked show a grey shadow: darker where more other people are available.
function shadeMine(): void {
  const others = responses.filter((r) => r.name !== me);
  const max = Math.max(1, others.length);
  cells.forEach((c, i) => {
    const n = mineAt(i) ? 0 : others.filter((p) => p.avail[i] !== "0").length;
    if (n) c.style.setProperty("--shade", (0.10 + 0.40 * (n / max)).toFixed(3));
    else c.style.removeProperty("--shade");
  });
}

function setCell(i: number, value: number): boolean {
  if (!mine || mine[i] === value) return false;
  mine[i] = value;
  paintCell(i);
  shadeMine();
  const c = cells[i];
  if (c) burst(c, value !== 0);
  return true;
}

const cellIndex = (target: EventTarget | null): number | null =>
  target instanceof HTMLElement && target.classList.contains("c") ? Number(target.dataset.i) : null;

function setupGrid(): void {
  const grid = $("my-grid");
  cells = buildGrid(grid);
  paintMine();
  let painting = false, changed = false, value = 2;

  const paintAt = (x: number, y: number): void => {
    const el = document.elementFromPoint(x, y);
    const i = cellIndex(el);
    if (i !== null && grid.contains(el) && setCell(i, value)) changed = true;
  };
  // A tap marks a box free, and tapping it again clears it. A drag keeps doing whatever its first box did.
  const valueFrom = (i: number): number => (mineAt(i) ? 0 : 2);

  // Hover (mouse) or tap shows who's available at that time.
  grid.addEventListener("pointerover", (e) => {
    const i = cellIndex(e.target);
    if (!painting && i !== null) showCell(i);
  });
  grid.addEventListener("pointerdown", (e) => {
    const i = cellIndex(e.target);
    if (i === null) return;
    showCell(i);
    if (!me) return; // not signed in with a name yet: view only
    e.preventDefault();
    painting = true; changed = false;
    startStroke();
    value = valueFrom(i);
    paintAt(e.clientX, e.clientY);
  });
  grid.addEventListener("pointermove", (e) => { if (painting) paintAt(e.clientX, e.clientY); });
  const stop = (): void => {
    if (!painting) return;
    painting = false;
    if (changed) save();
  };
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);

  // Keyboard: arrows move, Space or Enter marks.
  grid.addEventListener("focusin", (e) => { const i = cellIndex(e.target); if (i !== null) showCell(i); });
  grid.addEventListener("keydown", (e) => {
    const i = cellIndex(e.target);
    if (i === null) return;
    const n = slotsPerDay(ev), slot = i % n;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      startStroke();
      if (setCell(i, valueFrom(i))) { save(); showCell(i); }
      return;
    }
    const step: Record<string, number> = {
      ArrowUp: slot > 0 ? -1 : 0, ArrowDown: slot < n - 1 ? 1 : 0, ArrowLeft: -n, ArrowRight: n,
    };
    const by = step[e.key];
    if (by === undefined) return;
    e.preventDefault();
    const to = cells[i + by];
    if (!to || !by) return;
    cells[i]?.setAttribute("tabindex", "-1");
    to.setAttribute("tabindex", "0");
    to.focus();
  });
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> = Promise.resolve();

function save(): void {
  const status = $("save-status");
  status.textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!me || !mine) return;
    const row: ResponseRow = { name: me, avail: mine.join("") };
    saving = saving.then(async () => {
      try {
        await saveResponse(ev.id, { ...row, checked: true });
        status.textContent = "Saved.";
        const r = responses.find((x) => x.name === row.name);
        if (r) { r.avail = row.avail; r.checked = true; } else responses.push({ ...row, checked: true });
        $("from-chat").hidden = true;
        renderGroup();
      } catch (err) {
        status.textContent = `Not saved: ${err instanceof Error ? err.message : "try again"}`;
      }
    });
  }, SAVE_DELAY_MS);
}

/* ---------------- Everyone ---------------- */

function renderGroup(): void {
  renderBest();
  shadeMine();
  if (selected !== null) showCell(selected);
}

function showCell(i: number): void {
  if (selected !== null) cells[selected]?.classList.remove("sel");
  selected = i;
  cells[i]?.classList.add("sel");
  const n = slotsPerDay(ev);
  const yes = responses
    .filter((p) => (p.name === me ? mineAt(i) : Number(p.avail[i])) !== 0)
    .map((p) => (p.checked === false && p.name !== me ? `${p.name} (not checked)` : p.name));
  if (me && mineAt(i) && !yes.includes(me)) yes.push(me);
  $("cell-info").replaceChildren(
    h("strong", {}, `${fmtDate(ev.dates[Math.floor(i / n)] ?? "")}, ${fmtTime(slotStart(i % n))}: `),
    `Available: ${yes.join(", ") || "nobody yet"}`);
}

const unchecked = (): string[] => responses.filter((r) => r.checked === false).map((r) => r.name);

function renderUnchecked(): void {
  const names = unchecked(), note = $("unchecked-note");
  note.hidden = names.length === 0;
  note.textContent = `From the chat, not checked yet: ${names.join(", ")}. Their times may be off until they check them.`;
}

function renderBest(): void {
  renderUnchecked();
  const list = $("best");
  const note = (text: string): void => list.replaceChildren(h("li", { class: "empty" }, text));
  if (!responses.length) { note("No one has added times yet."); return; }
  const best = bestTimes(ev, responses);
  if (!best.length) { note(`No ${fmtDuration(ev.duration_min)} block works for anyone yet.`); return; }
  list.replaceChildren(...best.map((b) => {
    const tally = responses.length <= MAX_HEARTS && h("div", { class: "tally", "aria-hidden": "true" }, ...responses.map((_, i) => {
      const heart = icon("heart");
      if (i < b.can.length) heart.classList.add("yes");
      return heart;
    }));
    return h("li", {},
      h("div", { class: "when" }, `${fmtDate(b.date)}, ${fmtTime(b.start_min)} – ${fmtTime(b.end_min)}`),
      tally,
      h("div", { class: "who" }, [
        `${b.can.length} of ${responses.length} can make it`,
        b.if_needed.length ? `if needed: ${b.if_needed.join(", ")}` : "",
        b.missing.length ? `missing: ${b.missing.join(", ")}` : "nobody missing",
      ].filter(Boolean).join(" · ")));
  }));
}

async function refresh(): Promise<void> {
  const data = await getEvent(ev.id);
  // Keep my unsaved edits; take everyone else's latest.
  responses = data.responses.map((r) => (r.name === me && mine ? { ...r, avail: mine.join("") } : r));
  renderGroup();
  if (!me) renderPickNames();
}

/* ---------------- Page ---------------- */

export async function initEvent(id: string): Promise<void> {
  try {
    const data = await getEvent(id);
    ev = data.event;
    responses = data.responses;
  } catch (err) {
    const missing = err instanceof RequestError && err.status === 404;
    $("not-found-text").textContent = missing ? "That event wasn't found." : "The event didn't load. Check your connection and reload the page.";
    $("not-found").hidden = false;
    return;
  }

  applyTheme(ev.theme);
  $("event").hidden = false;
  document.title = `${ev.name} · Find a Time`;
  $("title").textContent = ev.name;
  $("meta").textContent = `${fmtDuration(ev.duration_min)} meeting · ${fmtRange(ev.start_min, ev.end_min)} · ${plural(ev.dates.length, "date")}`;
  initShare();
  setupGrid();
  renderGroup();
  initName();
  setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, REFRESH_MS);
}

/** What goes to the group with the link. */
const inviteText = (): string => unchecked().length
  ? "I added everyone's times from our chat. Tap your name to check them:"
  : `When can you make ${ev.name}? Add your times:`;

function initShare(): void {
  const share = $<HTMLInputElement>("share-url"), copy = $("copy");
  share.value = location.href;
  // On a phone, the share menu sends it straight to the group chat.
  const canShare = typeof navigator.share === "function" && matchMedia("(pointer: coarse)").matches;
  copy.textContent = canShare ? "Share" : "Copy message";
  copy.addEventListener("click", async () => {
    if (canShare) {
      try { await navigator.share({ title: ev.name, text: inviteText(), url: share.value }); } catch { /* closed */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(`${inviteText()}\n${share.value}`);
      copy.textContent = "Copied";
    } catch { share.select(); }
  });
}

/** Plain words for the times saved in an availability string, e.g. "Thu Dec 24, 6-10 PM". */
function describeAvail(avail: string): string {
  const n = slotsPerDay(ev), out: string[] = [];
  ev.dates.forEach((date, d) => {
    for (let s = 0; s < n; s++) {
      if (avail[d * n + s] === "0" || avail[d * n + s] === undefined) continue;
      let e = s;
      while (e + 1 < n && avail[d * n + e + 1] !== "0") e++;
      out.push(`${fmtDate(date)}, ${fmtRange(slotStart(s), slotStart(e) + ev.slot_min)}`);
      s = e;
    }
  });
  return out.join("; ") || "no times";
}

/** Everyone already on the event, so people tap their name instead of typing a near copy of it. */
function renderPickNames(): void {
  $("pick-me").hidden = responses.length === 0;
  $("who-label").textContent = responses.length ? "Not in the list? Type your name" : "Your name";
  $("pick-names").replaceChildren(...responses.map((r) => h("button", {
    type: "button", onclick: () => signIn(r.name),
  }, r.name, r.checked === false && h("small", {}, "from the chat"))));
}

let signIn: (name: string) => void = () => {};

function initName(): void {
  const form = $("name-form"), who = $<HTMLInputElement>("who"), jump = $("jump");
  // On a phone the name box can start below the fold, so keep a way to it in reach.
  const seen = new IntersectionObserver(([entry]) => {
    jump.hidden = !entry || entry.isIntersecting || entry.boundingClientRect.top < 0;
  });
  seen.observe(form);
  $("jump-button").addEventListener("click", () => {
    (document.querySelector<HTMLElement>("#pick-names button") ?? who).focus({ preventScroll: true });
    scrollToEl($("yours"));
  });

  const signInParts = ["pick-me", "who-label", "name-form"];
  const showSignIn = (): void => {
    me = null;
    mine = null;
    for (const id of signInParts) $(id).hidden = false;
    $("close-check").hidden = true;
    $("mine").hidden = true;
    $("my-grid").classList.remove("editable");
    $("save-status").textContent = "";
    renderPickNames();
    paintMine();
    renderGroup();
  };

  const start = (name: string): void => {
    const existing = responses.find((r) => r.name === name);
    me = name;
    mine = existing ? [...existing.avail].map(Number) : new Array<number>(total()).fill(0);
    rememberName(me);
    for (const id of signInParts) $(id).hidden = true;
    $("close-check").hidden = true;
    $("mine").hidden = false;
    $("as-who").textContent = `Adding times as ${me}.`;
    $("my-grid").classList.add("editable");
    $("save-status").textContent = existing && existing.checked !== false ? `Editing ${me}'s times.` : "";
    const fromChat = existing?.checked === false;
    $("from-chat").hidden = !fromChat;
    if (existing && fromChat) {
      $("from-chat-text").textContent = `From the group chat: ${describeAvail(existing.avail)}. Tap the grid to fix anything that's wrong.`;
    }
    paintMine();
    seen.disconnect();
    jump.hidden = true;
  };
  signIn = (name) => {
    start(name);
    document.querySelector<HTMLElement>(fromChatShown() ? "#looks-right" : '#my-grid .c[tabindex="0"]')?.focus({ preventScroll: true });
  };
  const fromChatShown = (): boolean => !$("from-chat").hidden;

  let typed = "";
  let closeTo = "";
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    typed = hidePhoneNumber(who.value.trim());
    if (!typed) return;
    const exact = responses.find((r) => sameName(r.name, typed));
    if (exact) { signIn(exact.name); return; }
    const close = responses.find((r) => closeName(r.name, typed));
    if (!close) { signIn(typed); return; }
    // Close to someone already here: ask, so one person doesn't end up counted twice.
    closeTo = close.name;
    $("close-q").textContent = close.checked === false
      ? `Are you ${close.name} from the chat?`
      : `Are you ${close.name}, who already added times?`;
    $("close-check").hidden = false;
    $("close-yes").focus();
  });
  $("close-yes").addEventListener("click", () => signIn(closeTo));
  $("close-no").addEventListener("click", () => signIn(typed));

  $("looks-right").addEventListener("click", () => {
    if (!me || !mine) return;
    save();
    $("from-chat").hidden = true;
    document.querySelector<HTMLElement>('#my-grid .c[tabindex="0"]')?.focus({ preventScroll: true });
  });

  // Someone else on this device: back to the list, with nothing marked as theirs.
  $("not-me").addEventListener("click", () => {
    forgetName();
    who.value = "";
    showSignIn();
    (document.querySelector<HTMLElement>("#pick-names button") ?? who).focus();
  });

  // Asked once on this device, then carried to every event, unless it's close to someone else's name here.
  renderPickNames();
  const saved = savedName();
  if (!saved) return;
  const exact = responses.find((r) => sameName(r.name, saved));
  if (exact) start(exact.name);
  else if (!responses.some((r) => closeName(r.name, saved))) start(saved);
  else who.value = saved;
}
