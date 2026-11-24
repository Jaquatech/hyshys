package rules

import "testing"

// TestFindLargeDenseMatchCount checks that a 1 MB text with one PII line every 200 bytes
// gives exactly five matches per line, one of each kind, without overlaps and sorted by offset.
func TestFindLargeDenseMatchCount(t *testing.T) {
	text, lines := largeText(1<<20, 200)
	matches := Find(text, Builtin())

	if want := 5 * lines; len(matches) != want {
		t.Fatalf("got %d matches for %d PII lines, want %d", len(matches), lines, want)
	}

	perLabel := make(map[string]int)
	for i, m := range matches {
		perLabel[m.Label]++
		if i > 0 && m.Start < matches[i-1].End {
			t.Fatalf("match %d (%s at %d) overlaps the match before it", i, m.Label, m.Start)
		}
		if i > 0 && m.Start < matches[i-1].Start {
			t.Fatalf("match %d is not sorted by offset", i)
		}
	}
	for _, label := range []string{"EMAIL", "IPV4", "IBAN", "PHONE", "SECRET"} {
		if perLabel[label] != lines {
			t.Errorf("%s: got %d matches, want %d", label, perLabel[label], lines)
		}
	}
}
