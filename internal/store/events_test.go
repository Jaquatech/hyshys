package store

import (
	"database/sql"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

// oldSchema is the schema before upstream, error and event_rules existed.
const oldSchema = `
PRAGMA journal_mode = WAL;
CREATE TABLE rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('builtin','regex','keyword')),
  pattern TEXT NOT NULL,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  client TEXT,
  model TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT REFERENCES sessions(id),
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  client TEXT,
  model TEXT,
  hits INTEGER NOT NULL DEFAULT 0,
  status INTEGER,
  duration_ms INTEGER
);
CREATE INDEX idx_events_ts ON events(ts);
CREATE TABLE debug_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  client TEXT,
  model TEXT,
  original TEXT NOT NULL,
  cleaned TEXT NOT NULL,
  matches TEXT NOT NULL
);
CREATE INDEX idx_debug_events_ts ON debug_events(ts);
`

// columnNames returns the column names of table in order.
func columnNames(t *testing.T, db *sql.DB, table string) []string {
	t.Helper()
	rows, err := db.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		t.Fatalf("table_info: %v", err)
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var cid, notNull, pk int
		var name, typ, dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			t.Fatal(err)
		}
		names = append(names, name.String)
	}
	return names
}

func tableExists(t *testing.T, db *sql.DB, name string) bool {
	t.Helper()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE name = ?`, name).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

func TestOpenMigratesOldDatabaseWithoutDataLoss(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(oldSchema); err != nil {
		t.Fatalf("old schema: %v", err)
	}
	if _, err := old.Exec(`INSERT INTO events(client, model, hits, status, duration_ms) VALUES ('c','m',2,200,7)`); err != nil {
		t.Fatalf("old row: %v", err)
	}
	old.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open old database: %v", err)
	}
	t.Cleanup(func() { s.Close() })

	db := rawDB(t, path)
	if got := columnNames(t, db, "events"); !reflect.DeepEqual(got, []string{
		"id", "session_id", "ts", "client", "model", "hits", "status", "duration_ms", "upstream", "error", "error_detail",
		"mode", "route_id", "rule_set", "shadow",
	}) {
		t.Errorf("events columns = %v", got)
	}
	if !tableExists(t, db, "event_rules") {
		t.Error("event_rules table missing after migration")
	}

	var client, model string
	var hits, status int
	var dur int64
	if err := db.QueryRow(`SELECT client, model, hits, status, duration_ms FROM events WHERE id = 1`).
		Scan(&client, &model, &hits, &status, &dur); err != nil {
		t.Fatalf("old row lost: %v", err)
	}
	if client != "c" || model != "m" || hits != 2 || status != 200 || dur != 7 {
		t.Errorf("old row = %s %s %d %d %d, want c m 2 200 7", client, model, hits, status, dur)
	}
	var ruleSet sql.NullString
	if err := db.QueryRow(`SELECT rule_set FROM events WHERE id = 1`).Scan(&ruleSet); err != nil {
		t.Fatal(err)
	}
	if ruleSet.Valid {
		t.Errorf("old row rule_set = %q, want NULL", ruleSet.String)
	}
}

func TestLogEventStoresRuleSet(t *testing.T) {
	s, path := openTemp(t)
	if err := s.LogEvent(Event{Client: "c", Mode: "relay", RouteID: "r1", RuleSet: "small"}); err != nil {
		t.Fatal(err)
	}
	if err := s.LogEvent(Event{Client: "c"}); err != nil {
		t.Fatal(err)
	}
	db := rawDB(t, path)
	var first, second sql.NullString
	if err := db.QueryRow(`SELECT rule_set FROM events WHERE id = 1`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT rule_set FROM events WHERE id = 2`).Scan(&second); err != nil {
		t.Fatal(err)
	}
	if first.String != "small" || second.Valid {
		t.Errorf("rule_set = %v / %v, want small / NULL", first, second)
	}
}

func TestMigrationMatchesFreshSchema(t *testing.T) {
	_, freshPath := openTemp(t)
	migratedPath := filepath.Join(t.TempDir(), "migrated.db")
	old, err := sql.Open("sqlite", migratedPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(oldSchema); err != nil {
		t.Fatal(err)
	}
	old.Close()
	m, err := Open(migratedPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { m.Close() })

	a, b := rawDB(t, freshPath), rawDB(t, migratedPath)
	if got, want := columnNames(t, b, "events"), columnNames(t, a, "events"); !reflect.DeepEqual(got, want) {
		t.Errorf("migrated events columns = %v, fresh = %v", got, want)
	}
	if got, want := columnNames(t, b, "event_rules"), columnNames(t, a, "event_rules"); !reflect.DeepEqual(got, want) {
		t.Errorf("migrated event_rules columns = %v, fresh = %v", got, want)
	}
}

func TestOpenTwiceAfterMigrationIsSafe(t *testing.T) {
	path := filepath.Join(t.TempDir(), "again.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(oldSchema); err != nil {
		t.Fatal(err)
	}
	old.Close()
	for i := 0; i < 2; i++ {
		s, err := Open(path)
		if err != nil {
			t.Fatalf("Open %d: %v", i, err)
		}
		s.Close()
	}
}

func TestLogEventWritesRuleHits(t *testing.T) {
	s, path := openTemp(t)
	err := s.LogEvent(Event{
		SessionID: "s1", Client: "c", Model: "m", Hits: 3, Status: 200, DurationMS: 5,
		Upstream: "api.example.com",
		RuleHits: []RuleHit{{Name: "email", Label: "EMAIL", Hits: 2}, {Name: "ipv4", Label: "IPV4", Hits: 1}},
	})
	if err != nil {
		t.Fatalf("LogEvent: %v", err)
	}

	db := rawDB(t, path)
	var events int
	if err := db.QueryRow(`SELECT COUNT(*) FROM events`).Scan(&events); err != nil || events != 1 {
		t.Fatalf("events = %d, %v; want 1", events, err)
	}
	rows, err := db.Query(`SELECT rule_name, label, hits FROM event_rules WHERE event_id = 1 ORDER BY rule_name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []RuleHit
	for rows.Next() {
		var rh RuleHit
		if err := rows.Scan(&rh.Name, &rh.Label, &rh.Hits); err != nil {
			t.Fatal(err)
		}
		got = append(got, rh)
	}
	want := []RuleHit{{Name: "email", Label: "EMAIL", Hits: 2}, {Name: "ipv4", Label: "IPV4", Hits: 1}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("event_rules = %+v, want %+v", got, want)
	}
}

func TestLogEventEmptyUpstreamAndErrorAreNull(t *testing.T) {
	s, path := openTemp(t)
	if err := s.LogEvent(Event{Client: "c", Model: "m", Status: 200}); err != nil {
		t.Fatal(err)
	}
	if err := s.LogEvent(Event{Client: "c", Model: "m", Status: 502, Upstream: "h", Error: "upstream_unreachable"}); err != nil {
		t.Fatal(err)
	}

	var upNull, errNull int
	if err := rawDB(t, path).QueryRow(
		`SELECT COUNT(*) - COUNT(upstream), COUNT(*) - COUNT(error) FROM events WHERE id = 1`,
	).Scan(&upNull, &errNull); err != nil {
		t.Fatal(err)
	}
	if upNull != 1 || errNull != 1 {
		t.Errorf("first event: upstream NULL = %d, error NULL = %d; want 1 and 1", upNull, errNull)
	}

	var up, errText string
	if err := rawDB(t, path).QueryRow(`SELECT upstream, error FROM events WHERE id = 2`).Scan(&up, &errText); err != nil {
		t.Fatal(err)
	}
	if up != "h" || errText != "upstream_unreachable" {
		t.Errorf("second event = %q %q", up, errText)
	}
}

func TestTruncateDetail(t *testing.T) {
	long := strings.Repeat("é", MaxDetailRunes+5) // 2 bytes per character: a byte cut would split one
	tests := []struct {
		name string
		in   string
		want string
	}{
		{"plain text is kept", "model 'x' not found", "model 'x' not found"},
		{"newlines and tabs become spaces", "bad\nthing\there", "bad thing here"},
		{"surrounding space is trimmed", "  \n bad \t ", "bad"},
		{"empty stays empty", "", ""},
		{"exactly the limit is kept", strings.Repeat("a", MaxDetailRunes), strings.Repeat("a", MaxDetailRunes)},
		{"longer text is cut to the limit", strings.Repeat("a", MaxDetailRunes+1), strings.Repeat("a", MaxDetailRunes)},
		{"cut lands on a rune boundary", long, strings.Repeat("é", MaxDetailRunes)},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := TruncateDetail(tt.in); got != tt.want {
				t.Errorf("TruncateDetail = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestLogEventStoresErrorDetail(t *testing.T) {
	s, path := openTemp(t)
	long := strings.Repeat("é", MaxDetailRunes+10)
	if err := s.LogEvent(Event{Client: "c", Status: 404, Error: "upstream_4xx", ErrorDetail: "model 'x'\nnot found"}); err != nil {
		t.Fatal(err)
	}
	if err := s.LogEvent(Event{Client: "c", Status: 400, Error: "rejected", ErrorDetail: long}); err != nil {
		t.Fatal(err)
	}
	if err := s.LogEvent(Event{Client: "c", Status: 200}); err != nil {
		t.Fatal(err)
	}

	db := rawDB(t, path)
	var first, second string
	if err := db.QueryRow(`SELECT error_detail FROM events WHERE id = 1`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT error_detail FROM events WHERE id = 2`).Scan(&second); err != nil {
		t.Fatal(err)
	}
	if first != "model 'x' not found" {
		t.Errorf("first detail = %q, want the newline replaced", first)
	}
	if want := strings.Repeat("é", MaxDetailRunes); second != want {
		t.Errorf("second detail has %d characters, want %d cut at a rune boundary", utf8.RuneCountInString(second), MaxDetailRunes)
	}

	var nulls int
	if err := db.QueryRow(`SELECT COUNT(*) FROM events WHERE id = 3 AND error_detail IS NULL`).Scan(&nulls); err != nil {
		t.Fatal(err)
	}
	if nulls != 1 {
		t.Error("empty detail is not stored as NULL")
	}
}

func TestDeletingEventRemovesRuleHits(t *testing.T) {
	s, path := openTemp(t)
	if err := s.LogEvent(Event{Client: "c", RuleHits: []RuleHit{{Name: "email", Label: "EMAIL", Hits: 1}}}); err != nil {
		t.Fatal(err)
	}

	// Foreign keys are per connection: this handle turns them on like Open does.
	db := rawDB(t, path)
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`PRAGMA foreign_keys = ON`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`DELETE FROM events`); err != nil {
		t.Fatalf("delete event: %v", err)
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM event_rules`).Scan(&n); err != nil || n != 0 {
		t.Errorf("event_rules after delete = %d, %v; want 0", n, err)
	}
}

func TestStoreConnectionHasForeignKeysOn(t *testing.T) {
	s, _ := openTemp(t)
	var on int
	if err := s.db.QueryRow(`PRAGMA foreign_keys`).Scan(&on); err != nil || on != 1 {
		t.Errorf("foreign_keys = %d, %v; want 1", on, err)
	}
}
