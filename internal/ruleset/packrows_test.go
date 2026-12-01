package ruleset

import (
	"database/sql"
	"slices"
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/store"
)

// installPacks installs the embedded packs (everything off) and gives the set the registry.
func installPacks(t *testing.T, st *store.Store, set *Set) {
	t.Helper()
	ps, err := packs.Embedded()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.InstallPacks(ps); err != nil {
		t.Fatal(err)
	}
	if err := set.SetPacks(ps); err != nil {
		t.Fatal(err)
	}
}

func specRowID(t *testing.T, raw *sql.DB, id string) int64 {
	t.Helper()
	var n int64
	if err := raw.QueryRow(`SELECT id FROM rules WHERE spec_id = ?`, id).Scan(&n); err != nil {
		t.Fatalf("spec %s: %v", id, err)
	}
	return n
}

const alvText = "ALV FI12345671 ok"

func TestPackRowsOffByDefaultChangeNothing(t *testing.T) {
	// Regression guard: the same database without and with the packs installed compiles to the same rules.
	st, raw := openStore(t)
	set := New(st)
	small := newSet(t, raw, "small", false, builtinID(t, raw, "email"), builtinID(t, raw, "iban"))
	assign(t, raw, "c1", small)
	mustRefresh(t, set)
	beforeDefault, beforeSmall := joined(set.Rules()), joined(set.RulesFor("c1"))
	_, loaded, _ := set.Status()
	matches := rules.Find(alvText+" fi 131052-308T", set.Rules())

	installPacks(t, st, set)
	mustRefresh(t, set)
	if got := joined(set.Rules()); got != beforeDefault {
		t.Errorf("default set changed:\n%s\n%s", beforeDefault, got)
	}
	if got := joined(set.RulesFor("c1")); got != beforeSmall {
		t.Errorf("small set changed:\n%s\n%s", beforeSmall, got)
	}
	if _, now, errs := set.Status(); now != loaded || len(errs) != 0 {
		t.Errorf("loaded %d -> %d, errors %v", loaded, now, errs)
	}
	if after := rules.Find(alvText+" fi 131052-308T", set.Rules()); len(after) != len(matches) {
		t.Errorf("matches changed: %v -> %v", matches, after)
	} else {
		for i := range after {
			if after[i] != matches[i] {
				t.Errorf("match %d changed: %+v -> %+v", i, matches[i], after[i])
			}
		}
	}
}

func TestPackRowEnabledAndMembershipMatrix(t *testing.T) {
	cases := []struct {
		name            string
		enabled, member bool
		inDefault       bool
		inSmall         bool
	}{
		{"off, no set", false, false, false, false},
		{"on", true, false, true, false},
		{"off, in small", false, true, false, true},
		{"on, in small", true, true, true, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			st, raw := openStore(t)
			set := New(st)
			installPacks(t, st, set)
			id := specRowID(t, raw, "fi.alv")
			small := newSet(t, raw, "small", false, builtinID(t, raw, "email"))
			assign(t, raw, "agent", small)
			if c.enabled {
				mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE id = ?`, id)
			}
			if c.member {
				mustExec(t, raw, `INSERT INTO rule_set_rules(rule_set_id, rule_id) VALUES (?, ?)`, small, id)
			}
			mustRefresh(t, set)

			if got := contains(set.Rules(), "fi.alv"); got != c.inDefault {
				t.Errorf("default has fi.alv = %v, want %v", got, c.inDefault)
			}
			if got := contains(set.RulesFor("agent"), "fi.alv"); got != c.inSmall {
				t.Errorf("small has fi.alv = %v, want %v", got, c.inSmall)
			}
			// An unknown client gets the default set.
			if got := contains(set.RulesFor("stranger"), "fi.alv"); got != c.inDefault {
				t.Errorf("unknown client has fi.alv = %v, want %v", got, c.inDefault)
			}
			// A rule that is neither on nor in a set is not compiled at all.
			_, loaded, _ := set.Status()
			if !c.enabled && !c.member {
				fresh := New(st)
				mustRefresh(t, fresh)
				_, base, _ := fresh.Status()
				if loaded != base {
					t.Errorf("loaded = %d, want %d (the rule must not be compiled)", loaded, base)
				}
			}
			// Masking follows the set.
			if got := foundALV(set.RulesFor("agent")); got != c.inSmall {
				t.Errorf("agent masked = %v, want %v", got, c.inSmall)
			}
			if got := foundALV(set.RulesFor("stranger")); got != c.inDefault {
				t.Errorf("stranger masked = %v, want %v", got, c.inDefault)
			}
		})
	}
}

func TestPackRulesOrderBeforeNameOrgPhone(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	installPacks(t, st, set)
	// Switch on a spec of each pack order position: nl.bsn (country-nl) before fi.alv (country-fi).
	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE spec_id IN ('fi.alv', 'nl.bsn', 'de.idnr')`)
	mustRefresh(t, set)
	order := names(set.Rules())
	phone, iban := slices.Index(order, "phone"), slices.Index(order, "iban")
	de, nl, fi := slices.Index(order, "de.idnr"), slices.Index(order, "nl.bsn"), slices.Index(order, "fi.alv")
	if de < 0 || nl < 0 || fi < 0 || !(iban < de && de < fi && fi < nl && nl+1 == phone) {
		t.Fatalf("order = %v", order)
	}
	// With name enabled the pack rules go in front of it.
	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE kind = 'builtin' AND pattern = 'name'`)
	mustRefresh(t, set)
	order = names(set.Rules())
	if nl, nm := slices.Index(order, "nl.bsn"), slices.Index(order, "name"); nm != nl+1 {
		t.Fatalf("order = %v", order)
	}
}

func TestPackRuleCompiledOnceAndShared(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	installPacks(t, st, set)
	id := specRowID(t, raw, "fi.alv")
	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE id = ?`, id)
	small := newSet(t, raw, "small", false, id)
	assign(t, raw, "agent", small)
	mustRefresh(t, set)
	a, b := set.Rules(), set.RulesFor("agent")
	ia, ib := slices.IndexFunc(a, func(r rules.Rule) bool { return r.Name == "fi.alv" }), slices.IndexFunc(b, func(r rules.Rule) bool { return r.Name == "fi.alv" })
	if ia < 0 || ib < 0 || a[ia].Re != b[ib].Re {
		t.Errorf("the compiled rule is not shared between the sets")
	}
}

func TestRetiredPackRowIsNeverUsed(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	installPacks(t, st, set)
	id := specRowID(t, raw, "fi.alv")
	small := newSet(t, raw, "small", false, id)
	assign(t, raw, "agent", small)
	mustExec(t, raw, `UPDATE rules SET enabled = 1, retired = 1 WHERE id = ?`, id)
	mustRefresh(t, set)
	if contains(set.Rules(), "fi.alv") || contains(set.RulesFor("agent"), "fi.alv") {
		t.Error("a retired rule is in a set")
	}
	if _, _, errs := set.Status(); len(errs) != 0 {
		t.Errorf("errors = %v", errs)
	}
}

func TestPackRowWithUnknownSpecIsABuildError(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	installPacks(t, st, set)
	mustExec(t, raw, `INSERT INTO rules(name, kind, pattern, label, enabled, spec_id) VALUES ('xx.nope', 'builtin', 'xx.nope', 'NOPE', 1, 'xx.nope')`)
	mustRefresh(t, set)
	_, _, errs := set.Status()
	if len(errs) != 1 || !strings.Contains(errs[0], "xx.nope") {
		t.Errorf("errors = %v", errs)
	}
}

func TestBuiltinAliasPerSet(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	installPacks(t, st, set)
	fiHetu := specRowID(t, raw, "fi.hetu")
	hetu := builtinID(t, raw, "hetu")
	email := builtinID(t, raw, "email")
	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE id = ?`, fiHetu)
	without := newSet(t, raw, "without", false, email, fiHetu)
	with := newSet(t, raw, "with", false, email, hetu, fiHetu)
	assign(t, raw, "a", without)
	assign(t, raw, "b", with)
	mustRefresh(t, set)

	// Default holds the built-in hetu, so fi.hetu is left out there.
	if !contains(set.Rules(), "hetu") || contains(set.Rules(), "fi.hetu") {
		t.Errorf("default = %v", names(set.Rules()))
	}
	if rs := set.RulesFor("a"); !contains(rs, "fi.hetu") || contains(rs, "hetu") {
		t.Errorf("set without hetu = %v", names(rs))
	}
	if rs := set.RulesFor("b"); !contains(rs, "hetu") || contains(rs, "fi.hetu") {
		t.Errorf("set with hetu = %v", names(rs))
	}

	// Default without the built-in: the spec works there.
	mustExec(t, raw, `UPDATE rules SET enabled = 0 WHERE id = ?`, hetu)
	mustRefresh(t, set)
	if rs := set.Rules(); !contains(rs, "fi.hetu") || contains(rs, "hetu") {
		t.Errorf("default without hetu = %v", names(rs))
	}
	got := rules.Find("hetu 131052-308T", set.Rules())
	if len(got) != 1 || got[0].Rule != "fi.hetu" {
		t.Errorf("Find = %+v", got)
	}
}

// foundALV reports whether the fi.alv rule itself masks the sample text (the phone rule also sees digits).
func foundALV(rs []rules.Rule) bool {
	for _, m := range rules.Find(alvText, rs) {
		if m.Rule == "fi.alv" {
			return true
		}
	}
	return false
}

func TestSpecRuleLookup(t *testing.T) {
	st, _ := openStore(t)
	set := New(st)
	if _, ok := set.SpecRule("fi.alv"); ok {
		t.Error("a spec is known before SetPacks")
	}
	installPacks(t, st, set)
	r, ok := set.SpecRule("fi.alv")
	if !ok || r.Name != "fi.alv" {
		t.Fatalf("SpecRule = %v, %v", r.Name, ok)
	}
	if _, ok := set.SpecRule("xx.nope"); ok {
		t.Error("an unknown spec id was found")
	}
}
