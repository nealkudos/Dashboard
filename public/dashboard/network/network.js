// Network page: everything the UniFi Site Manager API tells us about each network.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const r1 = (n) => Math.round(n * 10) / 10;
const mbps = (kbps) => (kbps == null ? "–" : kbps >= 1000 ? `${r1(kbps / 1000)} Mbps` : `${Math.round(kbps)} kbps`);
const dur = (h) => (h == null ? "–" : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);
const GROUPS = [["gateway", "Gateway"], ["console", "Console"], ["switch", "Switches"], ["ap", "Access points"], ["camera", "Cameras"], ["other", "Other"]];

let data = null, current = null, show = null;

async function api(path) {
  const res = await fetch(path, { credentials: "same-origin" });
  if (res.status === 401) { location.replace("/"); throw new Error("Signed out"); }
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.ok === false) throw new Error(d.error || `Error ${res.status}`);
  return d;
}

// Same sites as the dashboard block: the ones you picked there, otherwise Blueroom and Chauhan home
function wanted(sites) {
  const dead = (s) => !s.connected && !s.devicesTotal;
  if (show) return sites.filter((s) => show.includes(s.id));
  const mine = sites.filter((s) => /blueroom|chauhan/i.test(s.name) && !dead(s));
  return mine.length ? mine : sites.filter((s) => !dead(s));
}
const state = (s) => (!s.connected ? "down" : s.devicesOffline ? "warn" : "ok");

function lineChart(points, series, { unit = "", fmt = (v) => v } = {}) {
  const W = 520, H = 170, padL = 40, padB = 20, padT = 8;
  const pts = points.filter((p) => series.some((s) => p[s.key] != null));
  if (pts.length < 2) return `<div class="muted small">Not enough history yet.</div>`;
  const max = Math.max(1, ...pts.flatMap((p) => series.map((s) => p[s.key] || 0))) * 1.15;
  const t0 = Date.parse(pts[0].t), t1 = Date.parse(pts[pts.length - 1].t) || t0 + 1;
  const x = (t) => padL + ((Date.parse(t) - t0) / (t1 - t0 || 1)) * (W - padL - 6);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  let g = [0, 0.5, 1].map((f) => `<line x1="${padL}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}" class="gl"/><text x="${padL - 5}" y="${y(max * f) + 3}" text-anchor="end" class="ax">${esc(fmt(max * f))}${unit}</text>`).join("");
  for (const s of series) {
    const d = pts.filter((p) => p[s.key] != null).map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p[s.key]).toFixed(1)}`).join("");
    if (s.fill) g += `<path d="${d}L${x(pts[pts.length - 1].t).toFixed(1)},${y(0)}L${x(pts[0].t).toFixed(1)},${y(0)}Z" fill="${s.color}" opacity=".12"/>`;
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`;
  }
  for (let i = 0; i < 5; i++) {
    const t = new Date(t0 + ((t1 - t0) * i) / 4);
    g += `<text x="${padL + ((W - padL - 6) * i) / 4}" y="${H - 4}" text-anchor="${i === 0 ? "start" : i === 4 ? "end" : "middle"}" class="ax">${t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="net-chart">${g}</svg>
    <div class="net-legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join("")}</div>`;
}

function drawSite(s) {
  const c = s.counts, net = s.internet;
  const st = state(s);
  const word = { ok: "All online", warn: `${s.devicesOffline} offline`, down: "Console offline" }[st];
  const sinceTxt = s.lastChange ? `${s.connected ? "Online" : "Offline"} since ${new Date(s.lastChange).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "";
  const byKind = {};
  for (const d of s.devices) (byKind[d.kind] ||= []).push(d);
  const kindCount = (k) => { const l = byKind[k] || []; return { up: l.filter((d) => d.online).length, all: l.length }; };
  const aps = kindCount("ap"), sw = kindCount("switch");

  const alerts = [];
  if (!s.connected) alerts.push(["🔴", "The console can't be reached from UniFi — power, internet or the console itself may be down."]);
  for (const d of s.devices.filter((d) => !d.online)) alerts.push(["🔴", `${esc(d.name)} (${esc(d.model)}) is offline`]);
  if (c.alerts) alerts.push(["⚠️", `${c.alerts} critical notification${c.alerts === 1 ? "" : "s"} in UniFi`]);
  if (c.updates) alerts.push(["⬆️", `${c.updates} device${c.updates === 1 ? " has a" : "s have"} a firmware update waiting`]);
  const iss = s.issues.reduce((n, i) => n + i.count, 0);
  if (iss) alerts.push(["🌐", `${iss} internet issue${iss === 1 ? "" : "s"} recorded (${[s.issues.some((i) => i.down) ? "drop-outs" : "", s.issues.some((i) => i.highLatency) ? "slow responses" : ""].filter(Boolean).join(", ") || "connection problems"})`]);
  if (s.txRetry != null && s.txRetry > 15) alerts.push(["📶", `Wi-Fi retries are high (${r1(s.txRetry)}%) — interference or weak signal somewhere`]);
  if (net && net.avgLoss > 1) alerts.push(["🌐", `Packet loss averaging ${r1(net.avgLoss)}% over 24 hours`]);

  $("site").innerHTML = `
    <div class="net-card">
      <div class="net-hero"><span class="dot big-dot ${st}"></span>
        <div><h2>${esc(s.name)}</h2><p>${esc([s.console, s.firmware && `UniFi OS ${s.firmware}`].filter(Boolean).join(" · "))}</p></div>
        <span class="net-status ${st}">${word}</span></div>
      <div class="net-facts">
        ${s.isp ? `<span>Internet <b>${esc(s.isp)}</b></span>` : ""}
        ${s.wans.map((w) => `<span>${esc(w.name)} <b>${esc(w.ip || "–")}</b>${w.uptime != null ? ` · ${r1(w.uptime)}% up` : ""}</span>`).join("")}
        ${s.gateway?.ips ? `<span>Threat protection <b>${esc({ disabled: "off", ips: "on — blocking", ids: "on — alerts only" }[s.gateway.ips] || s.gateway.ips)}</b></span>` : ""}
        ${c.networks != null ? `<span>Networks <b>${c.networks}</b></span>` : ""}${c.wifiNetworks != null ? `<span>Wi-Fi names <b>${c.wifiNetworks}</b></span>` : ""}
        ${sinceTxt ? `<span>${esc(sinceTxt)}</span>` : ""}
      </div>
    </div>

    <div class="net-tiles">
      <div class="net-tile"><div class="v">${s.devicesTotal - s.devicesOffline}<small>/${s.devicesTotal}</small></div><div class="l">Devices online</div>
        <div class="s">${aps.all ? `${aps.up}/${aps.all} access points` : ""}${aps.all && sw.all ? " · " : ""}${sw.all ? `${sw.up}/${sw.all} switches` : ""}</div></div>
      <div class="net-tile"><div class="v">${s.clients}</div><div class="l">Connected now</div>
        <div class="s">${c.wifiClients} Wi-Fi · ${c.wiredClients} wired${c.guests ? ` · ${c.guests} guest` : ""}</div></div>
      <div class="net-tile"><div class="v">${net?.uptime != null ? `${r1(net.uptime)}%` : s.wanUptime != null ? `${r1(s.wanUptime)}%` : "–"}</div><div class="l">Internet up (24 h)</div>
        <div class="s">${net ? (net.downtimeMin >= 1 ? `${Math.round(net.downtimeMin)} min down` : "No drop-outs") : ""}</div></div>
      <div class="net-tile"><div class="v">${net?.avgLatency != null ? Math.round(net.avgLatency) : "–"}<small> ms</small></div><div class="l">Response time</div>
        <div class="s">${net ? `peak ${net.maxLatency != null ? Math.round(net.maxLatency) : "–"} ms · ${net.avgLoss != null ? r1(net.avgLoss) : "–"}% loss` : ""}</div></div>
    </div>

    ${net?.points?.length ? `<div class="net-two">
      <div class="net-card"><h3>Internet use <small>last 24 h · now ${mbps(net.now?.down)} ↓ ${mbps(net.now?.up)} ↑</small></h3>
        ${lineChart(net.points, [{ key: "down", label: "Download", color: "#3d7bff", fill: true }, { key: "up", label: "Upload", color: "#34d399" }], { fmt: (v) => (v >= 1000 ? `${Math.round(v / 1000)}M` : `${Math.round(v)}k`) })}
        <div class="muted small" style="margin-top:6px">Busiest: ${mbps(net.peakDown)} down, ${mbps(net.peakUp)} up</div></div>
      <div class="net-card"><h3>Response time & loss <small>last 24 h</small></h3>
        ${lineChart(net.points, [{ key: "lat", label: "Average (ms)", color: "#22d3ee", fill: true }, { key: "max", label: "Peak (ms)", color: "#f5b83d" }], { fmt: (v) => Math.round(v) })}
      </div>
    </div>` : ""}

    <div class="net-card net-alerts"><h3>Things to know <small>${alerts.length ? `${alerts.length}` : ""}</small></h3>
      ${alerts.length ? alerts.map(([i, t]) => `<div><span>${i}</span><span>${t}</span></div>`).join("") : `<div><span>✅</span><span>Nothing needs attention.</span></div>`}
      ${s.txRetry != null && s.txRetry <= 15 ? `<div><span>📶</span><span class="muted">Wi-Fi retries ${r1(s.txRetry)}% (lower is better)</span></div>` : ""}
    </div>

    <div class="net-card"><h3>Devices <small>${s.devices.length}</small></h3>
      ${GROUPS.filter(([k]) => byKind[k]?.length).map(([k, label]) => `<div class="net-group"><h4>${label}</h4>
        ${byKind[k].map((d) => `<div class="net-dev"><span class="dot ${d.online ? "ok" : "down"}"></span>
          <span class="n">${esc(d.name)}<small>${esc(d.fullModel || d.model)}</small></span>
          <span class="c hide-s">${esc(d.ip || "–")}</span>
          <span class="c hide-s">${d.version ? `v${esc(d.version)}` : ""}${d.online && d.uptimeH != null ? ` · up ${dur(d.uptimeH)}` : !d.online ? " · offline" : ""}</span>
          ${d.update ? `<span class="b">Update</span>` : `<span></span>`}</div>`).join("")}</div>`).join("") || `<div class="muted small">No devices reported.</div>`}
    </div>`;
}

function drawTabs(sites) {
  $("tabs").innerHTML = sites.length > 1 ? sites.map((s) => `<button type="button" data-id="${esc(s.id)}" class="${s.id === current ? "on" : ""}"><span class="dot ${state(s)}"></span>${esc(s.name)}</button>`).join("") : "";
  $("tabs").querySelectorAll("button").forEach((b) => (b.onclick = () => { current = b.dataset.id; try { localStorage.setItem("net-site", current); } catch {} render(); }));
}

function render() {
  const sites = wanted(data.sites);
  if (!sites.length) { $("site").innerHTML = `<div class="net-card muted">No sites to show.</div>`; return; }
  if (!sites.some((s) => s.id === current)) current = sites[0].id;
  drawTabs(sites);
  drawSite(sites.find((s) => s.id === current));
  $("updated").textContent = `updated ${new Date(data.updated).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

async function load(fresh) {
  try {
    data = await api(`/api/unifi${fresh ? "?fresh=1" : ""}`);
    $("err").hidden = true;
    render();
  } catch (e) { $("err").textContent = e.message; $("err").hidden = false; }
}

(async () => {
  try { current = localStorage.getItem("net-site"); } catch {}
  try { show = (await api("/api/blocks/unifi")).data?.show || null; } catch {}
  await load(false);
  setInterval(() => load(false), 120000);
})();
$("refresh").onclick = () => load(true);
