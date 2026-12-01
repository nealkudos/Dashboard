// /api/unifi — your UniFi networks, from Ubiquiti's Site Manager API (read-only key).
// Needs the UNIFI_API_KEY secret in Cloudflare (unifi.ui.com → API → Create API Key, "Site Manager" only).
// Signed-in only (see _middleware.js). Site/device data is cached for a minute, internet history for 5 minutes.
import { json, fail, kv } from "../_lib/core.js";

const API = "https://api.ui.com/v1";

async function get(env, path) {
  const res = await fetch((env.UNIFI_API_BASE || API) + path, {
    headers: { "X-API-Key": env.UNIFI_API_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error("UniFi refused the key — check UNIFI_API_KEY in Cloudflare (Site Manager ticked)."), { status: 502 });
  if (res.status === 429) throw Object.assign(new Error("UniFi says too many requests — try again in a minute."), { status: 503 });
  if (!res.ok) throw Object.assign(new Error(`UniFi didn't answer (${res.status}).`), { status: 502 });
  const d = await res.json();
  return d.data || [];
}

const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
const kind = (d) => {
  const m = `${d.productLine || ""} ${d.model || ""} ${d.shortname || ""}`.toUpperCase();
  if (d.isConsole || /UDM|UCG|UDR|UXG|USG|UGW|GATEWAY|UCK|CLOUD KEY/.test(m)) return /UCK|CLOUD KEY/.test(m) ? "console" : "gateway";
  if (/^U6|^U7|UAP|AP\b|NANOHD|FLEXHD|IW|AC-/.test(String(d.shortname || d.model || "").toUpperCase()) || /U6|U7|UAP/.test(m)) return "ap";
  if (/USW|US-|US8|US16|US24|US48|USL|SWITCH|USM/.test(m)) return "switch";
  if (/PROTECT|G4|G5|UVC|CAMERA/.test(m) || d.productLine === "protect") return "camera";
  return "other";
};

// Internet quality over the last 24 hours, per site (5-minute periods, thinned to 15-minute points)
async function ispHistory(env) {
  const hit = await kv(env).get("unifi:isp", "json");
  if (hit && Date.now() - hit.at < 300000) return hit.bySite;
  const bySite = {};
  try {
    const rows = await get(env, "/isp-metrics/5m?duration=24h");
    for (const r of rows) {
      const pts = (r.periods || []).map((p) => {
        const w = p.data?.wan || {};
        return { t: p.metricTime, lat: num(w.avgLatency), max: num(w.maxLatency), loss: num(w.packetLoss),
          down: num(w.download_kbps), up: num(w.upload_kbps), uptime: num(w.uptime), downtime: num(w.downtime) };
      }).filter((p) => p.t).sort((a, b) => a.t.localeCompare(b.t));
      const thin = pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1);
      const vals = (k) => pts.map((p) => p[k]).filter((v) => v != null);
      const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
      const ups = vals("uptime");
      bySite[r.siteId || r.hostId] = {
        points: thin,
        avgLatency: avg(vals("lat")), maxLatency: vals("max").length ? Math.max(...vals("max")) : null,
        avgLoss: avg(vals("loss")), uptime: ups.length ? avg(ups) : null,
        downtimeMin: vals("downtime").reduce((s, v) => s + v, 0) / 60 || 0,
        peakDown: vals("down").length ? Math.max(...vals("down")) : null, peakUp: vals("up").length ? Math.max(...vals("up")) : null,
        now: pts[pts.length - 1] || null,
        isp: pts.length ? (r.periods[r.periods.length - 1]?.data?.wan?.ispName || "") : "",
        hostId: r.hostId,
      };
    }
  } catch { /* history is a bonus — the rest still shows */ }
  await kv(env).put("unifi:isp", JSON.stringify({ at: Date.now(), bySite }), { expirationTtl: 1800 });
  return bySite;
}

export async function onRequestGet({ env, request }) {
  if (!env.UNIFI_API_KEY) return fail("UniFi isn't set up yet — add the UNIFI_API_KEY secret in Cloudflare.", 503);
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  if (!fresh) {
    const hit = await kv(env).get("unifi:cache2", "json");
    if (hit && Date.now() - hit.at < 60000) return json(hit.body);
  }
  try {
    const [hosts, sites, devGroups, isp] = await Promise.all([get(env, "/hosts"), get(env, "/sites"), get(env, "/devices"), ispHistory(env)]);
    const hostById = Object.fromEntries(hosts.map((h) => [h.id, h]));
    const devsByHost = {};
    for (const g of devGroups) devsByHost[g.hostId] = (devsByHost[g.hostId] || []).concat(g.devices || []);
    const now = Date.now();

    const out = sites.map((s) => {
      const h = hostById[s.hostId] || {};
      const rs = h.reportedState || {};
      const st = s.statistics || {}, c = st.counts || {};
      const devices = (devsByHost[s.hostId] || []).map((d) => {
        const started = d.startupTime ? Date.parse(d.startupTime) : NaN;
        return {
          name: d.name || d.model || d.mac, model: d.shortname || d.model || "", fullModel: d.model || "",
          kind: kind(d), online: String(d.status || "").toLowerCase() === "online",
          ip: d.ip || "", mac: d.mac || "", version: d.version || "", console: !!d.isConsole,
          update: d.firmwareStatus && !/^(upToDate|up_to_date)$/i.test(d.firmwareStatus) ? d.firmwareStatus : (d.updateAvailable ? "updateAvailable" : null),
          uptimeH: isFinite(started) ? Math.max(0, (now - started) / 3600e3) : null,
        };
      }).sort((a, b) => Number(a.online) - Number(b.online) || Number(b.console) - Number(a.console) || a.name.localeCompare(b.name));
      const wans = Object.entries(st.wans || {}).map(([name, w]) => ({ name, ip: w.externalIp || "", uptime: num(w.wanUptime), isp: w.ispInfo?.name || "" }));
      const hist = isp[s.siteId] || Object.values(isp).find((x) => x.hostId === s.hostId) || null;
      return {
        id: s.siteId,
        name: (s.meta?.desc && s.meta.desc !== "Default" ? s.meta.desc : null) || rs.name || rs.hostname || s.meta?.name || "UniFi site",
        console: rs.hardware?.name || rs.hardware?.shortname || "",
        firmware: rs.version || rs.firmware_version || "",
        connected: String(rs.state || h.state || "").toLowerCase() === "connected" || (h.isBlocked === false && !rs.state),
        lastChange: h.lastConnectionStateChange || null,
        timezone: s.meta?.timezone || "",
        gateway: st.gateway ? { model: st.gateway.shortname || st.gateway.model || "", ips: st.gateway.ipsMode || "", inspection: st.gateway.inspectionState || "" } : null,
        isp: st.ispInfo?.name || st.ispInfo?.organization || hist?.isp || "",
        wanUptime: num(st.percentages?.wanUptime), txRetry: num(st.percentages?.txRetry),
        wans,
        issues: (st.internetIssues || []).map((i) => ({ count: i.count || 1, highLatency: !!i.highLatency, down: !!i.wanDowntime, avgMs: num(i.latencyAvgMs), maxMs: num(i.latencyMaxMs) })),
        counts: {
          devices: c.totalDevice ?? devices.length, offline: c.offlineDevice ?? devices.filter((d) => !d.online).length,
          wifiDevices: c.wifiDevice ?? null, offlineWifi: c.offlineWifiDevice ?? null,
          wiredDevices: c.wiredDevice ?? null, offlineWired: c.offlineWiredDevice ?? null,
          gateways: c.gatewayDevice ?? null, offlineGateways: c.offlineGatewayDevice ?? null,
          updates: c.pendingUpdateDevice ?? devices.filter((d) => d.update).length,
          alerts: c.criticalNotification || 0,
          wifiClients: c.wifiClient || 0, wiredClients: c.wiredClient || 0, guests: c.guestClient || 0,
          networks: c.lanConfiguration ?? null, wifiNetworks: c.wifiConfiguration ?? null,
        },
        // kept for the small dashboard block
        devicesTotal: c.totalDevice ?? devices.length,
        devicesOffline: c.offlineDevice ?? devices.filter((d) => !d.online).length,
        clients: (c.wifiClient || 0) + (c.wiredClient || 0) + (c.guestClient || 0),
        internet: hist ? { avgLatency: hist.avgLatency, maxLatency: hist.maxLatency, avgLoss: hist.avgLoss, uptime: hist.uptime,
          downtimeMin: hist.downtimeMin, peakDown: hist.peakDown, peakUp: hist.peakUp, now: hist.now, points: hist.points } : null,
        devices,
      };
    });
    const body = { ok: true, sites: out, updated: new Date().toISOString() };
    await kv(env).put("unifi:cache2", JSON.stringify({ at: Date.now(), body }), { expirationTtl: 600 });
    return json(body);
  } catch (e) {
    return fail(e.message || "Couldn't reach UniFi", e.status || 502);
  }
}
