// API for Better when2meet. Static files in /public are served by Cloudflare;
// requests that don't match a file come here.

const SLOT_MIN = 30;
const MAX_DATES = 31;
const MAX_NAME = 60;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const bad = (msg) => json({ error: msg }, 400);

function newId() {
  const chars = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function slotCount(ev) {
  return ev.dates.length * ((ev.end_min - ev.start_min) / ev.slot_min);
}

function rowToEvent(row) {
  return {
    id: row.id,
    name: row.name,
    dates: JSON.parse(row.dates),
    start_min: row.start_min,
    end_min: row.end_min,
    slot_min: row.slot_min,
    duration_min: row.duration_min,
  };
}

async function createEvent(request, env) {
  let body;
  try { body = await request.json(); } catch { return bad("Invalid JSON"); }

  const name = String(body.name || "").trim().slice(0, 100);
  const dates = Array.isArray(body.dates) ? [...new Set(body.dates)].sort() : [];
  const start = Number(body.start_min);
  const end = Number(body.end_min);
  const duration = Number(body.duration_min);

  if (!name) return bad("Event name is required");
  if (dates.length < 1 || dates.length > MAX_DATES) return bad(`Pick 1 to ${MAX_DATES} dates`);
  if (!dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) return bad("Bad date");
  if (!(start >= 0 && end <= 1440 && start < end) || start % SLOT_MIN || end % SLOT_MIN)
    return bad("Bad time range");
  if (!(duration >= SLOT_MIN && duration % SLOT_MIN === 0 && duration <= end - start))
    return bad("Meeting length must fit inside the time range");

  const id = newId();
  await env.DB.prepare(
    "INSERT INTO events (id, name, dates, start_min, end_min, slot_min, duration_min, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, name, JSON.stringify(dates), start, end, SLOT_MIN, duration, Date.now()).run();

  return json({ id });
}

async function getEvent(id, env) {
  const row = await env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(id).first();
  if (!row) return json({ error: "Event not found" }, 404);
  const { results } = await env.DB.prepare(
    "SELECT name, avail FROM responses WHERE event_id = ? ORDER BY updated_at"
  ).bind(id).all();
  return json({ event: rowToEvent(row), responses: results });
}

async function saveResponse(id, request, env) {
  const row = await env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(id).first();
  if (!row) return json({ error: "Event not found" }, 404);
  const ev = rowToEvent(row);

  let body;
  try { body = await request.json(); } catch { return bad("Invalid JSON"); }
  const name = String(body.name || "").trim().slice(0, MAX_NAME);
  const avail = String(body.avail || "");
  if (!name) return bad("Name is required");
  if (avail.length !== slotCount(ev) || !/^[012]*$/.test(avail)) return bad("Bad availability");

  await env.DB.prepare(
    `INSERT INTO responses (event_id, name, avail, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(event_id, name) DO UPDATE SET avail = excluded.avail, updated_at = excluded.updated_at`
  ).bind(id, name, avail, Date.now()).run();

  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);

    if (parts[0] === "api" && parts[1] === "events") {
      if (parts.length === 2 && request.method === "POST") return createEvent(request, env);
      if (parts.length === 3 && request.method === "GET") return getEvent(parts[2], env);
      if (parts.length === 4 && parts[3] === "responses" && request.method === "PUT")
        return saveResponse(parts[2], request, env);
      return json({ error: "Not found" }, 404);
    }

    // Event pages live at /e/<id>; serve the single page for them.
    if (parts[0] === "e") {
      return env.ASSETS.fetch(new Request(new URL("/", url), request));
    }

    return env.ASSETS.fetch(request);
  },
};
