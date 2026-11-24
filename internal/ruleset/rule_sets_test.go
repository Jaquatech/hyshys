package ruleset

import (
	"database/sql"
	"strings"
	"testing"

	"hyshys/internal/rules"
)

// builtinID returns the rules row id of a built-in rule by its pattern (e.g. "phone").
func builtinID(t *testing.T, raw *sql.DB, pattern string) int64 {
	t.Helper()
	var id int64
	if err := raw.QueryRow(`SELECT id FROM rules WHERE kind = 'builtin' AND pattern = ?`, pattern).Scan(&id); err != nil {
		t.Fatalf("builtin %s: %v", pattern, err)
	}
	return id
}

// newSet creates a rule set with the given members and returns its id.
func newSet(t *testing.T, raw *sql.DB, name string, allRules bool, members ...int64) int64 {
	t.Helper()
	all := 0
	if allRules {
		all = 1
	}
	res, err := raw.Exec(`INSERT INTO rule_sets(name, all_rules) VALUES (?, ?)`, name, all)
	if err != nil {
		t.Fatalf("insert set %s: %v", name, err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		t.Fatalf("set id: %v", err)
	}
	for _, m := range members {
		mustExec(t, raw, `INSERT INTO rule_set_rules(rule_set_id, rule_id) VALUES (?, ?)`, id, m)
	}
	return id
}

func assign(t *testing.T, raw *sql.DB, client string, setID int64) {
	t.Helper()
	mustExec(t, raw, `INSERT OR REPLACE INTO client_rule_sets(client, rule_set_id) VALUES (?, ?)`, client, setID)
}

func joined(rs []rules.Rule) string {
	return strings.Join(names(rs), ",")
}

func TestRulesForDefaultAndUnknownClients(t *testing.T) {
	s, _ := openStore(t)
	set := New(s)
	mustRefresh(t, set)

	want := joined(set.Rules())
	if want == "" {
		t.Fatal("default rules empty, want the built-ins")
	}
	for _, client := range []string{"", "nobody", "AgentDesk"} {
		got := set.RulesFor(client)
		if got == nil {
			t.Fatalf("RulesFor(%q) = nil, want non-nil", client)
		}
		if joined(got) != want {
			t.Errorf("RulesFor(%q) = %s, want default %s", client, joined(got), want)
		}
	}
}

func TestRulesForCustomSetKeepsMembersInPriorityOrder(t *testing.T) {
	s, raw := openStore(t)
	mustExec(t, raw, `INSERT INTO rules(name, kind, pattern, label, enabled) VALUES ('Aurora', 'keyword', 'Aurora', 'CODENAME', 1)`)
	var keywordID int64
	if err := raw.QueryRow(`SELECT id FROM rules WHERE name = 'Aurora'`).Scan(&keywordID); err != nil {
		t.Fatal(err)
	}
	// Members are given in reverse priority; the result must still follow the global priority (keyword first).
	pair := newSet(t, raw, "pair", false, builtinID(t, raw, "phone"), keywordID)
	assign(t, raw, "agentdesk", pair)

	set := New(s)
	mustRefresh(t, set)

	got := names(set.RulesFor("agentdesk"))
	if strings.Join(got, ",") != "Aurora,phone" {
		t.Fatalf("RulesFor(agentdesk) = %v, want [Aurora phone]", got)
	}
	if len(set.Rules()) != 13 {
		t.Errorf("default rules = %d, want 13 (12 built-ins and the keyword rule)", len(set.Rules()))
	}
}

func TestRulesForUnknownClientStillGetsDefaultWithAssignments(t *testing.T) {
	s, raw := openStore(t)
	pair := newSet(t, raw, "pair", false, builtinID(t, raw, "email"))
	assign(t, raw, "agentdesk", pair)

	set := New(s)
	mustRefresh(t, set)

	if got := joined(set.RulesFor("nobody")); got != joined(set.Rules()) {
		t.Errorf("RulesFor(nobody) = %s, want default", got)
	}
	if got := joined(set.RulesFor("AgentDesk")); got != joined(set.Rules()) {
		t.Errorf("RulesFor(AgentDesk) = %s, want default (match is case-sensitive)", got)
	}
	if got := names(set.RulesFor("agentdesk")); len(got) != 1 || got[0] != "email" {
		t.Errorf("RulesFor(agentdesk) = %v, want [Email address]", got)
	}
}

func TestRulesForEmptySetIsEmptyNotNil(t *testing.T) {
	s, raw := openStore(t)
	quiet := newSet(t, raw, "quiet", false)
	assign(t, raw, "quiet-client", quiet)

	set := New(s)
	mustRefresh(t, set)

	got := set.RulesFor("quiet-client")
	if got == nil || len(got) != 0 {
		t.Fatalf("RulesFor(quiet-client) = %v, want empty non-nil slice", got)
	}
}

func TestRulesForDisabledRulesExcludedFromEverySet(t *testing.T) {
	s, raw := openStore(t)
	phone := builtinID(t, raw, "phone")
	mustExec(t, raw, `UPDATE rules SET enabled = 0 WHERE id = ?`, phone)
	withPhone := newSet(t, raw, "with-phone", false, phone, builtinID(t, raw, "email"))
	everything := newSet(t, raw, "everything", true)
	assign(t, raw, "phone-client", withPhone)
	assign(t, raw, "all-client", everything)

	set := New(s)
	mustRefresh(t, set)

	for _, client := range []string{"", "phone-client", "all-client"} {
		if contains(set.RulesFor(client), "phone") {
			t.Errorf("RulesFor(%q) contains disabled Phone number rule", client)
		}
	}
	if got := names(set.RulesFor("phone-client")); len(got) != 1 || got[0] != "email" {
		t.Errorf("RulesFor(phone-client) = %v, want [Email address]", got)
	}
}

func TestRulesForAllRulesSetIgnoresMemberships(t *testing.T) {
	s, raw := openStore(t)
	all := newSet(t, raw, "all", true, builtinID(t, raw, "email"))
	assign(t, raw, "client", all)

	set := New(s)
	mustRefresh(t, set)

	if got := joined(set.RulesFor("client")); got != joined(set.Rules()) {
		t.Errorf("RulesFor(client) = %s, want every rule %s", got, joined(set.Rules()))
	}
}

func TestRefreshPicksUpAssignmentChanges(t *testing.T) {
	s, raw := openStore(t)
	email := builtinID(t, raw, "email")
	only := newSet(t, raw, "only-email", false, email)

	set := New(s)
	mustRefresh(t, set)
	before := joined(set.RulesFor("agentdesk"))

	assign(t, raw, "agentdesk", only)
	if !mustRefresh(t, set) {
		t.Fatal("Refresh after assignment: changed = false, want true")
	}
	if got := names(set.RulesFor("agentdesk")); len(got) != 1 || got[0] != "email" {
		t.Fatalf("RulesFor(agentdesk) after assignment = %v, want [Email address]", got)
	}

	mustExec(t, raw, `DELETE FROM client_rule_sets WHERE client = ?`, "agentdesk")
	mustRefresh(t, set)
	if got := joined(set.RulesFor("agentdesk")); got != before {
		t.Errorf("RulesFor(agentdesk) after unassign = %s, want default %s", got, before)
	}
}

func TestRulesForSharesCompiledRules(t *testing.T) {
	s, raw := openStore(t)
	only := newSet(t, raw, "only-email", false, builtinID(t, raw, "email"))
	assign(t, raw, "agentdesk", only)

	set := New(s)
	mustRefresh(t, set)

	def := set.Rules()
	picked := set.RulesFor("agentdesk")
	if len(picked) != 1 || len(def) == 0 {
		t.Fatalf("unexpected rule counts: set %d, default %d", len(picked), len(def))
	}
	// The same compiled regexp serves both sets: nothing is recompiled per set.
	if picked[0].Re != findRule(t, def, "email").Re {
		t.Error("email rule in set and default are different compiled regexps, want shared")
	}
}

func findRule(t *testing.T, rs []rules.Rule, name string) rules.Rule {
	t.Helper()
	for _, r := range rs {
		if r.Name == name {
			return r
		}
	}
	t.Fatalf("rule %q not found", name)
	return rules.Rule{}
}
