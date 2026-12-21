// /api/trading — trade history for the Trading page and block (signed-in only; see _lib/copier.js).
import { fromCopier } from "../_lib/copier.js";

export async function onRequestGet({ request, env }) {
  const days = Math.max(1, Math.min(90, parseInt(new URL(request.url).searchParams.get("days"), 10) || 7));
  const a = new URL(request.url).searchParams.get("account") || "";
  const acct = /^[a-z0-9]{1,12}$/.test(a) && a !== "demo" ? `&account=${a}` : "";      // live, vr (Vantage Real), …
  return fromCopier(env, `/api/data?days=${days}${acct}`);
}
