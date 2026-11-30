package packs

import (
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
)

// numbersText is about 1 MB of keyword-free prose with n digit strings in it. The strings are the valid vectors of
// the country packs, so most of them pass a spec's regex and validator and reach the context step.
func numbersText(tb testing.TB, size, n int) string {
	tb.Helper()
	ps, err := Embedded()
	if err != nil {
		tb.Fatal(err)
	}
	var vals []string
	for _, p := range ps {
		if p.Kind != "country" {
			continue
		}
		for _, s := range p.Specs {
			vals = append(vals, s.Vectors.Valid...)
		}
	}
	gap := size/n - 16
	var b strings.Builder
	for i := 0; i < n; i++ {
		b.WriteString(strings.Repeat("lorem ipsum dolor ", gap/18+1)[:gap])
		b.WriteString(" ")
		b.WriteString(vals[i%len(vals)])
		b.WriteString(" ")
	}
	return b.String()
}

// countryRules compiles the country packs at a sensitivity and puts them in front of the built-ins' name rule.
func countryRules(tb testing.TB, sens string, keepContext bool) []rules.Rule {
	tb.Helper()
	ps, err := Embedded()
	if err != nil {
		tb.Fatal(err)
	}
	var extra []rules.Rule
	for _, p := range ps {
		if p.Kind != "country" {
			continue
		}
		rs, errs := spec.CompilePack(p, spec.CompileOptions{Sensitivity: sens})
		if len(errs) > 0 {
			tb.Fatal(errs)
		}
		for i := range rs {
			if !keepContext {
				rs[i].Context = nil
			}
		}
		extra = append(extra, rs...)
	}
	return rules.InsertBefore(rules.Builtin(), "name", extra...)
}

// BenchmarkContextStep measures what the context step adds: 1 MB with 10,000 digit strings and no keywords,
// the eight country packs in the balanced profile, against the same spec rules with Rule.Context removed.
// Run: go test ./internal/rules/packs -run xxx -bench BenchmarkContextStep -count 5.
func BenchmarkContextStep(b *testing.B) {
	text := numbersText(b, 1<<20, 10000)
	for _, tc := range []struct {
		name string
		keep bool
	}{{"nocontext", false}, {"context", true}} {
		rs := countryRules(b, spec.SensitivityBalanced, tc.keep)
		b.Run(tc.name, func(b *testing.B) {
			b.SetBytes(int64(len(text)))
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				rules.Find(text, rs)
			}
		})
	}
}

// TestContextStepIsExercised guards the benchmark: the text must produce many context rejections.
func TestContextStepIsExercised(t *testing.T) {
	text := numbersText(t, 1<<20, 10000)
	_, stats := rules.FindDetailed(text, countryRules(t, spec.SensitivityBalanced, true))
	rejected := 0
	for _, st := range stats {
		rejected += st.ContextRejected
	}
	if rejected < 2000 {
		t.Errorf("only %d candidates reached the context step", rejected)
	}
}
