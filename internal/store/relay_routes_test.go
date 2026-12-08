package store

import (
	"path/filepath"
	"reflect"
	"testing"
)

func TestRelayRoutes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "r.db")
	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()

	got, err := s.RelayRoutes()
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("empty table: got %v, err %v", got, err)
	}

	db := rawDB(t, path)
	if _, err := db.Exec(`INSERT INTO relay_routes (id, name, target_url) VALUES ('a', 'A', 'http://h:9/api')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO relay_routes (id, name, target_url, methods, rule_set_id, require_key, dry_run, enabled, max_body_kb, timeout_s)
		VALUES ('b', 'B', 'https://x', 'GET,POST', 1, 1, 1, 0, 5, 7)`); err != nil {
		t.Fatal(err)
	}
	got, err = s.RelayRoutes()
	if err != nil || len(got) != 2 {
		t.Fatalf("got %v, err %v", got, err)
	}
	a := got[0]
	if a.ID != "a" || !reflect.DeepEqual(a.Methods, []string{"POST", "PUT", "PATCH"}) || a.RuleSetID != nil ||
		a.RequireKey || a.DryRun || !a.Enabled || a.MaxBodyKB != 1024 || a.TimeoutS != 30 {
		t.Errorf("route a: %+v", a)
	}
	b := got[1]
	if !reflect.DeepEqual(b.Methods, []string{"GET", "POST"}) || b.RuleSetID == nil || *b.RuleSetID != 1 ||
		!b.RequireKey || !b.DryRun || b.Enabled || b.MaxBodyKB != 5 || b.TimeoutS != 7 {
		t.Errorf("route b: %+v", b)
	}
	if a.UseClientSet || b.UseClientSet {
		t.Errorf("use_client_set defaults to off: %+v %+v", a, b)
	}
}

// A file with the relay_routes table from before rl05 gets the column on open; its routes read false.
func TestRelayRoutesMigrateUseClientSet(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	db := rawDB(t, path)
	if _, err := db.Exec(`CREATE TABLE relay_routes (
		id TEXT PRIMARY KEY, name TEXT NOT NULL, target_url TEXT NOT NULL,
		methods TEXT NOT NULL DEFAULT 'POST,PUT,PATCH', rule_set_id INTEGER,
		require_key INTEGER NOT NULL DEFAULT 0, dry_run INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
		max_body_kb INTEGER NOT NULL DEFAULT 1024, timeout_s INTEGER NOT NULL DEFAULT 30,
		created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO relay_routes (id, name, target_url) VALUES ('old', 'Old', 'http://h')`); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s.Close()
	got, err := s.RelayRoutes()
	if err != nil || len(got) != 1 || got[0].UseClientSet {
		t.Fatalf("got %+v, err %v", got, err)
	}
	if _, err := rawDB(t, path).Exec(`UPDATE relay_routes SET use_client_set = 1`); err != nil {
		t.Fatal(err)
	}
	if got, _ = s.RelayRoutes(); !got[0].UseClientSet {
		t.Error("use_client_set = 1 reads false")
	}
}
