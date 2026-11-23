package store

import (
	"reflect"
	"testing"
)

func TestListRulesSeedsBuiltins(t *testing.T) {
	s, _ := openTemp(t)

	got, err := s.ListRules()
	if err != nil {
		t.Fatalf("ListRules: %v", err)
	}
	want := []RuleRow{
		{ID: 1, Name: "Email address", Kind: "builtin", Pattern: "email", Label: "EMAIL", Enabled: true},
		{ID: 2, Name: "IPv4 address", Kind: "builtin", Pattern: "ipv4", Label: "IPV4", Enabled: true},
		{ID: 3, Name: "Phone number", Kind: "builtin", Pattern: "phone", Label: "PHONE", Enabled: true},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ListRules() = %+v, want %+v", got, want)
	}
}

func TestReopenDoesNotDuplicateBuiltins(t *testing.T) {
	s, path := openTemp(t)
	s.Close()

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer s2.Close()

	got, err := s2.ListRules()
	if err != nil {
		t.Fatalf("ListRules: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("ListRules() returned %d rows after reopen, want 3", len(got))
	}
}

func TestReopenKeepsDisabledBuiltin(t *testing.T) {
	s, path := openTemp(t)
	if _, err := s.db.Exec(`UPDATE rules SET enabled = 0 WHERE pattern = 'email'`); err != nil {
		t.Fatalf("disable email: %v", err)
	}
	s.Close()

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer s2.Close()

	got, err := s2.ListRules()
	if err != nil {
		t.Fatalf("ListRules: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("ListRules() returned %d rows, want 3", len(got))
	}
	if got[0].Pattern != "email" || got[0].Enabled {
		t.Fatalf("email row = %+v, want pattern email and disabled", got[0])
	}
}

func TestListRulesReturnsCustomRowAfterBuiltins(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)
	if _, err := raw.Exec(
		`INSERT INTO rules(name, kind, pattern, label) VALUES ('Project id', 'regex', 'PROJ-\d{4}', 'PROJECT')`,
	); err != nil {
		t.Fatalf("insert custom rule: %v", err)
	}

	got, err := s.ListRules()
	if err != nil {
		t.Fatalf("ListRules: %v", err)
	}
	if len(got) != 4 {
		t.Fatalf("ListRules() returned %d rows, want 4", len(got))
	}
	custom := got[3]
	want := RuleRow{ID: 4, Name: "Project id", Kind: "regex", Pattern: `PROJ-\d{4}`, Label: "PROJECT", Enabled: true}
	if custom != want {
		t.Fatalf("custom row = %+v, want %+v", custom, want)
	}
}
