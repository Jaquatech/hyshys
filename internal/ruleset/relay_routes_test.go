package ruleset

import "testing"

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
