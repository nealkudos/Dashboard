// /api/trading-live — gold price + open trades right now, for the Live panel (signed-in only).
import { fromCopier } from "../_lib/copier.js";

export async function onRequestGet({ env, request }) {
  const a = new URL(request.url).searchParams.get("account") || ""; const acct = /^[a-z0-9]{1,12}$/.test(a) && a !== "demo" ? a : "";
  return fromCopier(env, acct ? `/api/live?account=${acct}` : "/api/live", 10000);
}
