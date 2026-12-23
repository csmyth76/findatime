import { beforeEach, expect, it } from "vitest";
import { refreshAssumed, toDraft } from "../../client/draft.ts";
import type { Draft } from "../../client/draft.ts";
import { checkReading } from "../../src/check.ts";
import { person, reading, win } from "./helpers.ts";

const [TUE, WED, THU, FRI, MON] = ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28"] as const;

// Sam can't do Wednesday and is vague about Thursday. The organizer has already confirmed Tuesday and Friday.
let draft: Draft;
beforeEach(() => {
  const text = "Maya: Tue-Fri 5-10pm. Sam: can't do Wednesday. might be able to do Thursday";
  draft = toDraft(checkReading(text, "2026-12-21", reading({ people: [
    person("Maya", { free: [TUE, WED, THU, FRI].map((d) => win(d, "17:00", "22:00", "Tue-Fri 5-10pm")) }),
    person("Sam", {
      busy: [win(WED, "open", "open", "can't do Wednesday")],
      unclear: [{ quote: "might be able to do Thursday", reason: "Not sure", dates: [THU] }],
    }),
  ] }))!);
  draft.people[1]!.confirmed = true;
});
const sam = () => draft.people[1]!;
const days = () => sam().times.map((t) => [t.date, t.start_min / 60, t.end_min / 60]);

it("changing the meeting length changes nobody's times", () => {
  draft.event.duration_min = 120;
  refreshAssumed(draft);
  expect(days()).toEqual([[TUE, 17, 22], [FRI, 17, 22]]);
  expect(sam().confirmed).toBe(true);
});

it("later hours never open up a day they can't make, and need confirming again", () => {
  draft.event.end_min = 1440;
  refreshAssumed(draft);
  expect(days()).toEqual([[TUE, 17, 24], [FRI, 17, 24]]);
  expect(sam().confirmed).toBe(false);
});

it("a new date needs confirming again", () => {
  draft.event.dates.push(MON);
  refreshAssumed(draft);
  expect(days()).toEqual([[TUE, 17, 22], [FRI, 17, 22], [MON, 17, 22]]);
  expect(sam().confirmed).toBe(false);
});
