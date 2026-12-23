import { describe, expect, it } from "vitest";
import { checkReading, quoteFinder } from "../../src/check.ts";
import { eventProblem } from "../../src/time.ts";
import { person, reading, win } from "./helpers.ts";

// Monday
const TODAY = "2026-12-21";
const TUE = "2026-12-22", WED = "2026-12-23", THU = "2026-12-24";
const slim = (ws: { date: string; start_min: number; end_min: number }[]) => ws.map((w) => [w.date, w.start_min / 60, w.end_min / 60]);

describe("quotes", () => {
  const find = quoteFinder("Sam: I\u2019m  free\nTue \u201cafter 5\u201d\u202fPM ");
  it("ignores whitespace and curly quotes, and returns the pasted version", () => {
    expect(find(`I'm free Tue "after 5" PM`)).toBe("I\u2019m  free\nTue \u201cafter 5\u201d\u202fPM");
  });
  it("rejects changed case, other words, and empty quotes", () => {
    for (const q of ["i'm free", "free Wed", "", "  ", ":"]) expect(find(q)).toBeNull();
  });
});

describe("checkReading", () => {
  it("drops a time whose quote isn't in the paste", () => {
    const r = checkReading("Sam: Tue after 5", TODAY, reading({
      people: [person("Sam", { free: [win(TUE, "17:00", "open", "Tue after 5"), win(WED, "17:00", "open", "Wed too")] })],
    }))!;
    expect(slim(r.people[0]!.free)).toEqual([[TUE, 17, 21]]);
    expect(r.event.dates).toEqual([TUE]);
    expect(r.people[0]!.unclear).toEqual([{ quote: "", reason: expect.stringContaining("couldn't match") }]);
  });

  it("marks past dates, dates that don't exist and bad times unclear", () => {
    const text = "Sam: a1 b2 c3 d4 e5";
    const r = checkReading(text, TODAY, reading({
      people: [person("Sam", { free: [
        win("2026-12-20", "open", "open", "a1"), win("2027-02-29", "open", "open", "b2"), win(TUE, "25:00", "open", "c3"),
        win(TUE, "18:00", "17:00", "d4"), win(TUE, "17:00", "18:00", "e5"),
      ] })],
    }))!;
    expect(r.people[0]!.unclear.map((u) => u.quote)).toEqual(["a1", "b2", "c3", "d4"]);
    expect(r.people[0]!.free).toHaveLength(1);
  });

  it("shrinks free times and widens busy ones to half hours", () => {
    const r = checkReading("Sam: 5:10 to 8:50 but call 6:10-6:20. Ana: 5:05-5:25", TODAY, reading({
      people: [
        person("Sam", { free: [win(TUE, "17:10", "20:50", "5:10 to 8:50")], busy: [win(TUE, "18:10", "18:20", "call 6:10-6:20")] }),
        person("Ana", { free: [win(TUE, "17:05", "17:25", "5:05-5:25")] }),
      ],
    }))!;
    expect(slim(r.people[0]!.free)).toEqual([[TUE, 17.5, 18], [TUE, 18.5, 20.5]]);
    expect(slim(r.people[0]!.busy)).toEqual([[TUE, 18, 18.5]]);
    expect(r.people[1]!.free).toEqual([]);
    expect(r.people[1]!.unclear[0]!.reason).toMatch(/30 minutes/);
  });

  it("assumes the rest is free only for someone who gave only busy times", () => {
    const r = checkReading("Sam: Tue after 5 or Wed after 5. Ana: can't Tue. Lee: hi", TODAY, reading({
      people: [
        person("Sam", { free: [win(TUE, "17:00", "open", "Tue after 5"), win(WED, "17:00", "open", "Wed after 5")] }),
        person("Ana", { busy: [win(TUE, "open", "open", "can't Tue")] }),
        person("Lee"),
      ],
    }))!;
    const [sam, ana, lee] = r.people;
    expect(sam!.assumed_free).toBe(false);
    expect(ana!.assumed_free).toBe(true);
    expect(slim(ana!.free)).toEqual([[WED, 17, 21]]);
    expect(slim(ana!.busy)).toEqual([[TUE, 0, 24]]);
    expect(lee).toEqual({ name: "Lee", free: [], busy: [], assumed_free: false, unclear: [] });
  });

  it("never assumes someone is free on a date they were vague about", () => {
    const r = checkReading("Ana: can't Tue, maybe Thu", TODAY, reading({
      candidate_dates: [TUE, WED, THU],
      people: [person("Ana", { busy: [win(TUE, "open", "open", "can't Tue")], unclear: [{ quote: "maybe Thu", reason: "Not sure", dates: [THU] }] })],
    }))!;
    expect(r.people[0]!.free.map((w) => w.date)).toEqual([WED]);
  });

  it("doesn't show someone as free when a busy time fails its check", () => {
    const text = "Ana: out x1 and x2. Sam: Tue or Wed works";
    const r = checkReading(text, TODAY, reading({
      people: [
        person("Ana", { busy: [win(TUE, "open", "open", "out x1"), win("nope", "open", "open", "x2")] }),
        person("Sam", {
          free: [win(TUE, "open", "open", "Tue or Wed works"), win(WED, "open", "open", "Tue or Wed works")],
          busy: [win(TUE, "open", "open", "made up")],
        }),
      ],
    }))!;
    expect(r.people[0]).toMatchObject({ free: [], assumed_free: false });
    expect(r.people[1]!.free.map((w) => w.date)).toEqual([WED]);
    expect(r.people[1]!.unclear).toHaveLength(2);
  });

  it("offers the rest of the week when all anyone said is when they can't", () => {
    const r = checkReading("can't do Thursday", TODAY, reading({ people: [person("Me", { busy: [win(THU, "open", "open", "can't do Thursday")] })] }))!;
    expect(r.event.dates).toEqual(["2026-12-21", TUE, WED, THU, "2026-12-25", "2026-12-26", "2026-12-27"]);
    expect(r.people[0]!.free).toHaveLength(6);
  });

  it("covers the hours people said, including early and late ones", () => {
    const range = (...free: ReturnType<typeof win>[]) => {
      const e = checkReading("q", TODAY, reading({ people: [person("Sam", { free })] }))!.event;
      return [e.start_min / 60, e.end_min / 60];
    };
    expect(range(win(TUE, "18:00", "20:00", "q"))).toEqual([18, 20]);
    expect(range(win(TUE, "open", "open", "q"))).toEqual([9, 21]);
    expect(range(win(TUE, "open", "08:00", "q"))).toEqual([6, 8]);
    expect(range(win(TUE, "22:00", "open", "q"))).toEqual([22, 24]);
    expect(range(win(TUE, "18:00", "meeting", "q"))).toEqual([18, 19]);
    expect(range(win(TUE, "23:30", "24:00", "q"))).toEqual([23, 24]);
  });

  it("uses a stated length only when its quote checks out", () => {
    const of = (duration_min: number, duration_quote: string | null) => {
      const r = checkReading("Sam: Tue, 45 min", TODAY, reading({ duration_min, duration_quote, people: [person("Sam", { free: [win(TUE, "open", "open", "Tue")] })] }))!;
      return [r.event.duration_min, r.duration_stated];
    };
    expect(of(45, "45 min")).toEqual([60, true]);
    expect(of(120, "2 hours")).toEqual([60, false]);
    expect(of(90, null)).toEqual([60, false]);
  });

  it("keeps at most 31 dates and says so", () => {
    const free = Array.from({ length: 40 }, (_, i) => win(new Date(Date.UTC(2026, 11, 22 + i)).toISOString().slice(0, 10), "17:00", "18:00", "any day"));
    const r = checkReading("any day", TODAY, reading({ people: [person("Sam", { free })] }))!;
    expect(r.event.dates).toHaveLength(31);
    expect(eventProblem(r.event)).toBeNull();
    expect(r.people[0]!.free).toHaveLength(31);
    expect(r.people[0]!.unclear).toHaveLength(1);
  });

  it("joins the same person listed twice", () => {
    const r = checkReading("Tue Wed", TODAY, reading({ people: [
      person("Sam", { free: [win(TUE, "open", "open", "Tue")] }), person(" sam ", { free: [win(WED, "open", "open", "Wed")] }),
    ] }))!;
    expect(r.people).toHaveLength(1);
    expect(r.people[0]!.free).toHaveLength(2);
  });

  it("finds nothing when nobody gave times or no date is known", () => {
    expect(checkReading("hi", TODAY, reading())).toBeNull();
    expect(checkReading("hi", TODAY, reading({ candidate_dates: [TUE], people: [person("Sam")] }))).toBeNull();
    expect(checkReading("sometime", TODAY, reading({ people: [person("Sam", { unclear: [{ quote: "sometime", reason: "", dates: [] }] })] }))).toBeNull();
  });
});
