package proxy_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/rules"
	"hyshys/internal/ruleset"
	"hyshys/internal/store"
)

func hostOf(raw string) string {
	u, _ := url.Parse(raw)
	return u.Host
}

type routingLog struct {
	mu     sync.Mutex
	events []store.Event
	debugs []store.DebugEvent
}

func (l *routingLog) LogEvent(e store.Event) error {
	l.mu.Lock()
	l.events = append(l.events, e)
	l.mu.Unlock()
	return nil
}

func (l *routingLog) LogDebug(d store.DebugEvent) error {
	l.mu.Lock()
	l.debugs = append(l.debugs, d)
	l.mu.Unlock()
	return nil
}

func (l *routingLog) listEvents() []store.Event {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]store.Event, len(l.events))
	copy(out, l.events)
	return out
}

func (l *routingLog) listDebugs() []store.DebugEvent {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]store.DebugEvent, len(l.debugs))
	copy(out, l.debugs)
	return out
}

func TestModelRoutingMultiUpstreamAndFailClosed(t *testing.T) {
	var mu sync.Mutex
	hit := func(name string) func() {
		return func() {
			mu.Lock()
			defer mu.Unlock()
			t.Logf("hit %s", name)
		}
	}
	fallbackHits := 0
	fallbackSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		fallbackHits++
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"fallback ok"}}]}`)
	}))
	defer fallbackSrv.Close()

	var openaiGotAuth string
	openaiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hit("openai")()
		mu.Lock()
		openaiGotAuth = r.Header.Get("Authorization")
		mu.Unlock()
		body, _ := io.ReadAll(r.Body)
		if strings.Contains(string(body), "anna@example.com") {
			t.Errorf("openai received raw email: %s", body)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"hi <EMAIL_1>"}}]}`)
	}))
	defer openaiSrv.Close()

	var anthGotKey string
	anthSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hit("anthropic")()
		mu.Lock()
		anthGotKey = r.Header.Get("X-Api-Key")
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"text","text":"hello <EMAIL_1>"}]}`)
	}))
	defer anthSrv.Close()

	ollamaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hit("ollama")()
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), "<EMAIL_1>") {
			t.Errorf("ollama did not receive placeholder: %s", body)
		}
		if strings.Contains(string(body), "555-0199") || strings.Contains(string(body), "+358 40 123 4567") {
			t.Errorf("ollama received phone despite email-only route rule set: %s", body)
		}
		w.Header().Set("Content-Type", "application/x-ndjson")
		_, _ = io.WriteString(w, "{\"message\":{\"role\":\"assistant\",\"content\":\"ol <EMAIL_1>\"},\"done\":true}\n")
	}))
	defer ollamaSrv.Close()

	emailOnly := rules.Builtin()[:1] // email only
	allRules := rules.Builtin()
	log := &routingLog{}

	resolve := func(model, _ string) ruleset.ResolvedUpstream {
		switch {
		case strings.HasPrefix(model, "gpt-"):
			return ruleset.ResolvedUpstream{
				Routed: true, UpstreamID: "openai", BaseURL: openaiSrv.URL, Host: hostOf(openaiSrv.URL),
				APIKey: "fictional-openai-key", Rules: allRules, RuleSetName: "default",
			}
		case strings.HasPrefix(model, "claude-"):
			return ruleset.ResolvedUpstream{
				Routed: true, UpstreamID: "anthropic", BaseURL: anthSrv.URL, Host: hostOf(anthSrv.URL),
				APIKey: "fictional-anth-key", Rules: allRules, RuleSetName: "default",
			}
		case model == "llama3.2":
			return ruleset.ResolvedUpstream{
				Routed: true, UpstreamID: "ollama", BaseURL: ollamaSrv.URL, Host: hostOf(ollamaSrv.URL),
				Rules: emailOnly, RuleSetName: "email-only", HasRuleSet: true,
			}
		case model == "disabled-model":
			return ruleset.ResolvedUpstream{
				Routed: true, UpstreamID: "off", Host: "off.example.com", Disabled: true,
			}
		case model == "bad-key-model":
			return ruleset.ResolvedUpstream{
				Routed: true, UpstreamID: "badkey", Host: "badkey.example.com", KeyErr: true,
			}
		default:
			return ruleset.ResolvedUpstream{}
		}
	}

	opts := proxy.Options{
		Upstream:     fallbackSrv.URL,
		Rules:        allRules,
		Log:          log,
		ResolveModel: resolve,
	}
	liveSrv := httptest.NewServer(proxy.NewLive(opts))
	defer liveSrv.Close()
	debugSrv := httptest.NewServer(proxy.NewDebug(opts))
	defer debugSrv.Close()

	post := func(base, path, payload string) (int, string) {
		t.Helper()
		resp, err := http.Post(base+path, "application/json", strings.NewReader(payload))
		if err != nil {
			t.Fatalf("POST %s: %v", path, err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(b)
	}

	// 1. OpenAI routed with upstream Bearer key and restored placeholder.
	code, body := post(liveSrv.URL, "/v1/chat/completions", `{"model":"gpt-4o","messages":[{"role":"user","content":"mail anna@example.com"}]}`)
	if code != 200 || !strings.Contains(body, "hi anna@example.com") {
		t.Fatalf("openai: status=%d body=%s", code, body)
	}
	if openaiGotAuth != "Bearer fictional-openai-key" {
		t.Fatalf("openai auth = %q", openaiGotAuth)
	}

	// 2. Anthropic routed with X-Api-Key and restored placeholder.
	code, body = post(liveSrv.URL, "/v1/messages", `{"model":"claude-sonnet-4","messages":[{"role":"user","content":"mail anna@example.com"}]}`)
	if code != 200 || !strings.Contains(body, "hello anna@example.com") {
		t.Fatalf("anthropic: status=%d body=%s", code, body)
	}
	if anthGotKey != "fictional-anth-key" {
		t.Fatalf("anthropic X-Api-Key = %q", anthGotKey)
	}

	// 3. Ollama NDJSON stream routed with email-only rule set override.
	code, body = post(liveSrv.URL, "/api/chat", `{"model":"llama3.2","messages":[{"role":"user","content":"mail anna@example.com"}]}`)
	if code != 200 || !strings.Contains(body, "ol anna@example.com") {
		t.Fatalf("ollama: status=%d body=%s", code, body)
	}

	// 4. Debug listener also respects route rule_set_id override.
	code, _ = post(debugSrv.URL, "/v1/chat/completions", `{"model":"llama3.2","messages":[{"role":"user","content":"mail anna@example.com tel +358 40 123 4567"}]}`)
	if code != 200 {
		t.Fatalf("debug: status=%d", code)
	}
	debugs := log.listDebugs()
	if len(debugs) != 1 || !strings.Contains(debugs[0].Cleaned, "<EMAIL_1>") || !strings.Contains(debugs[0].Cleaned, "+358 40 123 4567") {
		t.Fatalf("debug did not apply email-only route rule set: %+v", debugs)
	}

	// 5. Disabled upstream fails closed with 503, never hits fallback.
	code, body = post(liveSrv.URL, "/v1/chat/completions", `{"model":"disabled-model","messages":[{"role":"user","content":"hi"}]}`)
	if code != 503 || !strings.Contains(body, "disabled") {
		t.Fatalf("disabled: status=%d body=%s", code, body)
	}

	// 6. Undecryptable key fails closed with 503, never hits fallback.
	code, body = post(liveSrv.URL, "/v1/chat/completions", `{"model":"bad-key-model","messages":[{"role":"user","content":"hi"}]}`)
	if code != 503 || !strings.Contains(body, "unavailable") {
		t.Fatalf("bad key: status=%d body=%s", code, body)
	}

	if fallbackHits != 0 {
		t.Fatalf("expected 0 fallback hits, got %d", fallbackHits)
	}

	// 7. Unmatched model falls back to HYSHYS_UPSTREAM.
	code, body = post(liveSrv.URL, "/v1/chat/completions", `{"model":"other-model","messages":[{"role":"user","content":"hi"}]}`)
	if code != 200 || !strings.Contains(body, "fallback ok") || fallbackHits != 1 {
		t.Fatalf("fallback: status=%d body=%s hits=%d", code, body, fallbackHits)
	}

	events := log.listEvents()
	if len(events) != 6 {
		t.Fatalf("expected 6 events, got %d", len(events))
	}
	if events[2].Upstream != hostOf(ollamaSrv.URL) || events[2].RuleSet != "email-only" {
		t.Fatalf("ollama event mismatch: %+v", events[2])
	}
	if events[3].Status != 503 || events[3].Error != "rejected" || events[3].Upstream != "off.example.com" {
		t.Fatalf("disabled event mismatch: %+v", events[3])
	}
	if events[4].Status != 503 || events[4].Error != "rejected" || events[4].Upstream != "badkey.example.com" {
		t.Fatalf("badkey event mismatch: %+v", events[4])
	}
}

func TestModelRoutingBoundedQueueNoCloudOverflow(t *testing.T) {
	started := make(chan struct{}, 2)
	releaseFirst := make(chan struct{})
	var fallbackHits int
	var mu sync.Mutex

	fallbackSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		fallbackHits++
		mu.Unlock()
		w.WriteHeader(200)
	}))
	defer fallbackSrv.Close()

	callCount := 0
	localSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		callCount++
		n := callCount
		mu.Unlock()
		if n == 1 {
			started <- struct{}{}
			<-releaseFirst
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"message":{"role":"assistant","content":"local ok"},"done":true}`)
	}))
	defer localSrv.Close()

	log := &routingLog{}
	resolve := func(model, _ string) ruleset.ResolvedUpstream {
		if model == "local-slow" {
			return ruleset.ResolvedUpstream{
				Routed: true, UpstreamID: "local", BaseURL: localSrv.URL, Host: hostOf(localSrv.URL),
				MaxConcurrent: 1, MaxQueue: 1, QueueTimeout: 2 * time.Second, Rules: rules.Builtin(), RuleSetName: "default",
			}
		}
		if model == "local-short-timeout" {
			return ruleset.ResolvedUpstream{
				Routed: true, UpstreamID: "local", BaseURL: localSrv.URL, Host: hostOf(localSrv.URL),
				MaxConcurrent: 1, MaxQueue: 1, QueueTimeout: 80 * time.Millisecond, Rules: rules.Builtin(), RuleSetName: "default",
			}
		}
		return ruleset.ResolvedUpstream{}
	}

	liveSrv := httptest.NewServer(proxy.NewLive(proxy.Options{
		Upstream: fallbackSrv.URL, Rules: rules.Builtin(), Log: log, ResolveModel: resolve,
	}))
	defer liveSrv.Close()

	send := func(model string) (int, string) {
		b, _ := json.Marshal(map[string]any{
			"model":    model,
			"stream":   false,
			"messages": []map[string]string{{"role": "user", "content": "hello"}},
		})
		resp, err := http.Post(liveSrv.URL+"/api/chat", "application/json", bytes.NewReader(b))
		if err != nil {
			t.Fatalf("post %s: %v", model, err)
		}
		defer resp.Body.Close()
		out, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(out)
	}

	res1 := make(chan int, 1)
	go func() { code, _ := send("local-slow"); res1 <- code }()
	<-started

	// Second request takes the single queue slot and waits.
	res2 := make(chan int, 1)
	go func() { code, _ := send("local-slow"); res2 <- code }()
	time.Sleep(50 * time.Millisecond)

	// Third request must fail immediately with 503 queue full (never hits fallback).
	code3, body3 := send("local-slow")
	if code3 != 503 || !strings.Contains(body3, "queue is full") {
		t.Fatalf("req3: got status=%d body=%s", code3, body3)
	}

	close(releaseFirst)
	if c1 := <-res1; c1 != 200 {
		t.Fatalf("req1 status=%d", c1)
	}
	if c2 := <-res2; c2 != 200 {
		t.Fatalf("req2 status=%d", c2)
	}

	// Queue timeout test: hold slot 1 again, let slot 2 time out after 80ms.
	releaseTimeout := make(chan struct{})
	mu.Lock()
	callCount = 0
	releaseFirst = releaseTimeout
	mu.Unlock()
	resHold := make(chan int, 1)
	go func() { code, _ := send("local-short-timeout"); resHold <- code }()
	<-started
	codeTimeout, bodyTimeout := send("local-short-timeout")
	close(releaseTimeout)
	<-resHold
	if codeTimeout != 503 || !strings.Contains(bodyTimeout, "timed out") {
		t.Fatalf("timeout req: got status=%d body=%s", codeTimeout, bodyTimeout)
	}
	if fallbackHits != 0 {
		t.Fatalf("expected 0 fallback hits (no cloud overflow), got %d", fallbackHits)
	}
}
