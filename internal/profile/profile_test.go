package profile_test

import (
	"errors"
	"path/filepath"
	"testing"

	"hyshys/internal/profile"
	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/ruleset"
	"hyshys/internal/store"
)

func boolPtr(v bool) *bool { return &v }

func hasNotice(notices []profile.Notice, code string) bool {
	for _, n := range notices {
		if n.Code == code {
			return true
		}
	}
	return false
}

func hasRule(res profile.Resolution, key string) bool {
	for _, r := range res.Rules {
		if r.Key == key {
			return true
		}
	}
	return false
}

func TestResolveExtendsNoticesAndUnreviewed(t *testing.T) {
	emb, err := packs.Embedded()
	if err != nil {
		t.Fatalf("packs.Embedded: %v", err)
	}
	dbRules := []store.RuleRow{
		{ID: 1, Name: "Email", Kind: "builtin", Pattern: "email", Label: "EMAIL", Enabled: true},
		{ID: 2, Name: "Person name", Kind: "builtin", Pattern: "name", Label: "NAME", Enabled: false},
		{ID: 3, Name: "Personal ID (FI)", Kind: "builtin", Pattern: "hetu", Label: "HETU", Enabled: true},
		{ID: 10, Name: "es.dni", Kind: "builtin", Pattern: "es.dni", Label: "NATIONAL_ID", SpecID: "es.dni"},
		{ID: 11, Name: "nl.postcode", Kind: "builtin", Pattern: "nl.postcode", Label: "POSTAL_CODE", SpecID: "nl.postcode"},
		{ID: 12, Name: "fi.hetu", Kind: "builtin", Pattern: "fi.hetu", Label: "HETU", SpecID: "fi.hetu"},
	}

	// Empty profile includes no unreviewed country packs.
	empty, err := profile.Resolve(profile.Profile{Schema: 1, Name: "minimal"}, nil, emb, dbRules)
	if err != nil {
		t.Fatalf("Resolve empty: %v", err)
	}
	if len(empty.Packs) != 0 {
		t.Fatalf("expected 0 packs for minimal profile, got %v", empty.Packs)
	}
	if hasRule(empty, "es.dni") || hasRule(empty, "nl.postcode") {
		t.Fatalf("minimal profile must not include unreviewed pack rules: %+v", empty.Rules)
	}

	// 3-layer chain: company-base -> office-es -> es-hr (health domain, disabled builtin override, unknown override).
	parents := map[string]profile.Profile{
		"company-base": {
			Schema:      1,
			Name:        "company-base",
			Include:     []string{"eu-core"},
			Sensitivity: "balanced",
			LabelMode:   "category",
			Allowlist:   []string{"noreply@example.com"},
		},
		"office-es": {
			Schema:    1,
			Name:      "office-es",
			Extends:   "company-base",
			Countries: []string{"ES", "NL"},
		},
	}
	child := profile.Profile{
		Schema:    1,
		Name:      "es-hr",
		Extends:   "office-es",
		Domains:   []string{"health"},
		Allowlist: []string{"ESB12345678"},
		Overrides: map[string]profile.Override{
			"name":        {Enabled: boolPtr(true)},
			"nonexistent": {Enabled: boolPtr(true)},
		},
	}
	res, err := profile.Resolve(child, parents, emb, dbRules)
	if err != nil {
		t.Fatalf("Resolve chain: %v", err)
	}
	if !hasRule(res, "es.dni") {
		t.Fatalf("expected es.dni in %+v", res.Rules)
	}
	if hasRule(res, "nl.postcode") {
		t.Fatalf("default_off nl.postcode should be excluded unless overridden on")
	}
	if !hasNotice(res.Notices, "unreviewed_pack") {
		t.Fatalf("expected unreviewed_pack notice, got %+v", res.Notices)
	}
	if !hasNotice(res.Notices, "health_strict_recommended") {
		t.Fatalf("expected health_strict_recommended notice, got %+v", res.Notices)
	}
	if !hasNotice(res.Notices, "disabled_builtin") {
		t.Fatalf("expected disabled_builtin notice for name, got %+v", res.Notices)
	}
	if !hasNotice(res.Notices, "unknown_override") {
		t.Fatalf("expected unknown_override notice, got %+v", res.Notices)
	}

	// Cycle detection.
	cyc := map[string]profile.Profile{
		"a": {Schema: 1, Name: "a", Extends: "b"},
		"b": {Schema: 1, Name: "b", Extends: "a"},
	}
	if _, err := profile.Resolve(cyc["a"], cyc, emb, dbRules); err == nil {
		t.Fatal("expected cycle error")
	}
}

func TestApplyEndToEndWithRuleset(t *testing.T) {
	path := filepath.Join(t.TempDir(), "profiles.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	emb, err := packs.Embedded()
	if err != nil {
		t.Fatalf("packs.Embedded: %v", err)
	}
	if _, err := st.InstallPacks(emb); err != nil {
		t.Fatalf("InstallPacks: %v", err)
	}

	// Apply fi-office with category label mode (fi.hetu replaces hetu builtin and emits NATIONAL_ID).
	row, res, err := profile.Apply(st, profile.Profile{
		Schema:      1,
		Name:        "fi-office",
		Countries:   []string{"FI"},
		Sensitivity: "strict",
		LabelMode:   "category",
		Allowlist:   []string{"public@example.fi"},
		Overrides: map[string]profile.Override{
			"name": {Enabled: boolPtr(true)},
		},
	}, "admin", false)
	if err != nil {
		t.Fatalf("Apply: %v", err)
	}
	if row.AppliedRuleSetID == nil {
		t.Fatal("expected applied_rule_set_id")
	}
	if !hasNotice(res.Notices, "disabled_builtin") {
		t.Fatalf("expected disabled_builtin notice, got %+v", res.Notices)
	}

	// rules.enabled for 'name' must remain false (Apply never flips rules.enabled).
	allRules, err := st.ListRules()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range allRules {
		if r.Pattern == "name" && r.Enabled {
			t.Fatal("Apply must not enable globally disabled built-in 'name'")
		}
	}

	// Mark modified -> re-apply without force returns ErrProfileModified; force=true succeeds.
	if err := st.MarkRuleSetModified(*row.AppliedRuleSetID); err != nil {
		t.Fatal(err)
	}
	_, _, err = profile.Apply(st, profile.Profile{Schema: 1, Name: "fi-office", Countries: []string{"FI"}}, "admin", false)
	if !errors.Is(err, store.ErrProfileModified) {
		t.Fatalf("expected ErrProfileModified, got %v", err)
	}
	row2, _, err := profile.Apply(st, profile.Profile{
		Schema:      1,
		Name:        "fi-office",
		Countries:   []string{"FI"},
		Sensitivity: "strict",
		LabelMode:   "category",
		Allowlist:   []string{"public@example.fi"},
	}, "admin", true)
	if err != nil || row2.Modified {
		t.Fatalf("force Apply failed: row=%+v err=%v", row2, err)
	}

	// Verify audit log recorded profile.apply entries.
	audits, err := st.ListAudit(10, 0)
	if err != nil || len(audits) < 2 {
		t.Fatalf("expected >=2 audit entries, got %+v err=%v", audits, err)
	}

	// Verify ruleset compiles fi-office with NATIONAL_ID label and per-set allowlist.
	set := ruleset.New(st)
	if err := set.SetPacks(emb); err != nil {
		t.Fatal(err)
	}
	if _, err := set.Refresh(); err != nil {
		t.Fatal(err)
	}
	rs, ok := set.RulesForSet(*row2.AppliedRuleSetID)
	if !ok {
		t.Fatal("missing applied rule set")
	}
	m := rules.Find("131052-308T", rs)
	if len(m) != 1 || m[0].Label != "NATIONAL_ID" {
		t.Fatalf("expected fi.hetu as NATIONAL_ID in category mode, got %+v", m)
	}
	if m := rules.Find("public@example.fi", rs); len(m) != 0 {
		t.Fatalf("expected per-set allowlist to skip public@example.fi, got %+v", m)
	}
	// Default set still masks public@example.fi.
	if m := rules.Find("public@example.fi", set.Rules()); len(m) != 1 {
		t.Fatalf("default set must not inherit fi-office allowlist, got %+v", m)
	}
}
