import { LANGUAGES } from "./languages.js";

const HOUR = 3600 * 1000;

export function roundLength(env) {
  const h = Number(env.ROUND_HOURS || 12);
  return (h > 0 ? h : 12) * HOUR;
}

export async function gameStart(env) {
  if (env.GAME_START) {
    const t = Date.parse(env.GAME_START);
    if (!Number.isNaN(t)) return t;
  }
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'start_at'").first();
  if (row) return Number(row.value);
  // First visit starts the game, aligned to the current hour.
  const start = Math.floor(Date.now() / HOUR) * HOUR;
  await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('start_at', ?)")
    .bind(String(start))
    .run();
  const again = await env.DB.prepare("SELECT value FROM meta WHERE key = 'start_at'").first();
  return Number(again.value);
}

function pickLoser(alive, tallies, round) {
  const n = LANGUAGES.length;
  const order = new Map(LANGUAGES.map((l, i) => [l.id, ((i - round) % n + n) % n]));
  let best = null;
  for (const id of alive) {
    const t = tallies.get(id) || { kills: 0, saves: 0 };
    const cand = { id, net: t.kills - t.saves, kills: t.kills, saves: t.saves, ord: order.get(id) };
    if (
      !best ||
      cand.net > best.net ||
      (cand.net === best.net && cand.kills > best.kills) ||
      (cand.net === best.net && cand.kills === best.kills && cand.ord < best.ord)
    ) {
      best = cand;
    }
  }
  return best;
}

async function loadTallies(db, round) {
  const { results } = await db
    .prepare("SELECT lang_id, kills, saves FROM tallies WHERE round = ?")
    .bind(round)
    .all();
  const map = new Map();
  for (const r of results) map.set(r.lang_id, { kills: r.kills, saves: r.saves });
  return map;
}

/**
 * Resolves every finished round that has not been resolved yet, then returns
 * the full game state. Safe to call from many requests at once: the result of
 * a round only depends on its votes, and INSERT OR IGNORE keeps the first write.
 */
export async function syncGame(env, now = Date.now()) {
  const db = env.DB;
  const start = await gameStart(env);
  const len = roundLength(env);
  const clockRound = Math.max(1, Math.floor((now - start) / len) + 1);

  const { results: done } = await db
    .prepare("SELECT round, eliminated_id, kills, saves, total_votes, resolved_at FROM rounds ORDER BY round")
    .all();
  const eliminated = new Map();
  for (const r of done) if (r.eliminated_id) eliminated.set(r.eliminated_id, r);
  let lastResolved = done.length ? done[done.length - 1].round : 0;

  const alive = () => LANGUAGES.filter((l) => !eliminated.has(l.id)).map((l) => l.id);

  for (let r = lastResolved + 1; r < clockRound; r++) {
    if (alive().length <= 1) break;
    const tallies = await loadTallies(db, r);
    let total = 0;
    for (const t of tallies.values()) total += t.kills + t.saves;
    let loser = null;
    if (total > 0) loser = pickLoser(alive(), tallies, r);
    const row = {
      round: r,
      eliminated_id: loser ? loser.id : null,
      kills: loser ? loser.kills : 0,
      saves: loser ? loser.saves : 0,
      total_votes: total,
      resolved_at: start + r * len,
    };
    await db
      .prepare(
        "INSERT OR IGNORE INTO rounds (round, eliminated_id, kills, saves, total_votes, resolved_at) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind(row.round, row.eliminated_id, row.kills, row.saves, row.total_votes, row.resolved_at)
      .run();
    const stored = await db.prepare("SELECT * FROM rounds WHERE round = ?").bind(r).first();
    done.push(stored);
    if (stored.eliminated_id) eliminated.set(stored.eliminated_id, stored);
    lastResolved = r;
  }

  const aliveIds = alive();
  const over = aliveIds.length <= 1;
  const round = over ? lastResolved : clockRound;
  return {
    start,
    len,
    round,
    roundEndsAt: over ? null : start + round * len,
    over,
    winner: over ? aliveIds[0] : null,
    aliveIds,
    eliminated,
    rounds: done,
  };
}

export async function ipHash(ip, round, salt) {
  const data = new TextEncoder().encode(`${ip}|${round}|${salt}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...(init.headers || {}) },
  });
}
