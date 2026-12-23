/** The confirm screen: what was read from each message, fixable by the organizer, before anything is saved. */
import { bestTimes } from "../shared/schedule.ts";
import { MAX_NAME, SLOT_MIN } from "../shared/types.ts";
import type { EventInput, ParseResult, TimeWindow } from "../shared/types.ts";
import { createEvent, saveResponse } from "./api.ts";
import { mountCalendar } from "./calendar.ts";
import { $, h, icon, scrollToEl, tapback } from "./dom.ts";
import type { Mark } from "./dom.ts";
import { addTime, coverage, firstProblem, newPerson, refreshAssumed, toDraft, toResponses } from "./draft.ts";
import type { Draft, DraftPerson, DraftTime } from "./draft.ts";
import { addDays, fmtDate, fmtDuration, fmtRange, fmtTime, isoDate, monthDay, plural, today } from "./format.ts";
import { burst, startStroke } from "./fx.ts";
import { hidePhoneNumber, isPhoneNumber } from "../shared/names.ts";
import { rememberName } from "./me.ts";
import { currentTheme } from "./theme.ts";

const COLLAPSE_AFTER = 5;
const OTHER_DATES = 56;

let draft: Draft | null = null;
let undo: Draft | null = null;
let editor: { person: number; unclear?: number } | null = null;
let expanded = new Set<number>();
/** Set once the event exists, so a retry only saves the people who are left. */
let created: { id: string; saved: Set<string> } | null = null;
let busy = false;
/** The person in the chat who is the organizer: their times count as checked. */
let meId: number | null = null;

export const hasOpenDraft = (): boolean => draft !== null;

export function openConfirm(result: ParseResult): void {
  draft = toDraft(result);
  undo = null; editor = null; created = null; busy = false; meId = null;
  expanded = new Set();
  $<HTMLDetailsElement>("when-edit").open = false;
  $("confirm-body").inert = false;
  $("create-event").textContent = "Create event";
  $<HTMLInputElement>("c-name").value = draft.event.name;
  clearError();
  renderEvent();
  renderCalendar();
  renderPeople();
}

export function showConfirm(on: boolean): void {
  $("confirm").hidden = !on;
  document.title = on ? "Check the times · Find a Time" : "Find a Time";
  if (on) $("confirm-title").focus({ preventScroll: true });
}

export function initConfirm(): void {
  $("confirm-back").addEventListener("click", () => history.back());
  $<HTMLInputElement>("c-name").addEventListener("input", (e) => {
    if (draft) draft.event.name = (e.target as HTMLInputElement).value;
    clearError();
  });
  const onSelect = (id: string, set: (d: Draft, v: number) => void): void =>
    $(id).addEventListener("change", (e) => {
      if (!draft) return;
      set(draft, Number((e.target as HTMLSelectElement).value));
      eventChanged();
    });
  onSelect("c-duration", (d, v) => { d.event.duration_min = v; d.durationStated = true; });
  onSelect("c-start", (d, v) => { d.event.start_min = v; });
  onSelect("c-end", (d, v) => { d.event.end_min = v; });
  $("add-person").addEventListener("click", () => {
    if (!draft) return;
    const p = newPerson();
    draft.people.push(p);
    editor = { person: p.id };
    renderPeople(`name-${p.id}`);
  });
  $("to-check").addEventListener("click", () => {
    const el = document.querySelector<HTMLElement>("#people .needs");
    if (!el) return;
    el.querySelector<HTMLElement>("[data-k]")?.focus({ preventScroll: true });
    scrollToEl(el, "center");
  });
  $("undo").addEventListener("click", undoLast);
  $<HTMLSelectElement>("c-me").addEventListener("change", (e) => {
    const v = (e.target as HTMLSelectElement).value;
    meId = v ? Number(v) : null;
  });
  $("create-event").addEventListener("click", () => void create());
  // Coming back from the event page: the event exists, so the button reopens it.
  window.addEventListener("pageshow", (e) => { if (e.persisted && created) $("create-event").textContent = "Open event"; });
}

/* ---------------- The event ---------------- */

function renderCalendar(): void {
  if (!draft) return;
  const picked = new Set(draft.event.dates);
  mountCalendar($("c-cal"), picked, () => {
    if (!draft) return;
    draft.event.dates = [...picked].sort();
    eventChanged();
  });
}

function fillTimes(sel: HTMLSelectElement, from: number, to: number, value: number): void {
  sel.replaceChildren();
  for (let m = from; m <= to; m += SLOT_MIN) sel.add(new Option(m === 1440 ? "Midnight" : fmtTime(m), String(m)));
  sel.value = String(value);
}

function renderEvent(): void {
  if (!draft) return;
  const { dates, start_min, end_min, duration_min } = draft.event;
  const lengths = [...new Set([30, 60, 90, 120, 150, 180, 240, duration_min])].sort((a, b) => a - b);
  $("c-duration").replaceChildren(...lengths.map((m) => new Option(fmtDuration(m), String(m))));
  $<HTMLSelectElement>("c-duration").value = String(duration_min);
  $("c-duration-note").hidden = draft.durationStated;
  fillTimes($("c-start"), 0, 1440 - SLOT_MIN, start_min);
  fillTimes($("c-end"), SLOT_MIN, 1440, end_min);
  const first = dates[0], last = dates.at(-1);
  $("when-summary").textContent = !first || !last ? "No dates picked"
    : first === last ? fmtDate(first) : `${fmtDate(first)} to ${fmtDate(last)}`;
  $("when-hours").textContent = `${dates.length > 1 ? `${plural(dates.length, "date")}, ` : ""}${fmtRange(start_min, end_min)}`;
}

function eventChanged(): void {
  if (!draft) return;
  refreshAssumed(draft);
  clearError();
  renderEvent();
  renderPeople();
}

/* ---------------- The people ---------------- */

/** Changes the draft, redraws, moves focus to `focus` and says what happened. */
function change(message: string, focus: string, fn: (d: Draft) => void, canUndo = false): void {
  if (!draft) return;
  const before = canUndo ? structuredClone(draft) : null;
  const dates = draft.event.dates.join();
  fn(draft);
  clearError();
  renderEvent();
  if (draft.event.dates.join() !== dates) renderCalendar();
  renderPeople(focus);
  undo = before;
  $("undo").hidden = !canUndo;
  $("confirm-status").textContent = message;
}

function undoLast(): void {
  if (!undo) return;
  // Undo covers people and times; a name typed since then is kept.
  draft = { ...undo, event: { ...undo.event, name: draft?.event.name ?? undo.event.name } };
  renderEvent();
  renderPeople("add-person");
  $("confirm-status").textContent = "Put back.";
}

function renderPeople(focus?: string): void {
  if (!draft) return;
  const d = draft;
  const key = focus ?? (document.activeElement as HTMLElement | null)?.dataset.k;
  $("people").replaceChildren(...d.people.map((p) => personCard(d, p)));
  if (key) {
    const el = document.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`);
    el?.focus({ preventScroll: key === "add-person" });
  }
  undo = null;
  $("undo").hidden = true;
  $("confirm-status").textContent = "";
  renderSummary(d);
}

function renderSummary(d: Draft): void {
  const open = d.people.reduce((n, p) => n + p.unclear.length + (p.assumed && !p.confirmed ? 1 : 0), 0);
  $("to-check").hidden = open === 0;
  $("to-check-text").textContent = open === 1 ? "1 needs a look" : `${open} need a look`;
  $("people-count").textContent = plural(d.people.length, "person", "people");
  if (!d.people.some((p) => p.id === meId)) meId = null;
  const pick = $<HTMLSelectElement>("c-me");
  pick.replaceChildren(new Option("I'm not in this list", ""),
    ...d.people.map((p) => new Option(p.name.trim() || "No name yet", String(p.id))));
  pick.value = meId === null ? "" : String(meId);

  const best = d.event.start_min < d.event.end_min
    ? bestTimes({ ...d.event, id: "", slot_min: SLOT_MIN }, toResponses(d), 1)[0] : undefined;
  $("best-so-far").replaceChildren(...(best
    ? [h("span", {}, `Best so far, ${best.can.length} of ${d.people.length}`),
      h("strong", {}, `${fmtDate(best.date)}, ${fmtRange(best.start_min, best.end_min)}`)]
    : [h("span", {}, "No time works for anyone yet")]));
}

const quoteBubble = (quote: string, mark: Mark): HTMLElement =>
  h("blockquote", { class: `bubble${mark === "question" ? " marked" : ""}` }, quote, tapback(mark));

/** One message on the left, what was read from it on the right. */
const row = (needs: boolean, said: (HTMLElement | null)[], read: (HTMLElement | null)[], testid?: string): HTMLElement =>
  h("div", { class: `said-read${needs ? " needs" : ""}`, "data-testid": testid },
    h("div", { class: "said" }, ...said), h("div", { class: "read" }, ...read));

function timeItem(d: Draft, p: DraftPerson, t: DraftTime): HTMLElement {
  const text = `${fmtDate(t.date)}, ${fmtRange(t.start_min, t.end_min)}`;
  const fit = coverage(d.event, t);
  return h("li", { class: `time${fit === "none" ? " outside" : ""}`, "data-testid": "person-time" },
    h("span", { class: "time-text" }, text,
      fit !== "all" && h("small", {}, fit === "none" ? " Outside the event" : ` Only ${fmtRange(Math.max(d.event.start_min, t.start_min), Math.min(d.event.end_min, t.end_min))} counts`)),
    h("button", {
      type: "button", class: "x", "aria-label": `Remove ${text} for ${p.name || "this person"}`,
      onclick: (e) => {
        const li = (e.currentTarget as HTMLElement).closest("li");
        startStroke();
        if (li) burst(li, false);
        change(`Removed ${text}.`, `add-${p.id}`, () => {
          p.times = p.times.filter((x) => x.id !== t.id);
          p.edited = true;
        }, true);
      },
    }, icon("close")));
}

function timeList(d: Draft, p: DraftPerson, times: DraftTime[]): HTMLElement[] {
  const all = expanded.has(p.id) || times.length <= COLLAPSE_AFTER + 1;
  const list = h("ul", { class: "times" }, ...(all ? times : times.slice(0, COLLAPSE_AFTER)).map((t) => timeItem(d, p, t)));
  return all ? [list] : [list, h("button", {
    type: "button", class: "link", onclick: () => { expanded.add(p.id); renderPeople(`add-${p.id}`); },
  }, `Show all ${times.length} times`)];
}

function cantLine(ev: EventInput, busyTimes: TimeWindow[]): HTMLElement | null {
  if (!busyTimes.length) return null;
  const said = busyTimes.map((b) => b.start_min <= ev.start_min && b.end_min >= ev.end_min
    ? fmtDate(b.date) : `${fmtDate(b.date)}${b.start_min === 0 ? ` before ${fmtTime(b.end_min)}` : b.end_min === 1440 ? ` after ${fmtTime(b.start_min)}` : `, ${fmtRange(b.start_min, b.end_min)}`}`);
  return h("p", { class: "cant" }, "Can't make ", h("span", {}, said.join("; ")));
}

function personCard(d: Draft, p: DraftPerson): HTMLElement {
  const rows: HTMLElement[] = [];
  const nameTags: HTMLElement[] = [];
  const nameTag = (): HTMLElement => {
    const s = h("span", {}, p.name || "This person");
    nameTags.push(s);
    return s;
  };

  if (p.assumed) {
    const quotes = [...new Set((p.busy.length ? p.busy : p.times).map((t) => t.quote).filter(Boolean))];
    const check = h("label", { class: "confirm-check" },
      h("input", {
        type: "checkbox", "data-testid": "assumed-confirm", "data-k": `ok-${p.id}`, checked: p.confirmed,
        onchange: (e) => {
          const box = e.target as HTMLInputElement;
          p.confirmed = box.checked;
          startStroke();
          if (p.confirmed) burst(box, true);
          clearError();
          renderPeople();
        },
      }),
      h("span", {}, "Yes, ", nameTag(), " is free then"));
    rows.push(row(!p.confirmed, quotes.map((q) => quoteBubble(q, p.confirmed ? "heart" : "question")), [
      p.confirmed ? cantLine(d.event, p.busy)
        : h("p", { class: "reason" }, nameTag(), " only said when they can't meet, so we marked the rest free. Is that right?"),
      ...timeList(d, p, p.times), check,
    ]));
  } else {
    const quotes = [...new Set([...p.times, ...p.busy].map((t) => t.quote).filter(Boolean))];
    for (const q of quotes) {
      const times = p.times.filter((t) => t.quote === q);
      rows.push(row(false, [quoteBubble(q, "heart")],
        [...(times.length ? timeList(d, p, times) : []), cantLine(d.event, p.busy.filter((b) => b.quote === q))]));
    }
    const own = p.times.filter((t) => !t.quote);
    if (own.length) rows.push(row(false, [h("p", { class: "by-you" }, "Added by you")], timeList(d, p, own)));
  }

  for (const u of p.unclear) {
    const editing = editor?.person === p.id && editor.unclear === u.id;
    rows.push(row(true, [u.quote ? quoteBubble(u.quote, "question") : null], [
      h("p", { class: "reason" }, u.reason),
      h("p", { class: "fine" }, "Left out unless you add a time."),
      editing ? timeEditor(d, p, u.id) : h("div", { class: "actions" },
        h("button", {
          type: "button", "data-k": `fix-${u.id}`,
          onclick: () => { editor = { person: p.id, unclear: u.id }; renderPeople(`editor-${p.id}`); },
        }, "Add a time"),
        h("button", {
          type: "button", class: "link", "aria-label": u.quote ? `Leave out "${u.quote}"` : "Leave it out",
          onclick: () => change("Left out.", `add-${p.id}`, () => { p.unclear = p.unclear.filter((x) => x.id !== u.id); }, true),
        }, "Leave it out")),
    ], "unclear"));
  }

  if (!rows.length) rows.push(h("p", { class: "none" }, "No times yet, so they'll show as missing."));

  const adding = editor?.person === p.id && editor.unclear === undefined;
  const name = h("input", {
    class: "person-name", "data-testid": "person-name", "data-k": `name-${p.id}`, value: p.name, maxlength: MAX_NAME,
    "aria-label": "Name", placeholder: "Name", autocomplete: "off", autocapitalize: "words", enterkeyhint: "done",
    oninput: (e) => {
      const box = e.target as HTMLInputElement;
      p.name = box.value;
      // Undo would bring the old name back.
      undo = null;
      $("undo").hidden = true;
      for (const s of nameTags) s.textContent = p.name.trim() || "This person";
      box.closest(".person")?.querySelector(".remove")?.setAttribute("aria-label", `Remove ${p.name.trim() || "this person"}`);
      box.removeAttribute("aria-invalid");
      const opt = [...$<HTMLSelectElement>("c-me").options].find((o) => o.value === String(p.id));
      if (opt) opt.text = p.name.trim() || "No name yet";
      clearError();
    },
  });
  const phoneNote = isPhoneNumber(p.name) && h("p", { class: "phone-note" },
    `Phone numbers don't show on the event page. This shows as ${hidePhoneNumber(p.name)} unless you type a name.`);
  return h("li", { class: "person", "data-testid": "person" },
    name, phoneNote, ...rows,
    adding ? timeEditor(d, p) : h("div", { class: "person-foot" },
      h("button", {
        type: "button", class: "link add-time", "data-k": `add-${p.id}`,
        onclick: () => { editor = { person: p.id }; renderPeople(`editor-${p.id}`); },
      }, icon("plus"), p.times.length ? "Add another time" : "Add a time"),
      h("button", {
        type: "button", class: "link remove", "aria-label": `Remove ${p.name.trim() || "this person"}`,
        onclick: () => change(`Removed ${p.name.trim() || "a person"}.`, "add-person", (x) => { x.people = x.people.filter((y) => y.id !== p.id); }, true),
      }, "Remove person")));
}

function timeEditor(d: Draft, p: DraftPerson, unclearId?: number): HTMLElement {
  const option = (iso: string): HTMLOptionElement => new Option(fmtDate(iso), iso);
  const now = today();
  const others = Array.from({ length: OTHER_DATES }, (_, i) => isoDate(addDays(now, i))).filter((x) => !d.event.dates.includes(x));
  const day = h("select", { "data-k": `editor-${p.id}` },
    d.event.dates.length > 0 && h("optgroup", { label: "Event dates" }, ...d.event.dates.map(option)),
    h("optgroup", { label: "Other dates" }, ...others.map(option)));
  const from = h("select"), to = h("select");
  const ok = d.event.start_min < d.event.end_min;
  fillTimes(from, 0, 1440 - SLOT_MIN, ok ? d.event.start_min : 540);
  fillTimes(to, SLOT_MIN, 1440, ok ? d.event.end_min : 1020);
  const error = h("p", { class: "error wide", role: "alert" });
  return h("form", {
    class: "editor", "aria-label": `Add a time for ${p.name || "this person"}`,
    onsubmit: (e) => {
      e.preventDefault();
      const date = day.value, start_min = Number(from.value), end_min = Number(to.value);
      if (end_min <= start_min) { error.textContent = "The end has to be after the start."; return; }
      const isNew = !d.event.dates.includes(date);
      editor = null;
      change(`Added ${fmtDate(date)}, ${fmtRange(start_min, end_min)}.${isNew ? ` ${monthDay(date)} is now an event date.` : ""}`, `add-${p.id}`, () => {
        addTime(d, p, { date, start_min, end_min });
        if (unclearId !== undefined) p.unclear = p.unclear.filter((u) => u.id !== unclearId);
        refreshAssumed(d);
      });
    },
  },
  h("label", { class: "wide" }, "Day", day), h("label", {}, "From", from), h("label", {}, "To", to), error,
  h("div", { class: "actions wide" },
    h("button", { type: "submit", class: "primary" }, "Add time"),
    h("button", {
      type: "button", class: "link",
      onclick: () => { editor = null; renderPeople(unclearId === undefined ? `add-${p.id}` : `fix-${unclearId}`); },
    }, "Cancel")));
}

/* ---------------- Creating it ---------------- */

function clearError(): void {
  $("confirm-error").replaceChildren();
}

function showError(...parts: (Node | string)[]): void {
  undo = null;
  $("undo").hidden = true;
  $("confirm-status").textContent = "";
  $("confirm-error").replaceChildren(...parts);
}

/** Says what's wrong and takes the organizer to it. */
function showProblem(p: NonNullable<ReturnType<typeof firstProblem>>): void {
  showError(p.message);
  let target: HTMLElement | null = $("c-name");
  if (p.field === "dates" || p.field === "hours") {
    const details = $<HTMLDetailsElement>("when-edit");
    details.open = true;
    target = p.field === "dates" ? details.querySelector("summary") : $("c-end");
  } else if (p.personId !== undefined) {
    target = document.querySelector<HTMLElement>(`#people [data-k="${p.field === "assumed" ? "ok" : "name"}-${p.personId}"]`);
    if (p.field === "person") target?.setAttribute("aria-invalid", "true");
  }
  target?.focus({ preventScroll: true });
  if (target) scrollToEl(target, "center");
}

async function create(): Promise<void> {
  if (!draft || busy) return;
  const problem = created ? null : firstProblem(draft);
  if (problem) { showProblem(problem); return; }

  busy = true;
  const button = $("create-event"), body = $("confirm-body");
  button.setAttribute("aria-disabled", "true");
  button.textContent = created ? "Saving times" : "Creating event";
  body.inert = true;
  showError();
  try {
    created ??= { id: (await createEvent({ ...draft.event, name: draft.event.name.trim(), theme: currentTheme().id })).id, saved: new Set() };
    const failed: string[] = [];
    const d = draft;
    const me = d.people.find((p) => p.id === meId);
    if (me) rememberName(hidePhoneNumber(me.name.trim()));
    const rows = toResponses(d).map((r, i) => ({ ...r, checked: d.people[i]?.id === meId }));
    for (const r of rows) {
      if (created.saved.has(r.name)) continue;
      try { await saveResponse(created.id, r); created.saved.add(r.name); } catch { failed.push(r.name); }
    }
    const url = `/e/${encodeURIComponent(created.id)}`;
    if (!failed.length) {
      button.textContent = "Opening event";
      location.href = url;
      return;
    }
    button.textContent = "Try saving again";
    showError(`The event is ready, but times for ${listNames(failed)} didn't save. `, h("a", { href: url }, "Open it anyway"));
  } catch (err) {
    // The event itself wasn't made, so everything stays editable.
    body.inert = false;
    button.textContent = "Create event";
    showError(err instanceof Error ? err.message : "Something went wrong. Try again.");
  } finally {
    busy = false;
    button.removeAttribute("aria-disabled");
  }
}

const listNames = (names: string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
