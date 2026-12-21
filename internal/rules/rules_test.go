package rules

import (
	"reflect"
	"regexp"
	"testing"
)

func TestFind(t *testing.T) {
	tests := []struct {
		name string
		text string
		want []string // "Rule:Value"
	}{
		{name: "email with plus", text: "Mail jan.virtanen+x@example.fi, thanks", want: []string{"email:jan.virtanen+x@example.fi"}},
		{name: "email trailing dot excluded", text: "Write to a@b.com.", want: []string{"email:a@b.com"}},
		{name: "ipv4 not also a phone", text: "Host 192.168.1.1 is up", want: []string{"ipv4:192.168.1.1"}},
		{name: "ipv4 trailing sentence dot", text: "Host 192.168.1.1.", want: []string{"ipv4:192.168.1.1"}},
		{name: "french dotted phone not ipv4", text: "Call 01.23.45.67.89", want: []string{"phone:01.23.45.67.89"}},
		{name: "five octet oid not ipv4", text: "OID 1.2.3.4.5", want: nil},
		{name: "invalid ipv4 octet", text: "Bad ip 300.1.1.1", want: nil},
		{name: "international phone", text: "Call +358 40 123 4567 now", want: []string{"phone:+358 40 123 4567"}},
		{name: "phone with dash and trailing dot", text: "Call 040-1234567.", want: []string{"phone:040-1234567"}},
		{name: "too few digits", text: "Order 12345 done", want: nil},
		{name: "seven digits is not a phone", text: "Order 2024-118 done", want: nil},
		{name: "eight digits is a phone", text: "Ref 1234-5678 ok", want: []string{"phone:1234-5678"}},
		{name: "iso date", text: "On 2026-11-23 we met", want: nil},
		{name: "version string", text: "version 1.2.3", want: nil},
		{name: "email and ipv4 sorted", text: "a@b.com and 10.0.0.1", want: []string{"email:a@b.com", "ipv4:10.0.0.1"}},
		{name: "empty text", text: "", want: nil},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Find(tt.text, Builtin())
			var names []string
			for _, m := range got {
				names = append(names, m.Rule+":"+m.Value)
			}
			if !reflect.DeepEqual(names, tt.want) {
				t.Fatalf("Find(%q) = %v, want %v", tt.text, names, tt.want)
			}
		})
	}
}

func TestFindOffsets(t *testing.T) {
	text := "a@b.com and 10.0.0.1"
	want := []Match{
		{Rule: "email", Label: "EMAIL", Start: 0, End: 7, Value: "a@b.com"},
		{Rule: "ipv4", Label: "IPV4", Start: 12, End: 20, Value: "10.0.0.1"},
	}
	got := Find(text, Builtin())
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Find() = %+v, want %+v", got, want)
	}
}

func TestFindNoRules(t *testing.T) {
	got := Find("a@b.com", nil)
	if got == nil || len(got) != 0 {
		t.Fatalf("Find() with no rules = %#v, want empty non-nil slice", got)
	}
}

func TestFindEarlierRuleWinsOverlap(t *testing.T) {
	// Both rules match the same span; the earlier one must win.
	first := Rule{Name: "first", Label: "FIRST", Re: regexp.MustCompile(`\d+`)}
	second := Rule{Name: "second", Label: "SECOND", Re: regexp.MustCompile(`\d{2,}`)}
	got := Find("x 1234 y", []Rule{first, second})
	if len(got) != 1 || got[0].Rule != "first" {
		t.Fatalf("Find() = %+v, want single match from rule first", got)
	}
}

// ov01: a candidate confirmed by context wins an overlap against one without context.
func TestFindContextWinsOverlap(t *testing.T) {
	broad := Rule{Name: "broad", Label: "BROAD", Re: regexp.MustCompile(`\d{6,}`)}
	withCtx := func(stage Stage) Rule {
		return Rule{Name: "ctx", Label: "CTX", Re: regexp.MustCompile(`\d{6}`), Stage: stage,
			Context: func(text string, start, end int) (bool, Why) {
				if start >= 4 && text[start-4:start] == "key=" {
					return true, Why{Tier: "T2", Keyword: "key"}
				}
				return true, Why{}
			}}
	}
	tests := []struct {
		name string
		text string
		rs   []Rule
		want string
	}{
		{"context later wins", "key=123456", []Rule{broad, withCtx(StagePre)}, "ctx"},
		{"context first wins", "key=123456", []Rule{withCtx(StagePre), broad}, "ctx"},
		{"no context, order decides", "id=123456", []Rule{broad, withCtx(StagePre)}, "broad"},
		{"post never displaces pre", "key=123456", []Rule{broad, withCtx(StagePost)}, "broad"},
		{"pre beats post", "key=123456", []Rule{withCtx(StagePost), broad}, "broad"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ms := Find(tc.text, tc.rs)
			if len(ms) != 1 || ms[0].Rule != tc.want {
				t.Fatalf("got %+v, want one match from %s", ms, tc.want)
			}
		})
	}
	// A displaced match leaves unrelated matches of the other rule intact.
	ms := Find("key=123456 99999999", []Rule{broad, withCtx(StagePre)})
	if len(ms) != 2 || ms[0].Rule != "ctx" || ms[1].Rule != "broad" {
		t.Fatalf("got %+v", ms)
	}
}

func TestFindGroup(t *testing.T) {
	// Group 1 is the value after "key=": the key itself is not part of the match.
	rule := Rule{Name: "kv", Label: "KV", Re: regexp.MustCompile(`key=(\w+)|(\d+)`), Group: 1}
	tests := []struct {
		name string
		text string
		want []Match
	}{
		{
			name: "span is the group, key excluded",
			text: "key=abc123 end",
			want: []Match{{Rule: "kv", Label: "KV", Start: 4, End: 10, Value: "abc123"}},
		},
		{
			name: "match whose group did not participate is skipped",
			text: "only 4242 here",
			want: []Match{},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Find(tt.text, []Rule{rule})
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("Find(%q) = %+v, want %+v", tt.text, got, tt.want)
			}
			gotDetailed, stats := FindDetailed(tt.text, []Rule{rule})
			if !reflect.DeepEqual(gotDetailed, got) {
				t.Fatalf("FindDetailed(%q) = %+v, Find = %+v", tt.text, gotDetailed, got)
			}
			if stats[0].Accepted != len(got) {
				t.Fatalf("FindDetailed(%q) accepted = %d, want %d", tt.text, stats[0].Accepted, len(got))
			}
		})
	}
}

func TestFindGroupKeepAndOverlapUseGroupSpan(t *testing.T) {
	// Keep sees only the group value, so "1" is rejected here.
	keyed := Rule{Name: "keyed", Label: "KEYED", Re: regexp.MustCompile(`x(\d+)`), Group: 1,
		Keep: func(v string) bool { return v != "1" }}
	digits := Rule{Name: "digits", Label: "DIGITS", Re: regexp.MustCompile(`\d+`)}
	got := Find("x1 x22", []Rule{keyed, digits})
	var names []string
	for _, m := range got {
		names = append(names, m.Rule+":"+m.Value)
	}
	if want := []string{"digits:1", "keyed:22"}; !reflect.DeepEqual(names, want) {
		t.Fatalf("Find() = %v, want %v", names, want)
	}

	// The earlier rule's whole match is "key=12" but its accepted span is only "12",
	// so the later "key=" match does not overlap it and is kept.
	withKey := Rule{Name: "value", Label: "VALUE", Re: regexp.MustCompile(`key=(\d+)`), Group: 1}
	prefix := Rule{Name: "prefix", Label: "PREFIX", Re: regexp.MustCompile(`key=`)}
	got = Find("key=12", []Rule{withKey, prefix})
	names = nil
	for _, m := range got {
		names = append(names, m.Rule+":"+m.Value)
	}
	if want := []string{"prefix:key=", "value:12"}; !reflect.DeepEqual(names, want) {
		t.Fatalf("Find() = %v, want %v", names, want)
	}
}

func TestInsertBefore(t *testing.T) {
	list := []Rule{{Name: "a"}, {Name: "name"}, {Name: "phone"}}
	extra := []Rule{{Name: "x"}, {Name: "y"}}
	join := func(rs []Rule) string {
		s := ""
		for _, r := range rs {
			s += r.Name + ","
		}
		return s
	}
	for _, tc := range []struct{ before, want string }{
		{"name", "a,x,y,name,phone,"},
		{"a", "x,y,a,name,phone,"},
		{"missing", "a,name,phone,x,y,"},
	} {
		if got := join(InsertBefore(list, tc.before, extra...)); got != tc.want {
			t.Errorf("InsertBefore(%q) = %s, want %s", tc.before, got, tc.want)
		}
	}
	if join(list) != "a,name,phone," {
		t.Error("InsertBefore changed its input")
	}
}

func TestPrefilterFromPattern(t *testing.T) {
	tests := []struct {
		pattern string
		nilWant bool
		yes, no string // a text the prefilter keeps, a text it skips
	}{
		{pattern: `\bFI ?\d{8}\b`, yes: "VAT FI12345671", no: "F1 12345671"},
		{pattern: `\d{3}[. ]?\d{3}`, yes: "x 123456", no: "12"},
		{pattern: `\b[A-Z]{2}\d{4}`, yes: "x AB1234", no: "ab123"},
		{pattern: `abc\d+`, yes: "zabc1", no: "ab1 c1"},
		{pattern: `@\w+`, yes: "a@b", no: "ab"},
		{pattern: `(?:foo|bar)`, nilWant: true},
		{pattern: `(?i)foo`, nilWant: true},
		{pattern: `[^a]+`, nilWant: true},
		{pattern: `x*`, nilWant: true},
		{pattern: `(`, nilWant: true},
	}
	for _, tc := range tests {
		pf := PrefilterFromPattern(tc.pattern)
		if tc.nilWant {
			if pf != nil {
				t.Errorf("%q: want no prefilter", tc.pattern)
			}
			continue
		}
		if pf == nil {
			t.Errorf("%q: no prefilter", tc.pattern)
			continue
		}
		if !pf(tc.yes) || pf(tc.no) {
			t.Errorf("%q: yes=%v no=%v", tc.pattern, pf(tc.yes), pf(tc.no))
		}
		// Soundness: a text the pattern matches is never skipped.
		if re := regexp.MustCompile(tc.pattern); re.MatchString(tc.yes) && !pf(tc.yes) {
			t.Errorf("%q: prefilter skipped a matching text", tc.pattern)
		}
	}
}

func TestCanDisplace(t *testing.T) {
	ctx := func(text string, start, end int) (bool, Why) { return true, Why{Tier: "T1", Keyword: "id"} }
	low := Rule{
		Name:    "low_rule",
		Label:   "LOW",
		Re:      regexp.MustCompile(`\d{12}`),
		Spec:    &SpecInfo{ID: "low_rule", Confidence: "low"},
		Context: ctx,
	}
	med1 := Rule{
		Name:    "med_rule_1",
		Label:   "MED1",
		Re:      regexp.MustCompile(`\d{12}`),
		Spec:    &SpecInfo{ID: "med_rule_1", Confidence: "medium"},
		Context: ctx,
	}
	med2 := Rule{
		Name:    "med_rule_2",
		Label:   "MED2",
		Re:      regexp.MustCompile(`\d{12}`),
		Spec:    &SpecInfo{ID: "med_rule_2", Confidence: "medium"},
		Context: ctx,
	}
	t.Run("medium with context displaces low with context", func(t *testing.T) {
		got := Find("id 199308108159", []Rule{low, med1})
		if len(got) != 1 || got[0].Rule != "med_rule_1" {
			t.Fatalf("got %+v, want med_rule_1", got)
		}
	})
	t.Run("two medium specs with context keep slice order", func(t *testing.T) {
		got := Find("id 199308108159", []Rule{med1, med2})
		if len(got) != 1 || got[0].Rule != "med_rule_1" {
			t.Fatalf("got %+v, want med_rule_1", got)
		}
	})
	t.Run("strictly wider high spec displaces substring high spec", func(t *testing.T) {
		sub := Rule{
			Name:  "es.dni",
			Label: "NATIONAL_ID",
			Re:    regexp.MustCompile(`\b\d{8}[A-Z]\b`),
			Spec:  &SpecInfo{ID: "es.dni", Confidence: "high"},
		}
		wide := Rule{
			Name:  "eu.vat.es",
			Label: "VAT",
			Re:    regexp.MustCompile(`\bES \d{8}[A-Z]\b`),
			Spec:  &SpecInfo{ID: "eu.vat.es", Confidence: "high"},
		}
		got := Find("ref ES 39456450L ok", []Rule{sub, wide})
		if len(got) != 1 || got[0].Rule != "eu.vat.es" || got[0].Value != "ES 39456450L" {
			t.Fatalf("got %+v, want eu.vat.es ES 39456450L", got)
		}
	})
}
