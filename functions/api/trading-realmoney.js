// /api/trading-realmoney — which channels the bot copies to the REAL-money account, and switching them.
//   GET  -> list of channels with on/off
//   POST { tag, on, password } -> switches one channel. The dashboard account password is re-checked
//        here every time (same check and lockout as sign-in) before the bot is told anything.
import { fromCopier } from "../_lib/copier.js";
import { fail, readJson, sameOrigin, getUser, isLocked, noteFailure, clearFailures } from "../_lib/core.js";
import { verifyPassword } from "../_lib/crypto.js";

export async function onRequestGet({ env }) {
  return fromCopier(env, "/api/realmoney", 15000);
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return fail("Bad origin", 403);
  if (await isLocked(env, request)) return fail("Too many wrong passwords. Try again in 15 minutes.", 429);
  const body = await readJson(request);
  const tag = String(body.tag || "");
  if (!/^[A-Za-z0-9_]{1,12}$/.test(tag) || typeof body.on !== "boolean") return fail("Bad request", 400);
  const user = await getUser(env);
  const ok = user && (await verifyPassword(String(body.password || ""), user.passHash));
  if (!ok) {
    await noteFailure(env, request);
    return fail("That password isn't right — nothing was changed.", 403);   // not 401: that means "signed out" to the page
  }
  await clearFailures(env, request);
  return fromCopier(env, "/api/realmoney", 20000, "POST", { tag, on: body.on });
}
