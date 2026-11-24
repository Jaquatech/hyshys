package modeltest

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// badRequestServer answers every request with HTTP 400 and the given body.
func badRequestServer(t *testing.T, body string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return srv
}

// firstError runs one request per setting and returns the first error text, or "".
func firstError(t *testing.T, cfg Config) string {
	t.Helper()
	cfg.Models = []string{"m"}
	cfg.Runs = 1
	cfg.Hints = []bool{false}
	cfg.Timeout = 5 * time.Second
	cfg.Scenarios = Scenarios()[:1]
	for _, r := range Run(context.Background(), cfg) {
		if r.Err != "" {
			return r.Err
		}
	}
	return ""
}

func TestProviderErrorMessage(t *testing.T) {
	tests := []struct {
		name     string
		body     string
		key      string
		headers  []Header
		want     []string
		wantNone []string
	}{
		{
			name: "object message is kept",
			body: `{"error":{"message":"temperature too low"}}`,
			want: []string{"HTTP 400: temperature too low"},
		},
		{
			name: "plain string error is kept",
			body: `{"error":"model not found"}`,
			want: []string{"HTTP 400: model not found"},
		},
		{
			name:     "key-like strings are redacted",
			body:     `{"error":{"message":"invalid key sk-ant-abcdefghijklmnopqrstuvwxyz0123456789"}}`,
			want:     []string{"HTTP 400: invalid key <redacted>"},
			wantNone: []string{"sk-ant-abcdefghijklmnopqrstuvwxyz0123456789"},
		},
		{
			name:     "long token-like strings are redacted",
			body:     `{"error":{"message":"token abcdefghijklmnopqrstuvwxyz0123456789ABCD rejected"}}`,
			wantNone: []string{"abcdefghijklmnopqrstuvwxyz0123456789ABCD"},
		},
		{
			name:     "header values and the key never appear",
			body:     `{"error":{"message":"bad workspace SECRETVALUE123 for key ` + testKey + `"}}`,
			key:      testKey,
			headers:  []Header{{Name: "anthropic-workspace-id", Value: "SECRETVALUE123"}},
			want:     []string{"HTTP 400: bad workspace <redacted> for key <redacted>"},
			wantNone: []string{"SECRETVALUE123", testKey},
		},
		{
			name: "body that is not JSON gives only the status",
			body: `<html>oops</html>`,
			want: []string{"HTTP 400"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			srv := badRequestServer(t, tc.body)
			got := firstError(t, Config{Proxy: srv.URL, Key: tc.key, Headers: tc.headers})
			if got == "" {
				t.Fatal("no error recorded")
			}
			for _, want := range tc.want {
				if got != want {
					t.Errorf("error = %q, want %q", got, want)
				}
			}
			for _, bad := range tc.wantNone {
				if strings.Contains(got, bad) {
					t.Errorf("error %q contains %q", got, bad)
				}
			}
		})
	}
}

func TestProviderErrorMessageIsShortened(t *testing.T) {
	long := strings.Repeat("word ", 100)
	srv := badRequestServer(t, `{"error":{"message":"`+long+`"}}`)
	got := firstError(t, Config{Proxy: srv.URL})
	if n := len([]rune(got)); n > len("HTTP 400: ")+maxProviderMessage+3 {
		t.Errorf("error is %d runes, want at most about %d", n, len("HTTP 400: ")+maxProviderMessage+3)
	}
}

func TestReportLocationAndHeaderNames(t *testing.T) {
	headers := []Header{{Name: "anthropic-workspace-id", Value: "SECRETVALUE123"}}
	secrets := Secrets("", headers)
	results := []Result{{Model: "m", Scenario: "echo", Checks: []Check{{Status: StatusOK}}}}
	tests := []struct {
		where string
		want  string
	}{
		{"local", "- Data leaves this machine: no"},
		{"cloud", "- Data leaves this machine: yes (cleaned prompts only)"},
	}
	for _, tc := range tests {
		t.Run(tc.where, func(t *testing.T) {
			report := Report(Meta{
				When: time.Now(), Label: "anthropic", Where: tc.where, Proxy: "http://127.0.0.1:8787",
				Models: []string{"m"}, Runs: 1, Hints: "off", Headers: HeaderNames(headers), Secrets: secrets,
			}, results)
			if !strings.Contains(report, tc.want) {
				t.Errorf("report misses %q", tc.want)
			}
			if !strings.Contains(report, "- Extra headers (names only): anthropic-workspace-id") {
				t.Error("report misses the header name")
			}
			if strings.Contains(report, "SECRETVALUE123") {
				t.Error("report contains a header value")
			}
		})
	}
}

func TestParseWhere(t *testing.T) {
	for _, in := range []string{"local", "cloud"} {
		if got, err := ParseWhere(in); err != nil || got != in {
			t.Errorf("ParseWhere(%q) = %q, %v", in, got, err)
		}
	}
	if _, err := ParseWhere("moon"); err == nil {
		t.Error("ParseWhere(moon) should fail")
	}
}

func TestFileSlug(t *testing.T) {
	tests := map[string]string{
		"ollama-local":   "ollama-local",
		"127.0.0.1:8787": "127.0.0.1-8787",
		"a/b c":          "a-b-c",
	}
	for in, want := range tests {
		if got := FileSlug(in); got != want {
			t.Errorf("FileSlug(%q) = %q, want %q", in, got, want)
		}
	}
}
