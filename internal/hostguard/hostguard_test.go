package hostguard

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGuard(t *testing.T) {
	tests := []struct {
		name  string
		host  string
		extra []string
		addrs []string
		want  int
	}{
		{"ipv4 port", "127.0.0.1:8787", nil, nil, 200},
		{"localhost", "localhost", nil, nil, 200},
		{"upper case", "LOCALHOST:8790", nil, nil, 200},
		{"ipv6 bracket", "[::1]:8787", nil, nil, 200},
		{"ipv6 bare", "::1", nil, nil, 200},
		{"foreign", "evil.example", nil, nil, 421},
		{"empty", "", nil, nil, 421},
		{"lan without setting", "hyshys.lan", nil, nil, 421},
		{"lan with setting", "hyshys.lan:8787", []string{"hyshys.lan"}, nil, 200},
		{"prefix trick", "127.0.0.1.evil.example", nil, nil, 421},
		{"listen ip", "192.168.1.5:8787", nil, []string{"192.168.1.5:8787"}, 200},
		{"unspecified listen", "10.0.0.1", nil, []string{"0.0.0.0:8787"}, 421},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			called := false
			h := New(tt.extra, tt.addrs...).Wrap(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { called = true }))
			req := httptest.NewRequest("GET", "/", nil)
			req.Host = tt.host
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if called != (tt.want == 200) {
				t.Fatalf("handler called = %v, want status %d", called, tt.want)
			}
			if !called && (rec.Code != 421 || rec.Body.String() != refusal) {
				t.Fatalf("status %d body %q", rec.Code, rec.Body.String())
			}
		})
	}
}
