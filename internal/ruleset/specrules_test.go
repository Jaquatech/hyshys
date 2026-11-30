package ruleset

import (
	"slices"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/rules/spec"
)

func exampleRules(t *testing.T) []rules.Rule {
	t.Helper()
	ps, err := packs.Embedded()
	if err != nil {
		t.Fatal(err)
	}
	// nl.bsn, es.dni and fi.alv, in this order (they moved from example-core to the country packs in eu03a).
	var out []rules.Rule
	for _, id := range []string{"nl.bsn", "es.dni", "fi.alv"} {
		for _, p := range ps {
			for _, s := range p.Specs {
				if s.ID != id {
					continue
				}
				r, err := spec.Compile(s, spec.CompileOptions{Sensitivity: spec.SensitivityStrict})
				if err != nil {
					t.Fatal(err)
				}
				out = append(out, r)
			}
		}
	}
	if len(out) != 3 {
		t.Fatalf("found %d of nl.bsn, es.dni, fi.alv", len(out))
	}
	return out
}

func TestAddSpecRulesGoBeforeNameOrgPhone(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	mustRefresh(t, set)
	if err := set.AddSpecRules(exampleRules(t)...); err != nil {
		t.Fatal(err)
	}

	order := names(set.Rules())
	iban, first, phone := slices.Index(order, "iban"), slices.Index(order, "nl.bsn"), slices.Index(order, "phone")
	if iban < 0 || first < 0 || phone < 0 || !(iban < first && first+3 == phone) {
		t.Fatalf("order = %v", order)
	}
	for _, id := range []string{"nl.bsn", "es.dni", "fi.alv"} {
		if !contains(set.Rules(), id) {
			t.Errorf("default set lacks %s", id)
		}
	}

	// With name and org enabled the spec rules sit in front of them.
	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE kind = 'builtin' AND pattern IN ('name', 'org')`)
	mustRefresh(t, set)
	order = names(set.Rules())
	if last, nm := slices.Index(order, "fi.alv"), slices.Index(order, "name"); nm < 0 || last+1 != nm || slices.Index(order, "iban") > slices.Index(order, "nl.bsn") {
		t.Fatalf("order with name enabled = %v", order)
	}

	// A spec rule wins an overlap against phone: the VAT number is one match, not a phone number.
	got := rules.Find("ALV FI12345671 ok", set.Rules())
	if len(got) != 1 || got[0].Rule != "fi.alv" {
		t.Errorf("Find = %+v", got)
	}
}

func TestSpecRulesAreInEveryRuleSetAndRespectTheAllowlist(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	if err := set.AddSpecRules(exampleRules(t)...); err != nil {
		t.Fatal(err)
	}
	mustExec(t, raw, `INSERT INTO rule_sets (name, all_rules) VALUES ('small', 0)`)
	mustExec(t, raw, `INSERT INTO rule_set_rules (rule_set_id, rule_id) SELECT (SELECT id FROM rule_sets WHERE name = 'small'), id FROM rules WHERE kind = 'builtin' AND pattern = 'email'`)
	mustExec(t, raw, `INSERT INTO client_rule_sets (client, rule_set_id) SELECT 'c1', id FROM rule_sets WHERE name = 'small'`)
	mustRefresh(t, set)
	if rs := set.RulesFor("c1"); !contains(rs, "email") || !contains(rs, "es.dni") || contains(rs, "iban") {
		t.Errorf("small set = %v", names(rs))
	}

	mustExec(t, raw, `INSERT INTO settings (key, value) VALUES ('allowlist', '["54362315-K"]')`)
	mustRefresh(t, set)
	for _, m := range rules.Find("DNI 54362315-K", set.Rules()) {
		if m.Rule == "es.dni" {
			t.Errorf("allow-listed value matched: %+v", m)
		}
	}
}
