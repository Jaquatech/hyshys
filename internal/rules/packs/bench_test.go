package packs

import (
	"slices"
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
)

const benchProse = "The quick brown fox jumps over the lazy dog while the market opens and the team reviews the plan. "

// benchNumbers is prose full of order numbers, dates and versions: digit runs everywhere, and no identifier.
const benchNumbers = "Order 20261128 shipped on 28.11.2026, version 2.11.2026, ticket 4417 2203 9981, total 1234567 EUR. "

// benchText is size bytes of prose with one PII line per `every` bytes (0 = clean prose; every < 0 = the
// numbers prose). All values are fictional.
func benchText(size, every int) string {
	rep := func(n int) string { return strings.Repeat(benchProse, n/len(benchProse)+1)[:n] }
	if every < 0 {
		return strings.Repeat(benchNumbers, size/len(benchNumbers)+1)[:size]
	}
	if every == 0 {
		return rep(size)
	}
	line := "Contact person@example.com, IBAN FI21 1234 5600 0007 85, PESEL 44051401359, NIP 856-734-62-15, DNI 54362315-K, personnummer 880320-0016.\n"
	var b strings.Builder
	for b.Len() < size {
		b.WriteString(rep(every - len(line)))
		b.WriteString(line)
	}
	return b.String()[:size]
}

// allCountryRules is the built-in rules with the eight country packs in front of name (strict profile).
func allCountryRules(tb testing.TB) []rules.Rule { return packRules(tb, "country") }

// packRules is the built-in rules with the embedded packs in front of name (strict profile): only the packs of
// the given kinds, or all of them (eu-core and the countries) when none is given.
func packRules(tb testing.TB, kinds ...string) []rules.Rule {
	tb.Helper()
	ps, err := Embedded()
	if err != nil {
		tb.Fatal(err)
	}
	var extra []rules.Rule
	for _, p := range ps {
		if len(kinds) > 0 && !slices.Contains(kinds, p.Kind) {
			continue
		}
		rs, errs := spec.CompilePack(p, spec.CompileOptions{Sensitivity: spec.SensitivityStrict})
		if len(errs) > 0 {
			tb.Fatal(errs)
		}
		extra = append(extra, rs...)
	}
	return rules.InsertBefore(rules.Builtin(), "name", extra...)
}

// BenchmarkCountryPacks compares the built-in rules alone with the built-ins plus all eight country packs on
// 1 MB of text. The added time is "packs" minus "builtin". Run: go test ./internal/rules/packs -run xxx -bench
// BenchmarkCountryPacks -count 5.
func BenchmarkCountryPacks(b *testing.B) {
	sets := []struct {
		name  string
		rules []rules.Rule
	}{
		{"builtin", rules.Builtin()},
		{"packs", allCountryRules(b)},
		{"all", packRules(b)}, // built-ins plus eu-core and all country packs
	}
	for _, tx := range []struct {
		name        string
		size, every int
	}{{"1MB/clean", 1 << 20, 0}, {"1MB/pii", 1 << 20, 10 << 10}, {"1MB/numbers", 1 << 20, -1}} {
		text := benchText(tx.size, tx.every)
		for _, rs := range sets {
			b.Run(tx.name+"/"+rs.name, func(b *testing.B) {
				b.SetBytes(int64(len(text)))
				b.ReportAllocs()
				b.ResetTimer()
				for i := 0; i < b.N; i++ {
					rules.Find(text, rs.rules)
				}
			})
		}
	}
}
