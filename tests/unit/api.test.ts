import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashVisitor, networkOf } from "../../src/limits.ts";
import { ModelError } from "../../src/model.ts";
import { app, FakeModel, person, reading, startDb, win } from "./helpers.ts";

let db: D1Database;
let stop: () => Promise<void>;
beforeAll(async () => { ({ db, stop } = await startDb()); }, 60_000);
afterAll(() => stop());
beforeEach(async () => { await db.prepare("DELETE FROM usage").run(); });

const EVENT = { name: " Lunch ", dates: ["2027-01-06", "2027-01-05", "2027-01-05"], start_min: 600, end_min: 720, duration_min: 60 };
const read = async (r: Promise<Response>) => { const x = await r; return { status: x.status, body: await x.json() as any }; };

describe("existing endpoints", () => {
  it("creates, reads and answers an event", async () => {
    const call = app(db);
    const made = await read(call("POST", "/api/events", EVENT));
    expect(made.status).toBe(200);
    expect(made.body.id).toMatch(/^[a-z2-9]{10}$/);
    const path = `/api/events/${made.body.id}`;
    expect(await read(call("PUT", `${path}/responses`, { name: "Ana", avail: "22220000" }))).toEqual({ status: 200, body: { ok: true } });
    await call("PUT", `${path}/responses`, { name: "Ana", avail: "00012222" });
    expect((await read(call("GET", path))).body).toEqual({
      event: { id: made.body.id, name: "Lunch", dates: ["2027-01-05", "2027-01-06"], start_min: 600, end_min: 720, slot_min: 30, duration_min: 60, theme: "classic" },
      responses: [{ name: "Ana", avail: "00012222", checked: true }],
    });
  });

  it("keeps times from a pasted chat marked unchecked until the person saves them", async () => {
    const call = app(db);
    const { id } = (await read(call("POST", "/api/events", EVENT))).body;
    const path = `/api/events/${id}`;
    await call("PUT", `${path}/responses`, { name: "Bo", avail: "22220000", checked: false });
    expect((await read(call("GET", path))).body.responses).toEqual([{ name: "Bo", avail: "22220000", checked: false }]);
    await call("PUT", `${path}/responses`, { name: "Bo", avail: "22220000" });
    expect((await read(call("GET", path))).body.responses).toEqual([{ name: "Bo", avail: "22220000", checked: true }]);
  });

  it("keeps the theme the organizer picked, and treats unknown themes as Classic", async () => {
    const call = app(db);
    const dnd = (await read(call("POST", "/api/events", { ...EVENT, theme: "dnd" }))).body.id;
    expect((await read(call("GET", `/api/events/${dnd}`))).body.event.theme).toBe("dnd");
    const odd = (await read(call("POST", "/api/events", { ...EVENT, theme: "<script>" }))).body.id;
    expect((await read(call("GET", `/api/events/${odd}`))).body.event.theme).toBe("classic");
  });

  it("never saves a phone number as a name", async () => {
    const call = app(db);
    const { id } = (await read(call("POST", "/api/events", EVENT))).body;
    await call("PUT", `/api/events/${id}/responses`, { name: "+1 (555) 201-4417", avail: "22220000", checked: false });
    const body = (await read(call("GET", `/api/events/${id}`))).body;
    expect(body.responses).toEqual([{ name: "Someone (…4417)", avail: "22220000", checked: false }]);
    expect(JSON.stringify(body)).not.toContain("555");
  });

  it("keeps the old errors", async () => {
    const call = app(db);
    const msg = async (body: unknown) => (await read(call("POST", "/api/events", body))).body.error;
    expect(await msg("{")).toBe("Invalid JSON");
    expect(await msg({ ...EVENT, name: " " })).toBe("Event name is required");
    expect(await msg({ ...EVENT, dates: [] })).toBe("Pick 1 to 31 dates");
    expect(await msg({ ...EVENT, dates: ["soon"] })).toBe("Bad date");
    expect(await msg({ ...EVENT, start_min: 615 })).toBe("Bad time range");
    expect(await msg({ ...EVENT, duration_min: 180 })).toBe("Meeting length must fit inside the time range");
    const { id } = (await read(call("POST", "/api/events", EVENT))).body;
    expect(await read(call("PUT", `/api/events/${id}/responses`, { name: "Ana", avail: "2" }))).toMatchObject({ status: 400, body: { error: "Bad availability" } });
    expect(await read(call("PUT", `/api/events/${id}/responses`, { name: "", avail: "00000000" }))).toMatchObject({ status: 400, body: { error: "Name is required" } });
    expect(await read(call("GET", "/api/events/nope"))).toMatchObject({ status: 404, body: { error: "Event not found" } });
    expect((await call("DELETE", `/api/events/${id}`)).status).toBe(404);
  });

  it("serves the page for event links and other paths as files", async () => {
    expect(await (await app(db)("GET", "/e/abc")).text()).toBe("asset /");
    expect(await (await app(db)("GET", "/x")).text()).toBe("asset /x");
  });
});

describe("POST /api/parse", () => {
  const text = "Sam: Tue after 5";
  const good = reading({ people: [person("Sam", { free: [win("2026-12-22", "17:00", "open", "Tue after 5")] })] });
  const body = { text, today: "2026-12-21" };
  const ip = (n: string) => ({ "cf-connecting-ip": n });

  it("returns a checked result that POST /api/events accepts", async () => {
    const call = app(db, new FakeModel(good));
    const r = await read(call("POST", "/api/parse", body));
    expect(r).toMatchObject({ status: 200, body: { duration_stated: false, people: [{ name: "Sam", free: [{ start_min: 1020, end_min: 1260, quote: "Tue after 5" }] }] } });
    expect((await call("POST", "/api/events", r.body.event)).status).toBe(200);
  });

  it("refuses bad input before counting or calling the model", async () => {
    const model = new FakeModel(good);
    const call = app(db, model);
    const code = async (b: unknown) => (await read(call("POST", "/api/parse", b))).body.code;
    expect(await code("{")).toBe("bad_request");
    expect(await code("null")).toBe("bad_request");
    expect(await code({ text: 5, today: body.today })).toBe("bad_request");
    expect(await code({ text, today: "2026-02-30" })).toBe("bad_request");
    expect(await code({ text: " \n", today: body.today })).toBe("empty");
    expect(await code({ text: "a".repeat(10_001), today: body.today })).toBe("too_long");
    expect(await code({ text: "a".repeat(100_000), today: body.today })).toBe("too_long");
    expect(model.calls).toHaveLength(0);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM usage").first("n")).toBe(0);
  });

  it("stops a visitor after 5, even when they arrive together, and not the next visitor", async () => {
    const model = new FakeModel(good);
    const call = app(db, model);
    const all = await Promise.all(Array.from({ length: 12 }, () => read(call("POST", "/api/parse", body, ip("203.0.113.9")))));
    expect(all.filter((r) => r.status === 200)).toHaveLength(5);
    expect(all.filter((r) => r.status === 429 && r.body.code === "limit_visitor")).toHaveLength(7);
    expect(model.calls).toHaveLength(5);
    expect((await call("POST", "/api/parse", body, ip("203.0.113.10"))).status).toBe(200);
    const { results } = await db.prepare("SELECT visitor, count FROM usage ORDER BY count").all();
    expect(results.map((r) => r.count)).toEqual([1, 5, 6]);
    expect(JSON.stringify(results)).not.toContain("203.0.113");
  });

  it("stops everyone after 100 and counts nothing more", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await db.prepare("INSERT INTO usage VALUES (?, '*', 99)").bind(day).run();
    const call = app(db, new FakeModel(good));
    expect((await call("POST", "/api/parse", body, ip("198.51.100.1"))).status).toBe(200);
    expect(await read(call("POST", "/api/parse", body, ip("198.51.100.2")))).toMatchObject({ status: 429, body: { code: "limit_total" } });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM usage").first("n")).toBe(2);
  });

  it("refuses the paste when the limit can't be checked", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const model = new FakeModel(good);
    const broken = { prepare() { throw new Error("no such table: usage"); } } as unknown as D1Database;
    for (const call of [app(broken, model), app(db, model, {})])
      expect(await read(call("POST", "/api/parse", body))).toMatchObject({ status: 503, body: { code: "unavailable" } });
    expect(model.calls).toHaveLength(0);
    log.mockRestore();
  });

  it("maps every failure to its code and never logs the paste", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = async (m: FakeModel | null) => { const r = await read(app(db, m)("POST", "/api/parse", body)); return [r.status, r.body.code]; };
    expect(await code(null)).toEqual([503, "unavailable"]);
    expect(await code(new FakeModel(new ModelError("refused")))).toEqual([503, "unavailable"]);
    expect(await code(new FakeModel(new Error(text)))).toEqual([503, "unavailable"]);
    expect(await code(new FakeModel(new ModelError("truncated")))).toEqual([422, "too_long"]);
    expect(await code(new FakeModel(reading()))).toEqual([422, "nothing_found"]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("Tue");
    log.mockRestore();
  });
});

describe("visitor hash", () => {
  it("is salted and groups an IPv6 /64", async () => {
    expect(await hashVisitor("1.2.3.4", "a")).not.toBe(await hashVisitor("1.2.3.4", "b"));
    expect(networkOf("2001:db8:0:1::5")).toBe(networkOf("2001:0db8:0000:0001:aaaa:bbbb:cccc:dddd"));
    expect(networkOf("2001:db8:0:1::5")).not.toBe(networkOf("2001:db8:0:2::5"));
    expect(networkOf("::1")).toBe("0:0:0:0");
  });
});
