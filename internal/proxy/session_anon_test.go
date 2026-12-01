package proxy_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"hyshys/internal/proxy"
)

// anonUpstream replies with a fixed text in the wire format of the request path, as a JSON body or as SSE,
// and records the request bodies it received.
type anonUpstream struct {
	reply  string
	stream bool

	mu     sync.Mutex
	bodies []string
}

func (u *anonUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	data, _ := io.ReadAll(r.Body)
	u.mu.Lock()
	u.bodies = append(u.bodies, string(data))
	u.mu.Unlock()
	anthropic := r.URL.Path == "/v1/messages"
	switch {
	case u.stream && anthropic:
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, antStart(0, antTextStart)+antText(0, u.reply)+antStop(0)+antMsgStop)
	case u.stream:
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, sseEvent(0, u.reply)+"data: [DONE]\n\n")
	case anthropic:
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"type": "message", "role": "assistant",
			"content": []any{map[string]any{"type": "text", "text": u.reply}}})
	default:
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": u.reply}}},
		})
	}
}

func (u *anonUpstream) body(i int) string {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.bodies[i]
}

// anonSend posts a one-message request in the given format and returns the reply body.
func anonSend(t *testing.T, h http.Handler, anthropic, stream bool, text string, headers map[string]string) string {
	t.Helper()
	path := "/v1/chat/completions"
	body := map[string]any{"model": "m", "stream": stream, "messages": []any{map[string]any{"role": "user", "content": text}}}
	if anthropic {
		path = "/v1/messages"
		body["max_tokens"] = 10
	}
	b, _ := json.Marshal(body)
	rec := do(t, h, http.MethodPost, path, string(b), headers)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	return rec.Body.String()
}

func anonHandler(t *testing.T, up *anonUpstream) http.Handler {
	t.Helper()
	srv := httptest.NewServer(up)
	t.Cleanup(srv.Close)
	return proxy.NewLive(options(srv.URL, &fakeLog{}))
}

func TestAnonymousRequestsDoNotShareSessions(t *testing.T) {
	const email = "jan@example.fi"
	for _, anthropic := range []bool{false, true} {
		for _, stream := range []bool{false, true} {
			name := map[bool]string{false: "openai", true: "anthropic"}[anthropic] + map[bool]string{false: "", true: " stream"}[stream]
			t.Run(name, func(t *testing.T) {
				h := anonHandler(t, &anonUpstream{reply: "Repeat <EMAIL_1>", stream: stream})
				// The first request creates <EMAIL_1>; its own reply is restored.
				if got := anonSend(t, h, anthropic, stream, "Mail "+email, nil); !strings.Contains(got, "Repeat "+email) {
					t.Fatalf("own reply not restored: %s", got)
				}
				// The second request has no <EMAIL_1> of its own: the placeholder must stay.
				got := anonSend(t, h, anthropic, stream, "hello", nil)
				if strings.Contains(got, email) || !strings.Contains(got, "EMAIL_1") {
					t.Errorf("second reply restored a value from the first request: %s", got)
				}
			})
		}
	}
}

func TestSessionHeaderKeepsPlaceholdersAcrossRequests(t *testing.T) {
	const email = "jan@example.fi"
	for _, anthropic := range []bool{false, true} {
		for _, stream := range []bool{false, true} {
			h := anonHandler(t, &anonUpstream{reply: "Repeat <EMAIL_1>", stream: stream})
			hdr := map[string]string{"X-HysHys-Session": "s1"}
			anonSend(t, h, anthropic, stream, "Mail "+email, hdr)
			if got := anonSend(t, h, anthropic, stream, "hello", hdr); !strings.Contains(got, "Repeat "+email) {
				t.Errorf("anthropic=%v stream=%v: header session did not restore: %s", anthropic, stream, got)
			}
			// Another client with the same session id stays separate.
			other := map[string]string{"X-HysHys-Session": "s1", "X-HysHys-Client": "other"}
			if got := anonSend(t, h, anthropic, stream, "hello", other); strings.Contains(got, email) {
				t.Errorf("anthropic=%v stream=%v: another client got the value restored", anthropic, stream)
			}
		}
	}
}

func TestAnonymousMultiTurnKeepsPlaceholders(t *testing.T) {
	const (
		system = "You help jan@example.fi"
		first  = "Mail bob@example.fi"
	)
	up := &anonUpstream{reply: "Sent to <EMAIL_3>"}
	h := anonHandler(t, up)
	post := func(msgs ...map[string]string) string {
		b, _ := json.Marshal(map[string]any{"model": "m", "messages": msgs})
		return do(t, h, http.MethodPost, "/v1/chat/completions", string(b), nil).Body.String()
	}
	sys := map[string]string{"role": "system", "content": system}
	u1 := map[string]string{"role": "user", "content": first}
	post(sys, u1)
	reply := post(sys, u1, map[string]string{"role": "assistant", "content": "Done for bob@example.fi"},
		map[string]string{"role": "user", "content": "And carol@example.fi"})
	if !strings.Contains(reply, "Sent to carol@example.fi") {
		t.Errorf("reply not restored: %s", reply)
	}
	type msgs struct {
		Messages []struct {
			Content string `json:"content"`
		} `json:"messages"`
	}
	var a, b msgs
	_ = json.Unmarshal([]byte(up.body(0)), &a)
	_ = json.Unmarshal([]byte(up.body(1)), &b)
	if len(a.Messages) < 2 || len(b.Messages) < 4 {
		t.Fatalf("unexpected message counts %d, %d", len(a.Messages), len(b.Messages))
	}
	for i := 0; i < 2; i++ {
		if a.Messages[i].Content != b.Messages[i].Content {
			t.Errorf("message %d differs between turns (prompt cache prefix broken)", i)
		}
	}
	if strings.Contains(up.body(1), "example.fi") {
		t.Errorf("an address reached the upstream")
	}
}
