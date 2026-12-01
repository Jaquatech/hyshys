package proxy_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"hyshys/internal/config"
	"hyshys/internal/proxy"
)

// isoEchoUpstream answers every chat request with the text of its last user message as the assistant reply.
func isoEchoUpstream(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		var req struct {
			Messages []struct {
				Role    string `json:"role"`
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.Unmarshal(data, &req)
		text := ""
		for _, m := range req.Messages {
			if m.Role == "user" {
				text = m.Content
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": text}}},
		})
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

// replyText returns the first choice's message content of a chat reply.
func replyText(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Choices) == 0 {
		t.Fatalf("bad reply: %v", err)
	}
	return out.Choices[0].Message.Content
}

func isolationHandler(t *testing.T) (http.Handler, *fakeLog) {
	t.Helper()
	log := &fakeLog{}
	o := options(isoEchoUpstream(t), log)
	o.ClientKeys = map[string]string{"ka": "clienta", "kb": "clientb", "kc": "agentdesk"}
	return proxy.NewLive(o), log
}

func chatAs(t *testing.T, h http.Handler, text string, headers map[string]string) string {
	t.Helper()
	return replyText(t, do(t, h, http.MethodPost, "/v1/chat/completions", userMessage(t, text), headers))
}

func isoBearer(key string, extra ...string) map[string]string {
	m := map[string]string{"Authorization": "Bearer " + key}
	for i := 0; i+1 < len(extra); i += 2 {
		m[extra[i]] = extra[i+1]
	}
	return m
}

func TestSessionsAreSeparatePerClientKey(t *testing.T) {
	const email = "alice@example.fi"
	tests := []struct {
		name string
		a, b map[string]string
	}{
		{"no session header", isoBearer("ka"), isoBearer("kb")},
		{"same session header", isoBearer("ka", "X-HysHys-Session", "s1"), isoBearer("kb", "X-HysHys-Session", "s1")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h, _ := isolationHandler(t)
			if got := chatAs(t, h, "Mail "+email, tt.a); got != "Mail "+email {
				t.Fatalf("client A reply = %q, want its own value restored", got)
			}
			got := chatAs(t, h, "Repeat <EMAIL_1>", tt.b)
			if strings.Contains(got, email) {
				t.Errorf("client B's reply has client A's value restored")
			}
			if got != "Repeat <EMAIL_1>" {
				t.Errorf("client B reply = %q, want the placeholder untouched", got)
			}
		})
	}
}

func TestSessionSameClientKeepsPlaceholders(t *testing.T) {
	h, _ := isolationHandler(t)
	hdr := isoBearer("ka", "X-HysHys-Session", "s1")
	// Same email twice: the second request reuses <EMAIL_1> and the reply is restored.
	chatAs(t, h, "Mail jan@example.fi", hdr)
	if got := chatAs(t, h, "Again jan@example.fi and <EMAIL_1>", hdr); got != "Again jan@example.fi and jan@example.fi" {
		t.Errorf("reply = %q, want the same placeholder reused and restored", got)
	}
}

func TestSessionHeaderNamedAndKeyNamedDiffer(t *testing.T) {
	const email = "alice@example.fi"
	h, _ := isolationHandler(t)
	chatAs(t, h, "Mail "+email, isoBearer("kc")) // key-identified agentdesk
	got := chatAs(t, h, "Repeat <EMAIL_1>", map[string]string{"X-HysHys-Client": "agentdesk"})
	if strings.Contains(got, email) {
		t.Errorf("header-named client got the key-identified client's value restored")
	}
}

func TestSessionUnnamedRequestsWithoutHeaderDoNotShare(t *testing.T) {
	h, _ := isolationHandler(t)
	chatAs(t, h, "Mail jan@example.fi", nil)
	if got := chatAs(t, h, "Repeat <EMAIL_1>", nil); got != "Repeat <EMAIL_1>" {
		t.Errorf("reply = %q, want no session kept without the header", got)
	}
}

func TestSessionUnnamedRequestsWithHeaderShare(t *testing.T) {
	h, _ := isolationHandler(t)
	hdr := map[string]string{"X-HysHys-Session": "s1"}
	chatAs(t, h, "Mail jan@example.fi", hdr)
	if got := chatAs(t, h, "Repeat <EMAIL_1>", hdr); got != "Repeat jan@example.fi" {
		t.Errorf("reply = %q, want unnamed requests with the header to share one session", got)
	}
}

func TestSessionEventKeepsVisibleID(t *testing.T) {
	h, log := isolationHandler(t)
	chatAs(t, h, "hi", isoBearer("ka", "X-HysHys-Session", "s1"))
	chatAs(t, h, "hi", nil)
	events, _ := log.snapshot()
	if len(events) != 2 || events[0].SessionID != "s1" || events[1].SessionID != "anon-192.0.2.1" {
		t.Errorf("session ids = %+v, want s1 and anon-192.0.2.1 without prefix", events)
	}
}

func TestClientNameWithNULIsRejected(t *testing.T) {
	_, err := config.Load(func(k string) string {
		if k == "HYSHYS_CLIENT_KEYS" {
			return "key=a\x00b"
		}
		return ""
	})
	if err == nil {
		t.Fatal("config accepted a client name containing NUL")
	}
}
