package spec

import (
	"regexp"
	"regexp/syntax"
	"testing"
)

func TestRequiredDigitRun(t *testing.T) {
	tests := []struct {
		pattern string
		want    int
	}{
		{`\b\d{11}\b`, 11},
		{`\b\d{3} ?\d{2}\b`, 3},
		{`\b\d{2}[/ -]?\d{8}[/ -]?\d{2}\b`, 8},
		{`\b[A-Z]{3}\d{6}\b`, 6},
		{`\bFI ?\d{8}\b`, 8},
		{`\b(?:PL[ -]?)?(?:\d{10}|\d{3}-\d{3}-\d{2}-\d{2}|\d{3}-\d{2}-\d{2}-\d{3})\b`, 3},
		{`\b(?:\d{2})?\d{6}[-+]?\d{4}\b`, 6},
		{`\b\d{6}[-+A-FU-Y]\d{3}[0-9A-FHJ-NPR-Y]\b`, 6},
		{`\b\d{7}-\d\b`, 7},
		{`\b(?:\d{9}|\d{14})\b`, 9},
		{`\b\d+\b`, 1},
		{`(?i)\bab\d{5}\b`, 5},
		{`\b[A-Z]{2}\d?\d{2}\b`, 2},
		{`abc`, 0},
	}
	for _, tc := range tests {
		re, err := syntax.Parse(tc.pattern, syntax.Perl)
		if err != nil {
			t.Fatal(err)
		}
		if got := requiredDigitRun(re); got != tc.want {
			t.Errorf("requiredDigitRun(%s) = %d, want %d", tc.pattern, got, tc.want)
		}
	}
}

func TestHasDigitRun(t *testing.T) {
	tests := []struct {
		text string
		n    int
		want bool
	}{
		{"", 4, false},
		{"abc 123 def 45", 4, false},
		{"abc 1234 def", 4, true},
		{"1234", 4, true},
		{"x12345678y", 8, true},
		{"x1234567y", 8, false},
		{"12 34 56 78 90", 4, false},
		{"a 1234567 b 12345678", 8, true},
		{"0123456789", 10, true},
	}
	for _, tc := range tests {
		if got := hasDigitRun(tc.text, tc.n); got != tc.want {
			t.Errorf("hasDigitRun(%q, %d) = %v, want %v", tc.text, tc.n, got, tc.want)
		}
	}
}

// TestPrefilterNeverHidesAMatch: whenever the prefilter says no, the pattern finds nothing.
func TestPrefilterNeverHidesAMatch(t *testing.T) {
	patterns := []string{`\b\d{11}\b`, `\b[A-Z]{3}\d{6}\b`, `\bFI ?\d{8}\b`, `\b\d{6}[-+]?\d{4}\b`, `\b(?:\d{9}|\d{14})\b`}
	texts := []string{"", "no digits here", "12 34 56", "ref 12345678901 ok", "ABC123456", "FI 12345671", "880320-0016",
		"123456785 and 12345678512347", "1234567890123", "x 1 2 3 4 5 6 7 8 9 0 1"}
	for _, p := range patterns {
		re := regexp.MustCompile(p)
		pf := prefilterFor(p)
		if pf == nil {
			t.Errorf("%s: no prefilter", p)
			continue
		}
		for _, text := range texts {
			if !pf(text) && re.MatchString(text) {
				t.Errorf("%s: prefilter rejects %q, which matches", p, text)
			}
		}
	}
}
