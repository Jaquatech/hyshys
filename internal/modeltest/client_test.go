package modeltest

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestMessagesHoldOnlyThePrompt(t *testing.T) {
	got := Messages("hi")
	want := []Message{{Role: "user", Content: "hi"}}
	if len(got) != len(want) || got[0] != want[0] {
		t.Errorf("Messages(hi) = %+v, want %+v", got, want)
	}
}

func TestHintHeaderValues(t *testing.T) {
	if HintValue(true) != "on" || HintValue(false) != "off" {
		t.Errorf("HintValue = %q/%q, want on/off", HintValue(true), HintValue(false))
	}
	req, err := NewRequest(context.Background(), "http://127.0.0.1:8787", "m", Messages("hi"),
		RequestOptions{Hint: HintValue(false)})
	if err != nil {
		t.Fatal(err)
	}
	if got := req.Header.Get(HintHeader); got != "off" {
		t.Errorf("%s = %q, want off", HintHeader, got)
	}
	body, _ := io.ReadAll(req.Body)
	if strings.Contains(string(body), "system") {
		t.Errorf("client added a system message: %s", body)
	}
	req, err = NewRequest(context.Background(), "http://127.0.0.1:8787", "m", Messages("hi"), RequestOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := req.Header[HintHeader]; ok {
		t.Errorf("%s sent without a hint setting", HintHeader)
	}
}

func TestNewRequest(t *testing.T) {
	tests := []struct {
		name     string
		proxy    string
		key      string
		wantURL  string
		wantAuth string
	}{
		{"no key", "http://127.0.0.1:8787", "", "http://127.0.0.1:8787/v1/chat/completions", ""},
		{"bearer key", "http://127.0.0.1:8787/", "tok-123", "http://127.0.0.1:8787/v1/chat/completions", "Bearer tok-123"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req, err := NewRequest(context.Background(), tc.proxy, "qwen3:4b", Messages("hi"), RequestOptions{Key: tc.key})
			if err != nil {
				t.Fatal(err)
			}
			if req.Method != http.MethodPost || req.URL.String() != tc.wantURL {
				t.Errorf("got %s %s, want POST %s", req.Method, req.URL, tc.wantURL)
			}
			if got := req.Header.Get(ClientHeader); got != "modeltest" {
				t.Errorf("%s = %q, want modeltest", ClientHeader, got)
			}
			if got := req.Header.Get("Authorization"); got != tc.wantAuth {
				t.Errorf("Authorization = %q, want %q", got, tc.wantAuth)
			}
			body, err := io.ReadAll(req.Body)
			if err != nil {
				t.Fatal(err)
			}
			var decoded map[string]any
			if err := json.Unmarshal(body, &decoded); err != nil {
				t.Fatal(err)
			}
			if decoded["model"] != "qwen3:4b" || decoded["stream"] != false {
				t.Errorf("model/stream = %v/%v", decoded["model"], decoded["stream"])
			}
			if decoded["temperature"] != float64(0) || decoded["seed"] != float64(7) {
				t.Errorf("temperature/seed = %v/%v, want 0/7", decoded["temperature"], decoded["seed"])
			}
		})
	}
}

func TestNewRequestTemperatureAndHeaders(t *testing.T) {
	headers := []Header{{Name: "anthropic-workspace-id", Value: "wrk_123"}}
	tests := []struct {
		name        string
		temperature float64
		wantPresent bool
		wantValue   float64
	}{
		{"zero is sent", 0, true, 0},
		{"positive is sent", 0.7, true, 0.7},
		{"negative is left out", -1, false, 0},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req, err := NewRequest(context.Background(), "http://127.0.0.1:8787", "m", Messages("hi"),
				RequestOptions{Temperature: tc.temperature, Headers: headers})
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(req.Body)
			if err != nil {
				t.Fatal(err)
			}
			var decoded map[string]any
			if err := json.Unmarshal(body, &decoded); err != nil {
				t.Fatal(err)
			}
			got, present := decoded["temperature"]
			if present != tc.wantPresent || (present && got != tc.wantValue) {
				t.Errorf("temperature = %v (present %t), want %v (present %t)", got, present, tc.wantValue, tc.wantPresent)
			}
			if decoded["seed"] != float64(7) {
				t.Errorf("seed = %v, want 7", decoded["seed"])
			}
			if got := req.Header.Get("anthropic-workspace-id"); got != "wrk_123" {
				t.Errorf("extra header = %q, want wrk_123", got)
			}
		})
	}
}

func TestParseHeader(t *testing.T) {
	good := map[string]Header{
		"anthropic-workspace-id: wrk_1": {Name: "anthropic-workspace-id", Value: "wrk_1"},
		"X-Trace:  spaced  ":            {Name: "X-Trace", Value: "spaced"},
	}
	for in, want := range good {
		got, err := ParseHeader(in)
		if err != nil || got != want {
			t.Errorf("ParseHeader(%q) = %+v, %v; want %+v", in, got, err, want)
		}
	}
	for _, in := range []string{"no-colon-here", ": value", "bad name: x"} {
		if _, err := ParseHeader(in); err == nil {
			t.Errorf("ParseHeader(%q) should fail", in)
		}
	}
}

func TestParseAnswer(t *testing.T) {
	tests := []struct {
		name    string
		body    string
		want    string
		wantErr bool
	}{
		{"content", `{"choices":[{"message":{"role":"assistant","content":"hello"}}]}`, "hello", false},
		{"no choices", `{"choices":[]}`, "", true},
		{"not json", `<html>`, "", true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ParseAnswer(strings.NewReader(tc.body))
			if (err != nil) != tc.wantErr {
				t.Fatalf("err = %v, wantErr %t", err, tc.wantErr)
			}
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestFlagParsers(t *testing.T) {
	hints := map[string][]bool{"off": {false}, "on": {true}, "both": {false, true}}
	for in, want := range hints {
		got, err := ParseHints(in)
		if err != nil || len(got) != len(want) {
			t.Fatalf("ParseHints(%q) = %v, %v", in, got, err)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Errorf("ParseHints(%q)[%d] = %t", in, i, got[i])
			}
		}
	}
	if _, err := ParseHints("maybe"); err == nil {
		t.Error("ParseHints(maybe) should fail")
	}

	models, err := ParseModels(" qwen3:4b, ,ministral-3:3b ")
	if err != nil || len(models) != 2 || models[0] != "qwen3:4b" || models[1] != "ministral-3:3b" {
		t.Errorf("ParseModels = %v, %v", models, err)
	}
	if _, err := ParseModels(" , "); err == nil {
		t.Error("ParseModels with no names should fail")
	}

	for _, p := range []string{"http://127.0.0.1:8787", "https://proxy.local"} {
		if err := ValidateProxy(p); err != nil {
			t.Errorf("ValidateProxy(%q): %v", p, err)
		}
	}
	for _, p := range []string{"127.0.0.1:8787", "ftp://x", "http://", "::bad"} {
		if err := ValidateProxy(p); err == nil {
			t.Errorf("ValidateProxy(%q) should fail", p)
		}
	}
}
