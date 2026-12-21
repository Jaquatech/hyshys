package ruleset

import (
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/store"
)

type sensitivityFakeSource struct {
	fakeSource
	sets    []store.RuleSetRow
	clients map[string]int64
}

func (s *sensitivityFakeSource) ListRuleSets() ([]store.RuleSetRow, error) {
	return s.sets, nil
}
func (s *sensitivityFakeSource) ListClientRuleSets() (map[string]int64, error) {
	return s.clients, nil
}

func TestPerSetSensitivityLabelModeAndAllowlist(t *testing.T) {
	emb, err := packs.Embedded()
	if err != nil {
		t.Fatalf("packs.Embedded: %v", err)
	}
	src := &sensitivityFakeSource{
		fakeSource: fakeSource{
			version: 1,
			allow:   []string{"global@example.com"},
			rows: []store.RuleRow{
				{ID: 1, Name: "email", Kind: "builtin", Pattern: "email", Label: "EMAIL", Enabled: true},
				{ID: 10, Name: "pl.pesel", Kind: "builtin", Pattern: "pl.pesel", Label: "NATIONAL_ID", SpecID: "pl.pesel", Enabled: false},
				{ID: 11, Name: "fi.hetu", Kind: "builtin", Pattern: "fi.hetu", Label: "HETU", SpecID: "fi.hetu", Enabled: false},
			},
		},
		sets: []store.RuleSetRow{
			{ID: 1, Name: "default", AllRules: true, Sensitivity: "balanced"},
			{ID: 2, Name: "strict-cat", AllRules: false, Sensitivity: "strict", LabelMode: "category", RuleIDs: []int64{1, 10, 11}, Allowlist: []string{"team@example.com"}},
			{ID: 3, Name: "balanced-spec", AllRules: false, Sensitivity: "balanced", LabelMode: "specific", RuleIDs: []int64{1, 10, 11}},
		},
		clients: map[string]int64{
			"strict-client":   2,
			"balanced-client": 3,
		},
	}

	s := New(src)
	if err := s.SetPacks(emb); err != nil {
		t.Fatalf("SetPacks: %v", err)
	}
	if _, err := s.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}

	// Medium-confidence pl.pesel without a context keyword: matches in strict, rejected in balanced.
	strictMatches := rules.Find("id 44051401359", s.RulesFor("strict-client"))
	if len(strictMatches) != 1 || strictMatches[0].Rule != "pl.pesel" || strictMatches[0].Label != "NATIONAL_ID" {
		t.Fatalf("strict pl.pesel: got %+v", strictMatches)
	}
	balMatches := rules.Find("id 44051401359", s.RulesFor("balanced-client"))
	if len(balMatches) != 0 {
		t.Fatalf("balanced pl.pesel without keyword should not match, got %+v", balMatches)
	}
	balWithCtx := rules.Find("PESEL 44051401359", s.RulesFor("balanced-client"))
	if len(balWithCtx) != 1 || balWithCtx[0].Label != "PESEL" {
		t.Fatalf("balanced specific pl.pesel with keyword: got %+v", balWithCtx)
	}

	// label_mode: category turns fi.hetu -> NATIONAL_ID; specific keeps HETU.
	catHetu := rules.Find("131052-308T", s.RulesFor("strict-client"))
	if len(catHetu) != 1 || catHetu[0].Label != "NATIONAL_ID" {
		t.Fatalf("category fi.hetu: got %+v", catHetu)
	}
	specHetu := rules.Find("131052-308T", s.RulesFor("balanced-client"))
	if len(specHetu) != 1 || specHetu[0].Label != "HETU" {
		t.Fatalf("specific fi.hetu: got %+v", specHetu)
	}

	// Per-set allowlist applies only to strict-client; global allowlist applies to both.
	if m := rules.Find("team@example.com", s.RulesFor("strict-client")); len(m) != 0 {
		t.Fatalf("strict-client should allow team@example.com, got %+v", m)
	}
	if m := rules.Find("team@example.com", s.RulesFor("balanced-client")); len(m) != 1 {
		t.Fatalf("balanced-client should mask team@example.com, got %+v", m)
	}
	if m := rules.Find("global@example.com", s.RulesFor("balanced-client")); len(m) != 0 {
		t.Fatalf("global allowlist should apply to balanced-client, got %+v", m)
	}
}
