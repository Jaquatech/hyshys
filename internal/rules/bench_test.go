package rules

import (
	"strings"
	"testing"
)

// All values below are fictional test data.

const prose = "The quick brown fox jumps over the lazy dog while the market opens and the team reviews the plan. "

// repeatTo returns the first n bytes of s repeated.
func repeatTo(s string, n int) string {
	return strings.Repeat(s, n/len(s)+1)[:n]
}

func BenchmarkFindShortClean(b *testing.B) {
	text := repeatTo(prose, 200)
	rs := Builtin()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		Find(text, rs)
	}
}

func BenchmarkFindShortPII(b *testing.B) {
	text := "Contact jan.virtanen@example.fi from host 192.168.1.10, IBAN FI21 1234 5600 0007 85, thanks."
	rs := Builtin()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		Find(text, rs)
	}
}

func BenchmarkFindLongClean(b *testing.B) {
	text := repeatTo(prose, 20*1024)
	rs := Builtin()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		Find(text, rs)
	}
}
