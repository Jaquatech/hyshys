package rules

import (
	"reflect"
	"strings"
	"testing"
)

// All values below are fictional test data.

func ruleByName(t *testing.T, name string) Rule {
	t.Helper()
	for _, r := range Builtin() {
		if r.Name == name {
			return r
		}
	}
	t.Fatalf("no built-in rule %q", name)
	return Rule{}
}

func values(ms []Match) []string {
	out := []string{}
	for _, m := range ms {
		out = append(out, m.Value)
	}
	return out
}

func TestNameRule(t *testing.T) {
	r := ruleByName(t, "name")
	tests := []struct {
		text string
		want []string
	}{
		{"Matti Meikäläinen", []string{"Matti Meikäläinen"}},
		{"Hello, Matti Meikäläinen wrote this.", []string{"Matti Meikäläinen"}},
		{"Dr Smith", []string{"Dr Smith"}},
		{"Dr. Smith called", []string{"Dr. Smith"}},
		{"Herra Virtanen", []string{"Herra Virtanen"}},
		{"Anna-Liisa Virtanen", []string{"Anna-Liisa Virtanen"}},
		{"John Ronald Reuel Tolkien", []string{"John Ronald Reuel"}},
		{"Patrick O'Brien", []string{"Patrick O'Brien"}},
		{"Mark", nil},
		{"mark it", nil},
		{"MARK SMITH", nil},
		{"Rose garden", nil},
		{"Mark\nSmith", nil},
		{"Dr alone", nil},
	}
	for _, tt := range tests {
		got := values(Find(tt.text, []Rule{r}))
		if len(tt.want) == 0 && len(got) == 0 {
			continue
		}
		if !reflect.DeepEqual(got, tt.want) {
			t.Errorf("name %q: got %q, want %q", tt.text, got, tt.want)
		}
	}
}

func TestOrgRule(t *testing.T) {
	r := ruleByName(t, "org")
	tests := []struct {
		text string
		want []string
	}{
		{"Softico Oy", []string{"Softico Oy"}},
		{"Acme Holdings Ltd", []string{"Acme Holdings Ltd"}},
		{"We sign with Acme Holdings Ltd today", []string{"Acme Holdings Ltd"}},
		{"Smith & Sons-3 Inc", []string{"Sons-3 Inc"}}, // a lone & is not a word
		{"R2D2 Robotics GmbH", []string{"R2D2 Robotics GmbH"}},
		{"Oy", nil},
		{"the Ltd", nil},
		{"softico oy", nil},
		{"Softico Oyster", nil},
	}
	for _, tt := range tests {
		got := values(Find(tt.text, []Rule{r}))
		if len(tt.want) == 0 && len(got) == 0 {
			continue
		}
		if !reflect.DeepEqual(got, tt.want) {
			t.Errorf("org %q: got %q, want %q", tt.text, got, tt.want)
		}
	}
}

func TestNameOrgIDsWinOverlap(t *testing.T) {
	// The business ID is found first; the org rule must not swallow it.
	text := "Softico Oy 0112038-9"
	got := Find(text, []Rule{ruleByName(t, "ytunnus"), ruleByName(t, "org")})
	if len(got) != 2 || got[0].Rule != "org" || got[1].Rule != "ytunnus" {
		t.Fatalf("got %+v", got)
	}
}

func TestWithAllowlist(t *testing.T) {
	name := ruleByName(t, "name")
	email := ruleByName(t, "email")
	text := "Matti Meikäläinen wrote to Anna Virtanen from a@example.com"
	all := []Rule{email, name}

	if got := values(Find(text, all)); len(got) != 3 {
		t.Fatalf("without list: %q", got)
	}
	allowed := WithAllowlist(all, []string{"  matti meikäläinen ", "A@Example.com", ""})
	got := values(Find(text, allowed))
	if !reflect.DeepEqual(got, []string{"Anna Virtanen"}) {
		t.Fatalf("with list: %q", got)
	}
	// Only a whole match is dropped, and the original rules are untouched.
	if got := values(Find("Matti Meikäläinen Jr", WithAllowlist([]Rule{name}, []string{"Matti Meikäläinen"}))); len(got) != 1 {
		t.Fatalf("partial entry must not drop: %q", got)
	}
	if got := values(Find(text, all)); len(got) != 3 {
		t.Fatalf("input rules changed: %q", got)
	}
	if got := WithAllowlist(all, nil); !reflect.DeepEqual(len(got), 2) {
		t.Fatalf("empty list: %d rules", len(got))
	}
}

func TestKeywordDenyList(t *testing.T) {
	rs, errs := Build([]Def{{Name: "customers", Kind: "keyword", Label: "CUSTOMER", Pattern: "Acme\n  Acme Oy  \n\nglobex corp"}})
	if len(errs) != 0 {
		t.Fatal(errs)
	}
	text := "acme oy and ACME and Globex Corp, but not Acmed or Globex."
	got := values(Find(text, rs))
	want := []string{"acme oy", "ACME", "Globex Corp"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
	if _, errs := Build([]Def{{Name: "x", Kind: "keyword", Label: "X", Pattern: strings.Repeat("a", 201)}}); len(errs) != 1 {
		t.Fatal("a phrase over 200 bytes must be an error")
	}
	if _, errs := Build([]Def{{Name: "x", Kind: "keyword", Label: "X", Pattern: " \n \n"}}); len(errs) != 1 {
		t.Fatal("no phrase must be an error")
	}
}

func TestNameOrgWindowEqualsFullScan(t *testing.T) {
	// The new rules have no Anchor, so a large text is scanned whole: the result must not depend on size.
	unit := "Matti Meikäläinen met Softico Oy and Dr Smith. "
	small := Find(unit, []Rule{ruleByName(t, "name"), ruleByName(t, "org")})
	big := strings.Repeat(unit, 1000) // above largeTextSize
	got := Find(big, []Rule{ruleByName(t, "name"), ruleByName(t, "org")})
	if len(got) != len(small)*1000 {
		t.Fatalf("got %d matches, want %d", len(got), len(small)*1000)
	}
}
