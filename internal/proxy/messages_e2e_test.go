package proxy_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"hyshys/internal/proxy"
)

const messagesPath = "/v1/messages"

// echoReply is a Messages reply that repeats the placeholders it saw in a text block and a tool_use input.
const echoReply = `{"id":"msg_1","type":"message","role":"assistant","model":"m","content":[` +
	`{"type":"thinking","thinking":"<EMAIL_1>","signature":"sig"},` +
	`{"type":"text","text":"I will write to <EMAIL_1>"},` +
	`{"type":"tool_use","id":"tu","name":"send","input":{"to":"<EMAIL_1>"}}],"stop_reason":"tool_use","usage":{"input_tokens":1,"output_tokens":2}}`

const messagesRequest = `{"model":"claude-x","max_tokens":10,` +
	`"system":"Admin is root@example.fi",` +
	`"messages":[` +
	`{"role":"user","content":[{"type":"text","text":"mail alice@example.fi"}]},` +
	`{"role":"assistant","content":[{"type":"tool_use","id":"t0","name":"lookup","input":{"who":"bob@example.fi"}}]}]}`

func TestMessagesLiveCleansAndRestores(t *testing.T) {
	up, url := startUpstream(t, 200, echoReply)
	logs := &fakeLog{}
	o := options(url, logs)
	o.Hint = true
	h := proxy.NewLive(o)

	rec := do(t, h, http.MethodPost, messagesPath, messagesRequest, map[string]string{"X-Api-Key": "sk-ant-client", "Anthropic-Version": "2023-06-01"})
	if rec.Code != 200 {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	got := up.requests()
	if len(got) != 1 || got[0].path != messagesPath {
		t.Fatalf("upstream requests = %+v", got)
	}
	sent := got[0].body
	for _, leak := range []string{"root@example.fi", "alice@example.fi", "bob@example.fi"} {
		if strings.Contains(sent, leak) {
			t.Errorf("upstream saw %s", leak)
		}
	}
	for _, want := range []string{"<EMAIL_1>", "<EMAIL_2>", "<EMAIL_3>", "Placeholders such as"} {
		if !strings.Contains(sent, want) {
			t.Errorf("upstream body lacks %s", want)
		}
	}
	if got[0].header.Get("X-Api-Key") != "sk-ant-client" || got[0].header.Get("Anthropic-Version") != "2023-06-01" {
		t.Errorf("headers not passed: %v", got[0].header)
	}

	var out struct {
		Content []map[string]json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	// <EMAIL_1> is the system email (first in document order).
	if s := string(out.Content[1]["text"]); s != `"I will write to root@example.fi"` {
		t.Errorf("text = %s", s)
	}
	if s := string(out.Content[2]["input"]); s != `{"to":"root@example.fi"}` {
		t.Errorf("input = %s", s)
	}
	if s := string(out.Content[0]["thinking"]); s != `"<EMAIL_1>"` {
		t.Errorf("thinking was changed: %s", s)
	}

	// Same session: the same value keeps its placeholder.
	rec = do(t, h, http.MethodPost, messagesPath,
		`{"model":"m","max_tokens":1,"messages":[{"role":"user","content":"again root@example.fi"}]}`, nil)
	if rec.Code != 200 {
		t.Fatalf("second status = %d", rec.Code)
	}
	if second := up.requests()[1].body; !strings.Contains(second, "again <EMAIL_1>") {
		t.Errorf("second request = %s", second)
	}
	events, _ := logs.snapshot()
	if len(events) != 2 || events[0].Hits != 3 || events[0].Model != "claude-x" {
		t.Errorf("events = %+v", events)
	}
}

// TestMessagesStreamIsForwarded: a streaming request on /v1/messages is cleaned like any other and forwarded to
// /v1/messages with its headers (the reply relay is tested in anthropic_stream_test.go).
func TestMessagesStreamIsForwarded(t *testing.T) {
	up, url := startUpstream(t, 200, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
	logs := &fakeLog{}
	h := proxy.NewLive(options(url, logs))
	rec := do(t, h, http.MethodPost, messagesPath,
		`{"model":"m","stream":true,"messages":[{"role":"user","content":"mail a@example.fi"}]}`,
		map[string]string{"X-Api-Key": "sk-ant-client", "Anthropic-Version": "2023-06-01"})
	if rec.Code != 200 {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	got := up.requests()
	if len(got) != 1 || got[0].path != messagesPath || got[0].header.Get("X-Api-Key") != "sk-ant-client" ||
		got[0].header.Get("Anthropic-Version") != "2023-06-01" {
		t.Fatalf("upstream requests = %+v", got)
	}
	if strings.Contains(got[0].body, "a@example.fi") || !strings.Contains(got[0].body, `"stream":true`) {
		t.Errorf("upstream body = %s", got[0].body)
	}
	if events, _ := logs.snapshot(); len(events) != 1 || events[0].Error != "" || events[0].Hits != 1 {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesAuth(t *testing.T) {
	up, url := startUpstream(t, 200, `{"content":[{"type":"text","text":"ok"}]}`)
	logs := &fakeLog{}
	o := options(url, logs)
	o.ClientKeys = map[string]string{"proxy-key-for-anthropic-1": "claude-code"}
	o.RequireKey = func() bool { return true }
	o.UpstreamKey = "upstream-secret"
	h := proxy.NewLive(o)

	rec := do(t, h, http.MethodPost, messagesPath, `{"messages":[{"role":"user","content":"hi"}]}`, nil)
	if rec.Code != 401 {
		t.Fatalf("status = %d", rec.Code)
	}
	var shape struct {
		Type  string `json:"type"`
		Error struct {
			Type    string `json:"type"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &shape); err != nil || shape.Type != "error" || shape.Error.Type != "authentication_error" {
		t.Errorf("body = %s", rec.Body)
	}

	rec = do(t, h, http.MethodPost, messagesPath, `{"messages":[{"role":"user","content":"hi"}]}`,
		map[string]string{"X-Api-Key": "proxy-key-for-anthropic-1"})
	if rec.Code != 200 {
		t.Fatalf("status with key = %d: %s", rec.Code, rec.Body)
	}
	reqs := up.requests()
	if len(reqs) != 1 {
		t.Fatalf("upstream requests = %d", len(reqs))
	}
	if reqs[0].header.Get("X-Api-Key") != "upstream-secret" {
		t.Error("the upstream key was not sent as x-api-key")
	}
	if strings.Contains(strings.Join(reqs[0].header.Values("X-Api-Key"), ","), "proxy-key") {
		t.Error("the proxy key leaked upstream")
	}
	events, _ := logs.snapshot()
	if len(events) != 2 || events[1].Client != "claude-code" || events[0].Error != "rejected" {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesRejectsInAnthropicShape(t *testing.T) {
	_, url := startUpstream(t, 200, `{}`)
	h := proxy.NewLive(options(url, &fakeLog{}))
	rec := do(t, h, http.MethodPost, messagesPath, `{"model":"m"}`, nil)
	if rec.Code != 400 || !strings.Contains(rec.Body.String(), `"type":"error"`) {
		t.Errorf("status = %d, not the Anthropic shape: %s", rec.Code, rec.Body)
	}
}

func TestMessagesUpstreamUnreachableShape(t *testing.T) {
	h := proxy.NewLive(options(closedURL(t), &fakeLog{}))
	rec := do(t, h, http.MethodPost, messagesPath, `{"messages":[{"role":"user","content":"hi"}]}`, nil)
	if rec.Code != 502 || !strings.Contains(rec.Body.String(), `"type":"api_error"`) {
		t.Errorf("status = %d body = %s", rec.Code, rec.Body)
	}
}

func TestMessagesDebugStoresPayloadsAndDoesNotForward(t *testing.T) {
	up, url := startUpstream(t, 200, echoReply)
	logs := &fakeLog{}
	h := proxy.NewDebug(options(url, logs))
	rec := do(t, h, http.MethodPost, messagesPath, messagesRequest, nil)
	if rec.Code != 200 {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	if n := len(up.requests()); n != 0 {
		t.Errorf("upstream got %d requests", n)
	}
	_, debug := logs.snapshot()
	if len(debug) != 1 {
		t.Fatalf("debug rows = %d", len(debug))
	}
	d := debug[0]
	for _, want := range []string{"root@example.fi", "alice@example.fi", "bob@example.fi"} {
		if !strings.Contains(d.Original, want) {
			t.Errorf("original lacks %s", want)
		}
		if strings.Contains(d.Cleaned, want) {
			t.Errorf("cleaned still has %s", want)
		}
	}
	if !strings.Contains(d.Cleaned, "<EMAIL_1>") || strings.Count(d.Matches, `"rule_name"`) != 3 {
		t.Errorf("cleaned = %s matches = %s", d.Cleaned, d.Matches)
	}
	if strings.Contains(d.Cleaned, "Placeholders such as") {
		t.Error("debug payload holds the hint")
	}
}
