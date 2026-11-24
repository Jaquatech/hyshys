package modeltest

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testKey = "sk-live-TESTKEY-4242"

func TestRunCountsPerModel(t *testing.T) {
	srv, fake := newFakeServer(t)
	cfg := Config{
		Proxy:     srv.URL,
		Models:    []string{"good", "json", "leftover", "bad"},
		Runs:      2,
		Timeout:   5 * time.Second,
		Hints:     []bool{false, true},
		Key:       testKey,
		Scenarios: Scenarios(),
	}
	results := Run(context.Background(), cfg)

	wantRuns := len(cfg.Models) * len(cfg.Scenarios) * len(cfg.Hints) * cfg.Runs
	if len(results) != wantRuns {
		t.Fatalf("got %d results, want %d", len(results), wantRuns)
	}
	wantStatus := map[string]Status{"good": StatusOK, "json": StatusOK, "leftover": StatusUnrestored, "bad": StatusDropped}
	expectValues := 0
	for _, sc := range cfg.Scenarios {
		expectValues += len(sc.Expect)
	}
	for _, r := range results {
		if r.Err != "" || r.HTTPStatus != 200 {
			t.Errorf("%s/%s: status %d, err %q", r.Model, r.Scenario, r.HTTPStatus, r.Err)
		}
		if len(r.Checks) == 0 {
			t.Errorf("%s/%s: no checks", r.Model, r.Scenario)
		}
		for _, c := range r.Checks {
			if c.Status != wantStatus[r.Model] {
				t.Errorf("%s/%s: %q = %s, want %s", r.Model, r.Scenario, c.Expected, c.Status, wantStatus[r.Model])
			}
		}
		if r.Model == "json" && r.Scenario == "json_extract" && !r.JSONValid {
			t.Errorf("json model: json_extract answer should parse")
		}
		if r.Model == "good" && r.Scenario == "json_extract" && r.JSONValid {
			t.Errorf("plain answer should not parse as JSON")
		}
		if r.AnswerLen == 0 && r.Model != "bad" {
			t.Errorf("%s/%s: answer length not recorded", r.Model, r.Scenario)
		}
	}

	if fake.systemCalls != 0 {
		t.Errorf("got %d requests with a client system message, want 0", fake.systemCalls)
	}
	offs, ons := 0, 0
	for _, h := range fake.hintValues() {
		switch h {
		case "off":
			offs++
		case "on":
			ons++
		default:
			t.Errorf("X-HysHys-Hint = %q, want on or off", h)
		}
	}
	if offs != wantRuns/2 || ons != wantRuns/2 {
		t.Errorf("hint headers off/on = %d/%d, want %d each", offs, ons, wantRuns/2)
	}
	for _, auth := range fake.authHeaders() {
		if auth != "Bearer "+testKey {
			t.Fatalf("Authorization = %q, want the bearer token", auth)
		}
	}
}

func TestRunWithoutKeySendsNoAuthorization(t *testing.T) {
	srv, fake := newFakeServer(t)
	Run(context.Background(), Config{
		Proxy: srv.URL, Models: []string{"good"}, Runs: 1, Timeout: 5 * time.Second,
		Hints: []bool{false}, Scenarios: Scenarios()[:1],
	})
	for _, auth := range fake.authHeaders() {
		if auth != "" {
			t.Fatalf("Authorization sent without a key: %q", auth)
		}
	}
}

func TestRunHTTPErrorCountsAsError(t *testing.T) {
	srv, _ := newFakeServer(t)
	results := Run(context.Background(), Config{
		Proxy: srv.URL, Models: []string{"broken"}, Runs: 1, Timeout: 5 * time.Second,
		Hints: []bool{false}, Scenarios: Scenarios(),
	})
	if len(results) != 6 {
		t.Fatalf("got %d results, want 6", len(results))
	}
	for _, r := range results {
		if r.HTTPStatus != 500 || r.Err != "HTTP 500" {
			t.Errorf("%s: status %d err %q", r.Scenario, r.HTTPStatus, r.Err)
		}
		if r.Answer != "" || r.Timeout {
			t.Errorf("%s: unexpected answer or timeout", r.Scenario)
		}
		for _, c := range r.Checks {
			if c.Status != StatusError {
				t.Errorf("%s: check %q = %s, want error", r.Scenario, c.Expected, c.Status)
			}
		}
	}
	if AllUnreachable(results) {
		t.Error("an HTTP 500 means the proxy was reached")
	}
}

func TestRunTimeoutCountsAsError(t *testing.T) {
	srv, _ := newFakeServer(t)
	results := Run(context.Background(), Config{
		Proxy: srv.URL, Models: []string{"slow"}, Runs: 1, Timeout: 50 * time.Millisecond,
		Hints: []bool{false}, Scenarios: Scenarios()[:2],
	})
	if len(results) != 2 {
		t.Fatalf("got %d results, want 2", len(results))
	}
	for _, r := range results {
		if !r.Timeout || !strings.HasPrefix(r.Err, "timeout after") {
			t.Errorf("%s: timeout %t, err %q", r.Scenario, r.Timeout, r.Err)
		}
		for _, c := range r.Checks {
			if c.Status != StatusError {
				t.Errorf("%s: check = %s, want error", r.Scenario, c.Status)
			}
		}
	}
	if AllUnreachable(results) {
		t.Error("timeouts mean the proxy was reached")
	}
}

func TestAllUnreachable(t *testing.T) {
	closed := httptest.NewServer(nil)
	closedURL := closed.URL
	closed.Close()

	results := Run(context.Background(), Config{
		Proxy: closedURL, Models: []string{"good"}, Runs: 1, Timeout: 5 * time.Second,
		Hints: []bool{false}, Scenarios: Scenarios()[:2],
	})
	tests := []struct {
		name    string
		results []Result
		want    bool
	}{
		{"no requests", nil, false},
		{"connection refused for every request", results, true},
		{"one HTTP answer", []Result{{HTTPStatus: 500}}, false},
		{"one timeout", []Result{{Timeout: true}}, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := AllUnreachable(tc.results); got != tc.want {
				t.Fatalf("AllUnreachable = %t, want %t", got, tc.want)
			}
		})
	}
}
