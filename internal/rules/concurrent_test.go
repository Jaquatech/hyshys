package rules

import (
	"math/rand"
	"reflect"
	"strings"
	"testing"
)

// randomLargeText joins random fragment texts with filler and edge-case bytes up to 40 to 200 KiB.
func randomLargeText(rng *rand.Rand) string {
	size := (40 + rng.Intn(161)) << 10
	fillers := []string{prose, "lorem ipsum. ", "a@", "@b", "1.2.3", "x.y.z ", "9.9.9.9.9", "...", "@@", "user@host", "12.34", "-@-"}
	var b strings.Builder
	for b.Len() < size {
		switch rng.Intn(4) {
		case 0:
			b.WriteString(randomText(rng))
		case 1:
			b.WriteString(fillers[rng.Intn(len(fillers))])
		case 2:
			b.WriteString(strings.Repeat("a", rng.Intn(400)))
		default:
			b.WriteString(prose)
		}
		b.WriteString([]string{"", " ", "\n", ","}[rng.Intn(4)])
	}
	return b.String()
}

func TestFindMatchesReferenceLarge(t *testing.T) {
	rng := rand.New(rand.NewSource(2))
	rules := preBuiltin() // findReference knows no post rules
	for i := 0; i < 200; i++ {
		text := randomLargeText(rng)
		want, wantStats := findReference(text, rules)
		got := Find(text, rules)
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("text %d (%d bytes): Find differs from the reference (%d vs %d matches)", i, len(text), len(got), len(want))
		}
		gotDetailed, gotStats := FindDetailed(text, rules)
		if !reflect.DeepEqual(gotDetailed, want) {
			t.Fatalf("text %d: FindDetailed matches differ from the reference", i)
		}
		for k, st := range gotStats {
			if st.Candidates != wantStats[k].candidates || st.Accepted != wantStats[k].accepted {
				t.Fatalf("text %d rule %s: candidates/accepted = %d/%d, want %d/%d",
					i, st.Name, st.Candidates, st.Accepted, wantStats[k].candidates, wantStats[k].accepted)
			}
		}
	}
}

// TestWindowSpansEqualFullScan checks, for every built-in rule that has an anchor, that the window
// search gives the full scan's spans with the anchor near the start, the end and the nominal window
// edges (0, 1, 253, 254, 255 for email; 14, 15, 16 for ipv4) and in long runs of class bytes.
func TestWindowSpansEqualFullScan(t *testing.T) {
	filler := repeatTo(prose, largeTextSize+100)
	emailParts := []string{"a@example.com", "@example.com", "x@y.zz", "a@b", "@", "jan.v@example.fi.", "a@@b.com"}
	ipParts := []string{"192.168.1.1", "1.2.3.4", "1.2.3.4.5", "10.0.0.256", "999.1.1.1", "a1.2.3.4b", ".", "1."}
	offsets := []int{0, 1, 14, 15, 16, 253, 254, 255, 256, 1000}

	var texts []string
	build := func(part string, off int, tail bool) string {
		if tail {
			return filler + part
		}
		return filler[:off] + part + filler[off:]
	}
	for _, off := range offsets {
		for _, p := range append(append([]string{}, emailParts...), ipParts...) {
			texts = append(texts, build(p, off, false))
		}
	}
	for _, p := range append(append([]string{}, emailParts...), ipParts...) {
		texts = append(texts, build(p, 0, true))
		// long run of class bytes around the part, so the window grows past any nominal size
		texts = append(texts, strings.Repeat("a", 3000)+p+strings.Repeat("b", 3000)+filler)
		texts = append(texts, filler+strings.Repeat("1.", 600)+p)
		texts = append(texts, p+p+p+filler+p)
	}
	for _, r := range Builtin() {
		if r.Anchor == 0 {
			continue
		}
		for i, text := range texts {
			if len(text) < largeTextSize {
				t.Fatalf("text %d is below the window threshold", i)
			}
			if got, want := r.windowSpans(text), r.spans(text); !reflect.DeepEqual(got, want) && !(len(got) == 0 && len(want) == 0) {
				t.Fatalf("rule %s text %d: windowSpans = %v, want %v", r.Name, i, got, want)
			}
		}
	}
}

func TestBuiltinAnchors(t *testing.T) {
	anchored := map[string]bool{}
	for _, r := range Builtin() {
		if r.Anchor != 0 {
			anchored[r.Name] = true
		}
	}
	if !anchored["email"] || !anchored["ipv4"] || len(anchored) != 2 {
		t.Fatalf("anchored rules = %v, want email and ipv4 only", anchored)
	}
}
