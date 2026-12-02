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
	if err := raw.QueryRow(`SELECT COUNT(*) FROM rules WHERE stage <> 'pre'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("non-pre rows = %d, %v", n, err)
	}
	rows, err := s.ListRules()
	if err != nil || len(rows) == 0 {
		t.Fatalf("ListRules: %v (%d rows)", err, len(rows))
	}
	for _, r := range rows {
		if r.Stage != "pre" {
			t.Errorf("row %s stage = %q", r.Pattern, r.Stage)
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
		if r.Stage != "pre" {
			t.Errorf("row %s stage = %q, want pre", r.Pattern, r.Stage)
		}
	}
	raw := rawDB(t, path)
	if _, err := raw.Exec(`UPDATE rules SET stage = 'post' WHERE name = 'Mine'`); err != nil {
		t.Fatal(err)
	}
	rows, _ = s.ListRules()
	for _, r := range rows {
		if (r.Name == "Mine") != (r.Stage == "post") {
			t.Errorf("row %s stage = %q", r.Name, r.Stage)
		}
	}
}
