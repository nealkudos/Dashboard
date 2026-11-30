// UniFi: each network's console, internet, devices (online / offline) and how many things are connected.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON = { network: "📶", protect: "📷", access: "🔑", talk: "☎️", connect: "🔌" };

export default {
  id: "unifi",
  title: "UniFi network",
  size: "m",

  async render(el, ctx) {
    const draw = async (fresh) => {
      let d;
      try { d = await ctx.api(`/api/unifi${fresh ? "?fresh=1" : ""}`); }
      catch (e) { el.innerHTML = `<div class="muted small">${esc(e.message)}</div><a class="btn" style="margin-top:10px" href="https://unifi.ui.com" target="_blank" rel="noopener noreferrer">Open UniFi ↗</a>`; return; }
      if (!d.sites.length) { el.innerHTML = `<div class="muted small">No sites on this UniFi account.</div>`; return; }
      el.innerHTML = d.sites.map((s) => {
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
          <div class="muted small">${!s.connected ? "⚠️ Console offline — can't reach it from UniFi" : allUp ? "Everything's online" : `⚠️ ${s.devicesOffline} device${s.devicesOffline === 1 ? "" : "s"} offline`}${s.isp ? ` · ${esc(s.isp)}` : ""}${s.issues ? ` · ${s.issues} internet issue${s.issues === 1 ? "" : "s"} today` : ""}</div>
          <details class="uf-devs"><summary>${s.devices.length} devices</summary>
            ${s.devices.map((v) => `<div class="uf-dev"><span class="dot ${v.online ? "ok" : "down"}"></span><span class="uf-n">${esc(v.name)}</span><span class="muted small">${esc(v.model)}${v.update ? " · update available" : ""}</span></div>`).join("")}
          </details></div>`;
      }).join("") + `<div class="uf-foot"><a href="https://unifi.ui.com" target="_blank" rel="noopener noreferrer">Open UniFi ↗</a><span class="muted small">updated ${new Date(d.updated).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span></div>`;
    };
    ctx.every(120000, () => draw(false));   // now, then every 2 minutes
  },
};
