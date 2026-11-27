package proxy_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/store"
)

const (
	tokenEnv = "proxy-env-key-configured-0004"
	// refusedBody is the fixed 401 answer, byte for byte.
	refusedBody = `{"error":{"message":"a valid API key is required","type":"authentication_error"}}`
)

// setRequireKey writes the "Require API key" switch the way the admin API does, then reloads the snapshot.
func setRequireKey(t *testing.T, f *keyFixture, on bool) {
	t.Helper()
	v := "0"
	if on {
		v = "1"
	}
	mustRaw(t, f.raw,
		`INSERT INTO settings(key, value) VALUES ('require_api_key', ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, v)
	f.refresh(t)
}

// keyOptions returns options with the switch wired in and one env key (tokenEnv -> "envclient").
func (f *keyFixture) keyOptions(upstream string, logs *fakeLog) proxy.Options {
	o := f.options(upstream, logs)
	o.RequireKey = f.set.RequireKey
	o.ClientKeys = map[string]string{tokenEnv: "envclient"}
	return o
}

type headerCase struct {
	name    string
	headers map[string]string
}

// refusedCases are the requests that carry no valid proxy key.
var refusedCases = []headerCase{
	{"no key", nil},
	{"wrong key", bearer("proxy-key-that-was-never-issued")},
	{"revoked key", bearer(tokenDBGone)},
	{"header only", map[string]string{"X-HysHys-Client": "agentdesk"}},
	{"non-bearer authorization", map[string]string{"Authorization": "Basic dXNlcjpwYXNz"}},
}

func TestRequireKeyOffKeepsBehaviour(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.refresh(t)
	setRequireKey(t, f, false)

	cases := append([]headerCase{
		{"valid database key", bearer(tokenDB)},
	}, refusedCases...)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			up, url := startUpstream(t, 200, `{"choices":[]}`)
			rec := do(t, proxy.NewLive(f.keyOptions(url, &fakeLog{})), http.MethodPost, "/v1/chat/completions", ruleSetBody, tc.headers)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200 with the switch off", rec.Code)
			}
			if n := len(up.requests()); n != 1 {
				t.Fatalf("upstream requests = %d, want 1", n)
			}
		})
	}
}

func TestRequireKeyOnRefusesWithoutValidKey(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.addKey(t, "reporter", tokenDBGone, true)
	f.refresh(t)
	setRequireKey(t, f, true)

	for _, tc := range refusedCases {
		t.Run("live "+tc.name, func(t *testing.T) {
			up, url := startUpstream(t, 200, `{"choices":[]}`)
			logs := &fakeLog{}
			rec := do(t, proxy.NewLive(f.keyOptions(url, logs)), http.MethodPost, "/v1/chat/completions", ruleSetBody, tc.headers)
			checkRefused(t, rec, logs)
			if n := len(up.requests()); n != 0 {
				t.Errorf("upstream requests = %d, want none", n)
			}
		})
		t.Run("debug "+tc.name, func(t *testing.T) {
			logs := &fakeLog{}
			rec := do(t, proxy.NewDebug(f.keyOptions("http://127.0.0.1:1", logs)), http.MethodPost, "/v1/chat/completions", ruleSetBody, tc.headers)
			checkRefused(t, rec, logs)
			if _, debug := logs.snapshot(); len(debug) != 0 {
				t.Errorf("debug payloads = %d, want none for a refused request", len(debug))
			}
		})
	}
}

func TestRequireKeyOnPassesValidKeys(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.refresh(t)
	setRequireKey(t, f, true)

	const phone = "+358 40 123 4567"
	cases := []struct {
		name, token, client, wantPlaceholder string
		phoneKept                            bool // true when the rule set leaves the phone number alone
	}{
		// agentdesk's set holds only the email rule: the phone number stays in the text.
		{"database key", tokenDB, "agentdesk", "<EMAIL_1>", true},
		// The env key maps to the client "envclient", which has no assignment and uses the default set.
		{"env key", tokenEnv, "envclient", "<PHONE_1>", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			up, url := startUpstream(t, 200, `{"choices":[]}`)
			logs := &fakeLog{}
			rec := do(t, proxy.NewLive(f.keyOptions(url, logs)), http.MethodPost, "/v1/chat/completions", ruleSetBody, bearer(tc.token))
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			got := up.requests()
			if len(got) != 1 {
				t.Fatalf("upstream requests = %d, want 1", len(got))
			}
			text := sentText(t, got[0].body)
			if !strings.Contains(text, tc.wantPlaceholder) {
				t.Errorf("text %q lacks %s: cleaned with the wrong rule set", text, tc.wantPlaceholder)
			}
			if strings.Contains(text, phone) != tc.phoneKept {
				t.Errorf("phone kept = %v for %s, want %v: %q", !tc.phoneKept, tc.client, tc.phoneKept, text)
			}
			events, _ := logs.snapshot()
			if len(events) != 1 || events[0].Client != tc.client || events[0].Error != "" {
				t.Errorf("events = %+v, want one ok event for %s", events, tc.client)
			}
			if strings.Contains(fmtEvents(events), tc.token) {
				t.Error("the token appears in the event")
			}
		})
	}
}

func TestRequireKeyTokenNeverInEvents(t *testing.T) {
	f := newKeyFixture(t)
	f.refresh(t)
	setRequireKey(t, f, true)

	logs := &fakeLog{}
	_, url := startUpstream(t, 200, `{"choices":[]}`)
	for _, tok := range []string{"proxy-key-that-was-never-issued", tokenDBGone} {
		do(t, proxy.NewLive(f.keyOptions(url, logs)), http.MethodPost, "/v1/chat/completions", ruleSetBody, bearer(tok))
		do(t, proxy.NewDebug(f.keyOptions(url, logs)), http.MethodPost, "/v1/chat/completions", ruleSetBody, bearer(tok))
	}
	events, _ := logs.snapshot()
	if len(events) != 4 {
		t.Fatalf("events = %d, want 4 rejected events", len(events))
	}
	text := fmtEvents(events)
	for _, tok := range []string{"proxy-key-that-was-never-issued", tokenDBGone} {
		if strings.Contains(text, tok) {
			t.Errorf("a presented token appears in the logged events")
		}
	}
}

func TestRequireKeyToggleTakesEffectWithoutRestart(t *testing.T) {
	f := newKeyFixture(t)
	f.refresh(t)
	setRequireKey(t, f, false)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		f.set.Run(ctx, 20*time.Millisecond)
	}()
	t.Cleanup(func() { cancel(); <-done })

	_, url := startUpstream(t, 200, `{"choices":[]}`)
	h := proxy.NewLive(f.keyOptions(url, &fakeLog{}))
	if rec := do(t, h, http.MethodPost, "/v1/chat/completions", ruleSetBody, nil); rec.Code != http.StatusOK {
		t.Fatalf("status with the switch off = %d, want 200", rec.Code)
	}

	// The admin UI writes through its own connection; the running proxy must pick it up within about 2 s.
	mustRaw(t, f.raw, `UPDATE settings SET value = '1' WHERE key = 'require_api_key'`)
	waitFor(t, "the switch to take effect", func() bool {
		return do(t, h, http.MethodPost, "/v1/chat/completions", ruleSetBody, nil).Code == http.StatusUnauthorized
	})
	mustRaw(t, f.raw, `UPDATE settings SET value = '0' WHERE key = 'require_api_key'`)
	waitFor(t, "the switch to turn off", func() bool {
		return do(t, h, http.MethodPost, "/v1/chat/completions", ruleSetBody, nil).Code == http.StatusOK
	})
}

func TestRequireKeyCoversModels(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.addKey(t, "reporter", tokenDBGone, true)
	f.refresh(t)
	setRequireKey(t, f, true)

	t.Run("on refuses requests without a valid key", func(t *testing.T) {
		for _, tc := range refusedCases {
			t.Run(tc.name, func(t *testing.T) {
				up, url := startUpstream(t, 200, `{"data":[]}`)
				logs := &fakeLog{}
				rec := do(t, proxy.NewLive(f.keyOptions(url, logs)), http.MethodGet, "/v1/models", "", tc.headers)
				checkRefused(t, rec, logs)
				if n := len(up.requests()); n != 0 {
					t.Errorf("upstream requests = %d, want none", n)
				}
			})
		}
	})

	t.Run("on passes a valid database key", func(t *testing.T) {
		up, url := startUpstream(t, 200, `{"data":[]}`)
		rec := do(t, proxy.NewLive(f.keyOptions(url, &fakeLog{})), http.MethodGet, "/v1/models", "", bearer(tokenDB))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		got := up.requests()
		if len(got) != 1 {
			t.Fatalf("upstream requests = %d, want 1", len(got))
		}
		if auth := got[0].header.Get("Authorization"); auth != "" {
			t.Errorf("upstream Authorization = %q, want none", auth)
		}
	})

	t.Run("off passes without a key", func(t *testing.T) {
		off := newKeyFixture(t)
		setRequireKey(t, off, false)
		up, url := startUpstream(t, 200, `{"data":[]}`)
		rec := do(t, proxy.NewLive(off.keyOptions(url, &fakeLog{})), http.MethodGet, "/v1/models", "", nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if n := len(up.requests()); n != 1 {
			t.Errorf("upstream requests = %d, want 1", n)
		}
	})
}

// checkRefused asserts the fixed 401 answer and exactly one rejected event with no client name and no model.
func checkRefused(t *testing.T, rec *httptest.ResponseRecorder, logs *fakeLog) {
	t.Helper()
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
	if got := rec.Header().Get("WWW-Authenticate"); got != "Bearer" {
		t.Errorf("WWW-Authenticate = %q, want Bearer", got)
	}
	if got := strings.TrimSpace(rec.Body.String()); got != refusedBody {
		t.Errorf("body = %s, want %s", got, refusedBody)
	}
	events, _ := logs.snapshot()
	if len(events) != 1 {
		t.Fatalf("events = %d, want 1", len(events))
	}
	e := events[0]
	if e.Error != "rejected" || e.ErrorDetail != "api key required" || e.Client != "" || e.Status != http.StatusUnauthorized {
		t.Errorf("event = %+v, want rejected / api key required / no client / 401", e)
	}
}

// fmtEvents renders events the way a log line would, so a leaked token shows up as a substring.
func fmtEvents(events []store.Event) string {
	return fmt.Sprintf("%+v", events)
}
