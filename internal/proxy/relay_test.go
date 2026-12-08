package proxy_test

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/rules/spec"
	"hyshys/internal/ruleset"
	"hyshys/internal/store"
)

// seen is one request that reached the fake target.
type seen struct {
	method, uri, host, body string
	header                  http.Header
}

// target is a fake relay target: it records every request and answers 201 with a header and a body.
type target struct {
	*httptest.Server
	mu   sync.Mutex
	reqs []seen
}

func newTarget(t *testing.T) *target {
	t.Helper()
	tg := &target{}
	tg.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		tg.mu.Lock()
		tg.reqs = append(tg.reqs, seen{r.Method, r.RequestURI, r.Host, string(b), r.Header.Clone()})
		tg.mu.Unlock()
		w.Header().Set("X-Target", "yes")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte("answer"))
	}))
	t.Cleanup(tg.Close)
	return tg
}

func (tg *target) calls() []seen {
	tg.mu.Lock()
	defer tg.mu.Unlock()
	return append([]seen(nil), tg.reqs...)
}

const validKey = "hh_validkey"

func hashOf(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// relayEnv is the real relay handler over a map of routes and a recording log.
type relayEnv struct {
	h      http.Handler
	log    *fakeLog
	routes map[string]store.RelayRoute
	rules  func(store.RelayRoute) []rules.Rule
}

func newRelayEnv(t *testing.T, targetURL string, edit func(*store.RelayRoute)) *relayEnv {
	t.Helper()
	rt := store.RelayRoute{ID: "t1", Name: "t1", TargetURL: targetURL, Methods: []string{"GET", "POST", "PUT", "PATCH", "DELETE"},
		Enabled: true, MaxBodyKB: 1, TimeoutS: 30}
	if edit != nil {
		edit(&rt)
	}
	env := &relayEnv{log: &fakeLog{}, routes: map[string]store.RelayRoute{rt.ID: rt},
		rules: func(store.RelayRoute) []rules.Rule { return rules.Builtin() }}
	env.h = proxy.NewRelay(proxy.RelayOptions{
		Route: func(id string) (store.RelayRoute, bool) {
			r, ok := env.routes[id]
			return r, ok && r.Enabled
		},
		RulesForRoute: func(r store.RelayRoute) []rules.Rule { return env.rules(r) },
		RuleSetNameForRoute: func(r store.RelayRoute) string {
			if r.RuleSetID != nil && *r.RuleSetID == 5 {
				return "small"
			}
			return "default"
		},
		// rl05: the client "acme" has a rule set "acme-set" that holds only the ipv4 rule.
		RulesForRouteClient: func(r store.RelayRoute, client string) ([]rules.Rule, string) {
			if client == "acme" {
				var only []rules.Rule
				for _, b := range rules.Builtin() {
					if b.Name == "ipv4" {
						only = append(only, b)
					}
				}
				return only, "acme-set"
			}
			return env.rules(r), "default"
		},
		KeyFor: func(h string) (ruleset.KeyRef, bool) {
			if h == hashOf(validKey) {
				return ruleset.KeyRef{ID: 7, Client: "acme"}, true
			}
			return ruleset.KeyRef{}, false // a revoked key is not in the lookup
		},
		Log: env.log,
	})
	return env
}

func (e *relayEnv) send(t *testing.T, method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rd)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func (e *relayEnv) onlyEvent(t *testing.T) store.Event {
	t.Helper()
	events, _ := e.log.snapshot()
	if len(events) != 1 {
		t.Fatalf("events = %d, want 1", len(events))
	}
	return events[0]
}

func TestRelayHappyPath(t *testing.T) {
	tg := newTarget(t)
	env := newRelayEnv(t, tg.URL, nil)
	rec := env.send(t, "POST", "/r/t1", `{ "email": "anna@example.fi",  "note":"hi", "n":5 }`, map[string]string{
		"Authorization": "Bearer abc", "X-Custom": "one", "X-HysHys-Key": validKey, "X-HysHys-Anything": "x",
	})
	calls := tg.calls()
	if len(calls) != 1 {
		t.Fatalf("target calls = %d", len(calls))
	}
	c := calls[0]
	if want := `{ "email": "<EMAIL_1>",  "note":"hi", "n":5 }`; c.body != want {
		t.Errorf("body = %q, want %q", c.body, want)
	}
	if c.header.Get("Authorization") != "Bearer abc" || c.header.Get("X-Custom") != "one" {
		t.Errorf("headers not passed through: %v", c.header)
	}
	for name := range c.header {
		if strings.HasPrefix(strings.ToLower(name), "x-hyshys-") {
			t.Errorf("header %s reached the target", name)
		}
	}
	if c.host != strings.TrimPrefix(tg.URL, "http://") {
		t.Errorf("host = %q", c.host)
	}
	if rec.Code != 201 || rec.Header().Get("X-Target") != "yes" || rec.Body.String() != "answer" {
		t.Errorf("response = %d %v %q", rec.Code, rec.Header(), rec.Body.String())
	}
	ev := env.onlyEvent(t)
	if ev.Mode != "relay" || ev.RouteID != "t1" || ev.Model != "t1" || ev.Client != "acme" || ev.Hits != 1 || ev.Status != 201 ||
		ev.Error != "" || ev.Upstream != strings.TrimPrefix(tg.URL, "http://") {
		t.Errorf("event = %+v", ev)
	}
	if len(ev.RuleHits) != 1 || ev.RuleHits[0].Name != "email" || ev.RuleHits[0].Hits != 1 {
		t.Errorf("rule hits = %+v", ev.RuleHits)
	}
}

func TestRelayEventRuleSet(t *testing.T) {
	five := int64(5)
	cases := []struct {
		name    string
		edit    func(*store.RelayRoute)
		headers map[string]string
		want    string
	}{
		{"named set", func(r *store.RelayRoute) { r.RuleSetID = &five }, nil, "small"},
		{"no set", nil, nil, "default"},
		{"refused before scrubbing", func(r *store.RelayRoute) { r.RequireKey = true }, map[string]string{"X-HysHys-Key": "wrong"}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			tg := newTarget(t)
			env := newRelayEnv(t, tg.URL, c.edit)
			env.send(t, "POST", "/r/t1", `{"email":"anna@example.fi"}`, c.headers)
			ev := env.onlyEvent(t)
			if ev.Mode != "relay" || ev.RouteID != "t1" || ev.RuleSet != c.want {
				t.Errorf("mode %q route %q rule set %q, want relay t1 %q", ev.Mode, ev.RouteID, ev.RuleSet, c.want)
			}
		})
	}
}

func TestRelayUseClientSet(t *testing.T) {
	const body = `{"email":"anna@example.fi","ip":"203.0.113.9"}`
	on := func(r *store.RelayRoute) { r.UseClientSet = true }
	key := map[string]string{"X-HysHys-Key": validKey}
	cases := []struct {
		name    string
		edit    func(*store.RelayRoute)
		headers map[string]string
		want    string
		set     string
	}{
		{"switch on, keyed client with a set", on, key, `{"email":"anna@example.fi","ip":"<IPV4_1>"}`, "acme-set"},
		{"switch on, no key", on, nil, `{"email":"<EMAIL_1>","ip":"<IPV4_1>"}`, "default"},
		{"switch off ignores the client's set", nil, key, `{"email":"<EMAIL_1>","ip":"<IPV4_1>"}`, "default"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			tg := newTarget(t)
			env := newRelayEnv(t, tg.URL, c.edit)
			env.send(t, "POST", "/r/t1", body, c.headers)
			calls := tg.calls()
			if len(calls) != 1 || calls[0].body != c.want {
				t.Fatalf("target got %+v, want body %q", calls, c.want)
			}
			if ev := env.onlyEvent(t); ev.RuleSet != c.set {
				t.Errorf("rule set %q, want %q", ev.RuleSet, c.set)
			}
		})
	}
}

func TestRelayPathAndQuery(t *testing.T) {
	tg := newTarget(t)
	env := newRelayEnv(t, tg.URL+"/api", nil)
	env.send(t, "GET", "/r/t1/v1/items/7?a=1&b=2", "", nil)
	env.send(t, "GET", "/r/t1", "", nil)
	calls := tg.calls()
	if len(calls) != 2 || calls[0].uri != "/api/v1/items/7?a=1&b=2" || calls[1].uri != "/api" {
		t.Fatalf("uris = %+v", calls)
	}
}

func imeiRules(t *testing.T) []rules.Rule {
	t.Helper()
	ps, err := packs.Embedded()
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range ps {
		for _, s := range p.Specs {
			if s.ID == "eu.imei" {
				r, err := spec.Compile(s, spec.CompileOptions{Sensitivity: spec.SensitivityBalanced})
				if err != nil {
					t.Fatal(err)
				}
				for _, b := range rules.Builtin() {
					if b.Name == "email" {
						return []rules.Rule{r, b}
					}
				}
			}
		}
	}
	t.Fatal("eu.imei not found")
	return nil
}

func TestRelayNumbers(t *testing.T) {
	tg := newTarget(t)
	env := newRelayEnv(t, tg.URL, nil)
	env.rules = func(store.RelayRoute) []rules.Rule { return imeiRules(t) }
	env.send(t, "POST", "/r/t1", `{"imei":490154203237518}`, nil)
	env.send(t, "POST", "/r/t1", `{"serial":490154203237518}`, nil)
	env.send(t, "POST", "/r/t1", `{"imei":"490154203237518"}`, nil)
	env.send(t, "POST", "/r/t1", `{"serial":"490154203237518"}`, nil)
	env.send(t, "POST", "/r/t1", `{"imei":1490154203237518}`, nil) // only partly an IMEI shape: unchanged
	want := []string{`{"imei":"<IMEI_1>"}`, `{"serial":490154203237518}`, `{"imei":"<IMEI_1>"}`, `{"serial":"490154203237518"}`, `{"imei":1490154203237518}`}
	calls := tg.calls()
	if len(calls) != len(want) {
		t.Fatalf("calls = %d", len(calls))
	}
	for i, w := range want {
		if calls[i].body != w {
			t.Errorf("body %d = %q, want %q", i, calls[i].body, w)
		}
	}
}

func TestRelayNestedArraysAndEscapes(t *testing.T) {
	tg := newTarget(t)
	env := newRelayEnv(t, tg.URL, nil)
	in := `{"anna@example.fi":["a@b.fi","x",{"mail":"anna@example.fi"}],"deep":{"l":[["a@b.fi"]]},"html":"<b>a@b.fi</b>"}`
	env.send(t, "POST", "/r/t1", in, nil)
	got := tg.calls()[0].body
	want := `{"anna@example.fi":["<EMAIL_1>","x",{"mail":"<EMAIL_2>"}],"deep":{"l":[["<EMAIL_1>"]]},"html":"<b><EMAIL_1></b>"}`
	if got != want {
		t.Errorf("body = %s\nwant   %s", got, want)
	}
}

func TestRelayUsesRuleSetOfRoute(t *testing.T) {
	tg := newTarget(t)
	set := int64(9)
	env := newRelayEnv(t, tg.URL, func(r *store.RelayRoute) { r.RuleSetID = &set })
	env.rules = func(r store.RelayRoute) []rules.Rule {
		if r.RuleSetID != nil {
			return nil // set 9 has no rules
		}
		return rules.Builtin()
	}
	env.send(t, "POST", "/r/t1", `{"email":"anna@example.fi"}`, nil)
	if got := tg.calls()[0].body; got != `{"email":"anna@example.fi"}` {
		t.Errorf("body = %s", got)
	}
}

func TestRelayRefusals(t *testing.T) {
	big := `{"a":"` + strings.Repeat("x", 2048) + `"}`
	deep := strings.Repeat("[", 65) + strings.Repeat("]", 65)
	ok64 := strings.Repeat("[", 64) + strings.Repeat("]", 64)
	tests := []struct {
		name    string
		edit    func(*store.RelayRoute)
		method  string
		path    string
		body    string
		ctype   string // "" -> application/json
		headers map[string]string
		status  int
		errType string
		forward bool
	}{
		{"unknown route", nil, "POST", "/r/nope/x", `{}`, "", nil, 404, "not_found", false},
		{"disabled route", func(r *store.RelayRoute) { r.Enabled = false }, "POST", "/r/t1", `{}`, "", nil, 404, "not_found", false},
		{"method", func(r *store.RelayRoute) { r.Methods = []string{"POST"} }, "PUT", "/r/t1", `{}`, "", nil, 405, "method_not_allowed", false},
		{"key required", func(r *store.RelayRoute) { r.RequireKey = true }, "POST", "/r/t1", `{}`, "", nil, 401, "authentication_error", false},
		{"revoked key", func(r *store.RelayRoute) { r.RequireKey = true }, "POST", "/r/t1", `{}`, "", map[string]string{"X-HysHys-Key": "hh_revoked"}, 401, "authentication_error", false},
		{"authorization is not the key", func(r *store.RelayRoute) { r.RequireKey = true }, "POST", "/r/t1", `{}`, "", map[string]string{"Authorization": "Bearer " + validKey}, 401, "authentication_error", false},
		{"valid key", func(r *store.RelayRoute) { r.RequireKey = true }, "POST", "/r/t1", `{}`, "", map[string]string{"X-HysHys-Key": validKey}, 201, "", true},
		{"invalid key without require", nil, "POST", "/r/t1", `{}`, "", map[string]string{"X-HysHys-Key": "hh_revoked"}, 201, "", true},
		{"415", nil, "POST", "/r/t1", `a=b`, "application/x-www-form-urlencoded", nil, 415, "unsupported_media_type", false},
		{"json with charset", nil, "POST", "/r/t1", `{}`, "application/json; charset=utf-8", nil, 201, "", true},
		{"+json type", nil, "POST", "/r/t1", `{}`, "application/vnd.api+json", nil, 201, "", true},
		{"413", nil, "POST", "/r/t1", big, "", nil, 413, "payload_too_large", false},
		{"invalid json", nil, "POST", "/r/t1", `{"a":`, "", nil, 422, "invalid_json", false},
		{"trailing data", nil, "POST", "/r/t1", `{"a":"b"} {}`, "", nil, 422, "invalid_json", false},
		{"leading zero", nil, "POST", "/r/t1", `{"a":01}`, "", nil, 422, "invalid_json", false},
		{"depth 65", nil, "POST", "/r/t1", deep, "", nil, 422, "invalid_json", false},
		{"depth 64", nil, "POST", "/r/t1", ok64, "", nil, 201, "", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tg := newTarget(t)
			env := newRelayEnv(t, tg.URL, tt.edit)
			headers := map[string]string{}
			for k, v := range tt.headers {
				headers[k] = v
			}
			if tt.ctype != "" {
				headers["Content-Type"] = tt.ctype
			}
			rec := env.send(t, tt.method, tt.path, tt.body, headers)
			if rec.Code != tt.status {
				t.Fatalf("status = %d, want %d (%s)", rec.Code, tt.status, rec.Body.String())
			}
			if (len(tg.calls()) == 1) != tt.forward {
				t.Errorf("target calls = %d, forward = %v", len(tg.calls()), tt.forward)
			}
			ev := env.onlyEvent(t)
			if tt.forward {
				if ev.Error != "" {
					t.Errorf("event error = %q", ev.Error)
				}
			} else {
				if ev.Error != "rejected" || ev.ErrorDetail == "" || ev.Mode != "relay" || ev.Status != tt.status {
					t.Errorf("event = %+v", ev)
				}
				if !strings.Contains(rec.Body.String(), `"type":"`+tt.errType+`"`) {
					t.Errorf("body = %s", rec.Body.String())
				}
			}
			if tt.name == "method" && rec.Header().Get("Allow") != "POST" {
				t.Errorf("Allow = %q", rec.Header().Get("Allow"))
			}
			if tt.name == "key required" && !strings.Contains(rec.Body.String(), "HysHys key required") {
				t.Errorf("body = %s", rec.Body.String())
			}
			if tt.name == "valid key" && ev.Client != "acme" {
				t.Errorf("client = %q", ev.Client)
			}
		})
	}
}

func TestRelayRulesBrokenBlocks(t *testing.T) {
	tg := newTarget(t)
	log := &fakeLog{}
	h := proxy.NewRelay(proxy.RelayOptions{
		Route: func(string) (store.RelayRoute, bool) {
			return store.RelayRoute{ID: "t1", TargetURL: tg.URL, Methods: []string{"POST"}, Enabled: true, MaxBodyKB: 1, TimeoutS: 5}, true
		},
		RulesForRoute: func(store.RelayRoute) []rules.Rule { return rules.Builtin() },
		RulesBroken:   func() bool { return true },
		Log:           log,
	})
	req := httptest.NewRequest("POST", "/r/t1", strings.NewReader(`{"a":"b"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 503 || !strings.Contains(rec.Body.String(), "rules_error") || len(tg.calls()) != 0 {
		t.Errorf("status = %d body = %s calls = %d", rec.Code, rec.Body.String(), len(tg.calls()))
	}
}

func TestRelayDryRun(t *testing.T) {
	tg := newTarget(t)
	env := newRelayEnv(t, tg.URL, func(r *store.RelayRoute) { r.DryRun = true })
	rec := env.send(t, "POST", "/r/t1", `{"email":"anna@example.fi"}`, map[string]string{"X-HysHys-Key": validKey})
	if rec.Code != 200 || rec.Body.String() != `{"status":"dry_run","hits":1}` {
		t.Errorf("response = %d %s", rec.Code, rec.Body.String())
	}
	if len(tg.calls()) != 0 {
		t.Error("target was called")
	}
	_, debug := env.log.snapshot()
	if len(debug) != 1 || debug[0].Original != `{"email":"anna@example.fi"}` || debug[0].Cleaned != `{"email":"<EMAIL_1>"}` ||
		debug[0].Model != "t1" || debug[0].Client != "acme" {
		t.Errorf("debug rows = %+v", debug)
	}
	if ev := env.onlyEvent(t); ev.Mode != "relay" || ev.Hits != 1 || ev.Status != 200 {
		t.Errorf("event = %+v", ev)
	}
}

func TestRelayNoBodyRedirectAndFailures(t *testing.T) {
	t.Run("get without body is forwarded", func(t *testing.T) {
		tg := newTarget(t)
		env := newRelayEnv(t, tg.URL, nil)
		env.send(t, "GET", "/r/t1/ping?x=anna@example.fi", "", nil)
		c := tg.calls()
		if len(c) != 1 || c[0].body != "" || c[0].method != "GET" || c[0].uri != "/ping?x=anna@example.fi" {
			t.Errorf("calls = %+v", c)
		}
		if ev := env.onlyEvent(t); ev.Hits != 0 {
			t.Errorf("hits = %d", ev.Hits)
		}
	})
	t.Run("redirect is returned", func(t *testing.T) {
		redir := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "/elsewhere", http.StatusFound)
		}))
		t.Cleanup(redir.Close)
		env := newRelayEnv(t, redir.URL, nil)
		rec := env.send(t, "POST", "/r/t1", `{}`, nil)
		if rec.Code != 302 || rec.Header().Get("Location") != "/elsewhere" {
			t.Errorf("response = %d %v", rec.Code, rec.Header())
		}
	})
	t.Run("unreachable target", func(t *testing.T) {
		env := newRelayEnv(t, closedURL(t), nil)
		rec := env.send(t, "POST", "/r/t1", `{}`, nil)
		if rec.Code != 502 || !strings.Contains(rec.Body.String(), "upstream_unreachable") {
			t.Errorf("response = %d %s", rec.Code, rec.Body.String())
		}
		if ev := env.onlyEvent(t); ev.Error != "upstream_unreachable" || ev.Status != 502 {
			t.Errorf("event = %+v", ev)
		}
	})
	t.Run("slow target", func(t *testing.T) {
		release := make(chan struct{})
		slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-release:
			case <-r.Context().Done():
			}
		}))
		t.Cleanup(slow.Close)
		t.Cleanup(func() { close(release) })
		env := newRelayEnv(t, slow.URL, func(r *store.RelayRoute) { r.TimeoutS = 1 })
		start := time.Now()
		rec := env.send(t, "POST", "/r/t1", `{}`, nil)
		if rec.Code != 504 || !strings.Contains(rec.Body.String(), "upstream_timeout") || time.Since(start) > 4*time.Second {
			t.Errorf("response = %d %s after %v", rec.Code, rec.Body.String(), time.Since(start))
		}
		if ev := env.onlyEvent(t); ev.Error != "upstream_timeout" {
			t.Errorf("event = %+v", ev)
		}
	})
	t.Run("target error class", func(t *testing.T) {
		bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
		t.Cleanup(bad.Close)
		env := newRelayEnv(t, bad.URL, nil)
		rec := env.send(t, "POST", "/r/t1", `{}`, nil)
		if ev := env.onlyEvent(t); rec.Code != 503 || ev.Error != "upstream_5xx" {
			t.Errorf("status %d event %+v", rec.Code, ev)
		}
	})
}

func TestRelayEventsInDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "relay.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	tg := newTarget(t)
	h := proxy.NewRelay(proxy.RelayOptions{
		Route: func(id string) (store.RelayRoute, bool) {
			return store.RelayRoute{ID: "t1", TargetURL: tg.URL, Methods: []string{"POST"}, Enabled: true, MaxBodyKB: 1, TimeoutS: 5}, id == "t1"
		},
		RulesForRoute: func(store.RelayRoute) []rules.Rule { return rules.Builtin() },
		Log:           st,
	})
	req := httptest.NewRequest("POST", "/r/t1", strings.NewReader(`{"email":"anna@example.fi"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer secret-bearer-token")
	h.ServeHTTP(httptest.NewRecorder(), req)
	// A chat event keeps mode llm.
	if err := st.LogEvent(store.Event{Model: "m", Status: 200}); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var mode, route, model string
	var hits int
	if err := raw.QueryRow(`SELECT mode, route_id, model, hits FROM events WHERE mode = 'relay'`).Scan(&mode, &route, &model, &hits); err != nil {
		t.Fatal(err)
	}
	if mode != "relay" || route != "t1" || model != "t1" || hits != 1 {
		t.Errorf("relay event = %s %s %s %d", mode, route, model, hits)
	}
	var llm int
	if err := raw.QueryRow(`SELECT COUNT(*) FROM events WHERE mode = 'llm' AND route_id IS NULL`).Scan(&llm); err != nil || llm != 1 {
		t.Errorf("llm events = %d, %v", llm, err)
	}
	var names int
	if err := raw.QueryRow(`SELECT COUNT(*) FROM event_rules`).Scan(&names); err != nil || names != 1 {
		t.Errorf("event_rules = %d, %v", names, err)
	}
	for _, name := range []string{path, path + "-wal"} {
		data, err := os.ReadFile(name)
		if err != nil {
			continue
		}
		for _, secret := range []string{"anna@example.fi", "secret-bearer-token"} {
			if strings.Contains(string(data), secret) {
				t.Errorf("%s contains %q", filepath.Base(name), secret)
			}
		}
	}
}
