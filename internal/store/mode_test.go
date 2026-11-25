package store

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// modeRow reads mode and route_id of one event as text; route_id NULL reads as "<null>".
func modeRow(t *testing.T, db *sql.DB, id int) (mode, route string) {
	t.Helper()
	var r sql.NullString
	if err := db.QueryRow(`SELECT mode, route_id FROM events WHERE id = ?`, id).Scan(&mode, &r); err != nil {
		t.Fatalf("read event %d: %v", id, err)
	}
	if !r.Valid {
		return mode, "<null>"
	}
	return mode, r.String
}

func TestEventsHaveModeAndRouteColumns(t *testing.T) {
	_, path := openTemp(t)
	db := rawDB(t, path)
	cols := columnNames(t, db, "events")
	for _, want := range []string{"mode", "route_id"} {
		found := false
		for _, c := range cols {
			found = found || c == want
		}
		if !found {
			t.Errorf("events has no %s column: %v", want, cols)
		}
	}
}

func TestLogEventWritesLLMModeWithoutRoute(t *testing.T) {
	s, path := openTemp(t)
	cases := []struct {
		name string
		ev   Event
	}{
		{"ok", Event{Client: "c", Model: "m", Status: 200, DurationMS: 5}},
		{"rejected", Event{Client: "c", Status: 400, Error: "rejected", ErrorDetail: "body is not valid JSON"}},
		{"session", Event{SessionID: "s1", Client: "c", Hits: 3, Status: 502, Error: "upstream_unreachable"}},
	}
	for _, tc := range cases {
		if err := s.LogEvent(tc.ev); err != nil {
			t.Fatalf("%s: LogEvent: %v", tc.name, err)
		}
	}

	db := rawDB(t, path)
	for id := 1; id <= len(cases); id++ {
		if mode, route := modeRow(t, db, id); mode != "llm" || route != "<null>" {
			t.Errorf("event %d (%s) mode, route = %q, %q; want llm, <null>", id, cases[id-1].name, mode, route)
		}
	}
}

func TestMigratedEventsGetLLMModeAndKeepIt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(oldSchema); err != nil {
		t.Fatalf("old schema: %v", err)
	}
	if _, err := old.Exec(`INSERT INTO events(client, model, hits, status, duration_ms) VALUES ('c','m',0,200,1)`); err != nil {
		t.Fatalf("old row: %v", err)
	}
	old.Close()

	// Open twice: the second open must not fail or change the existing row.
	for i := 0; i < 2; i++ {
		s, err := Open(path)
		if err != nil {
			t.Fatalf("Open %d: %v", i+1, err)
		}
		s.Close()
	}

	db := rawDB(t, path)
	if mode, route := modeRow(t, db, 1); mode != "llm" || route != "<null>" {
		t.Errorf("migrated row mode, route = %q, %q; want llm, <null>", mode, route)
	}
}
