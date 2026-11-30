package packs

import (
	"fmt"
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
)

func loadPacks(t *testing.T) map[string]spec.Pack {
	t.Helper()
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	m := map[string]spec.Pack{}
	for _, p := range ps {
		m[p.Pack] = p
	}
	return m
}

// TestSpecIDsAreUniqueAcrossPacks: no spec id exists in two packs (a rule name is its spec id).
func TestSpecIDsAreUniqueAcrossPacks(t *testing.T) {
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	where := map[string]string{}
	for _, p := range ps {
		for _, s := range p.Specs {
			if other, dup := where[s.ID]; dup {
				t.Errorf("spec id %s is in %s and in %s", s.ID, other, p.Pack)
			}
			where[s.ID] = p.Pack
		}
	}
	if where["nl.bsn"] != "country-nl" || where["es.dni"] != "country-es" || where["fi.alv"] != "example-core" {
		t.Errorf("nl.bsn, es.dni, fi.alv are in %q, %q, %q", where["nl.bsn"], where["es.dni"], where["fi.alv"])
	}
}

// TestCountryPacks (eu03a): the specs each country pack must have, the pack flags, the sources, and the rule
// that a spec without a validator is low.
func TestCountryPacks(t *testing.T) {
	want := map[string][]string{
		"country-de": {"de.idnr", "de.stnr", "de.vat", "de.handelsregister", "de.rvnr", "de.leitweg", "de.id_card", "de.passport"},
		"country-fr": {"fr.nir", "fr.siren", "fr.siret", "fr.tva", "fr.nif", "fr.rcs"},
		"country-nl": {"nl.bsn", "nl.btw", "nl.kvk", "nl.passport", "nl.postcode"},
		"country-es": {"es.dni", "es.nie", "es.nif", "es.cif", "es.nuss", "es.ccc", "es.passport"},
	}
	packs := loadPacks(t)
	for name, ids := range want {
		p, ok := packs[name]
		if !ok {
			t.Errorf("no pack %s", name)
			continue
		}
		if p.Reviewed || p.Kind != "country" || len(p.Sources) == 0 {
			t.Errorf("%s: reviewed=%v kind=%q sources=%d, want unreviewed country pack with sources", name, p.Reviewed, p.Kind, len(p.Sources))
		}
		for _, src := range p.Sources {
			if !strings.HasPrefix(src.URL, "https://") || src.Accessed != "" {
				t.Errorf("%s: source %+v: want an https URL and no access date (the pages were not opened)", name, src)
			}
		}
		have := map[string]spec.Spec{}
		for _, s := range p.Specs {
			have[s.ID] = s
			neg := 0
			for _, tv := range s.Vectors.Text {
				if tv.Out == nil {
					neg++
				}
			}
			if len(s.Vectors.Valid) < 2 || len(s.Vectors.Invalid) < 3 || neg < 2 {
				t.Errorf("%s: %d valid, %d invalid, %d hard negatives", s.ID, len(s.Vectors.Valid), len(s.Vectors.Invalid), neg)
			}
			if s.Validator == nil && s.Confidence != "low" {
				t.Errorf("%s: no validator but confidence %s", s.ID, s.Confidence)
			}
			if s.Context == nil || len(s.Context.Keywords["en"]) == 0 || len(s.Context.Keywords) < 2 {
				t.Errorf("%s: context keywords need en and the country's language", s.ID)
			}
			if s.Notes == "" {
				t.Errorf("%s: notes are empty", s.ID)
			}
			if s.Reviewed {
				t.Errorf("%s: reviewed must stay false until a native review", s.ID)
			}
		}
		for _, id := range ids {
			if _, ok := have[id]; !ok {
				t.Errorf("%s lacks %s", name, id)
			}
		}
		if len(have) != len(ids) {
			t.Errorf("%s has %d specs, want %d", name, len(have), len(ids))
		}
	}

	conf := map[string]string{"de.id_card": "low", "de.passport": "low", "nl.kvk": "low", "nl.passport": "low", "es.passport": "low",
		"de.idnr": "high", "fr.nir": "high", "es.dni": "high", "nl.bsn": "medium"}
	for id, c := range conf {
		for _, p := range packs {
			for _, s := range p.Specs {
				if s.ID == id && s.Confidence != c {
					t.Errorf("%s: confidence %s, want %s", id, s.Confidence, c)
				}
			}
		}
	}
	for _, s := range packs["country-nl"].Specs {
		if s.DefaultOff != (s.ID == "nl.postcode") {
			t.Errorf("%s: default_off = %v", s.ID, s.DefaultOff)
		}
	}
	for _, name := range []string{"country-de", "country-fr", "country-es"} {
		for _, s := range packs[name].Specs {
			if s.DefaultOff {
				t.Errorf("%s: default_off set", s.ID)
			}
		}
	}
}

// placeholders replaces every match with <LABEL_N> (numbered per label and distinct value).
func placeholders(text string, ms []rules.Match) string {
	var b strings.Builder
	counts, seen := map[string]int{}, map[string]int{}
	last := 0
	for _, m := range ms {
		key := m.Label + "\x00" + m.Value
		n, ok := seen[key]
		if !ok {
			counts[m.Label]++
			n = counts[m.Label]
			seen[key] = n
		}
		b.WriteString(text[last:m.Start])
		fmt.Fprintf(&b, "<%s_%d>", m.Label, n)
		last = m.End
	}
	b.WriteString(text[last:])
	return b.String()
}

// withPacks is the built-in rules with the country packs' rules in front of name, the way ruleset.AddSpecRules
// puts them (strict profile, so medium specs count).
func withPacks(t *testing.T, names ...string) []rules.Rule {
	t.Helper()
	packs := loadPacks(t)
	var extra []rules.Rule
	for _, n := range names {
		rs, errs := spec.CompilePack(packs[n], spec.CompileOptions{Sensitivity: spec.SensitivityStrict})
		if len(errs) > 0 {
			t.Fatal(errs)
		}
		extra = append(extra, rs...)
	}
	return rules.InsertBefore(rules.Builtin(), "name", extra...)
}

// TestCountryTexts: one text per country, in its language, with a name, an ID and an IBAN.
func TestCountryTexts(t *testing.T) {
	tests := []struct {
		pack, in, out string
	}{
		{"country-de",
			"Guten Tag, hier Dr. Müller. Meine Steuer-ID ist 36 574 261 809, mein Konto DE89 3704 0044 0532 0130 00.",
			"Guten Tag, hier <NAME_1>. Meine Steuer-ID ist <TAX_ID_PERSON_1>, mein Konto <IBAN_1>."},
		{"country-fr",
			"Bonjour, ici Dr. Dupont. Mon numéro de sécurité sociale est 2 95 10 99 126 111 93, mon IBAN FR14 2004 1010 0505 0001 3M02 606.",
			"Bonjour, ici <NAME_1>. Mon numéro de sécurité sociale est <NATIONAL_ID_1>, mon IBAN <IBAN_1>."},
		{"country-nl",
			"Goedendag, met Dr. Jansen. Mijn BSN is 111222333 en mijn rekening NL91 ABNA 0417 1643 00.",
			"Goedendag, met <NAME_1>. Mijn BSN is <NATIONAL_ID_1> en mijn rekening <IBAN_1>."},
		{"country-es",
			"Buenos días, soy Dr. García. Mi DNI es 54362315-K y mi cuenta ES91 2100 0418 4502 0005 1332.",
			"Buenos días, soy <NAME_1>. Mi DNI es <NATIONAL_ID_1> y mi cuenta <IBAN_1>."},
	}
	for _, tc := range tests {
		got := placeholders(tc.in, rules.Find(tc.in, withPacks(t, tc.pack)))
		if got != tc.out {
			t.Errorf("%s:\n got  %q\n want %q", tc.pack, got, tc.out)
		}
	}
}

// TestCountryHardNegatives: order numbers, dates, phone numbers of the same length and version strings stay
// as they are, with all four packs and the built-in rules active (phone numbers excepted: the built-in phone
// rule takes those, which is its own behaviour and not the packs').
func TestCountryHardNegatives(t *testing.T) {
	all := withPacks(t, "country-de", "country-fr", "country-nl", "country-es")
	var packRules []rules.Rule
	for _, r := range all {
		if r.Spec != nil {
			packRules = append(packRules, r)
		}
	}
	if len(packRules) < 26 {
		t.Fatalf("only %d pack rules compiled", len(packRules))
	}
	for _, in := range []string{
		"Bestellnummer 36574261808 wurde versandt",
		"Order 123456789 is verzonden en ticket 12345678",
		"Commande 295109912611194 expédiée, colis 73282932000075",
		"Pedido B64717839 enviado, referencia 54362315A, 281234567840",
		"Termin am 28.11.2026, am 2026-11-28 und am 28/11/2026",
		"Version 2.11.2026, v1.2.3-rc1, build 20261128",
		"Hotline 49151123456, SIREN 612 345 679, kvk-less 1234 5678",
	} {
		if ms := rules.Find(in, packRules); len(ms) != 0 {
			t.Errorf("%q: matched %+v", in, ms)
		}
	}
}
