package proxy_test

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"hyshys/internal/proxy"
	"hyshys/internal/rules"
)

// contextRule accepts a number only right after "ID " (a stand-in for a compiled medium spec).
func contextRule() rules.Rule {
	return rules.Rule{
		Name: "x.id", Label: "TAX_ID", Re: regexp.MustCompile(`\b\d{11}\b`),
		Context: func(text string, start, end int) (bool, rules.Why) {
			if start >= 3 && text[start-3:start] == "ID " {
				return true, rules.Why{Tier: "T1", Keyword: "ID", Distance: 1}
			}
			return false, rules.Why{}
		},
		Spec: &rules.SpecInfo{ID: "x.id", Context: &rules.SpecContext{Keywords: map[string][]string{"en": {"ID", "tax id"}}}},
	}
}

func TestRulesTestWhyAndNeedsContext(t *testing.T) {
	o := options(closedURL(t), &fakeLog{})
	email := rules.Builtin()[0]
	o.RuleSource = func() []rules.Rule { return []rules.Rule{contextRule(), email} }
	h := proxy.NewDebug(o)
	rec := postTest(t, h, `{"text":"ID 36574261809, order 12345678901, mail jan@example.fi"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var got struct {
		Matches []struct {
			RuleName string `json:"rule_name"`
			Why      struct {
				Tier     string `json:"tier"`
				Keyword  string `json:"keyword"`
				Distance *int   `json:"distance"`
			} `json:"why"`
		} `json:"matches"`
		NeedsContext []struct {
			RuleName string   `json:"rule_name"`
			Start    int      `json:"start"`
			End      int      `json:"end"`
			Keywords []string `json:"keywords"`
		} `json:"needs_context"`
		Rules []struct {
			Name            string `json:"name"`
			Candidates      int    `json:"candidates"`
			ContextRejected int    `json:"context_rejected"`
		} `json:"rules"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Matches) != 2 {
		t.Fatalf("matches = %+v", got.Matches)
	}
	if m := got.Matches[0]; m.RuleName != "x.id" || m.Why.Tier != "T1" || m.Why.Keyword != "ID" || m.Why.Distance == nil || *m.Why.Distance != 1 {
		t.Errorf("context match why = %+v", m)
	}
	if m := got.Matches[1]; m.RuleName != "email" || m.Why.Tier != "T0" || m.Why.Keyword != "" || m.Why.Distance != nil {
		t.Errorf("built-in match why = %+v", m)
	}
	if len(got.NeedsContext) != 1 {
		t.Fatalf("needs_context = %+v", got.NeedsContext)
	}
	n := got.NeedsContext[0]
	if n.RuleName != "x.id" || n.Start != 22 || n.End != 33 || strings.Join(n.Keywords, ",") != "ID,tax id" {
		t.Errorf("needs_context = %+v", n)
	}
	if r := got.Rules[0]; r.Name != "x.id" || r.Candidates != 1 || r.ContextRejected != 1 {
		t.Errorf("rule stat = %+v", r)
	}
}

func TestRulesTestNeedsContextCappedAndNeverNull(t *testing.T) {
	o := options(closedURL(t), &fakeLog{})
	o.RuleSource = func() []rules.Rule { return []rules.Rule{contextRule()} }
	h := proxy.NewDebug(o)
	body, _ := json.Marshal(map[string]string{"text": strings.Repeat("no 36574261809 ", 30)})
	var got struct {
		NeedsContext []json.RawMessage `json:"needs_context"`
	}
	if err := json.Unmarshal(postTest(t, h, string(body)).Body.Bytes(), &got); err != nil || len(got.NeedsContext) != 20 {
		t.Errorf("needs_context = %d entries (err %v), want 20", len(got.NeedsContext), err)
	}
	rec := postTest(t, h, `{"text":"nothing here"}`)
	if !strings.Contains(rec.Body.String(), `"needs_context":[]`) {
		t.Errorf("needs_context is not an empty list: %s", rec.Body.String())
	}
}

func TestRulesTestSensitivityAndLabelMode(t *testing.T) {
	o := options(closedURL(t), &fakeLog{})
	o.SpecRuleAt = func(id, sensitivity, labelMode string) (rules.Rule, bool) {
		if id != "es.dni" {
			return rules.Rule{}, false
		}
		label := "DNI"
		if labelMode == "category" {
			label = "NATIONAL_ID"
		}
		if sensitivity == "strict" {
			label += "_STRICT"
		}
		return rules.Rule{
			Name:  id,
			Label: label,
			Re:    regexp.MustCompile(`\b\d{8}[A-Z]\b`),
		}, true
	}
	h := proxy.NewDebug(o)
	rec := postTest(t, h, `{"text":"12345678Z","sensitivity":"strict","label_mode":"category","rules":[{"name":"es.dni","kind":"builtin","pattern":"es.dni","label":"DNI"}]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"<NATIONAL_ID_STRICT_1>"`) {
		t.Fatalf("expected strict+category placeholder, got %s", rec.Body.String())
	}
}
