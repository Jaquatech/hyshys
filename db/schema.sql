PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Rule packs installed by the proxy at start (embedded packs and HYSHYS_PACK_DIR). One row per pack id.
CREATE TABLE IF NOT EXISTS rule_packs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  pack         TEXT NOT NULL UNIQUE,      -- pack id, e.g. country-fi
  version      TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT '',
  title        TEXT NOT NULL DEFAULT '',  -- English title (first available language when none)
  reviewed     INTEGER NOT NULL DEFAULT 0,
  installed_at TEXT NOT NULL DEFAULT (datetime('now')),
  pack_json    TEXT NOT NULL DEFAULT ''   -- serialized spec.Pack JSON (eu05a2)
);

-- A pack rule is a row with kind 'builtin', spec_id set, pattern and name = the spec id. The proxy adds the
-- pack columns to an existing table on open (internal/store/migrate.go); the admin API must work without them.
CREATE TABLE IF NOT EXISTS rules (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('builtin','regex','keyword')),
  pattern   TEXT NOT NULL,
  label     TEXT NOT NULL,            -- placeholder label, e.g. EMAIL
  enabled   INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  pack_id    INTEGER,                 -- rule_packs.id for a pack rule, else NULL
  spec_id    TEXT,                    -- spec id (fi.hetu) for a pack rule, else NULL
  country    TEXT,
  category   TEXT,
  confidence TEXT,
  retired    INTEGER NOT NULL DEFAULT 0, -- 1: the spec is gone from every pack; the row is kept, never enabled
  display_name TEXT NOT NULL DEFAULT '', -- pack rule: the spec's list name ('' when it has none)
  title        TEXT NOT NULL DEFAULT '', -- pack rule: the spec's English title
  stage        TEXT NOT NULL DEFAULT 'pre' CHECK (stage IN ('pre','post')) -- post rules run after all pre rules
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  client     TEXT,
  model      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,  -- UI polls on this id
  session_id TEXT REFERENCES sessions(id),
  ts         TEXT NOT NULL DEFAULT (datetime('now')),
  client     TEXT,
  model      TEXT,
  hits       INTEGER NOT NULL DEFAULT 0,
  status     INTEGER,
  duration_ms INTEGER,
  upstream   TEXT,   -- host of the upstream, e.g. api.openai.com (no scheme, path or user info)
  error      TEXT,   -- NULL when ok, else upstream_unreachable, upstream_timeout, upstream_4xx, upstream_5xx, rejected or not_implemented
  error_detail TEXT,  -- NULL when none; short reason, at most 200 characters, metadata only (never request or reply content)
  mode       TEXT NOT NULL DEFAULT 'llm', -- which listener kind handled the request: llm (chat proxy) or relay (future)
  route_id   TEXT,    -- NULL for llm events; the route of a relay event (future)
  rule_set   TEXT     -- name of the rule set applied to the request; NULL when unknown (old rows, refusals before scrubbing)
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

-- Hits per rule for one event. Rule names and labels only, never matched text.
CREATE TABLE IF NOT EXISTS event_rules (
  event_id  INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  rule_name TEXT NOT NULL,
  label     TEXT NOT NULL,
  hits      INTEGER NOT NULL,
  PRIMARY KEY (event_id, rule_name)
);
CREATE INDEX IF NOT EXISTS idx_event_rules_name ON event_rules(rule_name);

-- Debug dry-runs. Holds prompt text, so it is purged by retention (HYSHYS_DEBUG_RETENTION_HOURS).
-- Never store request headers or API keys here: payload and match data only.
CREATE TABLE IF NOT EXISTS debug_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,  -- UI polls on this id
  ts           TEXT NOT NULL DEFAULT (datetime('now')),
  client       TEXT,
  model        TEXT,
  original     TEXT NOT NULL,   -- JSON: messages as received
  cleaned      TEXT NOT NULL,   -- JSON: messages as they would be sent upstream
  matches      TEXT NOT NULL    -- JSON: [{rule_id, rule_name, label, placeholder, start, end}]
);
CREATE INDEX IF NOT EXISTS idx_debug_events_ts ON debug_events(ts);

-- Rule sets: which rules a client's prompts are cleaned with. The set named 'default' (all_rules = 1) is
-- used for clients without an assignment. A set with all_rules = 1 holds every rule; its rule_set_rules
-- rows are ignored. Other sets hold exactly their rule_set_rules rows.
CREATE TABLE IF NOT EXISTS rule_sets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  all_rules   INTEGER NOT NULL DEFAULT 0,
  sensitivity TEXT NOT NULL DEFAULT 'balanced', -- strict, balanced (default), or quiet
  label_mode  TEXT NOT NULL DEFAULT '',         -- '', 'category', or 'specific'
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rule_set_rules (
  rule_set_id INTEGER NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
  rule_id     INTEGER NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  PRIMARY KEY (rule_set_id, rule_id)
);

-- Client name (as resolved by the proxy, exact match) to the rule set used for its requests.
CREATE TABLE IF NOT EXISTS client_rule_sets (
  client      TEXT PRIMARY KEY,
  rule_set_id INTEGER NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE
);

-- Proxy API keys issued in the admin UI. Only the SHA-256 hex of the full key is stored (key_hash); key_prefix is
-- the first 8 characters, for display. Revoked keys keep their row with revoked_at set. Never store the full key.
CREATE TABLE IF NOT EXISTS client_keys (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  client       TEXT NOT NULL,                      -- client name, 1 to 64 of a-z A-Z 0-9 . _ -
  label        TEXT NOT NULL DEFAULT '',
  key_hash     TEXT NOT NULL UNIQUE,               -- lowercase hex SHA-256 of the full key
  key_prefix   TEXT NOT NULL,                      -- first 8 characters of the key, display only
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT,                               -- written by the proxy, at most once a minute per key
  revoked_at   TEXT                                -- NULL while the key is active
);
CREATE INDEX IF NOT EXISTS idx_client_keys_client ON client_keys(client);

-- Platform settings, one row per key. A missing row means the default. require_api_key: value 1 = requests
-- without a valid proxy key are rejected with 401; 0 (or no row) = off. The admin API writes it, the proxy reads it.
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Admin sign-in (admin API only). Sign-in is enforced while at least one user exists; with no users the API is open.
-- password_hash: scrypt$N$r$p$salt$hash (ui/src/auth/password.ts). Never returned by the API.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','viewer')),
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

-- One row per signed-in browser. token_hash is the lowercase hex SHA-256 of the cookie value; the token itself is
-- never stored. Sessions expire 7 days after creation (expires_at, UTC text).
CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at   TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);

-- Relay routes (admin API, plan section "Relay Mode"): a fixed target URL per route id, cleaned with a rule set.
-- rule_set_id NULL = the default rule set. No foreign key: the admin API nulls it when a set is deleted.
-- Events of a route keep route_id after the route is deleted.
CREATE TABLE IF NOT EXISTS relay_routes (
  id          TEXT PRIMARY KEY,                       -- slug: 1-40 of a-z 0-9 -, starts with a letter or digit
  name        TEXT NOT NULL,                          -- 1-80 characters
  target_url  TEXT NOT NULL,                          -- http(s) base URL, no user info, query or fragment, no trailing /
  methods     TEXT NOT NULL DEFAULT 'POST,PUT,PATCH', -- comma separated subset of GET,POST,PUT,PATCH,DELETE
  rule_set_id INTEGER,
  require_key INTEGER NOT NULL DEFAULT 0,
  dry_run     INTEGER NOT NULL DEFAULT 0,
  enabled     INTEGER NOT NULL DEFAULT 1,
  max_body_kb INTEGER NOT NULL DEFAULT 1024,          -- 1 to 10240
  timeout_s   INTEGER NOT NULL DEFAULT 30,            -- 1 to 300
  use_client_set INTEGER NOT NULL DEFAULT 0,          -- rl05: follow the caller's rule set when its key names a client with one
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Per-rule-set allowlist entries (eu05a2). Applied in addition to the global settings allowlist.
CREATE TABLE IF NOT EXISTS rule_set_allowlist (
  rule_set_id INTEGER NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
  entry       TEXT NOT NULL,
  PRIMARY KEY (rule_set_id, entry)
);

-- Profiles (eu05a2): declarative country/domain/sensitivity policies that resolve into ordinary rule sets.
CREATE TABLE IF NOT EXISTS profiles (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL UNIQUE COLLATE NOCASE,
  json                TEXT NOT NULL,
  applied_rule_set_id INTEGER REFERENCES rule_sets(id) ON DELETE SET NULL,
  modified            INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Configuration audit log (eu05a2): metadata only, never prompt text or secrets.
CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL DEFAULT (datetime('now')),
  user   TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  object TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log(at);

-- Test lab cases (admin API, tl02): a saved test for the relay listener, run by the proxy's /testlab/* calls.
-- No column for a token or key: the Authorization value and the HysHys key are passed through at start only.
-- route_id is the relay route id as text, no foreign key (the route may be created later or deleted).
CREATE TABLE IF NOT EXISTS testlab_cases (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,      -- 1-80 characters
  route_id   TEXT NOT NULL,
  message    TEXT NOT NULL,                            -- the example message, JSON text
  fields     TEXT NOT NULL DEFAULT '[]',               -- JSON array of {path, type, ...generator parameters}
  id_field   TEXT NOT NULL DEFAULT '',                 -- JSON path for the message id, '' = none
  per_minute INTEGER NOT NULL DEFAULT 60,              -- 1 to 600
  total      INTEGER NOT NULL DEFAULT 100,             -- 1 to 10000
  seed       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Upstreams for AI mode model routing (admin API). api_key_enc holds AES-256-GCM ciphertext encrypted with
-- HYSHYS_MASTER_KEY (bound to id as AAD), or '' when no key is set; never exported or returned by the API.
CREATE TABLE IF NOT EXISTS upstreams (
  id              TEXT PRIMARY KEY,               -- slug: 1-40 of a-z 0-9 -, starts with a letter or digit
  name            TEXT NOT NULL,                  -- 1-80 characters
  base_url        TEXT NOT NULL,                  -- http(s) base URL, no user info, query or fragment, no trailing /
  api_key_enc     TEXT NOT NULL DEFAULT '',       -- v1:<nonce_hex>:<ciphertext_and_tag_hex>, or '' when none
  max_concurrent  INTEGER NOT NULL DEFAULT 0,     -- 0 = unlimited; 1 to 256 = max simultaneous in-flight requests
  max_queue       INTEGER NOT NULL DEFAULT 32,    -- 0 to 1000 = max waiting requests when max_concurrent > 0
  queue_timeout_s INTEGER NOT NULL DEFAULT 60,    -- 1 to 300 = max wait seconds in queue before 503
  enabled         INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Model routes (admin API): maps a model pattern (exact, prefix*, or *) to an upstream, with an optional
-- rule_set_id override (NULL = follow the caller's client rule set). No foreign key on rule_set_id: nulled on set delete.
CREATE TABLE IF NOT EXISTS model_routes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern     TEXT NOT NULL UNIQUE,               -- 1-120 printable non-space ASCII chars; * allowed only at end
  upstream_id TEXT NOT NULL REFERENCES upstreams(id) ON DELETE RESTRICT,
  rule_set_id INTEGER,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Per-rule-set allowlist entries (eu05a2). Applied in addition to the global settings allowlist.
CREATE TABLE IF NOT EXISTS rule_set_allowlist (
  rule_set_id INTEGER NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
  entry       TEXT NOT NULL,
  PRIMARY KEY (rule_set_id, entry)
);

-- Profiles (eu05a2): declarative country/domain/sensitivity policies that resolve into ordinary rule sets.
CREATE TABLE IF NOT EXISTS profiles (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL UNIQUE COLLATE NOCASE,
  json                TEXT NOT NULL,
  applied_rule_set_id INTEGER REFERENCES rule_sets(id) ON DELETE SET NULL,
  modified            INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Configuration audit log (eu05a2): metadata only, never prompt text or secrets.
CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL DEFAULT (datetime('now')),
  user   TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  object TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log(at);
