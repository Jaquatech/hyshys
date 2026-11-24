package proxy_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"hyshys/internal/proxy"
)

// hintMessage is one message of an upstream request body.
type hintMessage struct {
	Role    string          `json:"role"`
	Content json.RawMessage `json:"content"`
}

// sentMessages returns the messages of an upstream request body.
func sentMessages(t *testing.T, body string) []hintMessage {
	t.Helper()
	var req struct {
		Messages []hintMessage `json:"messages"`
	}
	if err := json.Unmarshal([]byte(body), &req); err != nil {
		t.Fatalf("upstream body is not JSON: %v", err)
	}
	return req.Messages
}

// contentString decodes a string content; it fails the test when the content is not a string.
func contentString(t *testing.T, raw json.RawMessage) string {
	t.Helper()
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		t.Fatalf("content is not a string: %s", raw)
	}
	return s
}

// hintBody builds a request body with the given messages JSON.
func hintBody(messages string) string {
	return `{"model":"m","messages":` + messages + `}`
}

const piiUser = `{"role":"user","content":"Mail jan@example.fi please"}`

// liveWithHint returns a live handler whose setting is hint, and the upstream it forwards to.
func liveWithHint(t *testing.T, hint bool) (http.Handler, *fakeUpstream) {
	t.Helper()
	up, url := startUpstream(t, 200, `{"id":"x","choices":[{"index":0,"message":{"role":"assistant","content":"ok"}}]}`)
	o := options(url, &fakeLog{})
	o.Hint = hint
	return proxy.NewLive(o), up
}

func TestHintAddedAsFirstSystemMessage(t *testing.T) {
	h, up := liveWithHint(t, true)
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", hintBody("["+piiUser+"]"), nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	msgs := sentMessages(t, up.requests()[0].body)
	if len(msgs) != 2 {
		t.Fatalf("upstream messages = %d, want 2", len(msgs))
	}
	if msgs[0].Role != "system" || contentString(t, msgs[0].Content) != proxy.PlaceholderHint {
		t.Errorf("first message = %s %s, want the hint system message", msgs[0].Role, msgs[0].Content)
	}
	if msgs[1].Role != "user" || contentString(t, msgs[1].Content) != "Mail <EMAIL_1> please" {
		t.Errorf("second message = %s %s, want the cleaned user message", msgs[1].Role, msgs[1].Content)
	}
}

func TestHintAppendedToFirstSystemMessage(t *testing.T) {
	h, up := liveWithHint(t, true)
	system := `{"role":"system","content":"You are a helper."}`
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", hintBody("["+system+","+piiUser+"]"), nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	msgs := sentMessages(t, up.requests()[0].body)
	if len(msgs) != 2 {
		t.Fatalf("upstream messages = %d, want 2 (the hint must not add a message)", len(msgs))
	}
	want := "You are a helper.\n\n" + proxy.PlaceholderHint
	if msgs[0].Role != "system" || contentString(t, msgs[0].Content) != want {
		t.Errorf("system content = %q, want %q", contentString(t, msgs[0].Content), want)
	}
	if contentString(t, msgs[1].Content) != "Mail <EMAIL_1> please" {
		t.Errorf("user content = %q", contentString(t, msgs[1].Content))
	}
}

func TestHintInsertedBeforeArrayContentSystemMessage(t *testing.T) {
	h, up := liveWithHint(t, true)
	system := `{"role":"system","content":[{"type":"text","text":"Be brief."}]}`
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", hintBody("["+system+","+piiUser+"]"), nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	msgs := sentMessages(t, up.requests()[0].body)
	if len(msgs) != 3 {
		t.Fatalf("upstream messages = %d, want 3", len(msgs))
	}
	if msgs[0].Role != "system" || contentString(t, msgs[0].Content) != proxy.PlaceholderHint {
		t.Errorf("first message = %s %s, want a new hint system message", msgs[0].Role, msgs[0].Content)
	}
	if msgs[1].Role != "system" || !strings.Contains(string(msgs[1].Content), "Be brief.") {
		t.Errorf("second message = %s %s, want the original array system message", msgs[1].Role, msgs[1].Content)
	}
}

func TestHintNotAddedWithoutReplacement(t *testing.T) {
	h, up := liveWithHint(t, true)
	body := hintBody(`[{"role":"system","content":"Be brief."},{"role":"user","content":"Hello there"}]`)
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	sent := up.requests()[0].body
	if strings.Contains(sent, "Placeholders such as") {
		t.Errorf("hint added although nothing was replaced: %s", sent)
	}
	msgs := sentMessages(t, sent)
	if len(msgs) != 2 || contentString(t, msgs[0].Content) != "Be brief." {
		t.Errorf("messages changed without a replacement: %s", sent)
	}
}

func TestHintOverrideHeader(t *testing.T) {
	tests := []struct {
		name    string
		setting bool
		header  string // empty = header not sent
		want    bool   // hint expected upstream (the body has PII)
	}{
		{"setting off, header on", false, "on", true},
		{"setting off, header ON in upper case", false, "ON", true},
		{"setting on, header off", true, "off", false},
		{"setting on, header Off in mixed case", true, "Off", false},
		{"setting on, header maybe is ignored", true, "maybe", true},
		{"setting off, header maybe is ignored", false, "maybe", false},
		{"setting on, no header", true, "", true},
		{"setting off, no header", false, "", false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			h, up := liveWithHint(t, tc.setting)
			headers := map[string]string{}
			if tc.header != "" {
				headers["X-HysHys-Hint"] = tc.header
			}
			rec := do(t, h, http.MethodPost, "/v1/chat/completions", hintBody("["+piiUser+"]"), headers)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			got := strings.Contains(up.requests()[0].body, proxy.PlaceholderHint)
			if got != tc.want {
				t.Errorf("hint upstream = %t, want %t", got, tc.want)
			}
		})
	}
}

func TestHintHeaderNotForwarded(t *testing.T) {
	h, up := liveWithHint(t, true)
	do(t, h, http.MethodPost, "/v1/chat/completions", hintBody("["+piiUser+"]"),
		map[string]string{"X-HysHys-Hint": "on"})

	if _, ok := up.requests()[0].header["X-Hyshys-Hint"]; ok {
		t.Error("X-HysHys-Hint was forwarded upstream")
	}
}

func TestHintRestoresPlaceholdersInReply(t *testing.T) {
	up, url := startUpstream(t, 200, `{"id":"x","choices":[{"index":0,"message":{"role":"assistant","content":"Reply to <EMAIL_1> now"}}]}`)
	o := options(url, &fakeLog{})
	o.Hint = true
	rec := do(t, proxy.NewLive(o), http.MethodPost, "/v1/chat/completions", hintBody("["+piiUser+"]"),
		map[string]string{"X-HysHys-Session": "hint-restore"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if !strings.Contains(up.requests()[0].body, proxy.PlaceholderHint) {
		t.Fatal("upstream did not receive the hint")
	}
	if !strings.Contains(rec.Body.String(), "Reply to jan@example.fi now") {
		t.Errorf("reply not restored: %s", rec.Body.String())
	}
}
