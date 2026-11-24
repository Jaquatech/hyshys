package rules

import (
	"fmt"
	"strings"
	"testing"
)

// All values below are fictional test data.

const prose = "The quick brown fox jumps over the lazy dog while the market opens and the team reviews the plan. "

// repeatTo returns the first n bytes of s repeated.
func repeatTo(s string, n int) string {
	return strings.Repeat(s, n/len(s)+1)[:n]
}

// piiLine is one fictional line with one value of each kind the built-in rules
// find: email, IPv4, IBAN, phone and secret assignment. n makes the email and the
// IPv4 distinct, so every line adds five new matches.
func piiLine(n int) string {
	return fmt.Sprintf("Contact person%06d@example.com from host 10.%d.%d.%d, IBAN FI21 1234 5600 0007 85, phone +358 40 123 4567, password = \"Hunter2!Secret\".\n",
		n, (n>>16)&255, (n>>8)&255, n&255)
}

// largeText returns size/every blocks of every bytes each. Every block is prose
// followed by one piiLine, so the density is one PII line per every bytes. It
// also returns the number of PII lines. every must be larger than a piiLine.
func largeText(size, every int) (string, int) {
	blocks := size / every
	var b strings.Builder
	b.Grow(blocks * every)
	for i := 1; i <= blocks; i++ {
		line := piiLine(i)
		b.WriteString(repeatTo(prose, every-len(line)))
		b.WriteString(line)
	}
	return b.String(), blocks
}

// findLargeCases are the densities for BenchmarkFindLarge: sparse is one PII line per 10 KB, dense per 200 bytes.
var findLargeCases = []struct {
	name        string
	size, every int
}{
	{"100KB/sparse", 100 << 10, 10 << 10},
	{"100KB/dense", 100 << 10, 200},
	{"1MB/sparse", 1 << 20, 10 << 10},
	{"1MB/dense", 1 << 20, 200},
	{"5MB/sparse", 5 << 20, 10 << 10},
}

func BenchmarkFindLarge(b *testing.B) {
	rs := Builtin()
	for _, tc := range findLargeCases {
		b.Run(tc.name, func(b *testing.B) {
			text, _ := largeText(tc.size, tc.every)
			b.SetBytes(int64(len(text)))
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				Find(text, rs)
			}
		})
	}
}

// BenchmarkFindLargeClean measures Find on prose with no PII: the cost of the prefilters and misses.
func BenchmarkFindLargeClean(b *testing.B) {
	rs := Builtin()
	for _, size := range []int{1 << 20, 5 << 20} {
		b.Run(fmt.Sprintf("%dMB", size>>20), func(b *testing.B) {
			text := repeatTo(prose, size)
			b.SetBytes(int64(len(text)))
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				Find(text, rs)
			}
		})
	}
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
