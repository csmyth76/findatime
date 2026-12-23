import { h } from "./dom.ts";
import { addDays, DOW, fmtDate, isoDate, MON, parseDate, today } from "./format.ts";

const WEEKS = 6;

/** Tap-to-pick dates. Shows six weeks, more if a picked date is further out, and more on request. */
export function mountCalendar(root: HTMLElement, picked: Set<string>, onChange: () => void = () => {}): void {
  const now = today();
  const first = addDays(now, -now.getDay());
  const last = [...picked].sort().at(-1);
  const needed = last ? Math.ceil((Math.round((parseDate(last).getTime() - first.getTime()) / 864e5) + 1) / 7) : 0;
  let shown = 0;

  const grid = h("div", { class: "cal" });
  for (const d of DOW) grid.append(h("div", { class: "dow", "aria-hidden": "true" }, d[0]));

  const addWeeks = (count: number): void => {
    for (let w = shown; w < shown + count; w++) {
      const sun = addDays(first, w * 7), sat = addDays(sun, 6);
      // Label the first week, and any week where a new month starts.
      const label = w === 0 ? sun : sat.getMonth() !== sun.getMonth() || sun.getDate() === 1 ? sat : null;
      if (label) grid.append(h("div", { class: "month" }, `${MON[label.getMonth()]} ${label.getFullYear()}`));
      for (let i = 0; i < 7; i++) {
        const dt = addDays(sun, i), iso = isoDate(dt);
        const b = h("button", {
          type: "button", "data-date": iso, "aria-label": fmtDate(iso), "aria-pressed": String(picked.has(iso)),
          class: picked.has(iso) ? "on" : "", disabled: dt < now,
          onclick: () => {
            if (picked.has(iso)) picked.delete(iso); else picked.add(iso);
            b.classList.toggle("on", picked.has(iso));
            b.setAttribute("aria-pressed", String(picked.has(iso)));
            onChange();
          },
        }, String(dt.getDate()));
        grid.append(b);
      }
    }
    shown += count;
  };
  addWeeks(Math.max(WEEKS, needed));
  root.replaceChildren(grid, h("button", { type: "button", class: "link", onclick: () => addWeeks(WEEKS) }, "Show later dates"));
}
