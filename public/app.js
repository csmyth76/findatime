"use strict";

const $ = (id) => document.getElementById(id);
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtTime(min) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  const ap = h < 12 ? "AM" : "PM";
  const h12 = h % 12 || 12;
  return m ? `${h12}:${String(m).padStart(2, "0")} ${ap}` : `${h12} ${ap}`;
}
function parseDate(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function isoDate(dt) {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
function fmtDate(s) { const d = parseDate(s); return `${DOW[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()}`; }
function fmtDuration(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return [h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "content-type": "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Request failed"), { status: res.status });
  return data;
}

/* ---------------- Create page ---------------- */

function initCreate() {
  $("create").hidden = false;

  const picked = new Set();
  const cal = $("cal");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const first = new Date(today); first.setDate(first.getDate() - first.getDay());

  for (const d of DOW) {
    const el = document.createElement("div"); el.className = "dow"; el.textContent = d[0]; cal.append(el);
  }
  for (let i = 0; i < 42; i++) {
    const dt = new Date(first); dt.setDate(first.getDate() + i);
    if (dt.getDay() === 0) {
      // Label the first week, and any week where a new month starts.
      const sat = new Date(dt); sat.setDate(dt.getDate() + 6);
      const label = i === 0 ? dt : (sat.getMonth() !== dt.getMonth() || dt.getDate() === 1) ? sat : null;
      if (label) {
        const mEl = document.createElement("div"); mEl.className = "month";
        mEl.textContent = `${MON[label.getMonth()]} ${label.getFullYear()}`;
        cal.append(mEl);
      }
    }
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = dt.getDate();
    const iso = isoDate(dt);
    if (dt < today) b.disabled = true;
    b.addEventListener("click", () => {
      if (picked.has(iso)) picked.delete(iso); else picked.add(iso);
      b.classList.toggle("on", picked.has(iso));
    });
    cal.append(b);
  }

  const start = $("ev-start"), end = $("ev-end"), dur = $("ev-duration");
  for (let m = 0; m <= 1440; m += 60) {
    if (m < 1440) start.add(new Option(fmtTime(m), m));
    if (m > 0) end.add(new Option(m === 1440 ? "Midnight" : fmtTime(m), m));
  }
  start.value = 540; end.value = 1020;
  for (const m of [30, 60, 90, 120, 150, 180, 240]) dur.add(new Option(fmtDuration(m), m));
  dur.value = 60;

  $("create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("create-error").textContent = "";
    if (!picked.size) { $("create-error").textContent = "Pick at least one date."; return; }
    try {
      const { id } = await api("/api/events", {
        method: "POST",
        body: {
          name: $("ev-name").value,
          dates: [...picked],
          start_min: Number(start.value),
          end_min: Number(end.value),
          duration_min: Number(dur.value),
        },
      });
      location.href = `/e/${id}`;
    } catch (err) {
      $("create-error").textContent = err.message;
    }
  });
}

/* ---------------- Event page ---------------- */

const state = {
  ev: null,
  responses: [],   // [{name, avail}]
  me: null,        // my name
  mine: null,      // array of 0/1/2
  tool: 2,
  selected: null,  // selected group cell index
};

const perDay = () => (state.ev.end_min - state.ev.start_min) / state.ev.slot_min;
const total = () => state.ev.dates.length * perDay();
const slotStart = (s) => state.ev.start_min + s * state.ev.slot_min;

// Builds the cells of a grid. Columns are dates, rows are time slots.
// Cell index = date * perDay + slot, matching the stored availability string.
function buildGrid(el, onCell) {
  const ev = state.ev, n = perDay();
  el.innerHTML = "";
  el.style.gridTemplateColumns = `auto repeat(${ev.dates.length}, minmax(44px, 1fr))`;
  const corner = document.createElement("div"); corner.className = "corner"; el.append(corner);
  for (const d of ev.dates) {
    const h = document.createElement("div"); h.className = "hdr";
    const dt = parseDate(d);
    h.innerHTML = `${DOW[dt.getDay()]}<br>${MON[dt.getMonth()]} ${dt.getDate()}`;
    el.append(h);
  }
  const cells = new Array(total());
  for (let s = 0; s < n; s++) {
    const t = document.createElement("div"); t.className = "t";
    const min = slotStart(s);
    t.textContent = min % 60 === 0 ? fmtTime(min) : "";
    el.append(t);
    for (let d = 0; d < ev.dates.length; d++) {
      const c = document.createElement("div");
      c.className = "c" + (min % 60 === 0 ? " hour" : "");
      const idx = d * n + s;
      c.dataset.i = idx;
      cells[idx] = c;
      el.append(c);
    }
  }
  if (onCell) onCell(cells);
  return cells;
}

let myCells = [];
const mineAt = (i) => (state.mine ? state.mine[i] : 0);

function paintMine() {
  myCells.forEach((c, i) => { c.className = c.className.replace(/ v\d/, "") + (mineAt(i) ? ` v${mineAt(i)}` : ""); });
  shadeMine();
}

// Times I haven't marked show a grey shadow: darker where more other people are available.
function shadeMine() {
  if (!myCells.length) return;
  const others = state.responses.filter((r) => r.name !== state.me);
  const max = Math.max(1, others.length);
  myCells.forEach((c, i) => {
    if (mineAt(i)) { c.style.removeProperty("--shade"); return; }
    let n = 0;
    for (const p of others) if (p.avail[i] !== "0") n++;
    if (n) c.style.setProperty("--shade", (0.10 + 0.40 * (n / max)).toFixed(3));
    else c.style.removeProperty("--shade");
  });
}

/* Tap effects: hearts float up when a time is marked, brick pieces fall when it's cleared.
   Kept smooth by animating only transform/opacity, capping bursts per drag and
   pieces on screen, and removing each piece when its animation ends. */
const FX_MAX_LIVE = 30;
const FX_MAX_PER_STROKE = 4;
let fxLive = 0, fxThisStroke = 0;
let fxLayer = null;

function fx(cell, marked) {
  if (fxThisStroke >= FX_MAX_PER_STROKE) return;
  fxThisStroke++;
  if (!fxLayer) {
    fxLayer = document.createElement("div");
    fxLayer.className = "fx-layer";
    document.body.append(fxLayer);
  }
  const r = cell.getBoundingClientRect();
  if (!marked) { shatter(r); return; }
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const count = 3;
  for (let n = 0; n < count && fxLive < FX_MAX_LIVE; n++) {
    const p = document.createElement("span");
    p.className = marked ? "fx heart" : "fx brick";
    if (marked) p.textContent = "♥";
    p.style.left = `${cx}px`;
    p.style.top = `${cy}px`;
    fxLayer.append(p);
    fxLive++;
    const dx = (Math.random() - 0.5) * (marked ? 36 : 44);
    const spin = (Math.random() - 0.5) * (marked ? 30 : 220);
    const frames = marked
      ? [
          { transform: "translate(-50%,-50%) scale(.6)", opacity: 0 },
          { transform: `translate(calc(-50% + ${dx * 0.4}px), calc(-50% - 14px)) scale(1)`, opacity: 1, offset: 0.25 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% - 56px)) rotate(${spin}deg) scale(.9)`, opacity: 0 },
        ]
      : [
          { transform: "translate(-50%,-50%)", opacity: 1 },
          { transform: `translate(calc(-50% + ${dx * 0.5}px), calc(-50% + 6px)) rotate(${spin * 0.3}deg)`, opacity: 1, offset: 0.2 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + 60px)) rotate(${spin}deg)`, opacity: 0 },
        ];
    const anim = p.animate(frames, {
      duration: marked ? 900 + Math.random() * 300 : 650 + Math.random() * 200,
      easing: marked ? "cubic-bezier(.2,.7,.3,1)" : "cubic-bezier(.5,0,.9,.6)",
      delay: n * 40,
      fill: "backwards",
    });
    anim.onfinish = anim.oncancel = () => { p.remove(); fxLive--; };
  }
}

// Clearing a time: the box itself cracks into triangle shards that fly apart and fall.
function shatter(r) {
  const SHARDS = 8;
  if (fxLive + SHARDS > FX_MAX_LIVE) return;
  const o = document.createElement("div");
  o.className = "fx-box";
  Object.assign(o.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  fxLayer.append(o);
  fxLive += SHARDS;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const cx = rnd(35, 65), cy = rnd(35, 65);
  const pts = [[0, 0], [33, 0], [66, 0], [100, 0], [100, 100], [66, 100], [33, 100], [0, 100]];
  const anims = pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const p = document.createElement("div");
    p.className = "fx-shard";
    p.style.clipPath = `polygon(${a[0]}% ${a[1]}%, ${b[0]}% ${b[1]}%, ${cx}% ${cy}%)`;
    p.style.transformOrigin = `${(a[0] + b[0] + cx) / 3}% ${(a[1] + b[1] + cy) / 3}%`;
    o.append(p);
    const mx = ((a[0] + b[0]) / 2 - cx) / 100, my = ((a[1] + b[1]) / 2 - cy) / 100;
    const dx = mx * r.width * rnd(0.6, 1.2), spin = rnd(-160, 160);
    return p.animate([
      { transform: "translate(0,0) rotate(0deg)", opacity: 1 },
      { transform: `translate(${dx * 0.4}px, ${my * r.height * 0.6}px) rotate(${spin * 0.2}deg)`, opacity: 1, offset: 0.15 },
      { transform: `translate(${dx}px, ${r.height * rnd(2, 3)}px) rotate(${spin}deg)`, opacity: 0 },
    ], { duration: rnd(600, 800), easing: "cubic-bezier(.4,0,.9,.6)" });
  });
  Promise.all(anims.map((a) => a.finished)).catch(() => {}).finally(() => { o.remove(); fxLive -= SHARDS; });
}

function setupMyGrid() {
  myCells = buildGrid($("my-grid"));
  paintMine();
  const grid = $("my-grid");
  let painting = false, changed = false, value = state.tool;

  const paintAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el || !el.classList.contains("c") || !grid.contains(el)) return;
    const i = Number(el.dataset.i);
    if (state.mine[i] !== value) {
      state.mine[i] = value;
      el.className = el.className.replace(/ v\d/, "") + (value ? ` v${value}` : "");
      changed = true;
      shadeMine();
      fx(el, value !== 0);
    }
  };
  // Hover (mouse) or tap shows who's available at that time.
  grid.addEventListener("pointerover", (e) => {
    if (!painting && e.target.classList.contains("c")) showCell(Number(e.target.dataset.i));
  });
  grid.addEventListener("pointerdown", (e) => {
    if (!e.target.classList.contains("c")) return;
    showCell(Number(e.target.dataset.i));
    if (!state.me) return; // not signed in with a name yet: view only
    e.preventDefault();
    painting = true; changed = false; fxThisStroke = 0;
    // Tapping a box that's already in the selected state swaps it back to not available.
    // A drag keeps doing whatever its first box did.
    const first = state.mine[Number(e.target.dataset.i)];
    value = first === state.tool && state.tool !== 0 ? 0 : state.tool;
    paintAt(e.clientX, e.clientY);
  });
  grid.addEventListener("pointermove", (e) => { if (painting) paintAt(e.clientX, e.clientY); });
  const stop = () => {
    if (!painting) return;
    painting = false;
    if (changed) save();
  };
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

let saveTimer = null, saving = Promise.resolve();
function save() {
  $("save-status").textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const avail = state.mine.join("");
    saving = saving.then(() => api(`/api/events/${state.ev.id}/responses`, {
      method: "PUT", body: { name: state.me, avail },
    })).then(() => {
      $("save-status").textContent = "Saved.";
      const r = state.responses.find((r) => r.name === state.me);
      if (r) r.avail = avail; else state.responses.push({ name: state.me, avail });
      renderGroup();
    }).catch((err) => { $("save-status").textContent = `Not saved: ${err.message}`; });
  }, 300);
}

function renderGroup() {
  renderBest();
  shadeMine();
  if (state.selected != null) showCell(state.selected);
}

function showCell(i) {
  if (state.selected != null && myCells[state.selected]) myCells[state.selected].classList.remove("sel");
  state.selected = i;
  myCells[i].classList.add("sel");
  const n = perDay();
  const d = Math.floor(i / n), s = i % n;
  const yes = state.responses
    .filter((p) => (p.name === state.me ? mineAt(i) : Number(p.avail[i])) !== 0)
    .map((p) => p.name);
  if (state.me && mineAt(i) && !yes.includes(state.me)) yes.push(state.me);
  const info = $("cell-info");
  info.textContent = "";
  const head = document.createElement("strong");
  head.textContent = `${fmtDate(state.ev.dates[d])}, ${fmtTime(slotStart(s))}: `;
  info.append(head, document.createTextNode(`Available: ${yes.join(", ") || "nobody yet"}`));
}

// Ranks start times where the whole meeting fits within one day.
// A person counts for a block only if every slot in it is available or if-needed.
function renderBest() {
  const list = $("best");
  list.textContent = "";
  const people = state.responses;
  if (!people.length) {
    const li = document.createElement("li"); li.className = "who"; li.textContent = "No one has added times yet.";
    list.append(li); return;
  }
  const n = perDay(), k = state.ev.duration_min / state.ev.slot_min;
  const blocks = [];
  for (let d = 0; d < state.ev.dates.length; d++) {
    for (let s = 0; s + k <= n; s++) {
      const can = [], ifNeeded = [], missing = [];
      for (const p of people) {
        let worst = 2;
        for (let j = 0; j < k; j++) worst = Math.min(worst, Number(p.avail[d * n + s + j]));
        if (worst === 0) missing.push(p.name);
        else { can.push(p.name); if (worst === 1) ifNeeded.push(p.name); }
      }
      if (can.length) blocks.push({ d, s, can, ifNeeded, missing });
    }
  }
  blocks.sort((a, b) =>
    b.can.length - a.can.length ||
    a.ifNeeded.length - b.ifNeeded.length ||
    a.d - b.d || a.s - b.s);

  if (!blocks.length) {
    const li = document.createElement("li"); li.className = "who";
    li.textContent = `No ${fmtDuration(state.ev.duration_min)} block works for anyone yet.`;
    list.append(li); return;
  }
  for (const b of blocks.slice(0, 5)) {
    const li = document.createElement("li");
    const when = document.createElement("div"); when.className = "when";
    when.textContent = `${fmtDate(state.ev.dates[b.d])}, ${fmtTime(slotStart(b.s))} – ${fmtTime(slotStart(b.s) + state.ev.duration_min)}`;
    const who = document.createElement("div"); who.className = "who";
    who.textContent = [
      `${b.can.length} of ${people.length} can make it`,
      b.ifNeeded.length ? `if needed: ${b.ifNeeded.join(", ")}` : "",
      b.missing.length ? `missing: ${b.missing.join(", ")}` : "nobody missing",
    ].filter(Boolean).join(" · ");
    li.append(when, who);
    list.append(li);
  }
}

async function refresh() {
  const data = await api(`/api/events/${state.ev.id}`);
  // Keep my unsaved edits; take everyone else's latest.
  state.responses = data.responses.map((r) =>
    r.name === state.me && state.mine ? { name: r.name, avail: state.mine.join("") } : r);
  renderGroup();
}

async function initEvent(id) {
  let data;
  try { data = await api(`/api/events/${id}`); }
  catch { $("not-found").hidden = false; return; }

  state.ev = data.event;
  state.responses = data.responses;
  $("event").hidden = false;
  document.title = `${state.ev.name} · Find a time`;
  $("title").textContent = state.ev.name;
  $("meta").textContent =
    `${fmtDuration(state.ev.duration_min)} meeting · ${fmtTime(state.ev.start_min)}–${fmtTime(state.ev.end_min)} · ${state.ev.dates.length} date${state.ev.dates.length > 1 ? "s" : ""}`;
  $("share-url").value = location.href;
  $("copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.href); $("copy").textContent = "Copied"; }
    catch { $("share-url").select(); }
  });

  setupMyGrid();
  renderGroup();

  document.querySelectorAll(".tool").forEach((b) => b.addEventListener("click", () => {
    state.tool = Number(b.dataset.tool);
    document.querySelectorAll(".tool").forEach((x) => {
      x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b);
    });
  }));

  $("name-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("who").value.trim();
    if (!name) return;
    state.me = name;
    const existing = state.responses.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (existing) state.me = existing.name;
    state.mine = existing ? [...existing.avail].map(Number) : new Array(total()).fill(0);
    $("name-form").hidden = true;
    $("mine").hidden = false;
    $("save-status").textContent = existing ? `Editing ${state.me}'s times.` : "";
    paintMine();
  });

  setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 15000);
}

const m = location.pathname.match(/^\/e\/([a-z0-9]+)/);
if (m) initEvent(m[1]); else initCreate();
