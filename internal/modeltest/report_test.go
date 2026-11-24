package modeltest

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestReportContents(t *testing.T) {
	srv, _ := newFakeServer(t)
	models := []string{"good", "bad", "broken", "leftover"}
	results := Run(context.Background(), Config{
		Proxy: srv.URL, Models: models, Runs: 2, Timeout: 5 * time.Second,
		Hints: []bool{false, true}, Key: testKey, Scenarios: Scenarios(),
	})
	meta := Meta{
		When: time.Date(2026, 11, 24, 10, 0, 0, 0, time.UTC), Label: "ollama-local", Where: "local",
		Proxy: srv.URL, Models: models, Runs: 2, Hints: "both", Secrets: []string{testKey},
	}
	report := Report(meta, results)

	for _, want := range []string{
		"# HysHys model test report: ollama-local",
		"2026-11-24",
		"- Provider: ollama-local",
		"- Data leaves this machine: no",
		"- Runs per setting: 2",
		"## Model good",
		"## Model bad",
		"| Scenario | Hint | Runs | ok | mangled | unrestored | dropped | error | Median latency | Median chars | JSON valid | JSON fenced |",
		"| json_extract | on | 2 |",
		"## Summary",
		"| Provider | Model | Hint off ok rate | Hint on ok rate |",
		"| ollama-local | good | 100.0% (",
		"| ollama-local | bad | 0.0% (",
		"## Examples",
		"### leftover",
		"## Errors",
	} {
		if !strings.Contains(report, want) {
			t.Errorf("report misses %q", want)
		}
	}
	if strings.Contains(report, testKey) {
		t.Error("report contains the bearer token")
	}

	// JSON columns: json_extract shows valid and fenced counts (no answer here is JSON, so 0/2 each),
	// and the other scenarios show "-" in both.
	for _, line := range strings.Split(report, "\n") {
		switch {
		case strings.HasPrefix(line, "| json_extract |") && !strings.HasSuffix(line, "| 0/2 | 0/2 |"):
			t.Errorf("json_extract row has wrong JSON columns: %s", line)
		case strings.HasPrefix(line, "| echo |") && !strings.HasSuffix(line, "| - | - |"):
			t.Errorf("echo row has wrong JSON columns: %s", line)
		}
	}

	// The broken model answered HTTP 500 for every request: 2 runs x 5 values = 10 error checks.
	if !strings.Contains(report, "| echo | off | 2 | 0 | 0 | 0 | 0 | 10 |") {
		t.Errorf("broken model's echo row is wrong:\n%s", report)
	}
}

func TestSummaryRedactsSecret(t *testing.T) {
	const secret = "sk-SECRET-9"
	results := []Result{{Model: "model-" + secret, Checks: []Check{{Status: StatusOK}}}}
	s := Summary("lbl", []string{"model-" + secret}, results, []string{secret})
	if strings.Contains(s, secret) {
		t.Errorf("secret left in summary: %s", s)
	}
	if !strings.Contains(s, "model-<redacted>") {
		t.Errorf("secret not replaced: %s", s)
	}
}

func TestOKRate(t *testing.T) {
	results := []Result{
		{Model: "m", Hint: false, Checks: []Check{{Status: StatusOK}, {Status: StatusDropped}}},
		{Model: "m", Hint: false, Checks: []Check{{Status: StatusOK}, {Status: StatusOK}}},
		{Model: "m", Hint: true, Checks: []Check{{Status: StatusMangled}}},
	}
	tests := []struct {
		name  string
		model string
		hint  bool
		want  string
	}{
		{"hint off", "m", false, "75.0% (3/4)"},
		{"hint on", "m", true, "0.0% (0/1)"},
		{"unknown model", "x", false, "-"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := okRate(results, tc.model, tc.hint); got != tc.want {
				t.Fatalf("okRate = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestExcerpt(t *testing.T) {
	tests := []struct {
		name string
		in   string
		n    int
		want string
	}{
		{"short", "a  b\n c", 200, "a b c"},
		{"cut", strings.Repeat("ä", 5), 3, "äää..."},
		{"backticks", "use `x`", 200, "use 'x'"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := excerpt(tc.in, tc.n); got != tc.want {
				t.Fatalf("excerpt = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestMedians(t *testing.T) {
	if got := medianLatency([]time.Duration{300 * time.Millisecond, 100 * time.Millisecond, 200 * time.Millisecond}); got != "200ms" {
		t.Errorf("odd median = %s", got)
	}
	if got := medianLatency([]time.Duration{100 * time.Millisecond, 300 * time.Millisecond}); got != "200ms" {
		t.Errorf("even median = %s", got)
	}
	if got := medianLatency(nil); got != "-" {
		t.Errorf("empty median = %s", got)
	}
	if got := medianInt([]int{10, 30, 20}); got != "20" {
		t.Errorf("odd int median = %s", got)
	}
	if got := medianInt([]int{10, 20}); got != "15" {
		t.Errorf("even int median = %s", got)
	}
}
