-- Language Knockout schema
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round INTEGER NOT NULL,
  client_id TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  lang_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('kill', 'save')),
  voter_lang TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS votes_round_client ON votes (round, client_id);
CREATE INDEX IF NOT EXISTS votes_round_ip ON votes (round, ip_hash);
CREATE INDEX IF NOT EXISTS votes_round_lang ON votes (round, lang_id);

CREATE TABLE IF NOT EXISTS rounds (
  round INTEGER PRIMARY KEY,
  eliminated_id TEXT,
  kills INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  total_votes INTEGER NOT NULL DEFAULT 0,
  resolved_at INTEGER NOT NULL
);

-- Running totals per round, so reads stay cheap on the D1 free tier.
CREATE TABLE IF NOT EXISTS tallies (
  round INTEGER NOT NULL,
  lang_id TEXT NOT NULL,
  kills INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (round, lang_id)
);
