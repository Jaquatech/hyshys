package proxy

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/store"
)

func TestOllamaExtractAndScrub(t *testing.T) {
	var gotBody map[string]json.RawMessage
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != ollamaChatPath {
			t.Errorf("upstream path = %q, want %q", r.URL.Path, ollamaChatPath)
		}
		data, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(data, &gotBody)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"model":"llama3.2","message":{"role":"assistant","content":"Sent to <EMAIL_1>","thinking":"Remember <EMAIL_1>","tool_calls":[{"function":{"name":"send_mail","arguments":{"to":"<EMAIL_1>","note":"contact <EMAIL_1>"}}}]},"done":true}`)
	}))
	defer up.Close()

	log := &memLog{}
	h := NewLive(Options{Upstream: up.URL, Rules: rules.Builtin(), Hint: true, Log: log})

	reqBody := `{
		"model": "llama3.2",
		"stream": false,
		"messages": [
			{
				"role": "user",
				"content": "Mail anna@example.com",
				"images": ["base64imagedata"]
			},
			{
				"role": "assistant",
				"content": "",
				"thinking": "User email anna@example.com",
				"tool_calls": [
					{
						"function": {
							"name": "lookup",
							"arguments": {"email": "anna@example.com", "count": 2}
						}
					}
				]
			}
		]
	}`
	req := httptest.NewRequest(http.MethodPost, ollamaChatPath, strings.NewReader(reqBody))
	req.Header.Set("X-HysHys-Session", "ol-1")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	// Verify upstream received scrubbed messages + hint, with thinking & images untouched.
	var msgs []map[string]any
	if err := json.Unmarshal(gotBody["messages"], &msgs); err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 3 || msgs[0]["role"] != "system" {
		t.Fatalf("expected system hint prepended, got %+v", msgs)
	}
	if !strings.Contains(msgs[0]["content"].(string), PlaceholderHint) {
		t.Errorf("hint missing from system message: %v", msgs[0]["content"])
	}
	if msgs[1]["content"] != "Mail <EMAIL_1>" {
		t.Errorf("user content = %v, want Mail <EMAIL_1>", msgs[1]["content"])
	}
	imgs := msgs[1]["images"].([]any)
	if len(imgs) != 1 || imgs[0] != "base64imagedata" {
		t.Errorf("images altered: %v", imgs)
	}
	if msgs[2]["thinking"] != "User email anna@example.com" {
		t.Errorf("request thinking altered: %v", msgs[2]["thinking"])
	}
	tcs := msgs[2]["tool_calls"].([]any)
	fn := tcs[0].(map[string]any)["function"].(map[string]any)
	args := fn["arguments"].(map[string]any)
	if args["email"] != "<EMAIL_1>" || args["count"] != float64(2) {
		t.Errorf("request tool_calls arguments = %+v", args)
	}

	// Verify reply restored content and tool_calls object arguments, leaving thinking untouched.
	var reply map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil {
		t.Fatal(err)
	}
	msg := reply["message"].(map[string]any)
	if msg["content"] != "Sent to anna@example.com" {
		t.Errorf("reply content = %v", msg["content"])
	}
	if msg["thinking"] != "Remember <EMAIL_1>" {
		t.Errorf("reply thinking should stay un-restored, got %v", msg["thinking"])
	}
	replyArgs := msg["tool_calls"].([]any)[0].(map[string]any)["function"].(map[string]any)["arguments"].(map[string]any)
	if replyArgs["to"] != "anna@example.com" || replyArgs["note"] != "contact anna@example.com" {
		t.Errorf("reply tool_calls arguments = %+v", replyArgs)
	}
	if len(log.events) != 1 || log.events[0].Status != http.StatusOK || log.events[0].Hits < 2 {
		t.Errorf("unexpected events: %+v", log.events)
	}
}

func TestOllamaInvalidContentRejected(t *testing.T) {
	upCalled := false
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upCalled = true
	}))
	defer up.Close()

	h := NewLive(Options{Upstream: up.URL, Rules: rules.Builtin()})
	req := httptest.NewRequest(http.MethodPost, ollamaChatPath, strings.NewReader(`{"model":"llama3.2","messages":[{"role":"user","content":["not","a","string"]}]}`))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if upCalled {
		t.Fatal("upstream must not be called on invalid content")
	}
	var errResp map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &errResp); err != nil || errResp["error"] != "invalid request" {
		t.Errorf("body = %s, want {\"error\":\"invalid request\"}", rec.Body.String())
	}
}

func TestOllamaStreamDefaultAndSplitPlaceholder(t *testing.T) {
	// Stream omitted -> defaults to true (NDJSON).
	chunks := []string{
		`{"model":"llama3.2","message":{"role":"assistant","content":"Hi <EMA"},"done":false}`,
		`{"model":"llama3.2","message":{"role":"assistant","content":"IL_1>!","thinking":"Check <EMAIL_1>"},"done":false}`,
		`{"model":"llama3.2","message":{"role":"assistant","content":" 3 < 5","tool_calls":[{"function":{"name":"f","arguments":{"addr":"<EMAIL_1>"}}}]},"done":false}`,
		`{"model":"llama3.2","message":{"role":"assistant","content":""},"done":true}`,
	}
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/x-ndjson")
		for _, c := range chunks {
			_, _ = io.WriteString(w, c+"\n")
		}
	}))
	defer up.Close()

	h := NewLive(Options{Upstream: up.URL, Rules: rules.Builtin()})
	req := httptest.NewRequest(http.MethodPost, ollamaChatPath, strings.NewReader(`{"model":"llama3.2","messages":[{"role":"user","content":"Hi anna@example.com"}]}`))
	req.Header.Set("X-HysHys-Session", "ol-stream-1")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/x-ndjson" {
		t.Errorf("Content-Type = %q, want application/x-ndjson", ct)
	}
	var content strings.Builder
	var thinking strings.Builder
	var toolAddr string
	for _, line := range strings.Split(strings.TrimSpace(rec.Body.String()), "\n") {
		var obj map[string]any
		if err := json.Unmarshal([]byte(line), &obj); err != nil {
			t.Fatalf("invalid NDJSON line %q: %v", line, err)
		}
		if msg, ok := obj["message"].(map[string]any); ok {
			if c, ok := msg["content"].(string); ok {
				content.WriteString(c)
			}
			if th, ok := msg["thinking"].(string); ok {
				thinking.WriteString(th)
			}
			if tcs, ok := msg["tool_calls"].([]any); ok && len(tcs) > 0 {
				toolAddr = tcs[0].(map[string]any)["function"].(map[string]any)["arguments"].(map[string]any)["addr"].(string)
			}
		}
	}
	if got := content.String(); got != "Hi anna@example.com! 3 < 5" {
		t.Errorf("streamed content = %q, want %q", got, "Hi anna@example.com! 3 < 5")
	}
	if thinking.String() != "Check <EMAIL_1>" {
		t.Errorf("streamed thinking altered: %q", thinking.String())
	}
	if toolAddr != "anna@example.com" {
		t.Errorf("streamed tool_calls addr = %q, want anna@example.com", toolAddr)
	}
}

func TestOllamaStreamErrorEvent(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/x-ndjson")
		_, _ = io.WriteString(w, `{"model":"llama3.2","message":{"role":"assistant","content":"ok "},"done":false}`+"\n")
		_, _ = io.WriteString(w, `{"error":"model crashed"}`+"\n")
	}))
	defer up.Close()

	log := &memLog{}
	h := NewLive(Options{Upstream: up.URL, Rules: rules.Builtin(), Log: log})
	req := httptest.NewRequest(http.MethodPost, ollamaChatPath, strings.NewReader(`{"model":"llama3.2","stream":true,"messages":[{"role":"user","content":"hi"}]}`))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if !strings.Contains(rec.Body.String(), `"error":"model crashed"`) {
		t.Errorf("body missing error line: %s", rec.Body.String())
	}
	if len(log.events) != 1 || log.events[0].Error != "upstream_5xx" || log.events[0].ErrorDetail != "model crashed" {
		t.Errorf("unexpected event: %+v", log.events)
	}
}

func TestOllamaTagsAndRequireKey(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != ollamaTagsPath {
			t.Errorf("path = %q, want %q", r.URL.Path, ollamaTagsPath)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"models":[{"name":"llama3.2"}]}`)
	}))
	defer up.Close()

	h := NewLive(Options{
		Upstream:   up.URL,
		Rules:      rules.Builtin(),
		ClientKeys: map[string]string{"good-key": "cli"},
		RequireKey: func() bool { return true },
	})

	unauth := httptest.NewRequest(http.MethodGet, ollamaTagsPath, nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, unauth)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauth status = %d, want 401", rec.Code)
	}
	var errResp map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &errResp); err != nil || errResp["error"] != "a valid API key is required" {
		t.Errorf("unauth body = %s", rec.Body.String())
	}

	auth := httptest.NewRequest(http.MethodGet, ollamaTagsPath, nil)
	auth.Header.Set("Authorization", "Bearer good-key")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, auth)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "llama3.2") {
		t.Fatalf("auth status = %d, body = %s", rec.Code, rec.Body.String())
	}
}

func TestOllamaDebugNeverForwards(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatal("debug listener must never contact upstream")
	}))
	defer up.Close()

	log := &memLog{}
	h := NewDebug(Options{Upstream: up.URL, Rules: rules.Builtin(), Log: log})
	req := httptest.NewRequest(http.MethodPost, ollamaChatPath, strings.NewReader(`{"model":"llama3.2","messages":[{"role":"user","content":"Mail anna@example.com"}]}`))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK || rec.Body.String() != `{"status":"ok"}` {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if len(log.debug) != 1 || !strings.Contains(log.debug[0].Cleaned, "<EMAIL_1>") {
		t.Errorf("unexpected debug events: %+v", log.debug)
	}
}

// Compile-time check that memLog implements EventLogger.
var _ EventLogger = (*memLog)(nil)

type memLog struct {
	events []store.Event
	debug  []store.DebugEvent
}

func (m *memLog) LogEvent(e store.Event) error {
	m.events = append(m.events, e)
	return nil
}

func (m *memLog) LogDebug(d store.DebugEvent) error {
	m.debug = append(m.debug, d)
	return nil
}
