package proxy_test

import (
	"net/http"
	"strings"
	"testing"

	"hyshys/internal/proxy"
)

// agentdesk has the email-only set (phone passes through); default cleans everything.
func TestHeaderCannotNameClientWithKeys(t *testing.T) {
	const envToken = "env-only-proxy-key-0001"
	tests := []struct {
		name        string
		prepare     func(t *testing.T, f *keyFixture, o *proxy.Options)
		headers     map[string]string
		wantClient  string
		wantPhoneIn bool // phone survives = the agentdesk set was applied
	}{
		{
			name:       "header only, client has an active key: default set, unnamed",
			prepare:    func(t *testing.T, f *keyFixture, o *proxy.Options) { f.addKey(t, "agentdesk", tokenDB, false) },
			headers:    map[string]string{"X-HysHys-Client": "agentdesk"},
			wantClient: "", wantPhoneIn: false,
		},
		{
			name:       "correct key: the client's own set",
			prepare:    func(t *testing.T, f *keyFixture, o *proxy.Options) { f.addKey(t, "agentdesk", tokenDB, false) },
			headers:    map[string]string{"Authorization": "Bearer " + tokenDB, "X-HysHys-Client": "agentdesk"},
			wantClient: "agentdesk", wantPhoneIn: true,
		},
		{
			name:       "key revoked: header works again",
			prepare:    func(t *testing.T, f *keyFixture, o *proxy.Options) { f.addKey(t, "agentdesk", tokenDB, true) },
			headers:    map[string]string{"X-HysHys-Client": "agentdesk"},
			wantClient: "agentdesk", wantPhoneIn: true,
		},
		{
			name: "client only in HYSHYS_CLIENT_KEYS: header refused",
			prepare: func(t *testing.T, f *keyFixture, o *proxy.Options) {
				o.ClientKeys = map[string]string{envToken: "agentdesk"}
				o.HasKeys = func(c string) bool { return c == "agentdesk" }
			},
			headers:    map[string]string{"X-HysHys-Client": "agentdesk"},
			wantClient: "", wantPhoneIn: false,
		},
		{
			name:       "client without keys: header works",
			prepare:    func(t *testing.T, f *keyFixture, o *proxy.Options) {},
			headers:    map[string]string{"X-HysHys-Client": "agentdesk"},
			wantClient: "agentdesk", wantPhoneIn: true,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := newKeyFixture(t)
			up, url := startUpstream(t, 200, `{"choices":[]}`)
			logs := &fakeLog{}
			o := f.options(url, logs)
			tc.prepare(t, f, &o)
			f.refresh(t)
			do(t, proxy.NewLive(o), http.MethodPost, "/v1/chat/completions", ruleSetBody, tc.headers)

			events, _ := logs.snapshot()
			if len(events) != 1 || events[0].Client != tc.wantClient {
				t.Fatalf("events = %+v, want one event for client %q", events, tc.wantClient)
			}
			got := up.requests()
			if len(got) != 1 {
				t.Fatalf("upstream requests = %d, want 1", len(got))
			}
			text := sentText(t, got[0].body)
			if tc.wantPhoneIn != strings.Contains(text, "+358 40 123 4567") {
				t.Errorf("phone kept = %v, want %v (wrong rule set)", !tc.wantPhoneIn, tc.wantPhoneIn)
			}
		})
	}
}
