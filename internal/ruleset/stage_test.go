package ruleset

import (
	"testing"

	"hyshys/internal/rules"
)

// A custom post rule is compiled with its stage, sits after the pre rules whatever the row order, and loses an
// overlap against a pre rule.
func TestCustomPostRuleRunsAfterPreRules(t *testing.T) {
	s, raw := openStore(t)
	mustExec(t, raw, `INSERT INTO rules(name, kind, pattern, label, enabled, stage) VALUES
		('wide', 'regex', '[a-z]+@[a-z.]+', 'WIDE', 1, 'post'),
		('ticket', 'regex', 'TCK-[0-9]+', 'TICKET', 1, 'post'),
		('pre', 'regex', 'ORD-[0-9]+', 'ORDER', 1, 'pre')`)
	set := New(s)
	mustRefresh(t, set)

	rs := set.Rules()
	stages := map[string]rules.Stage{}
	for _, r := range rs {
		stages[r.Name] = r.Stage
	}
	if stages["wide"] != rules.StagePost || stages["ticket"] != rules.StagePost || stages["pre"] != rules.StagePre || stages["email"] != rules.StagePre {
		t.Fatalf("stages = %v", stages)
	}

	text := "mail jo@acme.com about TCK-12 and ORD-7"
	got := map[string]string{}
	for _, m := range rules.Find(text, rs) {
		got[m.Label] = text[m.Start:m.End]
	}
	if got["EMAIL"] != "jo@acme.com" || got["WIDE"] != "" {
		t.Errorf("the pre email rule must win the overlap: %v", got)
	}
	if got["TICKET"] != "TCK-12" || got["ORDER"] != "ORD-7" {
		t.Errorf("matches = %v", got)
	}
}
