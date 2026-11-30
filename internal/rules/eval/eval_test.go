package eval

import (
	"bytes"
	"fmt"
	"os"
	"strings"
	"testing"
	"testing/fstest"

	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/rules/spec"
)

func luhnOK(s string) bool {
	sum, alt := 0, false
	for i := len(s) - 1; i >= 0; i-- {
		n := int(s[i] - '0')
		if alt {
			n *= 2
			if n > 9 {
				n -= 9
			}
		}
		sum += n
		alt = !alt
	}
	return sum%10 == 0
}

// luhnNumbers returns n six-digit numbers that pass the Luhn check and k that do not.
func luhnNumbers(n, k int) (valid, invalid []string) {
	for v := 100000; len(valid) < n || len(invalid) < k; v += 7 {
		s := fmt.Sprint(v)
		if luhnOK(s) {
			if len(valid) < n {
				valid = append(valid, s)
			}
		} else if len(invalid) < k {
			invalid = append(invalid, s)
		}
	}
	return
}

const tinyPack = `{"schema":1,"pack":"tiny","version":"1","specs":[{"schema":1,"id":"de.tiny","country":"DE","category":"NATIONAL_ID",
"pattern":"\\b\\d{6}\\b","normalize":"digits","validator":{"name":"luhn","params":{"length":[6]}},"confidence":"high",
"vectors":{"valid":["a","b"],"invalid":["a","b","c"]}}]}`

func tinyProfile(t *testing.T) Profile {
	t.Helper()
	pk, err := spec.LoadPack(strings.NewReader(tinyPack))
	if err != nil {
		t.Fatal(err)
	}
	return Profile{Name: "tiny", Sensitivity: spec.SensitivityBalanced, Packs: []spec.Pack{pk}}
}

// A hand-made corpus with known scores.
func TestRunTinyCorpus(t *testing.T) {
	v, bad := luhnNumbers(4, 2)
	span := func(text, value string) Span {
		i := strings.Index(text, value)
		return Span{Start: i, End: i + len(value), Label: "NATIONAL_ID", Spec: "de.tiny"}
	}
	t1 := "code " + v[0] + " end"                    // found exactly
	t2 := "id " + v[1] + " end"                      // expected span is wider: found relaxed only
	t3 := "code " + bad[0] + " end"                  // invalid number: missed
	t4 := "code " + v[2] + " and also " + v[3] + "." // found exactly, plus a second match nobody expected
	c := &Corpus{
		Positives: []Doc{
			{ID: "p1", Spec: "de.tiny", Source: SourceGenerated, Text: t1, Spans: []Span{span(t1, v[0])}},
			{ID: "p2", Spec: "de.tiny", Source: SourceGenerated, Text: t2, Spans: []Span{{Start: 0, End: 3 + len(v[1]), Label: "NATIONAL_ID", Spec: "de.tiny"}}},
			{ID: "p3", Spec: "de.tiny", Source: SourceVector, Text: t3, Spans: []Span{span(t3, bad[0])}},
			{ID: "p4", Spec: "de.tiny", Source: SourceGenerated, Text: t4, Spans: []Span{span(t4, v[2])}},
		},
		Digits: []Doc{
			{ID: "d1", Text: "parcel " + v[0] + " left"}, // a false positive
			{ID: "d2", Text: "parcel " + bad[1] + " left"},
			{ID: "d3", Text: "tel " + v[1] + " ok", Allow: []string{"NATIONAL_ID"}}, // allowed
		},
		Noise: "one two " + v[0] + "\nthree four",
	}
	r, err := Run(c, tinyProfile(t))
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Specs) != 1 {
		t.Fatalf("specs = %d", len(r.Specs))
	}
	s := r.Specs[0]
	if s.Positives != 4 || s.FoundExact != 2 || s.FoundRelaxed != 3 {
		t.Fatalf("found exact %d relaxed %d of %d, want 2, 3 of 4", s.FoundExact, s.FoundRelaxed, s.Positives)
	}
	if s.Recall != 0.5 || s.RecallRelax != 0.75 {
		t.Errorf("recall %v relaxed %v, want 0.5 and 0.75", s.Recall, s.RecallRelax)
	}
	x := r.Rules[0]
	// Matches: p1 1, p2 1, p4 2 (p3 is invalid).
	if x.Matches != 4 || x.TPExact != 2 || x.TPRelaxed != 3 {
		t.Errorf("matches %d tp %d/%d, want 4, 2/3", x.Matches, x.TPExact, x.TPRelaxed)
	}
	if x.PrecisionExact != 0.5 || x.PrecisionRelaxed != 0.75 {
		t.Errorf("precision %v relaxed %v, want 0.5 and 0.75", x.PrecisionExact, x.PrecisionRelaxed)
	}
	if x.HardNegFP != 1 || r.Digits.FalsePositives != 1 || r.Digits.Allowed != 1 {
		t.Errorf("digits: hard neg fp %d, fp %d, allowed %d, want 1, 1, 1", x.HardNegFP, r.Digits.FalsePositives, r.Digits.Allowed)
	}
	if want := 2.0 / 5.0; x.PrecisionHardNeg != want {
		t.Errorf("precision with hard negatives %v, want %v", x.PrecisionHardNeg, want)
	}
	if r.Noise.Words != 5 || r.Noise.FalsePositives != 1 || r.Noise.PerTenThousand != 2000 {
		t.Errorf("noise: %+v", r.Noise)
	}
	if s.Sources[SourceVector] != 1 || s.Sources[SourceGenerated] != 3 || s.WonBy["de.tiny"] != 2 {
		t.Errorf("sources %v won by %v", s.Sources, s.WonBy)
	}
	if len(r.Labels) != 1 || r.Labels[0].Expected != 4 || r.Labels[0].Matches != 4 {
		t.Errorf("labels %+v", r.Labels)
	}
	if d := f1(0.5, 0.5); d != 0.5 {
		t.Errorf("f1 = %v", d)
	}
	if s.F1Exact != 0.5 {
		t.Errorf("f1 = %v, want 0.5", s.F1Exact)
	}
}

func TestCleaned(t *testing.T) {
	v, _ := luhnNumbers(1, 0)
	p := tinyProfile(t)
	rs, _ := p.Rules()
	text := "a " + v[0] + " b " + v[0]
	got := Cleaned(text, rules.Find(text, rs))
	if got != "a <NATIONAL_ID_1> b <NATIONAL_ID_1>" {
		t.Errorf("Cleaned = %q", got)
	}
}

func TestChecksAndBaseline(t *testing.T) {
	r := &Result{
		Profile: "default", Sensitivity: "balanced",
		Specs: []SpecResult{
			{Spec: "a.high", Confidence: "high", Recall: 0.9, HasRule: true, PrecisionExact: 1},
			{Spec: "a.med", Confidence: "medium", Recall: 1, HasRule: true, PrecisionHardNeg: 0.5},
			{Spec: "a.low", Confidence: "low", Recall: 0},
		},
		Noise: NegativeResult{Words: 10000, PerTenThousand: 3},
	}
	checks := Checks(r)
	misses := Misses(checks)
	keys := []string{}
	for _, m := range misses {
		keys = append(keys, m.Key)
	}
	// Worst first: shortfalls 2 (noise), 0.49 and 0.09.
	if got := strings.Join(keys, ","); got != "noise_fp_per_10000_words,precision_hard_neg/a.med,recall/a.high" {
		t.Fatalf("misses = %s", got)
	}
	if len(checks) != 5 { // a.high x2, a.med x2, noise; the low spec has no target
		t.Fatalf("checks = %d, want 5", len(checks))
	}
	base := NewBaseline(r, checks)
	if p, n := CompareBaseline(checks, base); len(p) != 0 || len(n) != 0 {
		t.Fatalf("same result against its own baseline: %v %v", p, n)
	}
	// Worse: recall drops, and a new miss.
	r.Specs[0].Recall = 0.8
	r.Specs[1].Recall = 0.5
	p, _ := CompareBaseline(Checks(r), base)
	if len(p) != 2 {
		t.Fatalf("problems = %v, want a worse and a new miss", p)
	}
	// Better and fixed: noted, not failed.
	r.Specs[0].Recall = 0.95
	r.Specs[1].Recall = 1
	r.Noise.PerTenThousand = 0.5
	p, n := CompareBaseline(Checks(r), base)
	if len(p) != 0 || len(n) != 2 {
		t.Fatalf("problems %v notes %v, want none and 2", p, n)
	}
	// The baseline file does not depend on line endings.
	raw, err := MarshalBaseline(base)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseBaseline(bytes.ReplaceAll(raw, []byte("\n"), []byte("\r\n"))); err != nil {
		t.Fatal(err)
	}
}

func TestLoadCorpusCRLF(t *testing.T) {
	fsys := fstest.MapFS{
		"positives/de.jsonl":               {Data: []byte("{\"id\":\"a\",\"text\":\"x 1\",\"spans\":[{\"start\":2,\"end\":3,\"label\":\"L\"}]}\r\n")},
		"negatives/digits.jsonl":           {Data: []byte("{\"id\":\"d\",\"text\":\"y\"}\r\n\r\n")},
		"negatives/noise.txt":              {Data: []byte("a b\r\nc\r\n")},
		"confusions/seed.jsonl":            {Data: []byte("{\"name\":\"s\",\"packs\":[\"p\"],\"in\":\"i\",\"out\":\"o\"}\r\n")},
		"confusions/generated/de-pl.jsonl": {Data: []byte("{\"id\":\"c\",\"text\":\"z 1\",\"spans\":[{\"start\":2,\"end\":3,\"label\":\"L\"}]}\n")},
	}
	c, err := LoadCorpus(fsys)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Positives) != 1 || len(c.Digits) != 1 || len(c.Seeds) != 1 || len(c.Confusions) != 1 || c.Noise != "a b\nc\n" {
		t.Errorf("loaded %+v", c)
	}
	if c.Confusions[0].File != "de-pl" {
		t.Errorf("file = %q", c.Confusions[0].File)
	}
	bad := fstest.MapFS{"positives/de.jsonl": {Data: []byte("{\"id\":\"a\",\"text\":\"x\",\"spans\":[{\"start\":0,\"end\":9,\"label\":\"L\"}]}\n")}}
	if _, err := LoadCorpus(bad); err == nil {
		t.Error("a span outside the text must be an error")
	}
}

func TestAlign(t *testing.T) {
	digit := func(c byte) bool { return c >= '0' && c <= '9' }
	alnum := func(c byte) bool { return digit(c) || c >= 'A' && c <= 'Z' }
	for _, tc := range []struct {
		tmpl, g string
		kept    func(byte) bool
		want    string
		ok      bool
	}{
		{"36 574 261 809", "12345678901", digit, "12 345 678 901", true},
		{"DE 136,695 976", "123456789", alnum, "DE 123,456 789", true},
		{"DE 136,695 976", "DE123456789", alnum, "DE 123,456 789", true},
		{"123", "1234", digit, "", false},
	} {
		got, ok := align(tc.tmpl, tc.g, tc.kept)
		if ok != tc.ok || got != tc.want {
			t.Errorf("align(%q, %q) = %q, %v; want %q, %v", tc.tmpl, tc.g, got, ok, tc.want, tc.ok)
		}
	}
}

func embedded(t *testing.T) []spec.Pack {
	t.Helper()
	p, err := packs.Embedded()
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// The generator is deterministic: the same seed gives the same bytes, another seed does not.
func TestGenerateDeterministic(t *testing.T) {
	p := embedded(t)
	a, err := Generate(p, Options{Seed: 7, PerSpec: 6})
	if err != nil {
		t.Fatal(err)
	}
	b, err := Generate(p, Options{Seed: 7, PerSpec: 6})
	if err != nil {
		t.Fatal(err)
	}
	if len(a.Files) == 0 || len(a.Files) != len(b.Files) {
		t.Fatalf("files %d and %d", len(a.Files), len(b.Files))
	}
	for name, data := range a.Files {
		if !bytes.Equal(data, b.Files[name]) {
			t.Errorf("%s differs between two runs with the same seed", name)
		}
	}
	c, err := Generate(p, Options{Seed: 8, PerSpec: 6})
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(a.Files["positives/de.jsonl"], c.Files["positives/de.jsonl"]) {
		t.Error("another seed gave the same positives")
	}
}

// Every generated positive holds a value that its spec's pattern and validator accept, the keyword of medium
// and low specs is in the text, and every country with a country pack has at least 5 templates.
func TestGeneratedPositivesAreValid(t *testing.T) {
	p := embedded(t)
	g, err := Generate(p, Options{Seed: 1, PerSpec: 10})
	if err != nil {
		t.Fatal(err)
	}
	specs := map[string]spec.Spec{}
	for _, pk := range p {
		for _, s := range pk.Specs {
			specs[s.ID] = s
		}
	}
	dir := fstest.MapFS{}
	for name, data := range g.Files {
		dir[name] = &fstest.MapFile{Data: data}
	}
	c, err := LoadCorpus(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Positives) != len(specs)*10 {
		t.Fatalf("positives = %d, want %d", len(c.Positives), len(specs)*10)
	}
	for _, d := range c.Positives {
		s := specs[d.Spec]
		vs, err := newValueSource(s)
		if err != nil {
			t.Fatal(err)
		}
		value := d.Text[d.Spans[0].Start:d.Spans[0].End]
		if !vs.accepts(value) {
			t.Errorf("%s: %q is not accepted by the spec", d.ID, value)
		}
		if s.Confidence != "high" && !hasKeyword(d.Text, s) {
			t.Errorf("%s: no keyword of the spec in the text", d.ID)
		}
	}
	for _, cc := range []string{"de", "fr", "nl", "es", "it", "pl", "se", "fi"} {
		if n := len(templates[langOf(cc)]); n < 5 {
			t.Errorf("%s has %d templates", cc, n)
		}
	}
	for lang, list := range templates {
		for _, tm := range list {
			if strings.Count(tm.Text, "{V}") != 1 || !strings.Contains(tm.Text, "{KW}") || strings.ContainsAny(tm.Text, "0123456789") {
				t.Errorf("%s/%s: template needs one {V}, a {KW} and no digits", lang, tm.Kind)
			}
		}
	}
}

func hasKeyword(text string, s spec.Spec) bool {
	lower := strings.ToLower(text)
	if s.Context == nil {
		return false
	}
	for _, list := range s.Context.Keywords {
		for _, k := range list {
			if strings.Contains(lower, strings.ToLower(k)) {
				return true
			}
		}
	}
	return false
}

// The committed corpora, run for the default profile: every metric that misses its 07 target must be in
// testdata/eu/baseline.json and must not be worse than listed there. Skipped with -short.
func TestTargetsAgainstBaseline(t *testing.T) {
	if testing.Short() {
		t.Skip("evaluation corpora skipped with -short")
	}
	c, err := LoadCorpus(os.DirFS("../../../testdata/eu"))
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Positives) == 0 || c.Noise == "" {
		t.Fatal("the corpora in testdata/eu are missing: run go run ./cmd/evalgen")
	}
	p, err := ProfileByName(ProfileDefault, embedded(t))
	if err != nil {
		t.Fatal(err)
	}
	r, err := Run(c, p)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile("../../../testdata/eu/baseline.json")
	if err != nil {
		t.Fatal(err)
	}
	base, err := ParseBaseline(data)
	if err != nil {
		t.Fatal(err)
	}
	problems, notes := CompareBaseline(Checks(r), base)
	for _, n := range notes {
		t.Log("note:", n)
	}
	for _, pr := range problems {
		t.Error(pr)
	}
}
