import type { BestTime, EventData, EventInput, ResponseRow, TimeWindow } from "./types.ts";
import { SLOT_MIN } from "./types.ts";

export const slotsPerDay = (ev: EventInput & { slot_min?: number }): number =>
  (ev.end_min - ev.start_min) / (ev.slot_min ?? SLOT_MIN);

/** Turns free windows into the stored availability string. A slot counts only if the window covers all of it. */
export function windowsToAvail(ev: EventInput & { slot_min?: number }, free: Pick<TimeWindow, "date" | "start_min" | "end_min">[]): string {
  const step = ev.slot_min ?? SLOT_MIN;
  const n = slotsPerDay(ev);
  let out = "";
  for (const date of ev.dates) {
    for (let s = 0; s < n; s++) {
      const a = ev.start_min + s * step;
      out += free.some((w) => w.date === date && w.start_min <= a && w.end_min >= a + step) ? "2" : "0";
    }
  }
  return out;
}

/** Start times where the whole meeting fits in one day, best first. A person counts only if every slot works. */
export function bestTimes(ev: EventData, people: ResponseRow[], limit = 5): BestTime[] {
  const n = slotsPerDay(ev);
  const k = ev.duration_min / ev.slot_min;
  const out: BestTime[] = [];
  ev.dates.forEach((date, d) => {
    for (let s = 0; s + k <= n; s++) {
      const can: string[] = [], if_needed: string[] = [], missing: string[] = [];
      for (const p of people) {
        let worst = 2;
        for (let j = 0; j < k; j++) worst = Math.min(worst, Number(p.avail[d * n + s + j] ?? 0));
        if (worst === 0) missing.push(p.name);
        else { can.push(p.name); if (worst === 1) if_needed.push(p.name); }
      }
      const start_min = ev.start_min + s * ev.slot_min;
      if (can.length) out.push({ date, start_min, end_min: start_min + ev.duration_min, can, if_needed, missing });
    }
  });
  out.sort((a, b) =>
    b.can.length - a.can.length ||
    a.if_needed.length - b.if_needed.length ||
    a.date.localeCompare(b.date) || a.start_min - b.start_min);
  return out.slice(0, limit);
}
