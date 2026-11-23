package rules

import (
	"reflect"
	"regexp"
	"testing"
)

func TestFindDetailedMatchesFind(t *testing.T) {
	texts := []string{
		"Mail jan.virtanen+x@example.fi, thanks",
		"Host 192.168.1.1 is up, mail a@b.com",
		"Call +358 40 123 4567 or 040-1234567 on 2026-11-23",
		"a@b.com and 10.0.0.1",
		"version 1.2.3 and order 12345",
		"",
	}
	for _, text := range texts {
		want := Find(text, Builtin())
		got, stats := FindDetailed(text, Builtin())
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("FindDetailed(%q) matches = %+v, want %+v", text, got, want)
		}
		if len(stats) != len(Builtin()) {
			t.Fatalf("FindDetailed(%q) returned %d stats, want %d", text, len(stats), len(Builtin()))
		}
	}
}

func TestFindDetailedStatsInRuleOrder(t *testing.T) {
	rs := Builtin()
	_, stats := FindDetailed("a@b.com and 10.0.0.1", rs)
	if len(stats) != len(rs) {
		t.Fatalf("got %d stats, want %d", len(stats), len(rs))
	}
	for i, r := range rs {
		if stats[i].Name != r.Name || stats[i].Label != r.Label {
			t.Errorf("stats[%d] = %s/%s, want %s/%s", i, stats[i].Name, stats[i].Label, r.Name, r.Label)
		}
		if stats[i].Duration < 0 {
			t.Errorf("stats[%d].Duration = %v, want >= 0", i, stats[i].Duration)
		}
	}
}

func TestFindDetailedCandidatesAndAccepted(t *testing.T) {
	// Candidates are regex matches that passed Keep; Accepted are those not overlapping an earlier match.
	tests := []struct {
		name string
		text string
		want map[string][2]int // rule -> {Candidates, Accepted}
	}{
		{
			// The phone regex finds "10.0.0.1", but Keep rejects it (5 digits), so phone has no candidates.
			name: "email and ipv4",
			text: "a@b.com and 10.0.0.1",
			want: map[string][2]int{"email": {1, 1}, "ipv4": {1, 1}, "phone": {0, 0}},
		},
		{
			name: "two phone numbers, no overlap",
			text: "call 1-800-123-4567 or 2001-5555-1234",
			want: map[string][2]int{"email": {0, 0}, "ipv4": {0, 0}, "phone": {2, 2}},
		},
		{
			name: "ipv4 overlaps phone candidate",
			text: "host 192.168.1.1 and phone 1234 5678 9012",
			// phone also finds "192.168.1.1" (8 digits), which overlaps the ipv4 match and is not accepted.
			want: map[string][2]int{"email": {0, 0}, "ipv4": {1, 1}, "phone": {2, 1}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, stats := FindDetailed(tt.text, builtinNamed(tt.want))
			if len(stats) != len(tt.want) {
				t.Fatalf("got %d stats, want %d", len(stats), len(tt.want))
			}
			for _, st := range stats {
				want := tt.want[st.Name]
				if st.Candidates != want[0] || st.Accepted != want[1] {
					t.Errorf("%s: Candidates=%d Accepted=%d, want %d and %d",
						st.Name, st.Candidates, st.Accepted, want[0], want[1])
				}
			}
		})
	}
}

// builtinNamed returns the built-in rules whose names are keys of want, in Builtin() order.
func builtinNamed(want map[string][2]int) []Rule {
	var out []Rule
	for _, r := range Builtin() {
		if _, ok := want[r.Name]; ok {
			out = append(out, r)
		}
	}
	return out
}

func TestFindDetailedOverlapCandidateNotAccepted(t *testing.T) {
	// The second rule also matches the span the first rule already accepted.
	first := Rule{Name: "first", Label: "FIRST", Re: regexp.MustCompile(`\d+`)}
	second := Rule{Name: "second", Label: "SECOND", Re: regexp.MustCompile(`\d{2,}`)}
	_, stats := FindDetailed("x 1234 y", []Rule{first, second})
	if stats[0].Candidates != 1 || stats[0].Accepted != 1 {
		t.Errorf("first: %+v, want Candidates 1 Accepted 1", stats[0])
	}
	if stats[1].Candidates != 1 || stats[1].Accepted != 0 {
		t.Errorf("second: %+v, want Candidates 1 Accepted 0", stats[1])
	}
}
