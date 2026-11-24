package store

import (
	"database/sql"
	"reflect"
	"testing"
)

// fkDB opens a handle with foreign keys on, as the UI process does, for delete checks.
func fkDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	db := rawDB(t, path)
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`PRAGMA foreign_keys = ON`); err != nil {
		t.Fatalf("foreign_keys: %v", err)
	}
	return db
}

func ruleIDByPattern(t *testing.T, s *Store, pattern string) int64 {
	t.Helper()
	rows, err := s.ListRules()
	if err != nil {
		t.Fatalf("ListRules: %v", err)
	}
	for _, r := range rows {
		if r.Pattern == pattern {
			return r.ID
		}
	}
	t.Fatalf("no rule with pattern %q", pattern)
	return 0
}

func setByName(t *testing.T, sets []RuleSetRow, name string) RuleSetRow {
	t.Helper()
	for _, s := range sets {
		if s.Name == name {
			return s
		}
	}
	t.Fatalf("no rule set named %q in %+v", name, sets)
	return RuleSetRow{}
}

func TestFreshDatabaseHasDefaultRuleSet(t *testing.T) {
	s, _ := openTemp(t)

	sets, err := s.ListRuleSets()
	if err != nil {
		t.Fatalf("ListRuleSets: %v", err)
	}
	if len(sets) != 1 {
		t.Fatalf("rule sets = %+v, want only default", sets)
	}
	def := setByName(t, sets, DefaultRuleSet)
	if !def.AllRules {
		t.Errorf("default AllRules = false, want true")
	}
	if len(def.RuleIDs) != 0 {
		t.Errorf("default RuleIDs = %v, want none (all_rules ignores memberships)", def.RuleIDs)
	}
}

func TestReopenDoesNotDuplicateDefaultRuleSet(t *testing.T) {
	s, path := openTemp(t)
	if err := s.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	for i := 0; i < 2; i++ {
		s2, err := Open(path)
		if err != nil {
			t.Fatalf("Open #%d: %v", i, err)
		}
		sets, err := s2.ListRuleSets()
		if err != nil {
			t.Fatalf("ListRuleSets: %v", err)
		}
		if len(sets) != 1 {
			t.Fatalf("after reopen #%d: rule sets = %+v, want 1", i, sets)
		}
		s2.Close()
	}
}

func TestDefaultRuleSetIsRestoredWhenMissing(t *testing.T) {
	s, path := openTemp(t)
	db := fkDB(t, path)
	if _, err := db.Exec(`DELETE FROM rule_sets WHERE name = ?`, DefaultRuleSet); err != nil {
		t.Fatalf("delete default: %v", err)
	}
	s.Close()

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer s2.Close()
	sets, err := s2.ListRuleSets()
	if err != nil {
		t.Fatalf("ListRuleSets: %v", err)
	}
	if def := setByName(t, sets, DefaultRuleSet); !def.AllRules {
		t.Errorf("restored default AllRules = false, want true")
	}
}

func TestListRuleSetsReturnsMembers(t *testing.T) {
	s, path := openTemp(t)
	db := fkDB(t, path)
	email := ruleIDByPattern(t, s, "email")
	phone := ruleIDByPattern(t, s, "phone")

	if _, err := db.Exec(`INSERT INTO rule_sets(name) VALUES ('secrets-only')`); err != nil {
		t.Fatalf("insert set: %v", err)
	}
	var setID int64
	if err := db.QueryRow(`SELECT id FROM rule_sets WHERE name = 'secrets-only'`).Scan(&setID); err != nil {
		t.Fatalf("set id: %v", err)
	}
	for _, id := range []int64{phone, email} {
		if _, err := db.Exec(`INSERT INTO rule_set_rules(rule_set_id, rule_id) VALUES (?, ?)`, setID, id); err != nil {
			t.Fatalf("insert member: %v", err)
		}
	}

	sets, err := s.ListRuleSets()
	if err != nil {
		t.Fatalf("ListRuleSets: %v", err)
	}
	got := setByName(t, sets, "secrets-only")
	if got.AllRules {
		t.Error("secrets-only AllRules = true, want false")
	}
	want := []int64{email, phone}
	if phone < email {
		want = []int64{phone, email}
	}
	if !reflect.DeepEqual(got.RuleIDs, want) {
		t.Errorf("RuleIDs = %v, want %v", got.RuleIDs, want)
	}
}

func TestDeletingRuleRemovesMemberships(t *testing.T) {
	s, path := openTemp(t)
	db := fkDB(t, path)
	phone := ruleIDByPattern(t, s, "phone")
	email := ruleIDByPattern(t, s, "email")
	if _, err := db.Exec(`INSERT INTO rule_sets(name) VALUES ('pair')`); err != nil {
		t.Fatalf("insert set: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO rule_set_rules(rule_set_id, rule_id) SELECT id, ? FROM rule_sets WHERE name = 'pair'`, phone); err != nil {
		t.Fatalf("insert member: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO rule_set_rules(rule_set_id, rule_id) SELECT id, ? FROM rule_sets WHERE name = 'pair'`, email); err != nil {
		t.Fatalf("insert member: %v", err)
	}

	if _, err := db.Exec(`DELETE FROM rules WHERE id = ?`, phone); err != nil {
		t.Fatalf("delete rule: %v", err)
	}

	sets, err := s.ListRuleSets()
	if err != nil {
		t.Fatalf("ListRuleSets: %v", err)
	}
	got := setByName(t, sets, "pair")
	if !reflect.DeepEqual(got.RuleIDs, []int64{email}) {
		t.Errorf("RuleIDs after deleting phone = %v, want [%d]", got.RuleIDs, email)
	}
}

func TestDeletingSetRemovesAssignments(t *testing.T) {
	s, path := openTemp(t)
	db := fkDB(t, path)
	if _, err := db.Exec(`INSERT INTO rule_sets(name) VALUES ('secrets-only')`); err != nil {
		t.Fatalf("insert set: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO client_rule_sets(client, rule_set_id) SELECT 'agentdesk', id FROM rule_sets WHERE name = 'secrets-only'`); err != nil {
		t.Fatalf("assign: %v", err)
	}
	got, err := s.ListClientRuleSets()
	if err != nil || len(got) != 1 {
		t.Fatalf("ListClientRuleSets before delete = %v, %v; want one assignment", got, err)
	}

	if _, err := db.Exec(`DELETE FROM rule_sets WHERE name = 'secrets-only'`); err != nil {
		t.Fatalf("delete set: %v", err)
	}
	got, err = s.ListClientRuleSets()
	if err != nil {
		t.Fatalf("ListClientRuleSets: %v", err)
	}
	if len(got) != 0 {
		t.Errorf("ListClientRuleSets after deleting set = %v, want none", got)
	}
}

func TestListClientRuleSetsMapsClientToSet(t *testing.T) {
	s, path := openTemp(t)
	db := fkDB(t, path)
	def, err := s.ListRuleSets()
	if err != nil {
		t.Fatalf("ListRuleSets: %v", err)
	}
	defID := setByName(t, def, DefaultRuleSet).ID
	if _, err := db.Exec(`INSERT INTO client_rule_sets(client, rule_set_id) VALUES ('agentdesk', ?)`, defID); err != nil {
		t.Fatalf("assign: %v", err)
	}

	got, err := s.ListClientRuleSets()
	if err != nil {
		t.Fatalf("ListClientRuleSets: %v", err)
	}
	if !reflect.DeepEqual(got, map[string]int64{"agentdesk": defID}) {
		t.Errorf("ListClientRuleSets = %v, want map[agentdesk:%d]", got, defID)
	}
}
