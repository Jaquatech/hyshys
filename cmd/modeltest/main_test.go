package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func noEnv(string) string { return "" }

func TestRunBadFlagsExitTwo(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "r.md")
	tests := []struct {
		name string
		args []string
		env  func(string) string
	}{
		{"missing models", []string{"-out", out}, noEnv},
		{"unknown hint", []string{"-models", "m", "-hint", "maybe", "-out", out}, noEnv},
		{"bad proxy", []string{"-models", "m", "-proxy", "127.0.0.1:8787", "-out", out}, noEnv},
		{"zero runs", []string{"-models", "m", "-runs", "0", "-out", out}, noEnv},
		{"key and key-env", []string{"-models", "m", "-key", "a", "-key-env", "X", "-out", out}, noEnv},
		{"empty key env", []string{"-models", "m", "-key-env", "HYSHYS_MODELTEST_KEY", "-out", out}, noEnv},
		{"unknown flag", []string{"-nope"}, noEnv},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			if code := run(tc.args, &stdout, &stderr, tc.env); code != 2 {
				t.Fatalf("exit code %d, want 2 (stderr: %s)", code, stderr.String())
			}
		})
	}
}

func TestRunWritesReportAndExitsZero(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"choices":[{"message":{"content":"Reply to <EMAIL_1>."}}]}`)
	}))
	defer srv.Close()

	out := filepath.Join(t.TempDir(), "report.md")
	var stdout, stderr bytes.Buffer
	code := run([]string{"-proxy", srv.URL, "-models", "fake:1b", "-runs", "1", "-hint", "off", "-out", out, "-key-env", "HYSHYS_MODELTEST_KEY"},
		&stdout, &stderr, func(k string) string {
			if k == "HYSHYS_MODELTEST_KEY" {
				return "sk-env-KEY-777"
			}
			return ""
		})
	if code != 0 {
		t.Fatalf("exit code %d, stderr: %s", code, stderr.String())
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	report := string(data)
	if !strings.Contains(report, "## Model fake:1b") {
		t.Errorf("report misses the model heading")
	}
	if strings.Contains(report, "sk-env-KEY-777") || strings.Contains(stdout.String(), "sk-env-KEY-777") {
		t.Error("the key was written to the report or stdout")
	}
	if !strings.Contains(stdout.String(), "| Provider | Model | Hint off ok rate | Hint on ok rate |") {
		t.Errorf("stdout misses the summary table: %s", stdout.String())
	}
}

func TestRunBadProviderFlags(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "r.md")
	const secret = "SECRETVALUE123"
	tests := []struct {
		name string
		args []string
		env  func(string) string
		// the value of the bad flag must not show up in the error text
		hidden string
		want   string
	}{
		{"malformed header", []string{"-models", "m", "-header", secret, "-out", out}, noEnv, secret, "-header must look like"},
		{"bad where", []string{"-models", "m", "-where", "moon", "-out", out}, noEnv, "", "-where must be local or cloud"},
		{"empty key env names the variable", []string{"-models", "m", "-key-env", "HYSHYS_MODELTEST_KEY", "-out", out},
			func(string) string { return "" }, "", "HYSHYS_MODELTEST_KEY"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			if code := run(tc.args, &stdout, &stderr, tc.env); code != 2 {
				t.Fatalf("exit code %d, want 2", code)
			}
			if !strings.Contains(stderr.String(), tc.want) {
				t.Errorf("stderr %q misses %q", stderr.String(), tc.want)
			}
			if tc.hidden != "" && strings.Contains(stderr.String(), tc.hidden) {
				t.Errorf("stderr shows the flag value: %s", stderr.String())
			}
		})
	}
}

func TestRunProviderReport(t *testing.T) {
	const headerValue = "SECRETVALUE123"
	var gotHeader string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotHeader = r.Header.Get("anthropic-workspace-id")
		_, _ = io.Copy(io.Discard, r.Body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"choices":[{"message":{"content":"Reply."}}]}`)
	}))
	defer srv.Close()

	out := filepath.Join(t.TempDir(), "report.md")
	var stdout, stderr bytes.Buffer
	code := run([]string{"-proxy", srv.URL, "-models", "fake:1b", "-runs", "1", "-hint", "off", "-out", out,
		"-label", "anthropic", "-where", "cloud", "-temperature", "-1", "-header", "anthropic-workspace-id: " + headerValue},
		&stdout, &stderr, noEnv)
	if code != 0 {
		t.Fatalf("exit code %d, stderr: %s", code, stderr.String())
	}
	if gotHeader != headerValue {
		t.Errorf("server got header %q, want the value from -header", gotHeader)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	report := string(data)
	for _, want := range []string{"# HysHys model test report: anthropic", "Data leaves this machine: yes (cleaned prompts only)",
		"Extra headers (names only): anthropic-workspace-id", "| anthropic | fake:1b |"} {
		if !strings.Contains(report, want) {
			t.Errorf("report misses %q", want)
		}
	}
	if strings.Contains(report, headerValue) || strings.Contains(stdout.String(), headerValue) {
		t.Error("a header value was written to the report or stdout")
	}
}

func TestRunUnreachableProxyExitsOne(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()

	out := filepath.Join(t.TempDir(), "report.md")
	var stdout, stderr bytes.Buffer
	code := run([]string{"-proxy", url, "-models", "m", "-runs", "1", "-hint", "off", "-out", out, "-timeout", "5s"},
		&stdout, &stderr, noEnv)
	if code != 1 {
		t.Fatalf("exit code %d, want 1", code)
	}
}
