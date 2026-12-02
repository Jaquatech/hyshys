package rules

import (
	"math/rand"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// overlaps reports whether [start, end) shares any byte with a match in accepted.
// It is the naive check the linear addRule replaced; it lives here as the reference.
func overlaps(accepted []Match, start, end int) bool {
	for _, m := range accepted {
		if start < m.End && m.Start < end {
			return true
		}
	}
	return false
}

// refStat is the per-rule candidate and accepted count of findReference.
type refStat struct {
	candidates int
	accepted   int
}

// findReference is the old algorithm: every candidate is checked against all accepted matches,
// and the result is sorted at the end.
func findReference(text string, rules []Rule) ([]Match, []refStat) {
	matches := make([]Match, 0)
	stats := make([]refStat, 0, len(rules))
	for _, r := range rules {
		var st refStat
		if r.mayMatch(text) {
			for _, loc := range r.spans(text) {
				start, end := loc[0], loc[1]
				value := text[start:end]
				if r.Keep != nil && !r.Keep(value) {
					continue
				}
				st.candidates++
				if overlaps(matches, start, end) {
					continue
				}
				matches = append(matches, Match{
					Rule:  r.Name,
					Label: r.Label,
					Start: start,
					End:   end,
					Value: value,
				})
				st.accepted++
			}
		}
		stats = append(stats, st)
	}
	sort.Slice(matches, func(i, j int) bool { return matches[i].Start < matches[j].Start })
	return matches, stats
}

// randomText builds a text from fragments that match the builtin rules, including ones that
// overlap (an IPv4 that the phone rule also finds) and ones with no gap between them.
func randomText(rng *rand.Rand) string {
	fragments := []string{
		"jan.virtanen@example.fi",
		"a.b+c@mail.example.org",
		"192.168.1.1",
		"10.0.0.255",
		"+358 40 123 4567",
		"040-1234567",
		"1234-5678",
		"FI2112345600000785",
		`password = "hunter2hunter"`,
		"api_key: sk-ant-abcdefghijklmnopqrstuvwxyz",
		"AKIAABCDEFGHIJKLMNOP",
		"131052-308T",
		"1234567-8",
		"4111 1111 1111 1111",
		"2024-118",
		"2026-11-23",
		"eyJhbGciOi.eyJzdWIiOiJ1.abcdefghijk",
		"hello",
		"x",
		"",
	}
	separators := []string{"", "", " ", ", ", "\n"}
	var b strings.Builder
	n := rng.Intn(9)
	for i := 0; i < n; i++ {
		b.WriteString(fragments[rng.Intn(len(fragments))])
		b.WriteString(separators[rng.Intn(len(separators))])
	}
	return b.String()
}

func TestFindMatchesReference(t *testing.T) {
	rng := rand.New(rand.NewSource(1))
	rules := preBuiltin() // findReference knows no post rules
	withMatches := 0
	for i := 0; i < 200; i++ {
		text := randomText(rng)
		want, wantStats := findReference(text, rules)
		if len(want) > 0 {
			withMatches++
		}

		got := Find(text, rules)
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("text %d: Find = %+v, want %+v\ntext: %q", i, got, want, text)
		}

		gotDetailed, gotStats := FindDetailed(text, rules)
		if !reflect.DeepEqual(gotDetailed, want) {
			t.Fatalf("text %d: FindDetailed matches = %+v, want %+v\ntext: %q", i, gotDetailed, want, text)
		}
		if len(gotStats) != len(wantStats) {
			t.Fatalf("text %d: %d stats, want %d", i, len(gotStats), len(wantStats))
		}
		for k, st := range gotStats {
			if st.Candidates != wantStats[k].candidates || st.Accepted != wantStats[k].accepted {
				t.Fatalf("text %d rule %s: candidates/accepted = %d/%d, want %d/%d\ntext: %q",
					i, st.Name, st.Candidates, st.Accepted, wantStats[k].candidates, wantStats[k].accepted, text)
			}
		}
	}
	if withMatches < 100 {
		t.Fatalf("only %d of 200 generated texts had matches; the generator is too weak", withMatches)
	}
}
