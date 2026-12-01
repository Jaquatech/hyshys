package packs

import (
	"math/rand"
	"reflect"
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
)

// Differential guard for perf01: for every spec of every embedded pack, the windowed search must give exactly
// the spans of Re.FindAllStringIndex on large texts built from the spec's own vectors and their edge cases.

const diffSize = 33 << 10 // above rules' largeTextSize (32 KiB)

var glues = []string{"a", "Z", "5", "_", "-", ".", ",", "/", ":", "(", " ", "\n", "ä", "ſ", "K", "é"}

// specSegments are the building blocks for one spec: its vectors, those glued to characters on either side,
// two values back to back, spaced values with newlines, invalid UTF-8 around them, and random strings from the
// bytes a match can hold.
func specSegments(rng *rand.Rand, s spec.Spec, w *rules.Windows) []string {
	var vals []string
	vals = append(vals, s.Vectors.Valid...)
	vals = append(vals, s.Vectors.Invalid...)
	for _, tv := range s.Vectors.Text {
		vals = append(vals, tv.In)
	}
	var segs []string
	for _, v := range vals {
		segs = append(segs, v, strings.ReplaceAll(v, " ", "\n"), strings.ReplaceAll(v, "-", "\n"),
			v+"\xff", "\xc3"+v, v+"\xe2\x84", "\xe2\x84"+v)
		for _, g := range glues {
			segs = append(segs, g+v, v+g, g+v+g)
		}
	}
	for i := 0; i < len(vals); i++ {
		a, b := vals[rng.Intn(len(vals))], vals[rng.Intn(len(vals))]
		segs = append(segs, a+b, a+" "+b, a+"\n"+b, a+"-"+b)
	}
	if w != nil {
		var set []byte
		for c, ok := range w.Set {
			if ok {
				set = append(set, byte(c))
			}
		}
		for i := 0; i < 60; i++ {
			n := 1 + rng.Intn(40)
			b := make([]byte, n)
			for j := range b {
				b[j] = set[rng.Intn(len(set))]
			}
			segs = append(segs, string(b))
			// the same string next to a non-set byte or a word byte
			segs = append(segs, "x"+string(b)+"y", " "+string(b)+" ")
		}
	}
	return segs
}

// buildTexts makes n texts of at least diffSize bytes from the segments with random separators, the first one
// starting and ending with a segment and with no filler at all.
func buildTexts(rng *rand.Rand, segs []string, n int) []string {
	seps := []string{"", "", " ", "\n", ", ", ". ", " the quick brown fox ", "\t"}
	var out []string
	for i := 0; i < n; i++ {
		var b strings.Builder
		b.WriteString(segs[rng.Intn(len(segs))]) // very start
		for b.Len() < diffSize {
			b.WriteString(seps[rng.Intn(len(seps))])
			b.WriteString(segs[rng.Intn(len(segs))])
		}
		out = append(out, b.String())
	}
	// value at the very start and the very end, prose in between
	filler := strings.Repeat("lorem ipsum dolor sit amet ", diffSize/27+1)
	out = append(out, segs[0]+filler, filler+segs[len(segs)-1], segs[0]+filler+segs[len(segs)-1])
	return out
}

func allSpecs(t testing.TB) []spec.Spec {
	t.Helper()
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	var out []spec.Spec
	for _, p := range ps {
		out = append(out, p.Specs...)
	}
	return out
}

func TestPackWindowsMatchFullScan(t *testing.T) {
	rng := rand.New(rand.NewSource(20261201))
	var noWindows []string
	cutShortSeen := 0
	var allSegs []string
	for _, s := range allSpecs(t) {
		r, err := spec.Compile(s, spec.CompileOptions{Sensitivity: spec.SensitivityStrict})
		if err != nil {
			t.Fatal(err)
		}
		segs := specSegments(rng, s, r.Windows)
		allSegs = append(allSegs, segs[:min(len(segs), 40)]...)
		if r.Windows == nil {
			noWindows = append(noWindows, s.ID)
			continue
		}
		cut := false
		for i, text := range buildTexts(rng, segs, 14) {
			want := r.Re.FindAllStringIndex(text, -1)
			got := r.Windows.Spans(r.Re, text)
			if len(got) != 0 || len(want) != 0 {
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("%s text %d: windowed spans differ from a full scan (%d vs %d matches)", s.ID, i, len(got), len(want))
				}
			}
			// the same texts with a window cut one byte short must be able to differ
			if !cut {
				short := r.Windows.SpansPad(r.Re, text, 0)
				if (len(short) != 0 || len(want) != 0) && !reflect.DeepEqual(short, want) {
					cut = true
				}
			}
		}
		if cut {
			cutShortSeen++
		}
	}
	t.Logf("specs without windows (full scan): %s", strings.Join(noWindows, ", "))
	// The texts must be able to see a window cut one byte short: some spec has \b and must have differed.
	if cutShortSeen == 0 {
		t.Fatal("no spec's result changed with a window cut one byte short: the texts do not exercise window edges")
	}
	t.Logf("%d specs changed with pad 0", cutShortSeen)

	// Find with every pack rule: windows on equal windows off.
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	for _, sens := range []string{spec.SensitivityStrict, spec.SensitivityBalanced} {
		var on, off []rules.Rule
		for _, p := range ps {
			rs, errs := spec.CompilePack(p, spec.CompileOptions{Sensitivity: sens})
			if len(errs) > 0 {
				t.Fatal(errs)
			}
			for _, r := range rs {
				on = append(on, r)
				r.Windows = nil
				off = append(off, r)
			}
		}
		on, off = rules.InsertBefore(rules.Builtin(), "name", on...), rules.InsertBefore(rules.Builtin(), "name", off...)
		for i, text := range buildTexts(rng, allSegs, 10) {
			a, b := rules.Find(text, on), rules.Find(text, off)
			if !reflect.DeepEqual(a, b) {
				t.Fatalf("%s text %d: Find with windows gives %d matches, without %d", sens, i, len(a), len(b))
			}
			ma, sa := rules.FindDetailed(text, on)
			mb, sb := rules.FindDetailed(text, off)
			if !reflect.DeepEqual(ma, mb) || len(sa) != len(sb) {
				t.Fatalf("%s text %d: FindDetailed matches differ", sens, i)
			}
			for k := range sa {
				if sa[k].Candidates != sb[k].Candidates || sa[k].Accepted != sb[k].Accepted || sa[k].ContextRejected != sb[k].ContextRejected {
					t.Fatalf("%s text %d: FindDetailed counts of %s differ", sens, i, sa[k].Name)
				}
			}
		}
	}
}
