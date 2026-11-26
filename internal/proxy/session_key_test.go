package proxy

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSessionKey(t *testing.T) {
	req := func(session string) *http.Request {
		r := httptest.NewRequest("POST", "/", nil)
		r.RemoteAddr = "127.0.0.1:5555"
		if session != "" {
			r.Header.Set("X-HysHys-Session", session)
		}
		return r
	}
	tests := []struct {
		name string
		who  identity
		sess string
		want string
	}{
		{"key", identity{Client: "a", KeyMatched: true}, "s1", "k\x00a\x00s1"},
		{"header", identity{Client: "a"}, "s1", "h\x00a\x00s1"},
		{"unnamed", identity{}, "s1", "a\x00s1"},
		{"unnamed anon", identity{}, "", "a\x00anon-127.0.0.1"},
		{"key anon", identity{Client: "a", KeyMatched: true}, "", "k\x00a\x00anon-127.0.0.1"},
	}
	seen := map[string]string{}
	for _, tt := range tests {
		got := sessionKey(tt.who, req(tt.sess))
		if got != tt.want {
			t.Errorf("%s: key = %q, want %q", tt.name, got, tt.want)
		}
		if other, dup := seen[got]; dup {
			t.Errorf("%s and %s build the same key", tt.name, other)
		}
		seen[got] = tt.name
	}
}
