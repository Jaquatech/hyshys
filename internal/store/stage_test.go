package store

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestFreshDatabaseHasStageColumn(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)
	var n int
	if err := raw.QueryRow(`SELECT COUNT(*) FROM rules WHERE stage <> 'pre'`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("non-pre rows = %d, %v", n, err)
	}
	rows, err := s.ListRules()
	if err != nil || len(rows) == 0 {
		t.Fatalf("ListRules: %v (%d rows)", err, len(rows))
	}
	for _, r := range rows {
		if r.Stage != wantBuiltinStage(r.Pattern) {
			t.Errorf("row %s stage = %q", r.Pattern, r.Stage)
		}
	}
}

func wantBuiltinStage(pattern string) string {
	if pattern == "secret_unknown" || pattern == "secret_unknown_any" {
		return "post"
	}
	return "pre"
}

func TestSeedCorrectsBuiltinPostStage(t *testing.T) {
	s, path := openTemp(t)
	s.Close()
	raw := rawDB(t, path)
	if _, err := raw.Exec(`UPDATE rules SET stage = 'pre', enabled = 0 WHERE kind = 'builtin'`); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(`UPDATE rules SET enabled = 1 WHERE pattern = 'secret_unknown'`); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(`INSERT INTO rules(name, kind, pattern, label, enabled, stage) VALUES ('Mine', 'regex', 'x+', 'X', 1, 'post')`); err != nil {
		t.Fatal(err)
	}
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	rows, err := s2.ListRules()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		switch {
		case r.Name == "Mine":
			if r.Stage != "post" || !r.Enabled {
				t.Errorf("custom rule changed: %+v", r)
			}
		case r.Kind == "builtin":
			if r.Stage != wantBuiltinStage(r.Pattern) {
				t.Errorf("row %s stage = %q", r.Pattern, r.Stage)
			}
			if r.Enabled != (r.Pattern == "secret_unknown") {
				t.Errorf("row %s enabled = %v", r.Pattern, r.Enabled)
			}
		}
	}
}

func TestMigrationAddsStageColumnAsPre(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(preRulePacksSchema); err != nil {
		t.Fatal(err)
	}
	old.Close()
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	rows, err := s.ListRules()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if r.Stage != wantBuiltinStage(r.Pattern) {
			t.Errorf("row %s stage = %q", r.Pattern, r.Stage)
		}
	}
	raw := rawDB(t, path)
	if _, err := raw.Exec(`UPDATE rules SET stage = 'post' WHERE name = 'Mine'`); err != nil {
		t.Fatal(err)
	}
	rows, _ = s.ListRules()
	for _, r := range rows {
		if r.Kind != "builtin" && (r.Name == "Mine") != (r.Stage == "post") {
			t.Errorf("row %s stage = %q", r.Name, r.Stage)
		}
	}
}
