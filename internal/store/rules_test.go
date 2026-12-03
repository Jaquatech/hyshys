package store

import (
	"reflect"
	"testing"
)

// findRule returns the row with the given name, or fails the test.
func findRule(t *testing.T, rows []RuleRow, name string) RuleRow {
	t.Helper()
	for _, r := range rows {
		if r.Name == name {
			return r
		}
	}
	t.Fatalf("no rule named %q in %+v", name, rows)
	return RuleRow{}
}

func TestListRulesSeedsBuiltins(t *testing.T) {
	s, _ := openTemp(t)

	got, err := s.ListRules()
	if err != nil {
		t.Fatalf("ListRules: %v", err)
	}
	want := []RuleRow{
		{ID: 1, Name: "Email", Kind: "builtin", Pattern: "email", Label: "EMAIL", Enabled: true},
		{ID: 2, Name: "IPv4", Kind: "builtin", Pattern: "ipv4", Label: "IPV4", Enabled: true},
		{ID: 3, Name: "Private key", Kind: "builtin", Pattern: "private_key", Label: "PRIVATE_KEY", Enabled: true},
		{ID: 4, Name: "JWT", Kind: "builtin", Pattern: "jwt", Label: "JWT", Enabled: true},
		{ID: 5, Name: "API key", Kind: "builtin", Pattern: "api_key", Label: "API_KEY", Enabled: true},
		{ID: 6, Name: "AWS key", Kind: "builtin", Pattern: "aws_key", Label: "AWS_KEY", Enabled: true},
		{ID: 7, Name: "Password / secret", Kind: "builtin", Pattern: "secret_assign", Label: "SECRET", Enabled: true},
		{ID: 8, Name: "IBAN", Kind: "builtin", Pattern: "iban", Label: "IBAN", Enabled: true},
		{ID: 9, Name: "Payment card", Kind: "builtin", Pattern: "card", Label: "CARD", Enabled: true},
		{ID: 10, Name: "Personal ID (FI)", Kind: "builtin", Pattern: "hetu", Label: "HETU", Enabled: true},
		{ID: 11, Name: "Business ID (FI)", Kind: "builtin", Pattern: "ytunnus", Label: "BUSINESS_ID", Enabled: true},
		{ID: 12, Name: "Phone", Kind: "builtin", Pattern: "phone", Label: "PHONE", Enabled: true},
		{ID: 13, Name: "Person name", Kind: "builtin", Pattern: "name", Label: "NAME", Enabled: false},
		{ID: 14, Name: "Organization", Kind: "builtin", Pattern: "org", Label: "ORG", Enabled: false},
		{ID: 15, Name: "Unknown secret (key word)", Kind: "builtin", Pattern: "secret_unknown", Label: "SECRET", Enabled: false},
		{ID: 16, Name: "Unknown secret (any)", Kind: "builtin", Pattern: "secret_unknown_any", Label: "SECRET", Enabled: false},
	}
	for i := range want {
		want[i].Stage = wantBuiltinStage(want[i].Pattern)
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
	if len(got) != len(builtinRules) {
		t.Fatalf("ListRules() returned %d rows after reopen, want %d", len(got), len(builtinRules))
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
	if len(got) != len(builtinRules) {
		t.Fatalf("ListRules() returned %d rows, want %d", len(got), len(builtinRules))
	}
	email := findRule(t, got, "Email")
	if email.Pattern != "email" || email.Enabled {
		t.Fatalf("email row = %+v, want pattern email and disabled", email)
	}
}

func TestOpenAddsMissingBuiltinsToOldDatabase(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)
	// Simulate a database from before the new detectors: only email, ipv4 and phone exist.
	if _, err := raw.Exec(`DELETE FROM rules WHERE pattern NOT IN ('email', 'ipv4', 'phone')`); err != nil {
		t.Fatalf("delete new rows: %v", err)
	}
	if _, err := raw.Exec(`UPDATE rules SET enabled = 0 WHERE pattern = 'ipv4'`); err != nil {
		t.Fatalf("disable ipv4: %v", err)
	}
	before, err := s.ListRules()
	if err != nil {
		t.Fatalf("ListRules before: %v", err)
	}
	s.Close()

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("reopen old database: %v", err)
	}
	defer s2.Close()

	got, err := s2.ListRules()
	if err != nil {
		t.Fatalf("ListRules: %v", err)
	}
	if len(got) != len(builtinRules) {
		t.Fatalf("ListRules() returned %d rows, want %d", len(got), len(builtinRules))
	}
	// The existing rows keep their id, order and enabled state.
	if !reflect.DeepEqual(got[:len(before)], before) {
		t.Fatalf("existing rows changed: got %+v, want %+v", got[:len(before)], before)
	}
	// The others are appended in seed order; name and org are created disabled.
	for _, r := range got {
		if (r.Pattern == "name" || r.Pattern == "org" || r.Pattern == "secret_unknown" || r.Pattern == "secret_unknown_any") && r.Enabled {
			t.Fatalf("%s must be seeded disabled: %+v", r.Pattern, r)
		}
	}
	var patterns []string
	for _, r := range got {
		patterns = append(patterns, r.Pattern)
	}
	wantPatterns := []string{"email", "ipv4", "phone", "private_key", "jwt", "api_key", "aws_key",
		"secret_assign", "iban", "card", "hetu", "ytunnus", "name", "org", "secret_unknown", "secret_unknown_any"}
	if !reflect.DeepEqual(patterns, wantPatterns) {
		t.Fatalf("patterns = %v, want %v", patterns, wantPatterns)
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
	if len(got) != len(builtinRules)+1 {
		t.Fatalf("ListRules() returned %d rows, want %d", len(got), len(builtinRules)+1)
	}
	custom := findRule(t, got, "Project id")
	want := RuleRow{ID: int64(len(builtinRules) + 1), Name: "Project id", Kind: "regex", Pattern: `PROJ-\d{4}`, Label: "PROJECT", Enabled: true, Stage: "pre"}
	if custom != want {
		t.Fatalf("custom row = %+v, want %+v", custom, want)
	}
}
