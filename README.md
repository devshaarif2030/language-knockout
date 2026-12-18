# Language Knockout

The internet votes one language off Earth every 12 hours. Kill one or save yours. The last language standing wins.

Runs on Cloudflare's free tier: Pages (static site), Pages Functions (API), D1 (database), and Turnstile (bot check).

## How the game works

- 108 languages: the main national or most spoken language of every region, plus Latin and Esperanto for fun. Each visitor gets one vote per round: **Kill** or **Save**.
- Score = kills minus saves. When the round ends, the highest score is eliminated.
- Ties go to the language with more kills, then to a roster order that rotates every round.
- Rounds with zero votes are skipped. Last language standing wins.
- Limits: one vote per browser per round, and at most `VOTES_PER_IP` votes per network per round.

Rounds are resolved lazily: the first request after a round ends resolves it. No cron needed.

## Deploy (one time)

1. **D1 database:** Cloudflare dashboard > Storage & Databases > D1 > Create > name it `language-knockout`. Open its Console tab, paste everything in `migrations/0001_init.sql` and run it. Copy the database ID into `wrangler.toml` (`database_id`).
2. **Turnstile (optional but recommended):** Cloudflare dashboard > Turnstile > Add widget for your domain. Put the site key in `wrangler.toml` under `[vars]` as `TURNSTILE_SITE_KEY`.
3. **Pages project:** Workers & Pages > Create > Pages > Connect to Git > pick this repo. Framework preset: None. Build command: empty. Output directory: `public`. Name the project `language-knockout`.
4. **Secrets:** in the Pages project > Settings > Variables and Secrets, add as *Secret*:
   - `SALT`: any long random string
   - `TURNSTILE_SECRET`: the Turnstile secret key
5. **Launch time:** add `GAME_START` under `[vars]` (for example `2026-12-19T15:00:00Z`) so round 1 starts when you launch. Without it, the game starts on the first visit.

Every push to `main` redeploys.

## Free-tier budget

- Static files are unlimited. Only `/api/*` calls count toward the 100,000 Functions requests a day.
- The page polls `/api/state` once a minute and only while the tab is visible, and the state is edge-cached for 10 seconds.
- Each vote writes about 2 rows to D1 (100,000 row writes a day on free).

## Run locally

```bash
npm install
npm run db:local
npx wrangler pages dev --binding ROUND_HOURS=0.01   # 36-second rounds for testing
```

## Config (`wrangler.toml` [vars])

| Name | Default | What it does |
| --- | --- | --- |
| `ROUND_HOURS` | `12` | Round length |
| `VOTES_PER_IP` | `8` | Max votes per network per round |
| `GAME_START` | first visit | ISO time when round 1 starts |
| `TURNSTILE_SITE_KEY` | none | Turns on the bot check |
