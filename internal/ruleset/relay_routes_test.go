package ruleset

import (
	"testing"

	"hyshys/internal/store"
)

func TestRulesForRouteClient(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	mustExec(t, raw, `INSERT INTO rule_sets(name, all_rules) VALUES ('empty', 0), ('other', 0)`)
	mustExec(t, raw, `INSERT INTO rule_set_rules(rule_set_id, rule_id)
		SELECT (SELECT id FROM rule_sets WHERE name = 'other'), id FROM rules WHERE pattern = 'email'`)
	mustExec(t, raw, `INSERT INTO client_rule_sets(client, rule_set_id) SELECT 'acme', id FROM rule_sets WHERE name = 'empty'`)
	mustRefresh(t, set)
	var otherID int64
	if err := raw.QueryRow(`SELECT id FROM rule_sets WHERE name = 'other'`).Scan(&otherID); err != nil {
		t.Fatal(err)
	}
	own := store.RelayRoute{RuleSetID: &otherID}

	if got, name := set.RulesForRouteClient(own, "acme"); len(got) != 0 || name != "empty" {
		t.Errorf("client with a set: %d rules, %q", len(got), name)
	}
	if got, name := set.RulesForRouteClient(own, "nobody"); len(got) != 1 || name != "other" {
		t.Errorf("client without a set: %d rules, %q", len(got), name)
	}
	if got, name := set.RulesForRouteClient(own, ""); len(got) != 1 || name != "other" {
		t.Errorf("no client: %d rules, %q", len(got), name)
	}
	if got, name := set.RulesForRouteClient(store.RelayRoute{}, "nobody"); len(got) != len(set.Rules()) || name != "default" {
		t.Errorf("route without a set: %d rules, %q", len(got), name)
	}
	mustExec(t, raw, `DELETE FROM rule_sets WHERE name = 'empty'`)
	mustRefresh(t, set)
	if got, name := set.RulesForRouteClient(own, "acme"); len(got) != 1 || name != "other" {
		t.Errorf("set is gone: %d rules, %q", len(got), name)
	}
}

func TestRouteAndRulesForRoute(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	mustRefresh(t, set)
	if _, ok := set.Route("t1"); ok {
		t.Fatal("route before it exists")
	}
	mustExec(t, raw, `INSERT INTO relay_routes(id, name, target_url, enabled) VALUES ('t1','t1','http://h',1), ('off','off','http://h',0)`)
	mustExec(t, raw, `INSERT INTO rule_sets(name, all_rules) VALUES ('empty', 0)`)
	mustRefresh(t, set)
	rt, ok := set.Route("t1")
	if !ok || rt.TargetURL != "http://h" {
		t.Fatalf("Route(t1) = %+v, %v", rt, ok)
	}
	if _, ok := set.Route("off"); ok {
		t.Error("disabled route is served")
	}
	if got := set.RulesForRoute(rt); len(got) != len(set.Rules()) {
		t.Errorf("default set: %d rules, want %d", len(got), len(set.Rules()))
	}
	var id int64
	if err := raw.QueryRow(`SELECT id FROM rule_sets WHERE name = 'empty'`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	rt.RuleSetID = &id
	if got := set.RulesForRoute(rt); len(got) != 0 {
		t.Errorf("empty set: %d rules", len(got))
	}
	gone := int64(999)
	rt.RuleSetID = &gone
	if got := set.RulesForRoute(rt); len(got) != len(set.Rules()) {
		t.Errorf("missing set falls back to default: %d rules", len(got))
	}
}
