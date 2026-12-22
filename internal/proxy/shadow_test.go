package proxy

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/session"
	"hyshys/internal/store"
)

type recordingLogger struct {
	mu     sync.Mutex
	events []store.Event
	debug  []store.DebugEvent
}

func (l *recordingLogger) LogEvent(e store.Event) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.events = append(l.events, e)
	return nil
}

func (l *recordingLogger) LogDebug(d store.DebugEvent) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.debug = append(l.debug, d)
	return nil
}

func TestShadowModeForwardsByteForByteAndLogsCountsOnly(t *testing.T) {
	var gotBody []byte
	var mu sync.Mutex
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		gotBody = b
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"Echo <EMAIL_1> and anna@example.com"}}]}`)
	}))
	defer upstream.Close()

	// Include a rule with a Context gate that rejects candidates lacking keywords.
	ctxRule := rules.Rule{
		Name:  "test.ctx",
		Label: "ID",
		Finder: func(text string) [][]int {
			const needle = "ZX-99999"
			idx := strings.Index(text, needle)
			if idx < 0 {
				return nil
			}
			return [][]int{{idx, idx + len(needle)}}
		},
		Context: func(text string, start, end int) (bool, rules.Why) {
			return false, rules.Why{}
		},
	}
	rs := append(rules.Builtin(), ctxRule)

	logger := &recordingLogger{}
	sessions := session.NewStore(0, nil)
	live := NewLive(Options{
		Upstream:  upstream.URL,
		Rules:     rs,
		Hint:      true,
		Sessions:  sessions,
		Log:       logger,
		ShadowFor: func(client string) bool { return client == "pilot" },
	})

	// Deliberately irregular whitespace and key order to verify byte-for-byte forwarding.
	raw := []byte("{  \"messages\" : [ { \"role\" : \"user\", \"content\" : \"Mail anna@example.com ref ZX-99999\" } ],  \"model\" : \"gpt-4o\" }")

	req := httptest.NewRequest(http.MethodPost, chatPath, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-HysHys-Client", "pilot")
	req.Header.Set("X-HysHys-Session", "shared-sess")
	rec := httptest.NewRecorder()
	live.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if rec.Header().Get(modeHeader) != "shadow" {
		t.Fatalf("X-HysHys-Mode = %q, want shadow", rec.Header().Get(modeHeader))
	}
	if !bytes.Equal(gotBody, raw) {
		t.Fatalf("upstream body mismatch:\n got: %q\nwant: %q", gotBody, raw)
	}
	if !strings.Contains(rec.Body.String(), "<EMAIL_1>") {
		t.Fatalf("shadow reply should not restore placeholders, got %s", rec.Body.String())
	}
	if len(logger.debug) != 0 {
		t.Fatalf("shadow mode must not write debug_events, got %d", len(logger.debug))
	}
	if len(logger.events) != 1 {
		t.Fatalf("events = %d, want 1", len(logger.events))
	}
	ev := logger.events[0]
	if !ev.Shadow {
		t.Fatalf("event.Shadow = false, want true")
	}
	if ev.Hits != 1 {
		t.Fatalf("event.Hits = %d, want 1", ev.Hits)
	}
	if ev.ContextRejected["test.ctx"] != 1 {
		t.Fatalf("event.ContextRejected = %+v, want test.ctx=1", ev.ContextRejected)
	}

	// Same request in enforce mode is cleaned with hint and restored.
	req2 := httptest.NewRequest(http.MethodPost, chatPath, bytes.NewReader(raw))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("X-HysHys-Client", "prod")
	req2.Header.Set("X-HysHys-Session", "shared-sess")
	rec2 := httptest.NewRecorder()
	live.ServeHTTP(rec2, req2)

	if rec2.Code != http.StatusOK {
		t.Fatalf("enforce status = %d, want 200", rec2.Code)
	}
	if rec2.Header().Get(modeHeader) != "" {
		t.Fatalf("enforce X-HysHys-Mode = %q, want empty", rec2.Header().Get(modeHeader))
	}
	if bytes.Contains(gotBody, []byte("anna@example.com")) {
		t.Fatalf("enforce upstream body leaked email: %s", gotBody)
	}
	if !bytes.Contains(gotBody, []byte("<EMAIL_1>")) {
		t.Fatalf("enforce upstream body missing placeholder: %s", gotBody)
	}
	if !strings.Contains(rec2.Body.String(), "Echo anna@example.com") {
		t.Fatalf("enforce reply was not restored: %s", rec2.Body.String())
	}
	if logger.events[1].Shadow {
		t.Fatalf("enforce event.Shadow = true, want false")
	}
}

func TestShadowAllEmergencyOverride(t *testing.T) {
	var gotBody []byte
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`)
	}))
	defer upstream.Close()

	logger := &recordingLogger{}
	live := NewLive(Options{
		Upstream:  upstream.URL,
		Rules:     rules.Builtin(),
		Log:       logger,
		ShadowAll: true,
		ShadowFor: func(string) bool { return false },
	})

	raw := []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"email anna@example.com"}]}`)
	req := httptest.NewRequest(http.MethodPost, chatPath, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	live.ServeHTTP(rec, req)

	if rec.Header().Get(modeHeader) != "shadow" {
		t.Fatalf("X-HysHys-Mode = %q, want shadow", rec.Header().Get(modeHeader))
	}
	if !bytes.Equal(gotBody, raw) {
		t.Fatalf("ShadowAll modified body:\n got: %s\nwant: %s", gotBody, raw)
	}
	if len(logger.events) != 1 || !logger.events[0].Shadow || logger.events[0].Hits != 1 {
		t.Fatalf("unexpected events: %+v", logger.events)
	}
}

func TestShadowAndEnforceConcurrentMixedClientsNoCrosstalk(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		if bytes.Contains(b, []byte("shadow@example.com")) {
			_, _ = io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"SAW_RAW:<EMAIL_1>"}}]}`)
			return
		}
		_, _ = io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"RESTORED:<EMAIL_1>"}}]}`)
	}))
	defer upstream.Close()

	logger := &recordingLogger{}
	live := NewLive(Options{
		Upstream:  upstream.URL,
		Rules:     rules.Builtin(),
		Log:       logger,
		ShadowFor: func(client string) bool { return client == "shadow-client" },
	})

	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			raw := []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"shadow@example.com"}]}`)
			req := httptest.NewRequest(http.MethodPost, chatPath, bytes.NewReader(raw))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-HysHys-Client", "shadow-client")
			req.Header.Set("X-HysHys-Session", "same-id")
			rec := httptest.NewRecorder()
			live.ServeHTTP(rec, req)
			if rec.Header().Get(modeHeader) != "shadow" {
				t.Errorf("shadow client missing header")
			}
			if !strings.Contains(rec.Body.String(), "SAW_RAW:<EMAIL_1>") {
				t.Errorf("shadow client got unexpected body: %s", rec.Body.String())
			}
		}()
		go func() {
			defer wg.Done()
			raw := []byte(`{"model":"gpt-4o","messages":[{"role":"user","content":"enforce@example.com"}]}`)
			req := httptest.NewRequest(http.MethodPost, chatPath, bytes.NewReader(raw))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-HysHys-Client", "enforce-client")
			req.Header.Set("X-HysHys-Session", "same-id")
			rec := httptest.NewRecorder()
			live.ServeHTTP(rec, req)
			if rec.Header().Get(modeHeader) != "" {
				t.Errorf("enforce client got shadow header")
			}
			if !strings.Contains(rec.Body.String(), "RESTORED:enforce@example.com") {
				t.Errorf("enforce client got unexpected body: %s", rec.Body.String())
			}
		}()
	}
	wg.Wait()
}

func TestShadowModeStreamingPassthrough(t *testing.T) {
	t.Run("OpenAI SSE", func(t *testing.T) {
		const sse = "data: {\"choices\":[{\"delta\":{\"content\":\"Keep <EMAIL_1>\"}}]}\n\ndata: [DONE]\n\n"
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, sse)
		}))
		defer upstream.Close()

		live := NewLive(Options{
			Upstream:  upstream.URL,
			Rules:     rules.Builtin(),
			ShadowAll: true,
		})
		raw := []byte(`{"model":"gpt-4o","stream":true,"messages":[{"role":"user","content":"anna@example.com"}]}`)
		req := httptest.NewRequest(http.MethodPost, chatPath, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		live.ServeHTTP(rec, req)

		if rec.Header().Get(modeHeader) != "shadow" {
			t.Fatalf("X-HysHys-Mode = %q, want shadow", rec.Header().Get(modeHeader))
		}
		if rec.Body.String() != sse {
			t.Fatalf("SSE stream altered:\n got: %q\nwant: %q", rec.Body.String(), sse)
		}
	})

	t.Run("Ollama NDJSON", func(t *testing.T) {
		const ndjson = "{\"message\":{\"role\":\"assistant\",\"content\":\"Keep <EMAIL_1>\"},\"done\":false}\n{\"done\":true}\n"
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/x-ndjson")
			_, _ = io.WriteString(w, ndjson)
		}))
		defer upstream.Close()

		live := NewLive(Options{
			Upstream:  upstream.URL,
			Rules:     rules.Builtin(),
			ShadowAll: true,
		})
		raw := []byte(`{"model":"llama3","stream":true,"messages":[{"role":"user","content":"anna@example.com"}]}`)
		req := httptest.NewRequest(http.MethodPost, ollamaChatPath, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		live.ServeHTTP(rec, req)

		if rec.Header().Get(modeHeader) != "shadow" {
			t.Fatalf("X-HysHys-Mode = %q, want shadow", rec.Header().Get(modeHeader))
		}
		if rec.Body.String() != ndjson {
			t.Fatalf("NDJSON stream altered:\n got: %q\nwant: %q", rec.Body.String(), ndjson)
		}
	})
}
