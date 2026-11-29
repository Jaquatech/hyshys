package spec

import (
	"fmt"
	"strings"
	"testing"

	"hyshys/internal/rules"
)

// All values are fictional.
const benchProse = "The quick brown fox jumps over the lazy dog while the market opens and the team reviews the plan. "

// benchText returns size bytes of prose with one PII line (email, IP, IBAN, phone, a valid DNI) per every bytes;
// every 0 means clean prose.
func benchText(size, every int) string {
	rep := func(n int) string { return strings.Repeat(benchProse, n/len(benchProse)+1)[:n] }
	if every == 0 {
		return rep(size)
	}
	line := "Contact person@example.com from 10.1.2.3, IBAN FI21 1234 5600 0007 85, phone +358 40 123 4567, DNI 54362315-K.\n"
	var b strings.Builder
	for b.Len() < size {
		b.WriteString(rep(every - len(line)))
		b.WriteString(line)
	}
	return b.String()[:size]
}

// BenchmarkFindWithSpecs runs Find with the built-in rules alone and with 50 copies of es.dni inserted
// before name, on 4 KB and 1 MB of text, clean and with PII. Compare "builtin" with "specs50".
func BenchmarkFindWithSpecs(b *testing.B) {
	s := mustLoadSpec(b, dniSpec)
	one, err := Compile(s, CompileOptions{})
	if err != nil {
		b.Fatal(err)
	}
	copies := make([]rules.Rule, 50)
	for i := range copies {
		copies[i] = one
		copies[i].Name = fmt.Sprintf("es.dni_%d", i)
	}
	sets := []struct {
		name  string
		rules []rules.Rule
	}{
		{"builtin", rules.Builtin()},
		{"specs50", rules.InsertBefore(rules.Builtin(), "name", copies...)},
	}
	texts := []struct {
		name        string
		size, every int
	}{
		{"4KB/clean", 4 << 10, 0},
		{"4KB/pii", 4 << 10, 1 << 10},
		{"1MB/clean", 1 << 20, 0},
		{"1MB/pii", 1 << 20, 10 << 10},
	}
	for _, tx := range texts {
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

func mustLoadSpec(tb testing.TB, js string) Spec {
	tb.Helper()
	p, err := LoadPack(strings.NewReader(`{"schema":1,"pack":"t","version":"1","specs":[` + js + `]}`))
	if err != nil {
		tb.Fatal(err)
	}
	return p.Specs[0]
}
