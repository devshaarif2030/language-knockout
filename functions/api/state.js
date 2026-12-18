import { LANGUAGES } from "../../lib/languages.js";
import { syncGame, json } from "../../lib/game.js";

export async function onRequestGet({ env, request, waitUntil }) {
  // Short edge cache so a traffic spike does not burn the D1 free tier.
  const cache = caches.default;
  const cacheKey = new Request(new URL("/api/state?v=1", request.url).toString());
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const g = await syncGame(env);
  const db = env.DB;

  const { results: tallyRows } = await db
    .prepare("SELECT lang_id, kills, saves FROM tallies WHERE round = ?")
    .bind(g.round)
    .all();
  const live = new Map(tallyRows.map((r) => [r.lang_id, r]));

  const { results: feed } = await db
    .prepare("SELECT lang_id, kind, voter_lang, created_at FROM votes ORDER BY id DESC LIMIT 30")
    .all();
  const totals = await db
    .prepare(
      "SELECT COALESCE(SUM(kills + saves), 0) AS round_votes FROM tallies WHERE round = ?"
    )
    .bind(g.round)
    .first();

  const languages = LANGUAGES.map((l) => {
    const e = g.eliminated.get(l.id);
    const t = live.get(l.id);
    return {
      ...l,
      alive: !e,
      eliminatedRound: e ? e.round : null,
      kills: !e && t ? t.kills : 0,
      saves: !e && t ? t.saves : 0,
    };
  });

  const lastReveal = [...g.rounds].reverse().find((r) => r.round < g.round || g.over) || null;

  const body = {
    now: Date.now(),
    round: g.round,
    roundEndsAt: g.roundEndsAt,
    roundHours: g.len / 3600000,
    over: g.over,
    winner: g.winner,
    aliveCount: g.aliveIds.length,
    languages,
    graveyard: g.rounds
      .filter((r) => r.eliminated_id)
      .map((r) => ({ round: r.round, id: r.eliminated_id, kills: r.kills, saves: r.saves, at: r.resolved_at }))
      .reverse(),
    lastReveal,
    feed,
    totals: { roundVotes: totals.round_votes },
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
  };

  const res = json(body, { headers: { "cache-control": "public, max-age=10" } });
  waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
