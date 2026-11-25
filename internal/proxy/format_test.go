package proxy_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/session"
)

// replyContent returns the first choice's message content of a chat reply.
func replyContent(t *testing.T, body string) string {
	t.Helper()
	var reply struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal([]byte(body), &reply); err != nil || len(reply.Choices) == 0 {
		t.Fatalf("reply has no choices: %v", err)
	}
	return reply.Choices[0].Message.Content
}

// customFormatOptions returns options whose sessions use the placeholder format "[[{LABEL}_{N}]]".
func customFormatOptions(t *testing.T, upstream string, log proxy.EventLogger) proxy.Options {
	t.Helper()
	sessions, err := session.NewStoreWithFormat(time.Minute, nil, "[[{LABEL}_{N}]]")
	if err != nil {
		t.Fatalf("NewStoreWithFormat: %v", err)
	}
	o := options(upstream, log)
	o.Sessions = sessions
	o.Hint = true
	return o
}

func TestLiveCustomFormatReachesUpstreamAndRestores(t *testing.T) {
	up, url := startUpstream(t, 200, `{"id":"x","choices":[{"index":0,"message":{"role":"assistant","content":"Mail [[EMAIL_1]] from [[IPV4_1]], again [[EMAIL_1]]."}}]}`)
	h := proxy.NewLive(customFormatOptions(t, url, &fakeLog{}))

	body := hintBody(`[{"role":"user","content":"Mail jan@example.fi from 10.0.0.1, again jan@example.fi"}]`)
	rec := do(t, h, "POST", "/v1/chat/completions", body, nil)
	if rec.Code != 200 {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body.String())
	}

	// The upstream sees the custom placeholders, never the values or the default form.
	sent := up.requests()[0].body
	if strings.Contains(sent, "jan@example.fi") || strings.Contains(sent, "10.0.0.1") {
		t.Fatalf("upstream body still holds a value: %s", sent)
	}
	if strings.Contains(sent, "<EMAIL_1>") {
		t.Fatalf("upstream body uses the default format: %s", sent)
	}
	msgs := sentMessages(t, sent)
	if got := contentString(t, msgs[1].Content); got != "Mail [[EMAIL_1]] from [[IPV4_1]], again [[EMAIL_1]]" {
		t.Fatalf("user content = %q", got)
	}
	// The hint names the active format's example.
	wantHint := "Placeholders such as [[EMAIL_1]] stand for redacted values. Reuse them exactly as written, including all of their characters."
	if got := contentString(t, msgs[0].Content); got != wantHint {
		t.Fatalf("hint = %q", got)
	}

	// The reply comes back with the values restored.
	if got := replyContent(t, rec.Body.String()); got != "Mail jan@example.fi from 10.0.0.1, again jan@example.fi." {
		t.Fatalf("restored reply = %q", got)
	}
}

func TestDebugCustomFormatCleansWithCustomPlaceholders(t *testing.T) {
	_, url := startUpstream(t, 200, `{}`)
	fl := &fakeLog{}
	h := proxy.NewDebug(customFormatOptions(t, url, fl))

	body := hintBody(`[{"role":"user","content":"mail jan@example.fi and jan@example.fi"}]`)
	if rec := do(t, h, "POST", "/v1/chat/completions", body, nil); rec.Code != 200 {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body.String())
	}
	_, dbg := fl.snapshot()
	if len(dbg) != 1 {
		t.Fatalf("debug events = %d, want 1", len(dbg))
	}
	if !strings.Contains(dbg[0].Cleaned, "mail [[EMAIL_1]] and [[EMAIL_1]]") {
		t.Fatalf("cleaned = %s", dbg[0].Cleaned)
	}
	if strings.Contains(dbg[0].Cleaned, "PlaceholderHint") || strings.Contains(dbg[0].Cleaned, "Placeholders such as") {
		t.Fatalf("debug payload holds the hint: %s", dbg[0].Cleaned)
	}
}
