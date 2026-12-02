package rules

import (
	"reflect"
	"regexp"
	"testing"
)

// All values below are fictional test data.

// equivalenceTexts gathers the sample texts from the rules tests, plus edge cases.
var equivalenceTexts = []string{
	// TestFind
	"Mail jan.virtanen+x@example.fi, thanks",
	"Write to a@b.com.",
	"Host 192.168.1.1 is up",
	"Bad ip 300.1.1.1",
	"Call +358 40 123 4567 now",
	"Call 040-1234567.",
	"Order 12345 done",
	"On 2026-11-23 we met",
	"version 1.2.3",
	"a@b.com and 10.0.0.1",
	"",
	// TestDetectors
	"ID 131052-308T ok",
	"ID 010170-123F ok",
	"ID 311299+9008 ok",
	"ID 150605A777V ok",
	"ID 131052-308U ok",
	"ID 310252-1230 ok",
	"Account FI21 1234 5600 0007 85 ok",
	"Account FI2112345600000785 ok",
	"Account GB82 WEST 1234 5698 7654 32 ok",
	"Account FI21 1234 5600 0007 86 ok",
	"Card 4111 1111 1111 1111 ok",
	"Card 5555-5555-5555-4444 ok",
	"Card 3782 822463 10005 ok",
	"Card 4111 1111 1111 1112 ok",
	"Card 1234 5678 9012 ok",
	"Company 1234567-1 ok",
	"Company 1234567-2 ok",
	"key AKIAIOSFODNN7EXAMPLE end",
	"key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX end",
	"key ghp_abcdefghijklmnopqrstuvwxyz0123456789 end",
	"password=hunter2abc",
	`api_key = "ab12cd34ef"`,
	"token: required",
	"secret=",
	"Password: Correct-Horse-9",
	// TestFindDetailed and stats
	"call 1-800-123-4567 or 2001-5555-1234",
	"host 192.168.1.1 and phone 1234 5678 9012",
	"Card 4111 1111 1111 1111 mail jan@example.fi",
	// Edge cases
	"1234567890",
	"0000000000000000000000",
	"!!! ??? ... --- ### ***",
	"   \t\n  ",
	"ſky aſk ASK ask",
	"Aurora borealis, aurora and AURORA",
	"Ääkkönen Äiti ÅBO",
}

// keywordRules builds a few keyword rules with Build, so the equivalence covers them too.
func keywordRules(t *testing.T) []Rule {
	t.Helper()
	rs, errs := Build([]Def{
		{Name: "aurora", Kind: "keyword", Pattern: "Aurora", Label: "CODENAME"},
		{Name: "ask", Kind: "keyword", Pattern: "ask", Label: "WORD"},
		{Name: "ok", Kind: "keyword", Pattern: "OK", Label: "OKAY"},
		{Name: "finnish", Kind: "keyword", Pattern: "Äiti", Label: "FAMILY"},
	})
	if len(errs) != 0 {
		t.Fatalf("Build() errors = %v", errs)
	}
	return rs
}

// withoutPrefilters copies rules and clears every Prefilter, so Find runs every regex.
func withoutPrefilters(rs []Rule) []Rule {
	out := make([]Rule, len(rs))
	for i, r := range rs {
		r.Prefilter = nil
		out[i] = r
	}
	return out
}

func TestPrefilterEquivalence(t *testing.T) {
	all := append(Builtin(), keywordRules(t)...)
	plain := withoutPrefilters(all)
	if len(equivalenceTexts) < 25 {
		t.Fatalf("only %d sample texts, want at least 25", len(equivalenceTexts))
	}
	for _, text := range equivalenceTexts {
		want := Find(text, plain)
		got := Find(text, all)
		if !reflect.DeepEqual(got, want) {
			t.Errorf("Find(%q) with prefilters = %+v, without = %+v", text, got, want)
		}
		gotDetailed, _ := FindDetailed(text, all)
		if !reflect.DeepEqual(gotDetailed, want) {
			t.Errorf("FindDetailed(%q) = %+v, want %+v", text, gotDetailed, want)
		}
	}
}

func TestBuiltinPrefiltersAcceptTheirPositiveSamples(t *testing.T) {
	const pemBlock = "-----BEGIN RSA PRIVATE KEY-----\nMIIBFAKEFAKEFAKEFAKEFAKEFAKEFAKE=\n-----END RSA PRIVATE KEY-----"
	const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk"

	// Each sample is a positive case from TestDetectors, so its prefilter must let the regex run.
	samples := map[string]string{
		"email":         "Mail jan.virtanen+x@example.fi, thanks",
		"ipv4":          "Host 192.168.1.1 is up",
		"private_key":   pemBlock,
		"jwt":           "JWT " + jwt + " ok",
		"api_key":       "key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX end",
		"aws_key":       "key AKIAIOSFODNN7EXAMPLE end",
		"secret_assign": "password=hunter2abc",
		"iban":          "Account FI21 1234 5600 0007 85 ok",
		"card":          "Card 4111 1111 1111 1111 ok",
		"hetu":          "ID 131052-308T ok",
		"ytunnus":       "Company 1234567-1 ok",
		"phone":         "Call +358 40 123 4567 now",
		"name":          "Ask Matti Meikäläinen today",
		"org":           "Acme Holdings Ltd",

		"secret_unknown":     "token: 8fK2mQz9XvB4nL7pR1sT",
		"secret_unknown_any": "token: 8fK2mQz9XvB4nL7pR1sT",
	}
	for _, r := range Builtin() {
		text, ok := samples[r.Name]
		if !ok {
			t.Fatalf("no positive sample for built-in %q", r.Name)
		}
		if r.Prefilter == nil {
			t.Errorf("%s: Prefilter is nil, want one", r.Name)
			continue
		}
		if !r.Prefilter(text) {
			t.Errorf("%s: Prefilter(%q) = false, but the rule matches it", r.Name, text)
		}
		if len(r.Re.FindAllStringIndex(text, -1)) == 0 {
			t.Errorf("%s: sample %q has no regex match, fix the sample", r.Name, text)
		}
	}
}

func TestBuiltinPrefiltersSkipPlainText(t *testing.T) {
	const plain = "The quick brown fox jumps over the lazy dog"
	for _, r := range Builtin() {
		if r.Prefilter != nil && r.Prefilter(plain) {
			t.Errorf("%s: Prefilter(%q) = true, want false", r.Name, plain)
		}
	}
}

func TestFindDetailedSkippedRuleHasStat(t *testing.T) {
	rs := Builtin()
	matches, stats := FindDetailed("hello world", rs)
	if len(matches) != 0 {
		t.Fatalf("FindDetailed() matches = %+v, want none", matches)
	}
	if len(stats) != len(rs) {
		t.Fatalf("got %d stats, want %d", len(stats), len(rs))
	}
	for i, st := range stats {
		if st.Name != rs[i].Name || st.Label != rs[i].Label {
			t.Errorf("stats[%d] = %s/%s, want %s/%s", i, st.Name, st.Label, rs[i].Name, rs[i].Label)
		}
		if st.Candidates != 0 || st.Accepted != 0 {
			t.Errorf("%s: Candidates=%d Accepted=%d, want 0 and 0 for a skipped rule", st.Name, st.Candidates, st.Accepted)
		}
	}
}

func TestPrefilterSkipsRegexEvenWhenItWouldMatch(t *testing.T) {
	// The prefilter says no, so the regex must not run, even though it would match.
	r := Rule{Name: "digits", Label: "DIGITS", Re: regexp.MustCompile(`\d+`), Prefilter: func(string) bool { return false }}
	text := "x 123 y"
	if got := Find(text, []Rule{r}); len(got) != 0 {
		t.Fatalf("Find() = %+v, want none", got)
	}
	_, stats := FindDetailed(text, []Rule{r})
	if len(stats) != 1 || stats[0].Candidates != 0 || stats[0].Accepted != 0 {
		t.Fatalf("FindDetailed() stats = %+v, want one stat with 0 candidates", stats)
	}
}

func TestKeywordPrefilter(t *testing.T) {
	rs, errs := Build([]Def{{Name: "aurora", Kind: "keyword", Pattern: "Aurora", Label: "CODENAME"}})
	if len(errs) != 0 || len(rs) != 1 {
		t.Fatalf("Build() = %d rules, errors %v", len(rs), errs)
	}
	r := rs[0]
	if r.Prefilter == nil {
		t.Fatal("keyword rule has no Prefilter")
	}
	if r.Prefilter("nothing to see here") {
		t.Error("Prefilter returned true for text without the keyword")
	}

	tests := []struct {
		text string
		want []string
	}{
		{text: "AURORA borealis", want: []string{"aurora:AURORA"}},
		{text: "the aurora lights", want: []string{"aurora:aurora"}},
		{text: "nothing here", want: nil},
	}
	for _, tt := range tests {
		var got []string
		for _, m := range Find(tt.text, rs) {
			got = append(got, m.Rule+":"+m.Value)
		}
		if !reflect.DeepEqual(got, tt.want) {
			t.Errorf("Find(%q) = %v, want %v", tt.text, got, tt.want)
		}
	}
}

func TestKeywordPrefilterKeepsLongSAndKelvinMatches(t *testing.T) {
	// Go's case folding matches "ſ" with "s" and the Kelvin sign with "k"; the prefilter must not skip those.
	rs, _ := Build([]Def{
		{Name: "ask", Kind: "keyword", Pattern: "ask", Label: "WORD"},
		{Name: "kit", Kind: "keyword", Pattern: "kit", Label: "WORD"},
	})
	// "1" is a word character and the Kelvin sign is not, so \b holds before the sign.
	for _, text := range []string{"aſk", "1Kit"} {
		want := Find(text, withoutPrefilters(rs))
		if len(want) == 0 {
			t.Fatalf("test text %q does not match the keyword regex, fix the sample", text)
		}
		if got := Find(text, rs); !reflect.DeepEqual(got, want) {
			t.Errorf("Find(%q) = %+v, want %+v", text, got, want)
		}
	}
}

func TestKeywordNonASCIIHasNoPrefilter(t *testing.T) {
	rs, errs := Build([]Def{{Name: "finnish", Kind: "keyword", Pattern: "Äiti", Label: "FAMILY"}})
	if len(errs) != 0 || len(rs) != 1 {
		t.Fatalf("Build() = %d rules, errors %v", len(rs), errs)
	}
	if rs[0].Prefilter != nil {
		t.Error("non-ASCII keyword got a Prefilter, want none")
	}
}
