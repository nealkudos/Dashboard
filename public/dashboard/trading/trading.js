// Trading page: everything from the signal-copier bot, via /api/trading (signed-in only).
import { fetchTrading, fetchLive, esc, money, cls, when, fmtT, inPeriod, summary, curveSVG, account, setAccount } from "./lib.js";

const $ = (id) => document.getElementById(id);
let days = 7, data = null, filter = "All", shown = 15;
try { days = +(localStorage.getItem("trading-days") || 7) || 7; } catch {}
const pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

document.querySelectorAll("#period button").forEach((b) => {
  b.classList.toggle("on", +b.dataset.d === days);
  b.onclick = () => {
    document.querySelectorAll("#period button").forEach((x) => x.classList.remove("on"));
    b.classList.add("on"); days = +b.dataset.d; shown = 15;
    try { localStorage.setItem("trading-days", days); } catch {}
    load();
  };
});

// ---------- Demo / real-money switch ----------
let acct = account;
function drawSwitch() {
  document.querySelectorAll("#acctSwitch button").forEach((b) => b.classList.toggle("on", b.dataset.a === acct));
  document.body.classList.toggle("real-money", acct !== "demo");          // gold look on every real account
  document.body.classList.toggle("rm-main", acct === "live");             // channel switches belong to BullWaves Real
}
function bindSwitch() { document.querySelectorAll("#acctSwitch button").forEach((b) => (b.onclick = () => {
  if (b.dataset.a === acct) return;
  acct = b.dataset.a; setAccount(acct); drawSwitch();
  data = null; lastOk = 0; lastBid = null; shown = 15;
  ["tiles", "curve", "daily", "sources", "trades", "liveOpen", "livePend"].forEach((id) => { const el = $(id); if (el) el.innerHTML = `<div class="empty">Loading…</div>`; });
  $("acct").textContent = "Loading…"; $("pills").innerHTML = "";
  closeStream(); openStream(); liveTick(); load();
  if (acct === "live") rmLoad();
})); }
bindSwitch();
drawSwitch();
// One button per account the bot has: Demo, BullWaves Real, Vantage Real, …
fetch("/api/trading-accounts", { credentials: "same-origin" }).then((r) => r.json()).then((b) => {
  const list = b?.data?.accounts || [{ id: "demo", name: "Demo", real: false }, ...(b?.data?.live ? [{ id: "live", name: "BullWaves Real", real: true }] : [])];
  $("acctSwitch").innerHTML = list.map((a) => `<button type="button" data-a="${esc(a.id)}" ${a.connected === false ? 'title="Not connected right now"' : ""}>${a.real ? "💷" : "🧪"} ${esc(a.name)}${a.connected === false ? " ⚠️" : ""}</button>`).join("");
  $("acctSwitch").style.gridTemplateColumns = `repeat(${list.length}, minmax(0, 1fr))`;
  bindSwitch();
  if (!list.some((a) => a.id === acct)) { acct = "demo"; setAccount("demo"); closeStream(); openStream(); load(); }
  drawSwitch();
}).catch(() => {});

async function load() {
  try {
    data = await fetchTrading(days === 1 ? 2 : days === -1 ? 3 : days);
    $("err").hidden = true;
    render();
  } catch (e) {
    $("err").textContent = "⚠️ " + e.message;
    $("err").hidden = false;
  }
}

function render() {
  const a = data.account, cur = a.currency || "USD";
  $("acct").textContent = `${a.broker || ""} #${a.login || ""} · ${a.demo ? "Demo account" : "REAL account"}`;
  if ((data.account_kind || "demo") !== acct) return;      // a reply for the other account arrived late
  const pills = [a.dry_run ? `<span class="pill">🧪 Dry run</span>` : `<span class="pill live">● Live trading</span>`];
  if (a.paused) pills.push(`<span class="pill warn">⏸ Paused</span>`);
  if (a.loss_lock) pills.push(`<span class="pill warn">🛑 Daily loss limit hit</span>`);
  (a.paused_channels || []).forEach((c) => pills.push(`<span class="pill warn">⛔ ${esc(c)} paused</span>`));
  $("pills").innerHTML = pills.join("");

  const closed = inPeriod(data.closed, days);
  const s = summary(closed);
  const openPnl = data.open.reduce((x, t) => x + t.pnl, 0);
  const label = days === 1 ? "today" : days === -1 ? "yesterday" : `last ${days} days`;
  $("tiles").innerHTML = [
    ["Balance", money(a.balance, false), cur],
    ["Equity", money(a.equity, false), `open P/L <span class="${cls(openPnl)}">${money(openPnl)}</span>`],
    ["Profit " + label, `<span class="${cls(s.net)}">${money(s.net)}</span>`, pl(s.trades, "trade") + " closed"],
    (() => {
      const w = closed.filter((t) => t.pnl > 0.5).length, l = closed.filter((t) => t.pnl < -0.5).length;
      return ["Trades won", w + l ? Math.round((100 * w) / (w + l)) + "%" : "–", `${w} won · ${l} lost · ${closed.length - w - l} even`];
    })(),
  ].map(([k, v, x]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${x}</div></div>`).join("");

  $("curveTitle").textContent = "Profit over time (" + label + ")";
  $("curve").innerHTML = curveSVG(closed);
  drawDaily(closed);
  drawSources(closed);
  drawTrades(closed);
  $("updated").textContent = "Updated " + new Date(data.updated).toLocaleTimeString("en-GB") + " · refreshes every minute";
}

function drawDaily(closed) {
  const by = {};
  closed.forEach((t) => { const d = when(t.closed); if (!d) return; const k = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); by[k] = (by[k] || 0) + t.pnl; });
  const ks = Object.keys(by);
  if (!ks.length) { $("daily").innerHTML = `<div class="empty">Nothing yet.</div>`; return; }
  const W = 360, H = 170, P = 10, top = 8, bot = H - 20, vals = ks.map((k) => by[k]);
  const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals), span = hi - lo || 1, bw = (W - 2 * P) / ks.length;
  const mid = top + ((bot - top) * hi) / span;
  const bars = ks.map((k, i) => {
    const v = by[k], h = (Math.abs(v) / span) * (bot - top), x = P + i * bw + bw * 0.15, w = bw * 0.7, y = v >= 0 ? mid - h : mid;
    return `<rect x="${x}" y="${y}" width="${w}" height="${Math.max(h, 1)}" rx="3" fill="${v >= 0 ? "var(--ok)" : "var(--danger)"}"><title>${k}: ${money(v)}</title></rect>` +
      (ks.length <= 10 ? `<text class="lbl" x="${x + w / 2}" y="${H - 4}" text-anchor="middle">${k}</text>` : "");
  }).join("");
  $("daily").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Profit by day"><line class="axis" x1="${P}" x2="${W - P}" y1="${mid}" y2="${mid}"/>${bars}</svg>`;
}

function drawSources(closed) {
  // Counted per individual trade (each TP / entry is one trade); signals shown alongside
  const by = {};
  closed.forEach((t) => {
    const s = (by[t.source] ||= { n: 0, w: 0, l: 0, net: 0, sig: new Set() });
    s.n++; s.net += t.pnl; s.sig.add(t.key);
    if (t.pnl > 0.5) s.w++; else if (t.pnl < -0.5) s.l++;
  });
  const rows = Object.entries(by).map(([name, s]) => ({
    name, n: s.n, sigs: s.sig.size, w: s.w, l: s.l, e: s.n - s.w - s.l,
    wr: s.w + s.l ? s.w / (s.w + s.l) : null, net: s.net, avg: s.net / s.n,
  })).sort((a, b) => b.net - a.net);
  if (!rows.length) { $("sources").innerHTML = `<div class="empty">No closed trades in this period.</div>`; return; }
  $("sources").innerHTML = rows.map((r) => `<div class="src">
      <div class="nm">${esc(r.name)}</div><div class="nt ${cls(r.net)}">${money(r.net)}</div>
      <div class="dt">${pl(r.n, "trade")} · ${r.w} won · ${r.l} lost${r.e ? ` · ${r.e} even` : ""} <span class="muted">(${pl(r.sigs, "signal")})</span>
        ${r.wr === null ? "" : `<span>${Math.round(r.wr * 100)}% <span class="bar"><i style="width:${Math.round(r.wr * 100)}%"></i></span></span>`}</div>
      <div class="pa">${money(r.avg)} / trade</div></div>`).join("");
}

function drawTrades(closed) {
  const sources = ["All", ...new Set(closed.map((t) => t.source))];
  if (!sources.includes(filter)) filter = "All";
  $("chips").innerHTML = sources.map((s) => `<button type="button" class="${s === filter ? "on" : ""}" data-s="${esc(s)}">${esc(s)}</button>`).join("");
  $("chips").querySelectorAll("button").forEach((b) => (b.onclick = () => { filter = b.dataset.s; shown = 15; drawTrades(closed); }));
  const list = closed.filter((t) => filter === "All" || t.source === filter).slice().reverse();
  if (!list.length) { $("trades").innerHTML = `<div class="empty">No closed trades in this period.</div>`; return; }
  $("trades").innerHTML = list.slice(0, shown).map((t) => `<div class="trade"><div>
      <div class="t1"><span class="side-${t.side}">${t.side}</span> ${t.lots} lots <span class="tag">${esc(t.source)}</span></div>
      <div class="t2">${t.entry} → ${t.exit} · ${esc(t.why)} · ${fmtT(t.closed)}</div></div>
      <div class="p ${cls(t.pnl)}">${money(t.pnl)}</div></div>`).join("") +
    (list.length > shown ? `<button class="more" type="button" id="more">Show more (${list.length - shown})</button>` : "");
  const m = $("more");
  if (m) m.onclick = () => { shown += 30; drawTrades(closed); };
}

// ---------- Live panel: price + open trades every 5 seconds while the page is on screen ----------
let lastBid = null, lastOk = 0, liveTimer = null;
const pnlSeen = {};

function pct(t) {
  // 0 = at the stop loss, 1 = at the target, measured along the trade's direction
  if (t.sl == null || t.tp == null || t.sl === t.tp) return null;
  const v = t.side === "BUY" ? (t.price - t.sl) / (t.tp - t.sl) : (t.sl - t.price) / (t.sl - t.tp);
  return Math.max(0, Math.min(1, v));
}
function entryPct(t) {
  if (t.sl == null || t.tp == null || t.sl === t.tp) return null;
  return t.side === "BUY" ? (t.entry - t.sl) / (t.tp - t.sl) : (t.sl - t.entry) / (t.sl - t.tp);
}

function drawLive(d) {
  const bid = d.bid;
  $("px").textContent = bid != null ? bid.toFixed(2) : "—";
  if (lastBid != null && bid != null && bid !== lastBid) {
    const up = bid > lastBid;
    $("pxMove").textContent = (up ? "▲ " : "▼ ") + Math.abs(bid - lastBid).toFixed(2);
    $("pxMove").className = "small " + (up ? "up" : "down");
  }
  lastBid = bid;

  const ids = d.open.map((t) => `${t.key}-${t.leg}`).join("|");
  if (!d.open.length) {
    $("liveOpen").innerHTML = `<div class="empty">No open trades right now.</div>`;
  } else if (ids !== shownIds) {
    $("liveOpen").innerHTML = d.open.map((t) => {
      const e = entryPct(t);
      return `<div class="lt" data-id="${esc(t.key + "-" + t.leg)}">
        <div class="lt-top">
          <div><b class="side-${t.side}">${t.side}</b>${t.symbol && !/^XAU/i.test(t.symbol) ? ` <b>${esc(t.symbol)}</b>` : ""} ${t.lots} lots <span class="tag">${esc(t.source)}</span></div>
          <div class="p"></div>
        </div>
        <div class="lt-sub"></div>
        ${t.sl == null || t.tp == null || t.sl === t.tp ? "" : `<div class="track" role="img" aria-label="Price between stop loss and target">
            ${e != null && e > 0 && e < 1 ? `<span class="entry" style="left:${(e * 100).toFixed(1)}%"></span>` : ""}
            <span class="now"></span></div>
          <div class="track-l"><span>SL ${t.sl}</span><span>TP ${t.tp}</span></div>`}
      </div>`;
    }).join("");
  }
  shownIds = d.open.length ? ids : "";
  // Update numbers in place so the dot glides and nothing flickers
  const rows = $("liveOpen").querySelectorAll(".lt");
  d.open.forEach((t, i) => {
    const row = rows[i];
    if (!row) return;
    const id = `${t.key}-${t.leg}`;
    const prev = pnlSeen[id];
    const pe = row.querySelector(".p");
    pe.textContent = money(t.pnl);
    pe.className = "p " + cls(t.pnl) + (prev == null || prev === t.pnl ? "" : t.pnl > prev ? " flash-up" : " flash-down");
    pnlSeen[id] = t.pnl;
    const toTp = t.tp != null ? Math.abs(t.tp - t.price).toFixed(2) : null;
    const toSl = t.sl != null ? Math.abs(t.price - t.sl).toFixed(2) : null;
    row.querySelector(".lt-sub").textContent = `Entry ${t.entry} · now ${t.price}${toTp ? ` · ${toTp} to target` : ""}${toSl ? ` · ${toSl} to stop` : ""} · ${fmtT(t.opened)}`;
    const dot = row.querySelector(".now"), p = pct(t);
    if (dot && p != null) dot.style.left = (p * 100).toFixed(1) + "%";
  });
  $("livePend").innerHTML = d.pending.length
    ? `<div class="pend">${d.pending.map((o) => `<span>⏳ ${o.side === "BUY" ? "Buy" : "Sell"}${o.symbol && !/^XAU/i.test(o.symbol) ? " " + esc(o.symbol) : ""} ${o.kind} ${o.price} · ${esc(o.source)}</span>`).join("")}</div>`
    : "";
}

let shownIds = "", es = null, streaming = false;

function gotLive(d) {
  drawLive(d);
  $("liveOpen").style.opacity = "";
  $("livePend").style.opacity = "";
  lastOk = Date.now();
  $("liveDot").className = "dot on";
}

// Live stream from the bot: price and P/L arrive the moment they change.
// If the stream can't connect, fall back to asking every 5 seconds.
function openStream() {
  if (!window.EventSource || es) return;
  es = new EventSource(acct !== "demo" ? `/api/trading-stream?account=${encodeURIComponent(acct)}` : "/api/trading-stream");
  es.onmessage = (ev) => {
    try { gotLive(JSON.parse(ev.data)); streaming = true; } catch {}
  };
  es.onerror = () => {
    streaming = false;
    if (es && es.readyState === EventSource.CLOSED) { es = null; setTimeout(openStream, 5000); }
  };
}
function closeStream() { if (es) { es.close(); es = null; } streaming = false; }

async function liveTick() {
  if (document.visibilityState !== "visible" || streaming) return;
  try {
    gotLive(await fetchLive());
  } catch (e) {
    $("liveDot").className = "dot";
    if (!lastOk) $("liveOpen").innerHTML = `<div class="empty">⚠️ ${esc(e.message)}</div>`;
  }
}
setInterval(() => {
  if (!lastOk) return;
  const s = Math.round((Date.now() - lastOk) / 1000);
  $("liveAge").textContent = s > 20 ? `Last update ${s}s ago — reconnecting…` : streaming ? "Live · streaming" : "Updates every 5 seconds";
  if (s > 20) $("liveDot").className = "dot";
}, 1000);
// iPhone Safari freezes background pages (sometimes without telling us). On coming back:
// grey out anything older than 15s straight away, drop the old stream and fetch fresh.
let resumedAt = 0;
function resume() {
  if (Date.now() - resumedAt < 1000) return;
  resumedAt = Date.now();
  if (Date.now() - lastOk > 15000) {
    $("liveDot").className = "dot";
    $("liveAge").textContent = "Updating…";
    $("liveOpen").style.opacity = ".45";
    $("livePend").style.opacity = ".45";
  }
  closeStream(); openStream(); liveTick(); load();
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") resume(); else closeStream();
});
window.addEventListener("pageshow", (e) => { if (e.persisted) resume(); });
window.addEventListener("focus", resume);
// If timers were frozen, this catches the first tick after waking
let lastTick = Date.now();
setInterval(() => { if (Date.now() - lastTick > 10000) resume(); lastTick = Date.now(); }, 2000);

openStream();
liveTick();
setInterval(liveTick, 5000);
load();
setInterval(load, 60000);


// ---------- Real money: which channels are copied, with on/off switches ----------
// Every change asks for the dashboard account password again (checked on the server, same lockout as sign-in).
let rm = null;
async function rmLoad() {
  try {
    const res = await fetch("/api/trading-realmoney", { credentials: "same-origin" });
    if (res.status === 401) { location.replace("/"); return; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false) throw new Error(body.error || `Error ${res.status}`);
    rm = body.data; rmDraw();
  } catch (e) {
    $("rmList").innerHTML = `<div class="empty">⚠️ ${esc(e.message)}</div>`;
  }
}
function rmDraw() {
  if (!rm) return;
  if (!rm.available) { $("rmList").innerHTML = `<div class="empty">No real-money account is set up in the bot.</div>`; return; }
  $("rmList").innerHTML = rm.channels.map((c) => {
    const st = !c.on ? `<span class="st off">Off · demo only</span>`
      : c.demo_paper ? `<span class="st warn">On, but paused — it's on paper on the demo, so nothing is copied until it's back live there</span>`
      : !rm.connected ? `<span class="st warn">On · real account not connected right now</span>`
      : `<span class="st on">● Copying · ${c.trades} × ${c.lots} lots per signal</span>`;
    return `<div class="rm-row"><div class="nm"><b>${esc(c.name)}</b>${st}</div>
      <label class="rm-sw" title="${c.on ? "Turn off" : "Turn on"} real money for ${esc(c.name)}">
        <input type="checkbox" data-tag="${esc(c.tag)}" ${c.on ? "checked" : ""}><span></span></label></div>`;
  }).join("");
  const r = rm.rules || {};
  $("rmRules").textContent = `Real-money limits: max ${r.max_open_signals ?? "?"} signals open · a signal never risks more than ${r.max_risk_per_signal_percent ?? "?"}% · stops for the day after −${r.daily_loss_percent ?? "?"}%`;
  $("rmList").querySelectorAll("input[data-tag]").forEach((cb) => (cb.onchange = () => rmAsk(cb)));
}
let rmPending = null;
function rmAsk(cb) {
  const c = rm.channels.find((x) => x.tag === cb.dataset.tag); if (!c) return;
  const on = cb.checked;
  cb.checked = !on;                       // nothing changes until the password is confirmed
  rmPending = { tag: c.tag, on, cb };
  $("rmTitle").textContent = on ? `Turn ON real money for ${c.name}?` : `Turn OFF real money for ${c.name}?`;
  $("rmText").textContent = on
    ? `Every new ${c.name} signal will also be traded on your REAL account at ${c.trades} × ${c.lots} lots, within the real-money limits.`
    : `New ${c.name} signals will stop going to your real account. Any of its real trades already open stay open and are still managed.`;
  $("rmPw").value = ""; $("rmErr").hidden = true; $("rmOk").disabled = false;
  $("rmDialog").showModal(); $("rmPw").focus();
}
$("rmCancel").onclick = () => { $("rmDialog").close(); rmPending = null; };
$("rmForm").onsubmit = async (ev) => {
  ev.preventDefault();
  if (!rmPending) return;
  $("rmOk").disabled = true; $("rmErr").hidden = true;
  try {
    const res = await fetch("/api/trading-realmoney", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tag: rmPending.tag, on: rmPending.on, password: $("rmPw").value }),
    });
    if (res.status === 401) { location.replace("/"); return; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false) throw new Error(body.error || `Error ${res.status}`);
    rm = body.data; rmPending = null; $("rmPw").value = ""; $("rmDialog").close(); rmDraw();
  } catch (e) {
    $("rmErr").textContent = "⚠️ " + e.message; $("rmErr").hidden = false; $("rmOk").disabled = false;
  }
};
if (acct === "live") rmLoad();
