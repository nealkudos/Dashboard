// UniFi: each network's console, internet, devices (online / offline) and how many things are connected.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON = { network: "📶", protect: "📷", access: "🔑", talk: "☎️", connect: "🔌" };

export default {
  id: "unifi",
  title: "UniFi network",
  size: "m",

  async render(el, ctx) {
    // Which sites to show (saved with the block). Until you pick, it shows Blueroom and Chauhan home.
    let prefs = await ctx.load({ show: null });
    // Old consoles that are offline with no devices (e.g. a replaced gateway still on the account) are left out.
    const dead = (s) => !s.connected && !s.devicesTotal;
    const wanted = (sites) => {
      if (prefs.show) return sites.filter((s) => prefs.show.includes(s.id));
      const mine = sites.filter((s) => /blueroom|chauhan/i.test(s.name) && !dead(s));
      return mine.length ? mine : sites.filter((s) => !dead(s));
    };
    let picking = false;
    const draw = async (fresh) => {
      let d;
      try { d = await ctx.api(`/api/unifi${fresh ? "?fresh=1" : ""}`); }
      catch (e) { el.innerHTML = `<div class="muted small">${esc(e.message)}</div><a class="btn" style="margin-top:10px" href="https://unifi.ui.com" target="_blank" rel="noopener noreferrer">Open UniFi ↗</a>`; return; }
      if (!d.sites.length) { el.innerHTML = `<div class="muted small">No sites on this UniFi account.</div>`; return; }
      if (picking) {
        const on = new Set(wanted(d.sites).map((s) => s.id));
        el.innerHTML = `<div class="small" style="margin-bottom:8px"><b>Show these sites</b></div>
          ${d.sites.map((s) => `<label class="uf-pick"><input type="checkbox" value="${esc(s.id)}" ${on.has(s.id) ? "checked" : ""}> ${esc(s.name)} <span class="muted small">${esc(s.console)}</span></label>`).join("")}
          <div class="uf-foot" style="margin-top:10px"><button type="button" class="ghost" id="uf-cancel">Cancel</button><button type="button" id="uf-save">Save</button></div>`;
        el.querySelector("#uf-cancel").onclick = () => { picking = false; draw(false); };
        el.querySelector("#uf-save").onclick = () => {
          prefs = { show: [...el.querySelectorAll(".uf-pick input:checked")].map((i) => i.value) };
          ctx.save(prefs); picking = false; draw(false);
        };
        return;
      }
      const shown = wanted(d.sites);
      el.innerHTML = (shown.length ? "" : `<div class="muted small" style="margin-bottom:8px">No sites picked.</div>`) + shown.map((s) => {
        const allUp = s.connected && !s.devicesOffline;
        const dot = !s.connected ? "down" : s.devicesOffline ? "warn" : "ok";
        return `<div class="uf-site">
          <div class="uf-head"><span class="dot ${dot}"></span><b>${esc(s.name)}</b>
            <span class="muted small">${esc(s.console)}</span></div>
          <div class="uf-stats">
            <div><span class="uf-v">${s.devicesTotal - s.devicesOffline}<small>/${s.devicesTotal}</small></span><span class="uf-l">devices up</span></div>
            <div><span class="uf-v">${s.clients}</span><span class="uf-l">connected</span></div>
            <div><span class="uf-v">${s.wanUptime == null ? "–" : `${Math.round(s.wanUptime * 10) / 10}%`}</span><span class="uf-l">internet up</span></div>
          </div>
          ${s.internet ? `<div class="muted small" style="margin-bottom:2px">🌐 ${s.internet.avgLatency != null ? `${Math.round(s.internet.avgLatency)} ms response` : ""}${s.internet.now?.down != null ? ` · using ${s.internet.now.down >= 1000 ? (s.internet.now.down / 1000).toFixed(1) + " Mbps" : Math.round(s.internet.now.down) + " kbps"} now` : ""}${s.counts ? ` · ${s.counts.wifiClients} Wi-Fi / ${s.counts.wiredClients} wired` : ""}</div>` : ""}
          <div class="muted small">${!s.connected ? "⚠️ Console offline — can't reach it from UniFi" : allUp ? "Everything's online" : `⚠️ ${s.devicesOffline} device${s.devicesOffline === 1 ? "" : "s"} offline`}${s.isp ? ` · ${esc(s.isp)}` : ""}${(() => { const n = Array.isArray(s.issues) ? s.issues.reduce((t, i) => t + (i.count || 1), 0) : +s.issues || 0; return n ? ` · ${n} internet issue${n === 1 ? "" : "s"} recently` : ""; })()}</div>
          <details class="uf-devs"><summary>${s.devices.length} devices</summary>
            ${s.devices.map((v) => `<div class="uf-dev"><span class="dot ${v.online ? "ok" : "down"}"></span><span class="uf-n">${esc(v.name)}</span><span class="muted small">${esc(v.model)}${v.update ? " · update available" : ""}</span></div>`).join("")}
          </details></div>`;
      }).join("") + `<div class="uf-foot"><a href="/dashboard/network/">Full details →</a>${d.sites.length > 1 ? `<button type="button" class="link uf-choose">Choose sites</button>` : ""}<span class="muted small">updated ${new Date(d.updated).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span></div>`;
    };
    el.addEventListener("click", (e) => { if (e.target.closest(".uf-choose")) { picking = true; draw(false); } });
    ctx.every(120000, () => { if (!picking) draw(false); });   // now, then every 2 minutes
  },
};
