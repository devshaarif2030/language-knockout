import { LANG_IDS } from "../../lib/languages.js";
import { syncGame, ipHash, json } from "../../lib/game.js";

async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return true; // not configured (local dev)
  if (!token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const data = await r.json();
  return data.success === true;
}

export async function onRequestPost({ env, request }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Bad request" }, { status: 400 });
  }
  const { langId, kind, voterLang, clientId, token } = body || {};
  if (!LANG_IDS.has(langId) || !["kill", "save"].includes(kind)) {
    return json({ error: "Bad vote" }, { status: 400 });
  }
  if (typeof clientId !== "string" || !/^[a-zA-Z0-9-]{16,64}$/.test(clientId)) {
    return json({ error: "Bad client" }, { status: 400 });
  }
  const vLang = LANG_IDS.has(voterLang) ? voterLang : null;
  const ip = request.headers.get("CF-Connecting-IP") || "local";

  if (!(await verifyTurnstile(env, token, ip))) {
    return json({ error: "Bot check failed. Refresh and try again." }, { status: 403 });
  }

  const g = await syncGame(env);
  if (g.over) return json({ error: "The game is over." }, { status: 409 });
  if (!g.aliveIds.includes(langId)) return json({ error: "That language is already out." }, { status: 409 });

  const ipH = await ipHash(ip, g.round, env.SALT || "dev-salt");
  const limit = Number(env.VOTES_PER_IP || 8);
  const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM votes WHERE round = ? AND ip_hash = ?")
    .bind(g.round, ipH)
    .first();
  if (used.n >= limit) {
    return json({ error: "Too many votes from your network this round." }, { status: 429 });
  }

  const col = kind === "kill" ? "kills" : "saves";
  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO votes (round, client_id, ip_hash, lang_id, kind, voter_lang, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).bind(g.round, clientId, ipH, langId, kind, vLang, Date.now()),
      env.DB.prepare(
        `INSERT INTO tallies (round, lang_id, ${col}) VALUES (?, ?, 1)
         ON CONFLICT (round, lang_id) DO UPDATE SET ${col} = ${col} + 1`
      ).bind(g.round, langId),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE")) {
      return json({ error: "You already voted this round." }, { status: 409 });
    }
    throw e;
  }
  return json({ ok: true, round: g.round });
}
