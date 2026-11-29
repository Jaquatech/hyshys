package spec

import (
	"strings"
	"testing"

	"hyshys/internal/rules"
)

// All numbers are synthetic.
const dniSpec = `{
  "schema": 1, "id": "es.dni", "country": "ES", "category": "NATIONAL_ID",
  "pattern": "\\b\\d{8}[- ]?[A-HJ-NP-TV-Z]\\b", "normalize": "alnum_upper",
  "validator": {"name": "check_letter_table", "params": {"modulus": 23, "table": "TRWAGMYFPDXBNJZSQVHLCKE", "length": 9}},
  "confidence": "high",
  "vectors": {"valid": ["54362315-K", "54362315K"], "invalid": ["54362315-A", "5436231-K", "00000000-T"],
    "text": [
      {"in": "Mi DNI es 54362315-K, gracias", "out": "Mi DNI es <NATIONAL_ID_1>, gracias"},
      {"in": "Referencia 54362315A del pedido", "out": null}
    ]}
}`

func loadSpec(t *testing.T, js string) Spec {
	t.Helper()
	p := load(t, `{"schema":1,"pack":"t","version":"1","specs":[`+js+`]}`)
	return p.Specs[0]
}

func TestCompileDNI(t *testing.T) {
	s := loadSpec(t, dniSpec)
	r, err := Compile(s, CompileOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if r.Name != "es.dni" || r.Label != "NATIONAL_ID" || r.Prefilter == nil || r.Spec == nil || r.Spec.Confidence != "high" {
		t.Fatalf("rule = %+v", r)
	}
	for _, tc := range []struct {
		in   string
		want bool
	}{
		{"54362315-K", true},
		{"54362315-A", false},
	} {
		if got := r.Keep(tc.in); got != tc.want {
			t.Errorf("Keep(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
	text := "Mi DNI es 54362315-K, gracias"
	got := rules.Find(text, []rules.Rule{r})
	if len(got) != 1 || got[0].Value != "54362315-K" || got[0].Rule != "es.dni" {
		t.Fatalf("Find = %+v", got)
	}
	if got := rules.Find("Referencia 54362315A del pedido", []rules.Rule{r}); len(got) != 0 {
		t.Errorf("hard negative matched: %+v", got)
	}
	if f := RunVectors(Pack{Specs: []Spec{s}}, CompileOptions{}); len(f) != 0 {
		t.Errorf("vectors failed: %v", f)
	}
}

func TestCompileConfidenceGate(t *testing.T) {
	base := strings.Replace(dniSpec, `"confidence": "high"`, `"confidence": "CONF"`, 1)
	for _, tc := range []struct {
		conf, sens string
		want       bool
	}{
		{"high", "", true},
		{"high", "quiet", true},
		{"medium", "strict", true},
		{"medium", "balanced", false},
		{"medium", "", false},
		{"medium", "quiet", false},
		{"low", "strict", false},
		{"low", "balanced", false},
	} {
		s := loadSpec(t, strings.Replace(base, "CONF", tc.conf, 1))
		r, err := Compile(s, CompileOptions{Sensitivity: tc.sens})
		if err != nil {
			t.Fatal(err)
		}
		if got := r.Keep("54362315-K"); got != tc.want {
			t.Errorf("%s/%q: Keep = %v, want %v", tc.conf, tc.sens, got, tc.want)
		}
	}
}

func TestCompileErrors(t *testing.T) {
	for name, js := range map[string]string{
		"bad pattern":   strings.Replace(dniSpec, `\\b\\d{8}`, `(`, 1),
		"bad validator": strings.Replace(dniSpec, `check_letter_table`, `nope`, 1),
		"bad params":    strings.Replace(dniSpec, `"modulus": 23`, `"modulus": 22`, 1),
		"bad normalize": strings.Replace(dniSpec, `alnum_upper`, `lower`, 1),
	} {
		if _, err := Compile(loadSpec(t, js), CompileOptions{}); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	if _, err := Compile(loadSpec(t, dniSpec), CompileOptions{Sensitivity: "loud"}); err == nil {
		t.Error("unknown sensitivity accepted")
	}
}

func TestRunVectorsReportsFailures(t *testing.T) {
	js := strings.Replace(dniSpec, `"valid": ["54362315-K", "54362315K"]`, `"valid": ["54362315-K", "54362315-A"]`, 1)
	js = strings.Replace(js, `"out": null`, `"out": "x"`, 1)
	js = strings.Replace(js, `<NATIONAL_ID_1>`, `<WRONG_1>`, 1)
	fails := RunVectors(Pack{Specs: []Spec{loadSpec(t, js)}}, CompileOptions{})
	kinds := map[string]int{}
	for _, f := range fails {
		kinds[f.Kind]++
	}
	if kinds["valid"] != 1 || kinds["text"] != 2 || len(fails) != 3 {
		t.Errorf("failures = %v", fails)
	}
}

func TestRunVectorsFormatOnly(t *testing.T) {
	s := loadSpec(t, `{"schema":1,"id":"eu.x","country":"EU","category":"OTHER","pattern":"\\bX{4}\\b","confidence":"low",
	  "vectors":{"valid":["XXXX"],"invalid":["XXX","aXXXX"]}}`)
	if f := RunVectors(Pack{Specs: []Spec{s}}, CompileOptions{}); len(f) != 0 {
		t.Errorf("failures = %v", f)
	}
}
