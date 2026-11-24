package modeltest

import (
	"strings"
	"testing"
)

func TestScenarios(t *testing.T) {
	scenarios := Scenarios()
	if len(scenarios) != 6 {
		t.Fatalf("got %d scenarios, want 6", len(scenarios))
	}
	wantNames := []string{"echo", "summarize", "reply_email", "json_extract", "translate_fi", "code_secret"}
	seen := map[string]bool{}
	for i, sc := range scenarios {
		if sc.Name != wantNames[i] {
			t.Errorf("scenario %d is %q, want %q", i, sc.Name, wantNames[i])
		}
		if seen[sc.Name] {
			t.Errorf("duplicate scenario name %q", sc.Name)
		}
		seen[sc.Name] = true
		if len(sc.Expect) == 0 {
			t.Errorf("%s has no expected values", sc.Name)
		}
		for _, want := range sc.Expect {
			if !strings.Contains(sc.Prompt, want) {
				t.Errorf("%s: expected value %q does not occur in the prompt", sc.Name, want)
			}
		}
		if sc.JSON != (sc.Name == "json_extract") {
			t.Errorf("%s: JSON flag = %t, want only json_extract", sc.Name, sc.JSON)
		}
	}
}

func TestReplyEmailPromptHasToLine(t *testing.T) {
	var sc Scenario
	for _, s := range Scenarios() {
		if s.Name == "reply_email" {
			sc = s
		}
	}
	if sc.Name == "" {
		t.Fatal("no reply_email scenario")
	}
	for _, want := range []string{"To: maija.meikalainen@example.fi", "FI21 1234 5600 0007 85"} {
		if !strings.Contains(sc.Prompt, want) {
			t.Errorf("reply_email prompt misses %q", want)
		}
	}
	for _, want := range sc.Expect {
		if !strings.Contains(sc.Prompt, want) {
			t.Errorf("reply_email expected value %q does not occur in the prompt", want)
		}
	}
}

func TestScenariosAreFresh(t *testing.T) {
	a := Scenarios()
	a[0].Expect[0] = "changed"
	if Scenarios()[0].Expect[0] == "changed" {
		t.Fatal("Scenarios shares its data between calls")
	}
}
