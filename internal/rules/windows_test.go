package rules

import (
	"math/rand"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

func setString(w *Windows) string {
	var b strings.Builder
	for c, ok := range w.Set {
		if ok {
			b.WriteByte(byte(c))
		}
	}
	return b.String()
}

func TestWindowsFromPattern(t *testing.T) {
	const digits = "0123456789"
	tests := []struct {
		name, pattern string
		ok            bool
		set           string // bytes in ascending order
		minLen, minD  int
	}{
		{"digits", `\d{3}-\d{2}`, true, "-" + digits, 6, 5},
		{"plus", `\d+`, true, digits, 1, 1},
		{"group plus", `(\d{2})+`, true, digits, 2, 2},
		{"optional tail", `\d{2}[A-Z]?`, true, digits + "ABCDEFGHIJKLMNOPQRSTUVWXYZ", 2, 2},
		{"counted optional", `\d{2}(?:-\d{2}){0,3}`, true, "-" + digits, 2, 2},
		{"star group", `\d(?:[ -]\d)*`, true, " -" + digits, 1, 1},
		{"alternation min", `\d{3}|[A-C]{5}`, true, digits + "ABC", 3, 0},
		{"alternation digits min", `(?:\d{3}|\d{4})x`, true, digits + "x", 4, 3},
		{"mixed class", `[0-9A-F]{4}`, true, digits + "ABCDEF", 4, 0},
		{"zero repeat", `a{0}\d`, true, digits + "a", 1, 1},
		{"word boundary", `\bAB\d{2}\b`, true, digits + "AB", 4, 2},
		{"no word boundary", `\B\d{2}`, true, digits, 2, 2},
		{"fold ascii", `(?i)a\d`, true, digits + "Aa", 2, 1},
		{"space class", `\d\s\d`, true, "\t\n\f\r " + digits, 3, 2},
		{"literal digits", `X12Y`, true, "12XY", 4, 2},
		{"posix class", `[[:upper:]]\d`, true, digits + "ABCDEFGHIJKLMNOPQRSTUVWXYZ", 2, 1},
		{"word class", `\w{3}`, true, digits + "ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz", 3, 0},

		{"fold class kelvin", `(?i)[A-Z]{2}\d{2}`, false, "", 0, 0},
		{"fold k", `(?i)k\d`, false, "", 0, 0},
		{"fold s", `(?i)s\d`, false, "", 0, 0},
		{"any", `.\d`, false, "", 0, 0},
		{"any dotall", `(?s).\d`, false, "", 0, 0},
		{"negated class", `[^a]\d`, false, "", 0, 0},
		{"negated digit", `\D\d`, false, "", 0, 0},
		{"begin text caret", `^\d+`, false, "", 0, 0},
		{"end text dollar", `\d+$`, false, "", 0, 0},
		{"multiline caret", `(?m)^\d+`, false, "", 0, 0},
		{"multiline dollar", `(?m)\d+$`, false, "", 0, 0},
		{"A anchor", `\A\d+`, false, "", 0, 0},
		{"z anchor", `\d+\z`, false, "", 0, 0},
		{"star only", `\d*`, false, "", 0, 0},
		{"quest only", `\d?`, false, "", 0, 0},
		{"empty alternative", `(?:\d|)`, false, "", 0, 0},
		{"counted zero min", `\d{0,3}`, false, "", 0, 0},
		{"empty pattern", ``, false, "", 0, 0},
		{"boundary only", `\b`, false, "", 0, 0},
		{"non-ascii literal", `é\d`, false, "", 0, 0},
		{"non-ascii class", `[à-ü]\d`, false, "", 0, 0},
		{"unicode class", `\pL\d`, false, "", 0, 0},
		{"byte escape", `\x{FF}\d`, false, "", 0, 0},
		{"unsafe branch", `\d{3}|.`, false, "", 0, 0},
		{"unsafe in repeat", `(?:\d|[^a]){2}`, false, "", 0, 0},
		{"bad pattern", `(`, false, "", 0, 0},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			w := WindowsFromPattern(tc.pattern)
			if !tc.ok {
				if w != nil {
					t.Fatalf("windows allowed for unsafe pattern %q", tc.pattern)
				}
				return
			}
			if w == nil {
				t.Fatalf("no windows for %q", tc.pattern)
			}
			want := []byte(tc.set)
			if got := setString(w); !reflect.DeepEqual([]byte(got), sortedBytes(want)) {
				t.Errorf("set = %q, want %q", got, sortedBytes(want))
			}
			if w.MinLen != tc.minLen || w.MinDigits != tc.minD {
				t.Errorf("min len/digits = %d/%d, want %d/%d", w.MinLen, w.MinDigits, tc.minLen, tc.minD)
			}
		})
	}
}

func sortedBytes(b []byte) []byte {
	out := append([]byte(nil), b...)
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j-1] > out[j]; j-- {
			out[j-1], out[j] = out[j], out[j-1]
		}
	}
	// drop duplicates
	uniq := out[:0]
	for i, c := range out {
		if i == 0 || c != out[i-1] {
			uniq = append(uniq, c)
		}
	}
	return uniq
}

// synthetic patterns for the differential test: safe ones must give windows, unsafe ones must not.
var diffPatterns = []struct {
	pattern string
	safe    bool
}{
	{`\b\d{3}\b`, true},
	{`\B\d{3}\B`, true},
	{`\b[A-Z]{2}\d{2}(?: ?\d{4}){2,4}\b`, true},
	{`\d{3}(?:[ -]\d{3}){2}`, true},
	{`(?i)\bx[a-f]{2}\d\b`, true},
	{`\d{2}(?:\n\d{2})?`, true},
	{`\w+@\d`, true},
	{`(?i)[A-Z]{2}\d{2}`, false},
	{`(?i)\bk\d{3}\b`, false},
	{`(?i)\bs\d{3}\b`, false},
	{`.\d{3}`, false},
	{`[^a]\d{3}`, false},
	{`^\d{3}`, false},
	{`(?m)^\d{3}`, false},
	{`\d{3}$`, false},
	{`(?m)\d{3}$`, false},
	{`\A\d{3}`, false},
	{`\d{3}\z`, false},
	{`\d*`, false},
	{`(?:\d{3})?`, false},
	{`ä\d{3}`, false},
	{`\pL\d{3}`, false},
}

// diffTexts builds large texts (over largeTextSize) from the alphabet and from edge cases.
func diffTexts(rng *rand.Rand, alphabet string) []string {
	frags := []string{"123", "AB12", " 12 34", "\n12", "ä", "ſ", "K", "_", "x", "-", ".", "K", "\xff", "\xc3", "12 3456 7890", "XaB1", "12\n34", "1234", "a@1"}
	var out []string
	filler := strings.Repeat("The quick brown fox, the lazy dog. ", largeTextSize/30)
	for i := 0; i < 12; i++ {
		var b strings.Builder
		b.WriteString(frags[rng.Intn(len(frags))]) // at the very start
		for b.Len() < largeTextSize+500 {
			switch rng.Intn(4) {
			case 0:
				b.WriteString(frags[rng.Intn(len(frags))])
			case 1:
				b.WriteString(filler[:rng.Intn(60)])
			default:
				for n := rng.Intn(14); n > 0; n-- {
					b.WriteByte(alphabet[rng.Intn(len(alphabet))])
				}
			}
		}
		b.WriteString(frags[rng.Intn(len(frags))]) // at the very end
		out = append(out, b.String())
	}
	return out
}

func TestWindowsDifferentialSynthetic(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	alphabet := "0123456789 -\nABCabcxXKkSs_.@ä"
	texts := diffTexts(rng, alphabet)
	for _, tc := range diffPatterns {
		w := WindowsFromPattern(tc.pattern)
		if tc.safe != (w != nil) {
			t.Errorf("%q: windows = %v, want %v", tc.pattern, w != nil, tc.safe)
			continue
		}
		if w == nil {
			continue
		}
		re := regexp.MustCompile(tc.pattern)
		for i, text := range texts {
			want := re.FindAllStringIndex(text, -1)
			got := w.Spans(re, text)
			if len(got) == 0 && len(want) == 0 {
				continue
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("%q text %d: windowed spans differ from a full scan (%d vs %d matches)", tc.pattern, i, len(got), len(want))
			}
		}
	}
}

// A window with no context byte must give a different answer for a pattern with \b: this is what the
// differential tests would catch if a window were cut one byte short.
func TestWindowsCutShortIsDetected(t *testing.T) {
	re := regexp.MustCompile(`\b\d{3}\b`)
	w := WindowsFromPattern(re.String())
	if w == nil {
		t.Fatal("no windows")
	}
	text := strings.Repeat("ab123cd 456 ", largeTextSize/6)
	want := re.FindAllStringIndex(text, -1)
	if got := w.Spans(re, text); !reflect.DeepEqual(got, want) {
		t.Fatal("pad 1 differs from a full scan")
	}
	if got := w.SpansPad(re, text, 0); reflect.DeepEqual(got, want) {
		t.Fatal("pad 0 gives the full-scan result: the test cannot see a window cut one byte short")
	}
}

// A rule with Windows gives the same Find and FindDetailed result as the same rule without.
func TestFindWithWindowsEqualsWithout(t *testing.T) {
	pat := `\b\d{3}[ -]\d{3}\b`
	with := Rule{Name: "t", Label: "T", Re: regexp.MustCompile(pat), Windows: WindowsFromPattern(pat)}
	without := with
	without.Windows = nil
	rng := rand.New(rand.NewSource(3))
	for _, text := range diffTexts(rng, "0123456789 -ab") {
		a, b := Find(text, []Rule{with}), Find(text, []Rule{without})
		if !reflect.DeepEqual(a, b) {
			t.Fatalf("Find differs: %d vs %d matches", len(a), len(b))
		}
	}
}
