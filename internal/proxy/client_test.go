package proxy_test

import (
	"net/http"
	"strings"
	"testing"

	"hyshys/internal/proxy"
)

const (
	keyAgentDesk = "proxy-key-agentdesk-1"
	keyRotated   = "proxy-key-agentdesk-2"
	keyUnknown   = "proxy-key-nobody"
	ownBearer    = "Bearer sk-client-own"
	upstreamKey  = "sk-upstream-real"
)

// clientKeys maps two proxy keys to one client, as a key rotation would.
func clientKeys() map[string]string {
	return map[string]string{keyAgentDesk: "agentdesk", keyRotated: "agentdesk"}
}

// liveRequest sends one live chat request with the given Authorization and client header
// and returns the event and the one request the upstream saw.
func liveRequest(t *testing.T, o proxy.Options, headers map[string]string) (eventClient string, sent recorded) {
	t.Helper()
	up, url := startUpstream(t, 200, `{"choices":[]}`)
	o.Upstream = url
	log := &fakeLog{}
	o.Log = log
	do(t, proxy.NewLive(o), http.MethodPost, "/v1/chat/completions", chatBody, headers)
	events, _ := log.snapshot()
	if len(events) != 1 {
		t.Fatalf("events = %d, want 1", len(events))
	}
	got := up.requests()
	if len(got) != 1 {
		t.Fatalf("upstream requests = %d, want 1", len(got))
	}
	return events[0].Client, got[0]
}

func TestLiveClientIdentity(t *testing.T) {
	tests := []struct {
		name        string
		upstreamKey string
		headers     map[string]string
		wantClient  string
		wantAuth    string // upstream Authorization; empty means none sent
	}{
		{
			name:       "mapped key gives the mapped name and sends no key upstream",
			headers:    map[string]string{"Authorization": "Bearer " + keyAgentDesk},
			wantClient: "agentdesk",
		},
		{
			name:       "rotated second key gives the same name",
			headers:    map[string]string{"Authorization": "Bearer " + keyRotated},
			wantClient: "agentdesk",
		},
		{
			name:        "mapped key with upstream key sends the upstream key",
			upstreamKey: upstreamKey,
			headers:     map[string]string{"Authorization": "Bearer " + keyAgentDesk},
			wantClient:  "agentdesk",
			wantAuth:    "Bearer " + upstreamKey,
		},
		{
			name:       "mapped key beats the client header",
			headers:    map[string]string{"Authorization": "Bearer " + keyAgentDesk, "X-HysHys-Client": "other"},
			wantClient: "agentdesk",
		},
		{
			name:       "header alone still names the client and forwards its own key",
			headers:    map[string]string{"Authorization": ownBearer, "X-HysHys-Client": "other"},
			wantClient: "other",
			wantAuth:   ownBearer,
		},
		{
			name:       "unknown key and no header is unnamed and the key is forwarded unchanged",
			headers:    map[string]string{"Authorization": "Bearer " + keyUnknown},
			wantClient: "",
			wantAuth:   "Bearer " + keyUnknown,
		},
		{
			name:       "no key and no header is unnamed",
			headers:    map[string]string{},
			wantClient: "",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			o := options("", nil)
			o.ClientKeys = clientKeys()
			o.UpstreamKey = tt.upstreamKey
			client, sent := liveRequest(t, o, tt.headers)
			if client != tt.wantClient {
				t.Errorf("event Client = %q, want %q", client, tt.wantClient)
			}
			if got := sent.header.Get("Authorization"); got != tt.wantAuth {
				t.Errorf("upstream Authorization = %q, want %q", got, tt.wantAuth)
			}
			for name, values := range sent.header {
				for _, v := range values {
					for _, key := range []string{keyAgentDesk, keyRotated} {
						if strings.Contains(v, key) {
							t.Errorf("upstream header %s carries a proxy key", name)
						}
					}
				}
			}
		})
	}
}

func TestDebugClientIdentity(t *testing.T) {
	log := &fakeLog{}
	o := options("http://127.0.0.1:1", log) // never contacted by the debug listener
	o.ClientKeys = clientKeys()
	do(t, proxy.NewDebug(o), http.MethodPost, "/v1/chat/completions", chatBody,
		map[string]string{"Authorization": "Bearer " + keyAgentDesk, "X-HysHys-Client": "other"})
	_, debug := log.snapshot()
	if len(debug) != 1 {
		t.Fatalf("debug events = %d, want 1", len(debug))
	}
	if debug[0].Client != "agentdesk" {
		t.Errorf("debug Client = %q, want agentdesk", debug[0].Client)
	}
}

// TestModelsNeverForwardsProxyKey checks the GET /v1/models path too: a mapped key is not sent upstream.
func TestModelsNeverForwardsProxyKey(t *testing.T) {
	up, url := startUpstream(t, 200, `{"data":[]}`)
	o := options(url, &fakeLog{})
	o.ClientKeys = clientKeys()
	do(t, proxy.NewLive(o), http.MethodGet, "/v1/models", "",
		map[string]string{"Authorization": "Bearer " + keyAgentDesk})
	got := up.requests()
	if len(got) != 1 {
		t.Fatalf("upstream requests = %d, want 1", len(got))
	}
	if auth := got[0].header.Get("Authorization"); auth != "" {
		t.Errorf("upstream Authorization = %q, want none", auth)
	}
}
