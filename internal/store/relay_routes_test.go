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
}
