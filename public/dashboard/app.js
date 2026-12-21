// Dashboard shell: loads blocks from blocks/registry.js, lays them out, handles edit mode + menu.
import BLOCKS from "./blocks/registry.js";
import { startKpis } from "./kpis.js";

const $ = (id) => document.getElementById(id);
let prefs = { layout: {}, hidden: [] };
let me = null;
const cleanups = new Map();

// ---------- API ----------
async function call(path, opts = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: opts.body ? { "content-type": "application/json" } : {},
    ...opts,
  });
  if (res.status === 401) { location.replace("/"); throw new Error("Signed out"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

const savePrefs = () =>
  call("/api/prefs", { method: "PUT", body: JSON.stringify({ prefs }) }).catch((e) => flash(e.message));

function flash(text) {
  const f = $("flash");
  f.textContent = text; f.hidden = !text;
}

// Context object every block receives.
function makeCtx(block) {
  const timers = [];
  return {
    user: me,
    /** Load this block's saved data (or `fallback` if none yet). */
    async load(fallback = null) {
      const r = await call(`/api/blocks/${block.id}`);
      return r.data ?? fallback;
    },
    /** Save any JSON-able data for this block (max 100 KB). */
    save(data) {
      return call(`/api/blocks/${block.id}`, { method: "PUT", body: JSON.stringify({ data }) });
    },
    /** Call one of your own /api/ endpoints (signed-in). Pass a body object to send JSON. */
    api(path, { method, body } = {}) {
      return call(path, {
        method: method || (body ? "POST" : "GET"),
        body: body ? JSON.stringify(body) : undefined,
      });
    },
    /** Run fn now and every `ms` milliseconds; stopped automatically. */
    every(ms, fn) { fn(); timers.push(setInterval(fn, ms)); },
    _stop() { timers.forEach(clearInterval); },
  };
}

// ---------- Layout ----------
// Blocks sit on a 12-column grid. In Edit layout you drag a block by its title bar
// and resize it from a bottom corner; positions are saved to your account.
// Phones show one column in the same top-to-bottom order.
const GS = window.GridStack && (window.GridStack.GridStack || window.GridStack);
const CELL = 44;

// Starting positions (x, y, width, height in grid units) until you move things.
// The tidy layout: trading across the top, money trends full width, then two even columns so there are
// no holes (every block below is half width; each column stacks up with no gaps).
const DEFAULTS = {
  trading:      { x: 0, y: 0,  w: 6,  h: 8 },
  "bot-status": { x: 6, y: 0,  w: 6,  h: 8 },
  insights:     { x: 0, y: 8,  w: 12, h: 10 },
  // left column
  calendar:     { x: 0, y: 18, w: 6,  h: 12 },
  unifi:        { x: 0, y: 30, w: 6,  h: 12 },
  scanner:      { x: 0, y: 42, w: 6,  h: 6 },
  notes:        { x: 0, y: 48, w: 6,  h: 6 },
  // right column
  budget:       { x: 6, y: 18, w: 6,  h: 8 },
  lean:         { x: 6, y: 26, w: 6,  h: 9 },
  holiday:      { x: 6, y: 35, w: 6,  h: 5 },
  jobs:         { x: 6, y: 40, w: 6,  h: 4 },
  football:     { x: 6, y: 44, w: 6,  h: 5 },
  links:        { x: 6, y: 49, w: 6,  h: 5 },
  welcome:      { x: 0, y: 54, w: 6,  h: 4 },
};
const TIDY_VERSION = 2;
const SIZE_DEFAULT = { s: { w: 3, h: 6 }, m: { w: 6, h: 6 }, l: { w: 12, h: 6 } };

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
}

const isEditing = () => document.body.classList.contains("editing");

let gs = null;
function grid() {
  if (gs) return gs;
  gs = GS.init({
    column: 12,
    cellHeight: CELL,
    margin: 8,
    float: false,            // blocks slide up to fill gaps, like phone widgets
    animate: true,
    staticGrid: true,        // locked until you tap Edit layout
    handle: ".block-head",
    alwaysShowResizeHandle: true,
    resizable: { handles: "se,sw" },
    columnOpts: { breakpoints: [{ w: 720, c: 1 }], layout: "list" },
  }, $("grid"));
  gs.on("change", () => { setOrder(); queueSaveLayout(); });
  return gs;
}

// Phone view stacks blocks top-to-bottom using the full-width layout's reading order.
function setOrder() {
  if (!gs || gs.getColumn() !== 12) return;
  for (const n of gs.engine.nodes) n.el.style.order = n.y * 12 + n.x;
}

let saveTimer = null;
function queueSaveLayout() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!gs || gs.getColumn() !== 12) return; // only the full-width layout is saved
    const layout = { ...prefs.layout };
    for (const n of gs.save(false)) if (n.id) layout[n.id] = { x: n.x, y: n.y, w: n.w, h: n.h };
    prefs.layout = layout;
    savePrefs();
  }, 400);
}

function placeFor(block) {
  const saved = prefs.layout[block.id];
  if (saved) return saved;
  if (DEFAULTS[block.id]) return DEFAULTS[block.id];
  return { ...SIZE_DEFAULT[block.size || "s"], autoPosition: true }; // new blocks drop into the first free space
}

async function renderAll() {
  for (const [, c] of cleanups) c();
  cleanups.clear();
  const g = grid();
  g.batchUpdate();
  g.removeAll(true);

  const editing = isEditing();
  for (const block of BLOCKS) {
    const hidden = prefs.hidden.includes(block.id);
    if (hidden && !editing) continue;

    const body = el("div", { class: "block-body" });
    const tools = el("div", { class: "block-tools" },
      el("button", { title: hidden ? "Show on dashboard" : "Hide from dashboard", onclick: () => toggleHidden(block.id) }, hidden ? "Show" : "Hide"),
    );
    const card = el("section", { class: `block${hidden ? " is-hidden" : ""}`, "data-block": block.id },
      el("div", { class: "block-head" }, el("span", { class: "title" }, block.title), tools),
      body,
    );
    const pos = placeFor(block);
    const item = el("div", { class: "grid-stack-item" }, el("div", { class: "grid-stack-item-content" }, card));
    g.addWidget(item, { id: block.id, x: pos.x, y: pos.y, w: pos.w, h: pos.h, autoPosition: !!pos.autoPosition, minW: 2, minH: 3 });

    // Render blocks in parallel so one slow block doesn't hold up the rest.
    const ctx = makeCtx(block);
    cleanups.set(block.id, () => ctx._stop());
    Promise.resolve()
      .then(() => block.render(body, ctx))
      .then((cleanup) => {
        if (typeof cleanup === "function") cleanups.set(block.id, () => { ctx._stop(); cleanup(); });
      })
      .catch((e) => {
        body.innerHTML = "";
        body.append(el("div", { class: "block-error" }, `This block failed to load: ${e.message}`));
      });
  }
  g.batchUpdate(false);
  g.setStatic(!editing);
  // order for the phone view comes from saved/default positions
  for (const n of g.engine.nodes) { const p = placeFor({ id: n.id }); n.el.style.order = (p.y ?? 99) * 12 + (p.x ?? 0); }
  setOrder();
}

function toggleHidden(id) {
  prefs.hidden = prefs.hidden.includes(id) ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id];
  savePrefs(); renderAll();
}

function setEditing(on) {
  document.body.classList.toggle("editing", on);
  $("editbar").hidden = !on;
  if (prefs.hidden.length) renderAll();   // show/hide the hidden blocks so they can be brought back
  else grid().setStatic(!on);
}

// ---------- Menu ----------
const menu = $("menu"), menuBtn = $("menu-btn");
menuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  menu.hidden = !menu.hidden;
  menuBtn.setAttribute("aria-expanded", String(!menu.hidden));
});
document.addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.hidden = true; });

$("m-edit").onclick = () => { menu.hidden = true; setEditing(true); };
$("e-done").onclick = () => setEditing(false);
$("e-reset").onclick = () => { prefs = { layout: {}, hidden: ["welcome"], hq: 1, tidy: TIDY_VERSION }; savePrefs(); renderAll(); };
// Tidy up: same tidy layout, but keeps what you've hidden
$("e-tidy").onclick = () => { prefs = { ...prefs, layout: {}, tidy: TIDY_VERSION }; savePrefs(); renderAll(); };

$("m-rotate").onclick = async () => {
  try {
    const r = await call("/api/auth/rotate-now", { method: "POST", body: "{}" });
    sessionStorage.setItem("dash-rotate", JSON.stringify(r));
    location.href = "/";
  } catch (e) { flash(e.message); }
};

async function signOut(everywhere) {
  await call("/api/auth/logout", { method: "POST", body: JSON.stringify({ everywhere }) }).catch(() => {});
  location.replace("/");
}
$("m-logout").onclick = () => signOut(false);
$("m-logout-all").onclick = () => signOut(true);

// ---------- Boot ----------
(async function boot() {
  const s = await call("/api/auth/status");
  if (!s.signedIn) return location.replace("/");
  me = { email: s.email, daysLeft: s.daysLeft, rotateDays: s.rotateDays };
  $("rotate-note").textContent = `Authenticator change in ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"}`;
  $("side-note").textContent = `Authenticator change in ${s.daysLeft}d`;

  const f = sessionStorage.getItem("dash-flash");
  if (f) { sessionStorage.removeItem("dash-flash"); flash(f); }
  else if (s.daysLeft <= 3) flash(`Heads up: your authenticator change is due in ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"}.`);

  try {
    const p = (await call("/api/prefs")).prefs || {};
    prefs = { layout: p.layout || {}, hidden: p.hidden || [], hq: p.hq, tidy: p.tidy };
    // Once: put everything into the tidy layout (blocks you've hidden stay hidden)
    if ((prefs.tidy || 0) < TIDY_VERSION) { prefs.layout = {}; prefs.tidy = TIDY_VERSION; savePrefs(); }
    // The greeting bar now shows the time, so the old "Today" block starts hidden (bring it back in Edit layout)
    if (!prefs.hq) { prefs.hq = 1; if (!prefs.hidden.includes("welcome")) prefs.hidden.push("welcome"); savePrefs(); }
  } catch {}
  startKpis((path) => call(path));
  await renderAll();
})();

// ---------- Greeting + sidebar ----------
function hello() {
  const now = new Date(), h = now.getHours();
  $("hello").textContent = `${h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"}, Neal`;
  $("today").textContent = now.toLocaleDateString("en-GB", { weekday: innerWidth < 500 ? "short" : "long", day: "numeric", month: innerWidth < 500 ? "short" : "long" }) + " · " + now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
hello(); setInterval(hello, 15000);
document.querySelectorAll("[data-jump]").forEach((a) => (a.onclick = (e) => {
  e.preventDefault();
  document.querySelectorAll(".side nav a").forEach((x) => x.classList.toggle("on", x === a));
  const t = a.dataset.jump === "top" ? null : document.querySelector(`[data-block="${a.dataset.jump}"]`);
  if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); else window.scrollTo({ top: 0, behavior: "smooth" });
}));
