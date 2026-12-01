package packs

import (
	"strings"
	"testing"
	"unicode/utf8"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
	"hyshys/internal/rules/validators"
)

func TestEmbeddedPacksLoadAndPassTheirVectors(t *testing.T) {
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]bool{}
	for _, p := range ps {
		for _, s := range p.Specs {
			ids[s.ID] = true
		}
		for _, f := range spec.RunVectors(p, spec.CompileOptions{Sensitivity: spec.SensitivityStrict}) {
			t.Errorf("%s: %v", p.Pack, f)
		}
		if _, errs := spec.CompilePack(p, spec.CompileOptions{}); len(errs) > 0 {
			t.Errorf("%s: %v", p.Pack, errs)
		}
	}
	for _, want := range []string{"nl.bsn", "es.dni", "fi.alv"} {
		if !ids[want] {
			t.Errorf("embedded packs lack %s", want)
		}
	}
	// No spec duplicates a built-in rule name.
	for _, b := range rules.Builtin() {
		if ids[b.Name] {
			t.Errorf("spec id %s clashes with a built-in rule", b.Name)
		}
	}
}

// Every embedded spec has a list name (ui14), at most spec.MaxDisplay characters, and no two share one.
func TestEmbeddedDisplayNames(t *testing.T) {
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]string{}
	for _, p := range ps {
		for _, s := range p.Specs {
			if s.Display == "" {
				t.Errorf("%s has no display", s.ID)
				continue
			}
			if n := utf8.RuneCountInString(s.Display); n > spec.MaxDisplay {
				t.Errorf("%s: display %q has %d characters", s.ID, s.Display, n)
			}
			if other, dup := seen[s.Display]; dup {
				t.Errorf("%s and %s share the display %q", s.ID, other, s.Display)
			}
			seen[s.Display] = s.ID
		}
	}
}

// TestEUCorePack: the specs of eu-core, no eu.iban (it stays a built-in), and the vector minimums for every
// spec, hard negatives included (eu02b).
func TestEUCorePack(t *testing.T) {
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	var pack *spec.Pack
	for i := range ps {
		if ps[i].Pack == "eu-core" {
			pack = &ps[i]
		}
	}
	if pack == nil {
		t.Fatal("no eu-core pack")
	}
	ids := map[string]bool{}
	vat := 0
	for _, s := range pack.Specs {
		ids[s.ID] = true
		if strings.HasPrefix(s.ID, "eu.vat.") {
			vat++
		}
		neg := 0
		for _, tv := range s.Vectors.Text {
			if tv.Out == nil {
				neg++
			}
		}
		if len(s.Vectors.Valid) < 2 || len(s.Vectors.Invalid) < 3 || neg < 2 {
			t.Errorf("%s: %d valid, %d invalid, %d hard negatives; want 2, 3, 2", s.ID, len(s.Vectors.Valid), len(s.Vectors.Invalid), neg)
		}
	}
	if vat != 28 || len(pack.Specs) != 33 {
		t.Errorf("eu-core has %d VAT specs and %d specs, want 28 and 33", vat, len(pack.Specs))
	}
	for _, want := range []string{"eu.bic", "eu.lei", "eu.eori", "eu.sepa_creditor_id", "eu.rf_reference", "eu.vat.el", "eu.vat.xi"} {
		if !ids[want] {
			t.Errorf("eu-core lacks %s", want)
		}
	}
	if ids["eu.iban"] {
		t.Error("eu.iban must stay a built-in rule, not a spec")
	}
	// Every VAT validator has a spec.
	for _, cc := range validators.VATCountries() {
		if !ids["eu.vat."+cc] {
			t.Errorf("no spec for validator vat_%s", cc)
		}
	}
}

// TestDNITable is the es.dni table from the task: valid and invalid numbers, a replaced text, a hard negative.
func TestDNITable(t *testing.T) {
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	var dni spec.Spec
	for _, p := range ps {
		for _, s := range p.Specs {
			if s.ID == "es.dni" {
				dni = s
			}
		}
	}
	r, err := spec.Compile(dni, spec.CompileOptions{})
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name, text, want string
	}{
		{"valid", "54362315-K", "<NATIONAL_ID_1>"},
		{"invalid letter", "54362315-A", "54362315-A"},
		{"replaced in text", "Mi DNI es 54362315-K, gracias", "Mi DNI es <NATIONAL_ID_1>, gracias"},
		{"hard negative", "Referencia 54362315A del pedido", "Referencia 54362315A del pedido"},
		{"all zero", "00000000-T", "00000000-T"},
	}
	for _, tc := range tests {
		ms := rules.Find(tc.text, []rules.Rule{r})
		got := tc.text
		if len(ms) == 1 {
			got = tc.text[:ms[0].Start] + "<" + ms[0].Label + "_1>" + tc.text[ms[0].End:]
		}
		if got != tc.want {
			t.Errorf("%s: got %q, want %q", tc.name, got, tc.want)
		}
	}
}
