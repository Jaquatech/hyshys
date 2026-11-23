PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS rules (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('builtin','regex','keyword')),
  pattern   TEXT NOT NULL,
  label     TEXT NOT NULL,            -- placeholder label, e.g. EMAIL
  enabled   INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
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
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
