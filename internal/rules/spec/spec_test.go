package spec

import (
	"strings"
	"testing"
)

const goodPack = `{
  "schema": 1, "pack": "country-es", "version": "1.0.0", "title": {"en": "Spain"},
  "kind": "country", "countries": ["ES"], "languages": ["es", "en"], "requires": ["eu-core"],
  "specs": [
    {
      "schema": 1, "id": "es.dni", "country": "ES", "category": "NATIONAL_ID", "label": "NATIONAL_ID",
      "title": {"en": "Spanish DNI"},
      "pattern": "\\b\\d{8}[- ]?[A-Z]\\b", "normalize": "alnum_upper",
      "validator": {"name": "luhn", "params": {"length": [9, 9]}},
      "confidence": "medium",
      "context": {"window": 48, "keywords": {"es": ["dni"], "en": ["national id"]}},
      "languages": ["es", "en"], "default_action": "placeholder",
      "vectors": {
        "valid": ["a", "b"], "invalid": ["c", "d", "e"], "synthetic": true,
        "text": [
          {"in": "Mi DNI es X, gracias", "out": "Mi DNI es <NATIONAL_ID_1>, gracias"},
          {"in": "Referencia X del pedido", "out": null},
          {"in": "Pedido Y", "out": null}
        ]
      }
    },
    {
      "schema": 1, "id": "eu.iban_like", "country": "EU", "category": "BANK",
      "pattern": "\\bX{4}\\b", "confidence": "low",
      "context": {"keywords": {"en": ["iban"], "fr": ["iban"]}},
      "vectors": {"valid": ["a", "b"], "invalid": ["c", "d", "e"],
        "text": [{"in": "a", "out": null}, {"in": "b", "out": null}]}
    }
  ]
}`

func load(t *testing.T, js string) Pack {
	t.Helper()
	p, err := LoadPack(strings.NewReader(js))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// mutated loads goodPack after replacing old with new once.
func mutated(t *testing.T, old, repl string) Pack {
	t.Helper()
	if !strings.Contains(goodPack, old) {
		t.Fatalf("test bug: %q not in goodPack", old)
	}
	return load(t, strings.Replace(goodPack, old, repl, 1))
}

func TestGoodPack(t *testing.T) {
	p := load(t, goodPack)
	if p.Pack != "country-es" || len(p.Specs) != 2 {
		t.Fatalf("unexpected pack %q with %d specs", p.Pack, len(p.Specs))
	}
	s := p.Specs[0]
	if s.Validator == nil || s.Validator.Name != "luhn" || !s.Validator.Params.Has("length") {
		t.Fatal("validator not loaded")
	}
	if s.Vectors.Text[1].Out != nil || s.Vectors.Text[0].Out == nil || !s.Vectors.Synthetic {
		t.Fatal("vectors not loaded")
	}
	if errs := Validate(p); len(errs) != 0 {
		t.Fatalf("good pack rejected: %v", errs)
	}
}

func TestLoadStrict(t *testing.T) {
	for name, js := range map[string]string{
		"unknown pack field": `{"schema":1,"pack":"x","version":"1","specs":[],"bogus":1}`,
		"unknown spec field": strings.Replace(goodPack, `"notes"`, `"x"`, 1) + "",
		"trailing data":      goodPack + ` {}`,
		"not json":           `nope`,
	} {
		if name == "unknown spec field" {
			js = strings.Replace(goodPack, `"label": "NATIONAL_ID",`, `"label": "NATIONAL_ID", "colour": "red",`, 1)
		}
		if _, err := LoadPack(strings.NewReader(js)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

// TestSuffixIDs: eu.vat.<cc> takes the country of its suffix (el is Greece).
func TestSuffixIDs(t *testing.T) {
	for _, c := range [][2]string{{"eu.vat.de", "DE"}, {"eu.vat.el", "GR"}, {"eu.vat.xi", "XI"}} {
		p := mutated(t, `"id": "eu.iban_like", "country": "EU"`, `"id": "`+c[0]+`", "country": "`+c[1]+`"`)
		for _, e := range Validate(p) {
			if strings.Contains(e.Error(), "id ") || strings.Contains(e.Error(), "country") {
				t.Errorf("%s with country %s: %v", c[0], c[1], e)
			}
		}
	}
}

func TestValidate(t *testing.T) {
	tests := []struct {
		name, old, repl, want string
	}{
		{"pack schema", `"schema": 1, "pack"`, `"schema": 2, "pack"`, "pack: schema"},
		{"pack kind", `"kind": "country"`, `"kind": "weird"`, "unknown kind"},
		{"spec schema", `"schema": 1, "id": "es.dni"`, `"schema": 3, "id": "es.dni"`, "es.dni: schema"},
		{"duplicate id", `"id": "eu.iban_like"`, `"id": "es.dni"`, "duplicate id"},
		{"bad id", `"id": "es.dni"`, `"id": "ES-dni"`, "id must look like"},
		{"id country mismatch", `"id": "es.dni"`, `"id": "fr.dni"`, "does not match country"},
		{"suffix country mismatch", `"id": "eu.iban_like"`, `"id": "eu.vat.de"`, "does not match country"},
		{"suffix on a country id", `"id": "es.dni"`, `"id": "es.dni.es"`, "country suffix"},
		{"bad country", `"country": "ES"`, `"country": "Spain"`, "country must be"},
		{"bad category", `"category": "NATIONAL_ID"`, `"category": "NOPE"`, "unknown category"},
		{"bad label", `"label": "NATIONAL_ID"`, `"label": "national id"`, "label"},
		{"bad regex", `\\b\\d{8}[- ]?[A-Z]\\b`, `(?=x)\\d`, "RE2"},
		{"empty pattern", `"pattern": "\\bX{4}\\b"`, `"pattern": ""`, "pattern is required"},
		{"bad normalize", `"alnum_upper"`, `"upper"`, "unknown normalize"},
		{"bad confidence", `"confidence": "medium"`, `"confidence": "sure"`, "confidence must be"},
		{"bad action", `"placeholder"`, `"shred"`, "default_action"},
		{"no validator with medium", `"validator": {"name": "luhn", "params": {"length": [9, 9]}},`, ``, "needs a validator"},
		{"validator without name", `"validator": {"name": "luhn"`, `"validator": {"name": ""`, "validator needs a name"},
		{"missing en keywords", `"es": ["dni"], "en": ["national id"]`, `"es": ["dni"]`, "en list"},
		{"missing second language", `"es": ["dni"], "en": ["national id"]`, `"en": ["national id"]`, "besides en"},
		{"no context", `"context": {"window": 48, "keywords": {"es": ["dni"], "en": ["national id"]}},`, ``, "needs context keywords"},
		{"too few valid", `"valid": ["a", "b"], "invalid": ["c", "d", "e"], "synthetic"`, `"valid": ["a"], "invalid": ["c", "d", "e"], "synthetic"`, "valid vectors"},
		{"too few invalid", `"invalid": ["c", "d", "e"], "synthetic"`, `"invalid": ["c", "d"], "synthetic"`, "invalid vectors"},
		{"too few hard negatives", `{"in": "Pedido Y", "out": null}`, `{"in": "Pedido Y", "out": "z"}`, "hard negatives"},
	}
	for _, tc := range tests {
		errs := Validate(mutated(t, tc.old, tc.repl))
		found := false
		for _, e := range errs {
			if strings.Contains(e.Error(), tc.want) {
				found = true
			}
		}
		if !found {
			t.Errorf("%s: want an error containing %q, got %v", tc.name, tc.want, errs)
		}
	}
}

func TestDisplayLength(t *testing.T) {
	ok := strings.Repeat("a", MaxDisplay)
	if errs := Validate(mutated(t, `"label": "NATIONAL_ID",`, `"label": "NATIONAL_ID", "display": "`+ok+`",`)); len(errs) != 0 {
		t.Errorf("a %d character display was rejected: %v", MaxDisplay, errs)
	}
	long := ok + "a"
	errs := Validate(mutated(t, `"label": "NATIONAL_ID",`, `"label": "NATIONAL_ID", "display": "`+long+`",`))
	found := false
	for _, e := range errs {
		found = found || strings.Contains(e.Error(), "display is 41 characters")
	}
	if !found {
		t.Errorf("a 41 character display was accepted: %v", errs)
	}
}

func TestHighNeedsNoContextOrNegatives(t *testing.T) {
	p := load(t, `{"schema":1,"pack":"p","version":"1","specs":[{"schema":1,"id":"it.cf","country":"IT",
	  "category":"TAX_ID_PERSON","pattern":"x","confidence":"high","validator":{"name":"luhn"},
	  "vectors":{"valid":["a","b"],"invalid":["c","d","e"]}}]}`)
	if errs := Validate(p); len(errs) != 0 {
		t.Fatalf("high spec rejected: %v", errs)
	}
}

// TestReviewedSourcesDefaultOff: the optional pack and spec fields (eu03a) are loaded and kept, and bad
// sources are reported. Packs without them stay valid (TestGoodPack).
func TestReviewedSourcesDefaultOff(t *testing.T) {
	p := load(t, strings.Replace(goodPack, `"default_action": "placeholder",`, `"default_action": "placeholder", "reviewed": true, "default_off": true,`, 1))
	if !p.Specs[0].Reviewed || !p.Specs[0].DefaultOff || p.Specs[1].Reviewed || p.Specs[1].DefaultOff {
		t.Errorf("spec flags not kept: %+v", p.Specs)
	}
	if errs := Validate(p); len(errs) != 0 {
		t.Fatalf("rejected: %v", errs)
	}

	withSources := func(src string) string {
		return strings.Replace(goodPack, `"requires": ["eu-core"],`, `"requires": ["eu-core"], `+src+`,`, 1)
	}
	good := load(t, withSources(`"reviewed": false, "sources": [{"url": "https://example.org/a", "accessed": "2026-11-30"}, {"url": "https://example.org/b"}]`))
	if good.Reviewed || len(good.Sources) != 2 || good.Sources[0].Accessed != "2026-11-30" || good.Sources[1].Accessed != "" {
		t.Errorf("pack fields not kept: %+v", good)
	}
	if errs := Validate(good); len(errs) != 0 {
		t.Fatalf("rejected: %v", errs)
	}

	for name, src := range map[string]string{
		"no url":     `{"accessed": "2026-11-30"}`,
		"blank url":  `{"url": " "}`,
		"bad date":   `{"url": "https://example.org/a", "accessed": "30.11.2026"}`,
		"not a date": `{"url": "https://example.org/a", "accessed": "2026-13-40"}`,
	} {
		bad := load(t, withSources(`"sources": [`+src+`]`))
		if errs := Validate(bad); len(errs) != 1 || !strings.Contains(errs[0].Error(), "sources[0]") {
			t.Errorf("%s: errors = %v", name, errs)
		}
	}
	if _, err := LoadPack(strings.NewReader(withSources(`"sources": [{"url": "u", "note": "x"}]`))); err == nil {
		t.Error("unknown source field accepted")
	}
}
