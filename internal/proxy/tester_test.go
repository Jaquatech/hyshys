package proxy_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"hyshys/internal/proxy"
	"hyshys/internal/rules"
)

// testerReply is the 200 body of POST /rules/test.
type testerReply struct {
	Cleaned string `json:"cleaned"`
	Matches []struct {
		RuleName    string `json:"rule_name"`
		Label       string `json:"label"`
		Placeholder string `json:"placeholder"`
		Start       int    `json:"start"`
		End         int    `json:"end"`
		Value       string `json:"value"`
	} `json:"matches"`
	Rules []struct {
		Name       string `json:"name"`
		Label      string `json:"label"`
		Candidates int    `json:"candidates"`
		Matches    int    `json:"matches"`
		Nanos      int64  `json:"nanos"`
		Micros     int64  `json:"micros"`
	} `json:"rules"`
	Errors      []string `json:"errors"`
	TotalNanos  int64    `json:"total_nanos"`
	TotalMicros int64    `json:"total_micros"`
}

// TestRulesTestTiming checks the timing fields: present, non-negative, and the total is measured.
func TestRulesTestTiming(t *testing.T) {
	h := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	text := strings.Repeat("Mail jan@example.fi, call +358 40 123 4567 from 10.0.0.1. ", 200)
	body, err := json.Marshal(map[string]any{"text": text})
	if err != nil {
		t.Fatal(err)
	}

	rec := postTest(t, h, string(body))
	reply := decodeTester(t, rec)
	if reply.TotalNanos <= 0 {
		t.Errorf("total_nanos = %d, want > 0", reply.TotalNanos)
	}
	if want := (reply.TotalNanos + 500) / 1000; reply.TotalMicros != want {
		t.Errorf("total_micros = %d, want %d (rounded from nanos)", reply.TotalMicros, want)
	}
	if len(reply.Rules) != len(rules.Builtin()) {
		t.Fatalf("rules = %d, want %d", len(reply.Rules), len(rules.Builtin()))
	}
	for _, r := range reply.Rules {
		if r.Nanos < 0 {
			t.Errorf("rule %s nanos = %d, want >= 0", r.Name, r.Nanos)
		}
	}

	// Every rule entry carries a nanos key, even when the rule was skipped by its prefilter.
	var raw struct {
		Rules []map[string]json.RawMessage `json:"rules"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	for _, r := range raw.Rules {
		if _, ok := r["nanos"]; !ok {
			t.Errorf("rule entry has no nanos key: %v", r)
		}
	}
}

func TestRulesTestDraftBuiltinByName(t *testing.T) {
	h := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	reply := decodeTester(t, postTest(t, h,
		`{"text":"Mail jan@example.fi","rules":[{"kind":"builtin","pattern":"email"}]}`))
	if len(reply.Matches) != 1 || reply.Matches[0].RuleName != "email" || reply.Matches[0].Value != "jan@example.fi" {
		t.Errorf("matches = %+v, want one email", reply.Matches)
	}
	if len(reply.Errors) != 0 {
		t.Errorf("errors = %v, want none", reply.Errors)
	}
}

func TestRulesBuiltinRoute(t *testing.T) {
	debug := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	rec := do(t, debug, http.MethodGet, "/rules/builtin", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var list []struct {
		Name      string `json:"name"`
		Label     string `json:"label"`
		Pattern   string `json:"pattern"`
		Validated bool   `json:"validated"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("not JSON: %v", err)
	}
	wantNames := make([]string, 0, 16)
	for _, r := range rules.Builtin() {
		wantNames = append(wantNames, r.Name)
	}
	if len(list) != 16 {
		t.Fatalf("entries = %d, want 16", len(list))
	}
	for i, e := range list {
		if e.Name != wantNames[i] {
			t.Errorf("entry %d name = %q, want %q", i, e.Name, wantNames[i])
		}
		if e.Pattern == "" || e.Label == "" {
			t.Errorf("entry %s has empty pattern or label", e.Name)
		}
		switch e.Name {
		case "hetu":
			if !e.Validated {
				t.Error("hetu validated = false, want true")
			}
		case "email":
			if e.Validated {
				t.Error("email validated = true, want false")
			}
		}
	}

	live := proxy.NewLive(options(closedURL(t), &fakeLog{}))
	if rec := do(t, live, http.MethodGet, "/rules/builtin", "", nil); rec.Code != http.StatusNotFound {
		t.Errorf("live GET /rules/builtin status = %d, want 404", rec.Code)
	}
}

func postTest(t *testing.T, h http.Handler, body string) *httptest.ResponseRecorder {
	t.Helper()
	return do(t, h, http.MethodPost, "/rules/test", body, nil)
}

// decodeTester decodes a 200 reply and checks that the lists are never null.
func decodeTester(t *testing.T, rec *httptest.ResponseRecorder) testerReply {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("Content-Type = %q, want application/json", ct)
	}
	var reply testerReply
	if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil {
		t.Fatalf("reply is not JSON: %v", err)
	}
	if reply.Errors == nil {
		t.Errorf("errors is null, want []")
	}
	if reply.Matches == nil {
		t.Errorf("matches is null, want []")
	}
	return reply
}

func TestRulesTestSavedRules(t *testing.T) {
	h := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	reply := decodeTester(t, postTest(t, h, `{"text":"Mail jan@example.fi now"}`))

	if reply.Cleaned != "Mail <EMAIL_1> now" {
		t.Errorf("cleaned = %q", reply.Cleaned)
	}
	if len(reply.Matches) != 1 {
		t.Fatalf("matches = %+v, want one", reply.Matches)
	}
	m := reply.Matches[0]
	if m.Start != 5 || m.End != 19 || m.Value != "jan@example.fi" || m.Placeholder != "<EMAIL_1>" || m.RuleName != "email" {
		t.Errorf("match = %+v", m)
	}
	found := false
	for _, st := range reply.Rules {
		if st.Name == "email" {
			found = true
			if st.Matches != 1 {
				t.Errorf("email stat matches = %d, want 1", st.Matches)
			}
		}
	}
	if !found {
		t.Errorf("no stat for rule email in %+v", reply.Rules)
	}
	if len(reply.Rules) != len(rules.Builtin()) {
		t.Errorf("got %d rule stats, want %d", len(reply.Rules), len(rules.Builtin()))
	}
	if reply.TotalMicros < 0 {
		t.Errorf("total_micros = %d", reply.TotalMicros)
	}
}

func TestRulesTestDraftRulesOnly(t *testing.T) {
	h := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	draft := `"rules":[{"name":"proj","kind":"regex","pattern":"PROJ-\\d{4}","label":"PROJECT"}]`

	reply := decodeTester(t, postTest(t, h, `{"text":"see PROJ-1234 and jan@example.fi",`+draft+`}`))
	if reply.Cleaned != "see <PROJECT_1> and jan@example.fi" {
		t.Errorf("draft only: cleaned = %q", reply.Cleaned)
	}
	if len(reply.Matches) != 1 || reply.Matches[0].RuleName != "proj" {
		t.Errorf("draft only: matches = %+v", reply.Matches)
	}
	if len(reply.Rules) != 1 {
		t.Errorf("draft only: got %d rule stats, want 1", len(reply.Rules))
	}

	reply = decodeTester(t, postTest(t, h, `{"text":"see PROJ-1234 and jan@example.fi","include_saved":true,`+draft+`}`))
	if reply.Cleaned != "see <PROJECT_1> and <EMAIL_1>" {
		t.Errorf("include_saved: cleaned = %q", reply.Cleaned)
	}
	if len(reply.Matches) != 2 {
		t.Errorf("include_saved: matches = %+v, want two", reply.Matches)
	}
}

func TestRulesTestDraftErrorsDoNotStopOthers(t *testing.T) {
	h := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	body := `{"text":"see PROJ-1234","rules":[` +
		`{"name":"bad","kind":"regex","pattern":"(","label":"BAD"},` +
		`{"name":"proj","kind":"regex","pattern":"PROJ-\\d{4}","label":"PROJECT"}]}`
	reply := decodeTester(t, postTest(t, h, body))
	if len(reply.Errors) != 1 {
		t.Errorf("errors = %v, want one", reply.Errors)
	}
	if reply.Cleaned != "see <PROJECT_1>" {
		t.Errorf("cleaned = %q", reply.Cleaned)
	}
}

func TestRulesTestRulesNullUsesSaved(t *testing.T) {
	h := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	reply := decodeTester(t, postTest(t, h, `{"text":"jan@example.fi","rules":null}`))
	if reply.Cleaned != "<EMAIL_1>" {
		t.Errorf("cleaned = %q", reply.Cleaned)
	}
}

func TestRulesTestValidation(t *testing.T) {
	h := proxy.NewDebug(options(closedURL(t), &fakeLog{}))

	many := make([]map[string]string, 201)
	for i := range many {
		many[i] = map[string]string{"name": fmt.Sprint("r", i), "kind": "keyword", "pattern": "x", "label": "X"}
	}
	manyJSON, err := json.Marshal(map[string]any{"text": "x", "rules": many})
	if err != nil {
		t.Fatal(err)
	}
	twoHundred, err := json.Marshal(map[string]any{"text": "x", "rules": many[:200]})
	if err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name   string
		body   string
		status int
	}{
		{"missing text", `{"rules":null}`, http.StatusBadRequest},
		{"null text", `{"text":null}`, http.StatusBadRequest},
		{"invalid json", `{"text":`, http.StatusBadRequest},
		{"not an object", `["text"]`, http.StatusBadRequest},
		{"201 draft rules", string(manyJSON), http.StatusBadRequest},
		{"text over 100000 bytes", `{"text":"` + strings.Repeat("a", 100001) + `"}`, http.StatusBadRequest},
		{"text of 100000 bytes", `{"text":"` + strings.Repeat("a", 100000) + `"}`, http.StatusOK},
		{"200 draft rules", string(twoHundred), http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := postTest(t, h, tt.body)
			if rec.Code != tt.status {
				t.Fatalf("status = %d, want %d", rec.Code, tt.status)
			}
		})
	}

	// The 400 answer has the chat handler's error shape.
	rec := postTest(t, h, `{"rules":null}`)
	var e struct {
		Error struct {
			Type string `json:"type"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &e); err != nil || e.Error.Type != "invalid_request_error" {
		t.Errorf("error body = %s", rec.Body.String())
	}
}

// swappable is a rule source whose answer can be changed between requests.
type swappable struct {
	mu sync.Mutex
	rs []rules.Rule
}

func (s *swappable) get() []rules.Rule {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rs
}

func (s *swappable) set(rs []rules.Rule) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rs = rs
}

func TestRuleSourceIsCalledOnEveryRequest(t *testing.T) {
	src := &swappable{rs: rules.Builtin()}
	log := &fakeLog{}
	o := options(closedURL(t), log)
	o.Rules = nil
	o.RuleSource = src.get
	h := proxy.NewDebug(o)

	do(t, h, http.MethodPost, "/v1/chat/completions", userMessage(t, "Mail jan@example.fi"), nil)
	src.set(nil)
	do(t, h, http.MethodPost, "/v1/chat/completions", userMessage(t, "Mail jan@example.fi"), nil)

	_, debug := log.snapshot()
	if len(debug) != 2 {
		t.Fatalf("got %d debug payloads, want 2", len(debug))
	}
	if !strings.Contains(debug[0].Cleaned, "<EMAIL_1>") {
		t.Errorf("first request not anonymized: %s", debug[0].Cleaned)
	}
	if !strings.Contains(debug[1].Cleaned, "jan@example.fi") {
		t.Errorf("second request still anonymized after the source changed: %s", debug[1].Cleaned)
	}

	src.set(rules.Builtin())
	reply := decodeTester(t, postTest(t, h, `{"text":"jan@example.fi"}`))
	if reply.Cleaned != "<EMAIL_1>" {
		t.Errorf("tester did not follow the source: cleaned = %q", reply.Cleaned)
	}
	src.set(nil)
	reply = decodeTester(t, postTest(t, h, `{"text":"jan@example.fi"}`))
	if reply.Cleaned != "jan@example.fi" || len(reply.Rules) != 0 {
		t.Errorf("tester did not follow the empty source: %+v", reply)
	}
}

func TestRulesStatusReturnsRuleStatus(t *testing.T) {
	o := options(closedURL(t), &fakeLog{})
	o.RuleStatus = func() proxy.RuleStatus {
		return proxy.RuleStatus{Version: 7, Loaded: 3, Errors: []string{"rule \"x\": invalid pattern"}}
	}
	rec := do(t, proxy.NewDebug(o), http.MethodGet, "/rules/status", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var got proxy.RuleStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	want := proxy.RuleStatus{Version: 7, Loaded: 3, Errors: []string{"rule \"x\": invalid pattern"}}
	if got.Version != want.Version || got.Loaded != want.Loaded || len(got.Errors) != 1 || got.Errors[0] != want.Errors[0] {
		t.Errorf("status = %+v, want %+v", got, want)
	}
}

func TestRulesStatusWithoutRuleStatus(t *testing.T) {
	rec := do(t, proxy.NewDebug(options(closedURL(t), &fakeLog{})), http.MethodGet, "/rules/status", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	var loaded int
	if err := json.Unmarshal(got["loaded"], &loaded); err != nil || loaded != len(rules.Builtin()) {
		t.Errorf("loaded = %s, want %d", got["loaded"], len(rules.Builtin()))
	}
	if string(got["errors"]) != "[]" {
		t.Errorf("errors = %s, want []", got["errors"])
	}
	if string(got["version"]) != "0" {
		t.Errorf("version = %s, want 0", got["version"])
	}
}

func TestRulesStatusNilErrorsIsEmptyList(t *testing.T) {
	o := options(closedURL(t), &fakeLog{})
	o.RuleStatus = func() proxy.RuleStatus { return proxy.RuleStatus{Version: 1} }
	rec := do(t, proxy.NewDebug(o), http.MethodGet, "/rules/status", "", nil)
	if !strings.Contains(rec.Body.String(), `"errors":[]`) {
		t.Errorf("body = %s, want errors []", rec.Body.String())
	}
}

func TestRulesTestStoresAndContactsNothing(t *testing.T) {
	upstream, url := startUpstream(t, http.StatusOK, `{}`)
	log := &fakeLog{}
	h := proxy.NewDebug(options(url, log))

	decodeTester(t, postTest(t, h, `{"text":"Mail jan@example.fi and 10.0.0.1"}`))
	events, debug := log.snapshot()
	if len(events) != 0 || len(debug) != 0 {
		t.Errorf("tester logged events=%d debug=%d, want none", len(events), len(debug))
	}
	if got := upstream.requests(); len(got) != 0 {
		t.Errorf("upstream got %d requests, want none", len(got))
	}

	// A closed upstream makes no difference either.
	o := options(closedURL(t), log)
	decodeTester(t, postTest(t, proxy.NewDebug(o), `{"text":"jan@example.fi"}`))
	if events, debug := log.snapshot(); len(events) != 0 || len(debug) != 0 {
		t.Errorf("tester logged events=%d debug=%d, want none", len(events), len(debug))
	}
}

func TestLiveDoesNotServeRulesTest(t *testing.T) {
	h := proxy.NewLive(options(closedURL(t), &fakeLog{}))
	if rec := postTest(t, h, `{"text":"jan@example.fi"}`); rec.Code != http.StatusNotFound {
		t.Errorf("live POST /rules/test status = %d, want 404", rec.Code)
	}
}

// rule_set_id picks that set's rules as the saved rules; an unknown id is a 400.
func TestRulesTestRuleSetID(t *testing.T) {
	var emailOnly []rules.Rule
	for _, r := range rules.Builtin() {
		if r.Name == "email" {
			emailOnly = append(emailOnly, r)
		}
	}
	o := options(closedURL(t), &fakeLog{})
	o.RuleSourceForSet = func(id int64) ([]rules.Rule, bool) {
		if id == 7 {
			return emailOnly, true
		}
		return nil, false
	}
	h := proxy.NewDebug(o)
	text := "Mail jan@example.fi or call +358 40 123 4567"

	all := decodeTester(t, postTest(t, h, `{"text":"`+text+`"}`))
	if len(all.Matches) < 2 {
		t.Fatalf("default matches = %d, want at least 2", len(all.Matches))
	}
	one := decodeTester(t, postTest(t, h, `{"text":"`+text+`","rule_set_id":7}`))
	if len(one.Matches) != 1 || one.Matches[0].Label != "EMAIL" {
		t.Errorf("set 7 matches = %+v, want one EMAIL", one.Matches)
	}
	for _, body := range []string{`{"text":"x","rule_set_id":99}`, `{"text":"x","rule_set_id":"a"}`} {
		if rec := postTest(t, h, body); rec.Code != http.StatusBadRequest {
			t.Errorf("body %s status = %d, want 400", body, rec.Code)
		}
	}
	// Without a source for sets, any id is unknown.
	bare := proxy.NewDebug(options(closedURL(t), &fakeLog{}))
	if rec := postTest(t, bare, `{"text":"x","rule_set_id":7}`); rec.Code != http.StatusBadRequest {
		t.Errorf("no source status = %d, want 400", rec.Code)
	}
}
