package store

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

// openTemp opens a store in a fresh temp directory and registers cleanup.
func openTemp(t *testing.T) (*Store, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s, path
}

// rawDB opens a separate handle on the same file for read-back checks.
func rawDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestOpenTwiceUsesWAL(t *testing.T) {
	s, path := openTemp(t)
	if err := s.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("second Open: %v", err)
	}
	t.Cleanup(func() { s2.Close() })

	var mode string
	if err := rawDB(t, path).QueryRow(`PRAGMA journal_mode`).Scan(&mode); err != nil {
		t.Fatalf("PRAGMA journal_mode: %v", err)
	}
	if mode != "wal" {
		t.Errorf("journal_mode = %q, want %q", mode, "wal")
	}
}

func TestLogEvent(t *testing.T) {
	tests := []struct {
		name         string
		events       []Event
		wantSessions int
		wantEvents   int
		wantNullSess int // events whose session_id is NULL
	}{
		{
			name: "same session twice",
			events: []Event{
				{SessionID: "s1", Client: "c", Model: "m", Hits: 2, Status: 200, DurationMS: 10},
				{SessionID: "s1", Client: "c", Model: "m", Hits: 0, Status: 429, DurationMS: 5},
			},
			wantSessions: 1,
			wantEvents:   2,
			wantNullSess: 0,
		},
		{
			name: "empty session id",
			events: []Event{
				{Client: "c", Model: "m", Hits: 1, Status: 200, DurationMS: 3},
			},
			wantSessions: 0,
			wantEvents:   1,
			wantNullSess: 1,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s, path := openTemp(t)
			for _, e := range tt.events {
				if err := s.LogEvent(e); err != nil {
					t.Fatalf("LogEvent: %v", err)
				}
			}
			db := rawDB(t, path)

			var sessions int
			if err := db.QueryRow(`SELECT COUNT(*) FROM sessions`).Scan(&sessions); err != nil {
				t.Fatal(err)
			}
			if sessions != tt.wantSessions {
				t.Errorf("sessions = %d, want %d", sessions, tt.wantSessions)
			}

			var events, nullSess int
			if err := db.QueryRow(`SELECT COUNT(*), COUNT(*) - COUNT(session_id) FROM events`).Scan(&events, &nullSess); err != nil {
				t.Fatal(err)
			}
			if events != tt.wantEvents {
				t.Errorf("events = %d, want %d", events, tt.wantEvents)
			}
			if nullSess != tt.wantNullSess {
				t.Errorf("events with NULL session_id = %d, want %d", nullSess, tt.wantNullSess)
			}
		})
	}
}

func TestLogEventStoresHitsAndStatus(t *testing.T) {
	s, path := openTemp(t)
	if err := s.LogEvent(Event{SessionID: "s1", Client: "c", Model: "m", Hits: 3, Status: 502, DurationMS: 42}); err != nil {
		t.Fatalf("LogEvent: %v", err)
	}

	var hits, status int
	var dur int64
	if err := rawDB(t, path).QueryRow(`SELECT hits, status, duration_ms FROM events`).Scan(&hits, &status, &dur); err != nil {
		t.Fatal(err)
	}
	if hits != 3 || status != 502 || dur != 42 {
		t.Errorf("got hits=%d status=%d duration=%d, want 3 502 42", hits, status, dur)
	}
}

func TestDebugRetention(t *testing.T) {
	s, _ := openTemp(t)
	now := time.Now().UTC()

	rows := []DebugEvent{
		{TS: now.Add(-48 * time.Hour), Client: "c", Model: "m", Original: "{}", Cleaned: "{}", Matches: "[]"},
		{TS: now.Add(-2 * time.Hour), Client: "c", Model: "m", Original: "{}", Cleaned: "{}", Matches: "[]"},
		{Client: "c", Model: "m", Original: "{}", Cleaned: "{}", Matches: "[]"}, // zero TS means now
	}
	for _, r := range rows {
		if err := s.LogDebug(r); err != nil {
			t.Fatalf("LogDebug: %v", err)
		}
	}

	if n, err := s.CountDebug(); err != nil || n != 3 {
		t.Fatalf("CountDebug = %d, %v; want 3", n, err)
	}

	removed, err := s.PurgeDebug(now.Add(-24 * time.Hour))
	if err != nil || removed != 1 {
		t.Fatalf("PurgeDebug = %d, %v; want 1", removed, err)
	}
	if n, err := s.CountDebug(); err != nil || n != 2 {
		t.Fatalf("CountDebug after purge = %d, %v; want 2", n, err)
	}

	removed, err = s.PurgeDebug(now.Add(-24 * time.Hour))
	if err != nil || removed != 0 {
		t.Fatalf("second PurgeDebug = %d, %v; want 0", removed, err)
	}
}

func TestDebugPayloadRoundTrip(t *testing.T) {
	s, path := openTemp(t)
	const original = `{"messages":[{"role":"user","content":"hi"}]}`

	if err := s.LogDebug(DebugEvent{Client: "c", Model: "m", Original: original, Cleaned: "{}", Matches: "[]"}); err != nil {
		t.Fatalf("LogDebug: %v", err)
	}

	var got string
	if err := rawDB(t, path).QueryRow(`SELECT original FROM debug_events`).Scan(&got); err != nil {
		t.Fatal(err)
	}
	if got != original {
		t.Errorf("original = %q, want %q", got, original)
	}
}

func TestClosedStoreReturnsError(t *testing.T) {
	s, _ := openTemp(t)
	if err := s.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	if err := s.LogEvent(Event{Client: "c"}); err == nil {
		t.Error("LogEvent after Close: want error, got nil")
	}
	if err := s.LogDebug(DebugEvent{Original: "{}"}); err == nil {
		t.Error("LogDebug after Close: want error, got nil")
	}
}

func TestShadowEventAndMigration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	raw := rawDB(t, path)
	// Minimal pre-eu06 schema without events.shadow or rule_sets.mode.
	_, err := raw.Exec(`
		CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, ts TEXT NOT NULL DEFAULT (datetime('now')), client TEXT, model TEXT, hits INTEGER NOT NULL DEFAULT 0, status INTEGER, duration_ms INTEGER);
		CREATE TABLE rule_sets (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, all_rules INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
		INSERT INTO rule_sets (name, all_rules) VALUES ('legacy', 0);
	`)
	if err != nil {
		t.Fatalf("seed old db: %v", err)
	}
	raw.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open migrated db: %v", err)
	}
	defer s.Close()

	sets, err := s.ListRuleSets()
	if err != nil {
		t.Fatalf("ListRuleSets: %v", err)
	}
	if len(sets) < 2 || sets[0].Mode != "enforce" {
		t.Fatalf("migrated rule sets = %+v, want legacy with mode enforce", sets)
	}

	ts := time.Now().UTC().Add(-48 * time.Hour)
	if err := s.LogEvent(Event{
		TS:              ts,
		Client:          "pilot",
		Model:           "gpt-4o",
		Hits:            2,
		Status:          200,
		Shadow:          true,
		RuleHits:        []RuleHit{{Name: "email", Label: "EMAIL", Hits: 2}},
		ContextRejected: map[string]int{"fr.nir": 3, "zero": 0},
	}); err != nil {
		t.Fatalf("LogEvent shadow: %v", err)
	}

	db := rawDB(t, path)
	var shadow int
	if err := db.QueryRow(`SELECT shadow FROM events WHERE client = 'pilot'`).Scan(&shadow); err != nil {
		t.Fatal(err)
	}
	if shadow != 1 {
		t.Fatalf("shadow = %d, want 1", shadow)
	}
	var rejRule string
	var rejCount int
	if err := db.QueryRow(`SELECT rule_name, rejected FROM shadow_rejections`).Scan(&rejRule, &rejCount); err != nil {
		t.Fatal(err)
	}
	if rejRule != "fr.nir" || rejCount != 3 {
		t.Fatalf("shadow_rejections = (%q, %d), want (fr.nir, 3)", rejRule, rejCount)
	}

	if _, err := s.PurgeEvents(time.Now().UTC().Add(-24 * time.Hour)); err != nil {
		t.Fatalf("PurgeEvents: %v", err)
	}
	var left int
	if err := db.QueryRow(`SELECT COUNT(*) FROM shadow_rejections`).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Fatalf("shadow_rejections after purge = %d, want 0", left)
	}
}
