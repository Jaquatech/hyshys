package spec

import (
	"strings"
	"testing"

	"hyshys/internal/rules"
)

// All numbers are synthetic. The spec is format only (11 digits) with German and English keywords.
const idSpec = `{
  "schema": 1, "id": "de.tid", "country": "DE", "category": "TAX_ID_PERSON",
  "pattern": "\\b\\d{11}\\b", "confidence": "CONF",
  "context": {"window": 48, "keywords": {"en": ["tax id"], "de": ["Steuer-ID", "Identifikationsnummer"]}}
}`

const num = "36574261809"

func idRule(t *testing.T, conf, sens string) rules.Rule {
	t.Helper()
	r, err := Compile(loadSpec(t, strings.Replace(idSpec, "CONF", conf, 1)), CompileOptions{Sensitivity: sens})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func found(t *testing.T, conf, sens, text string) []rules.Match {
	t.Helper()
	return rules.Find(text, []rules.Rule{idRule(t, conf, sens)})
}

func TestContextWindowsAndStructure(t *testing.T) {
	far := "Steuer-ID " + strings.Repeat("abc ", 20) + num
	farAfter := num + strings.Repeat(" abc", 20) + " Steuer-ID"
	for _, tc := range []struct {
		name, text string
		want       bool
		tier       string
	}{
		{"keyword before", "Meine Steuer-ID lautet " + num, true, "T1"},
		{"keyword after", num + " (Steuer-ID)", true, "T1"},
		{"keyword english", "the tax id is " + num, true, "T1"},
		{"no keyword", "Bestellung " + num + " versendet", false, ""},
		{"too far before", far, false, ""},
		{"too far after", farAfter, false, ""},
		{"other line", "Steuer-ID\n" + num, false, ""},
		{"other line after", num + "\nSteuer-ID", false, ""},
		{"glued to value", "Steuer-ID" + num, false, ""},
		{"json key", `{"steuer_id": "` + num + `"}`, true, "T2"},
		{"json other key", `{"order": "` + num + `"}`, false, ""},
		{"json camel case", `{"steuerId": "` + num + `"}`, true, "T2"},
		{"json escaped", `{\"steuer_id\": \"` + num + `\"}`, true, "T2"},
		{"json number value", `{"steuer_id": ` + num + `}`, true, "T2"},
		{"key=value", "steuer_id=" + num, true, "T2"},
		{"key: value", "tax_id: " + num, true, "T2"},
		{"other key=value", "order_no=" + num, false, ""},
		{"xml tag", "<Steuer-ID>" + num + "</Steuer-ID>", true, "T2"},
		{"xml other tag", "<order>" + num + "</order>", false, ""},
		{"csv header", "Name;Steuer-ID;Ort\nMax;" + num + ";Wien\n", true, "T2"},
		{"csv header column mismatch", "Name;Steuer-ID;Ort\n" + num + ";Max;Wien\n", false, ""},
		{"csv header far up", "Name,Steuer-ID\n" + strings.Repeat("Eva,123\n", 10) + "Max," + num + "\n", true, "T2"},
		{"markdown header", "| Name | Steuer-ID |\n|---|---|\n| Max | " + num + " |\n", true, "T2"},
		{"markdown other column", "| Name | Steuer-ID |\n|---|---|\n| " + num + " | Max |\n", false, ""},
		{"accents and case", "STEUER-ID " + num, true, "T1"},
	} {
		got := found(t, "medium", "balanced", tc.text)
		if (len(got) == 1) != tc.want {
			t.Errorf("%s: matches = %+v, want match %v", tc.name, got, tc.want)
			continue
		}
		if tc.want {
			if got[0].Why == nil || got[0].Why.Tier != tc.tier || got[0].Value != num {
				t.Errorf("%s: why = %+v, want tier %s", tc.name, got[0].Why, tc.tier)
			}
		}
	}
}

func TestContextWhy(t *testing.T) {
	got := found(t, "medium", "balanced", "Meine Steuer-ID lautet "+num)
	if len(got) != 1 || got[0].Why == nil {
		t.Fatalf("matches = %+v", got)
	}
	// "Steuer-ID" ends at byte 14; the value starts at 23 ("Meine Steuer-ID" is 15 bytes, " lautet " 8 more).
	if w := *got[0].Why; w.Tier != "T1" || w.Keyword != "Steuer-ID" || w.Distance != 8 {
		t.Errorf("why = %+v", w)
	}
	got = found(t, "medium", "balanced", `{"tax_id": "`+num+`"}`)
	if len(got) != 1 || *got[0].Why != (rules.Why{Tier: "T2", Keyword: "tax id"}) {
		t.Errorf("why = %+v", got)
	}
}

// TestContextSensitivity is the table of 01-concept section 8: the same text in every profile.
func TestContextSensitivity(t *testing.T) {
	bare := "Bestellung " + num + " versendet"
	one := "Meine Steuer-ID lautet " + num
	two := "Steuer-ID, tax id: Meine Nummer lautet " + num // two distinct keywords, no key name
	key := `{"steuer_id": "` + num + `"}`
	type row struct {
		conf, sens string
		want       [4]bool // bare, one keyword, two keywords, key name
	}
	for _, tc := range []row{
		{"high", "strict", [4]bool{true, true, true, true}},
		{"high", "balanced", [4]bool{true, true, true, true}},
		{"high", "quiet", [4]bool{true, true, true, true}},
		{"medium", "strict", [4]bool{true, true, true, true}},
		{"medium", "balanced", [4]bool{false, true, true, true}},
		{"medium", "", [4]bool{false, true, true, true}},
		{"medium", "quiet", [4]bool{false, false, true, true}},
		{"low", "strict", [4]bool{false, true, true, true}},
		{"low", "balanced", [4]bool{false, true, true, true}},
		{"low", "quiet", [4]bool{false, false, false, false}},
	} {
		for i, text := range []string{bare, one, two, key} {
			if got := len(found(t, tc.conf, tc.sens, text)) == 1; got != tc.want[i] {
				t.Errorf("%s/%q text %d: match = %v, want %v", tc.conf, tc.sens, i, got, tc.want[i])
			}
		}
	}
}

func TestContextRejectedStats(t *testing.T) {
	r := idRule(t, "medium", "balanced")
	text := "Bestellung " + num + " und 12345678901" + strings.Repeat(" abc", 20) + " Steuer-ID " + num
	matches, stats := rules.FindDetailed(text, []rules.Rule{r})
	if len(matches) != 1 || stats[0].ContextRejected != 2 || stats[0].Candidates != 1 || len(stats[0].Needs) != 2 {
		t.Fatalf("matches = %+v, stats = %+v", matches, stats[0])
	}
	n := stats[0].Needs[0]
	if text[n.Start:n.End] != num || len(n.Keywords) != 3 || n.Keywords[0] != "Steuer-ID" {
		t.Errorf("needs = %+v", n)
	}
	// Find gives the same matches without the bookkeeping.
	if got := rules.Find(text, []rules.Rule{r}); len(got) != 1 || got[0].Start != matches[0].Start {
		t.Errorf("Find = %+v", got)
	}
}

func TestContextNeedsCapped(t *testing.T) {
	text := strings.Repeat("Nr "+num+"\n", 50)
	_, stats := rules.FindDetailed(text, []rules.Rule{idRule(t, "medium", "balanced")})
	if stats[0].ContextRejected != 50 || len(stats[0].Needs) != 20 {
		t.Errorf("rejected = %d, needs = %d", stats[0].ContextRejected, len(stats[0].Needs))
	}
}

func TestLowQuietIsOff(t *testing.T) {
	r := idRule(t, "low", "quiet")
	if r.Prefilter == nil || r.Prefilter("Steuer-ID "+num) {
		t.Error("an off rule must skip its regex")
	}
	if _, stats := rules.FindDetailed("Steuer-ID "+num, []rules.Rule{r}); stats[0].Candidates != 0 {
		t.Errorf("stats = %+v", stats[0])
	}
}

// Keep and Context must not share state: many goroutines on a large text give the same result as one.
func TestContextConcurrentLargeText(t *testing.T) {
	r := idRule(t, "medium", "balanced")
	var b strings.Builder
	for i := 0; b.Len() < 200<<10; i++ {
		b.WriteString("Zeile ohne Bezug 36574261809 Ende\n")
		if i%7 == 0 {
			b.WriteString("Meine Steuer-ID lautet 36574261809\n")
		}
	}
	text := b.String()
	want := rules.Find(text, []rules.Rule{r})
	done := make(chan int, 4)
	for g := 0; g < 4; g++ {
		go func() { done <- len(rules.Find(text, []rules.Rule{r})) }()
	}
	for g := 0; g < 4; g++ {
		if n := <-done; n != len(want) {
			t.Errorf("concurrent Find = %d matches, want %d", n, len(want))
		}
	}
	if len(want) == 0 {
		t.Error("no matches in the large text")
	}
}
