// /api/unifi — your UniFi networks at a glance, from Ubiquiti's Site Manager API (read-only key).
// Needs the UNIFI_API_KEY secret in Cloudflare (unifi.ui.com → API → Create API Key, "Site Manager" only).
// Signed-in only (see _middleware.js). Cached for a minute so the block can refresh often.
import { json, fail, kv } from "../_lib/core.js";

const API = "https://api.ui.com/v1";

async function get(env, path) {
  const res = await fetch((env.UNIFI_API_BASE || API) + path, {
    headers: { "X-API-Key": env.UNIFI_API_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error("UniFi refused the key — check UNIFI_API_KEY in Cloudflare (Site Manager ticked)."), { status: 502 });
  if (res.status === 429) throw Object.assign(new Error("UniFi says too many requests — try again in a minute."), { status: 503 });
  if (!res.ok) throw Object.assign(new Error(`UniFi didn't answer (${res.status}).`), { status: 502 });
  const d = await res.json();
  return d.data || [];
}

export async function onRequestGet({ env, request }) {
  if (!env.UNIFI_API_KEY) return fail("UniFi isn't set up yet — add the UNIFI_API_KEY secret in Cloudflare.", 503);
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  if (!fresh) {
    const hit = await kv(env).get("unifi:cache", "json");
    if (hit && Date.now() - hit.at < 60000) return json(hit.body);
  }
  try {
    const [hosts, sites, devGroups] = await Promise.all([get(env, "/hosts"), get(env, "/sites"), get(env, "/devices")]);
    const hostById = Object.fromEntries(hosts.map((h) => [h.id, h]));
    const devsByHost = {};
    for (const g of devGroups) devsByHost[g.hostId] = (devsByHost[g.hostId] || []).concat(g.devices || []);

    const out = sites.map((s) => {
      const h = hostById[s.hostId] || {};
      const st = s.statistics || {}, c = st.counts || {};
      const devices = (devsByHost[s.hostId] || []).map((d) => ({
        name: d.name || d.model || d.mac, model: d.shortname || d.model || "", line: d.productLine || "",
        online: String(d.status || "").toLowerCase() === "online", ip: d.ip || "", console: !!d.isConsole,
        update: d.firmwareStatus && d.firmwareStatus !== "upToDate" ? d.firmwareStatus : null,
      })).sort((a, b) => Number(a.online) - Number(b.online) || Number(b.console) - Number(a.console) || a.name.localeCompare(b.name));
      const rs = h.reportedState || {};
      return {
        id: s.siteId,
        name: (s.meta?.desc && s.meta.desc !== "Default" ? s.meta.desc : null) || rs.name || rs.hostname || s.meta?.name || "UniFi site",
        console: rs.hardware?.name || rs.hardware?.shortname || "",
        connected: String(rs.state || h.state || "").toLowerCase() === "connected" || (h.isBlocked === false && !rs.state),
        isp: st.ispInfo?.name || st.ispInfo?.organization || "",
        wanUptime: typeof st.percentages?.wanUptime === "number" ? st.percentages.wanUptime : null,
        issues: (st.internetIssues || []).length,
        devicesTotal: c.totalDevice ?? devices.length,
        devicesOffline: c.offlineDevice ?? devices.filter((d) => !d.online).length,
        clients: (c.wifiClient || 0) + (c.wiredClient || 0) + (c.guestClient || 0),
        wifiClients: c.wifiClient || 0, wiredClients: c.wiredClient || 0,
        devices,
      };
    });
    const body = { ok: true, sites: out, updated: new Date().toISOString() };
    await kv(env).put("unifi:cache", JSON.stringify({ at: Date.now(), body }), { expirationTtl: 600 });
    return json(body);
  } catch (e) {
    return fail(e.message || "Couldn't reach UniFi", e.status || 502);
  }
}
