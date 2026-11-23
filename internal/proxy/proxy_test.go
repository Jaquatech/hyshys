package proxy_test

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/rules"
	"hyshys/internal/session"
	"hyshys/internal/store"
)

// fakeLog records events and debug payloads. debugErr makes LogDebug fail.
type fakeLog struct {
	mu       sync.Mutex
	events   []store.Event
	debug    []store.DebugEvent
	debugErr error
}

func (f *fakeLog) LogEvent(e store.Event) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.events = append(f.events, e)
	return nil
}

func (f *fakeLog) LogDebug(d store.DebugEvent) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.debugErr != nil {
		return f.debugErr
	}
	f.debug = append(f.debug, d)
	return nil
}

func (f *fakeLog) snapshot() ([]store.Event, []store.DebugEvent) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]store.Event(nil), f.events...), append([]store.DebugEvent(nil), f.debug...)
}

// recorded is one request seen by the fake upstream.
type recorded struct {
	method string
	path   string
	header http.Header
	body   string
}

// fakeUpstream records every request and answers with a fixed status and body.
type fakeUpstream struct {
	status int
	body   string
	mu     sync.Mutex
	got    []recorded
}

func (f *fakeUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	data, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.got = append(f.got, recorded{method: r.Method, path: r.URL.Path, header: r.Header.Clone(), body: string(data)})
	f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(f.status)
	_, _ = io.WriteString(w, f.body)
}

func (f *fakeUpstream) requests() []recorded {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]recorded(nil), f.got...)
}

func startUpstream(t *testing.T, status int, body string) (*fakeUpstream, string) {
	t.Helper()
	f := &fakeUpstream{status: status, body: body}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

// closedURL returns the URL of a server that is no longer running.
func closedURL(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()
	return url
}

func options(upstream string, log proxy.EventLogger) proxy.Options {
	return proxy.Options{
		Upstream: upstream,
		Rules:    rules.Builtin(),
		Sessions: session.NewStore(10*time.Minute, nil),
		Log:      log,
	}
}

func do(t *testing.T, h http.Handler, method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// userMessage builds a one-message chat request with the given content.
func userMessage(t *testing.T, content any) string {
	t.Helper()
	b, err := json.Marshal(map[string]any{
		"model":    "m",
		"messages": []any{map[string]any{"role": "user", "content": content}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// sentContent returns the content of the first message of a request body, as raw JSON.
func sentContent(t *testing.T, body string) json.RawMessage {
	t.Helper()
	var req struct {
		Messages []struct {
			Content json.RawMessage `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal([]byte(body), &req); err != nil || len(req.Messages) == 0 {
		t.Fatalf("upstream body has no messages: %v", err)
	}
	return req.Messages[0].Content
}

func sentText(t *testing.T, body string) string {
	t.Helper()
	var s string
	if err := json.Unmarshal(sentContent(t, body), &s); err != nil {
		t.Fatalf("content is not a string: %v", err)
	}
	return s
}

func TestAnonymize(t *testing.T) {
	tests := []struct {
		name    string
		text    string
		want    string
		matches int
	}{
		{"email and ip", "Mail jan@example.fi about 10.0.0.1", "Mail <EMAIL_1> about <IPV4_1>", 2},
		{"nothing to find", "nothing here", "nothing here", 0},
		{"same email twice", "jan@example.fi and jan@example.fi", "<EMAIL_1> and <EMAIL_1>", 2},
		{"multi-byte text before match", "Hei äiti, jan@example.fi", "Hei äiti, <EMAIL_1>", 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sess := session.NewStore(time.Minute, nil).Get("t")
			got, matches := proxy.Anonymize(tt.text, rules.Builtin(), sess)
			if got != tt.want {
				t.Errorf("text = %q, want %q", got, tt.want)
			}
			if matches == nil {
				t.Fatal("matches is nil, want empty non-nil slice")
			}
			if len(matches) != tt.matches {
				t.Errorf("len(matches) = %d, want %d", len(matches), tt.matches)
			}
		})
	}
}

func TestLiveChatAnonymizesForwardsAndRestores(t *testing.T) {
	up, url := startUpstream(t, 200, `{"id":"x","choices":[{"index":0,"message":{"role":"assistant","content":"Sent to <EMAIL_1> at <IPV4_1>"}}]}`)
	log := &fakeLog{}
	h := proxy.NewLive(options(url, log))

	rec := do(t, h, http.MethodPost, "/v1/chat/completions",
		`{"model":"m","messages":[{"role":"user","content":"Mail jan@example.fi about 10.0.0.1"}]}`,
		map[string]string{
			"Authorization":    "Bearer sk-test-123",
			"X-HysHys-Session": "s1",
			"X-HysHys-Client":  "agentdesk",
		})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	reqs := up.requests()
	if len(reqs) != 1 {
		t.Fatalf("upstream requests = %d, want 1", len(reqs))
	}
	if got := reqs[0].header.Get("Authorization"); got != "Bearer sk-test-123" {
		t.Errorf("upstream Authorization = %q", got)
	}
	if _, ok := reqs[0].header["X-Hyshys-Session"]; ok {
		t.Error("X-HysHys-Session was forwarded upstream")
	}
	if got := sentText(t, reqs[0].body); got != "Mail <EMAIL_1> about <IPV4_1>" {
		t.Errorf("upstream content = %q", got)
	}

	var reply struct {
		ID      string `json:"id"`
		Choices []struct {
			Index   int `json:"index"`
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil {
		t.Fatalf("reply is not JSON: %v", err)
	}
	if reply.ID != "x" || len(reply.Choices) != 1 || reply.Choices[0].Index != 0 {
		t.Errorf("reply id/index not preserved: %s", rec.Body.String())
	}
	if got := reply.Choices[0].Message.Content; got != "Sent to jan@example.fi at 10.0.0.1" {
		t.Errorf("restored content = %q", got)
	}

	events, _ := log.snapshot()
	want := store.Event{
		SessionID: "s1", Client: "agentdesk", Model: "m", Hits: 2, Status: 200,
		Upstream: strings.TrimPrefix(url, "http://"),
		RuleHits: []store.RuleHit{{Name: "email", Label: "EMAIL", Hits: 1}, {Name: "ipv4", Label: "IPV4", Hits: 1}},
	}
	if len(events) != 1 {
		t.Fatalf("events = %d, want 1", len(events))
	}
	got := events[0]
	got.DurationMS = 0
	if !reflect.DeepEqual(got, want) {
		t.Errorf("event = %+v, want %+v", got, want)
	}
}

func TestLiveSessionsKeepPlaceholders(t *testing.T) {
	up, url := startUpstream(t, 200, `{"choices":[]}`)
	h := proxy.NewLive(options(url, &fakeLog{}))

	send := func(sessionID, email string) string {
		t.Helper()
		rec := do(t, h, http.MethodPost, "/v1/chat/completions", userMessage(t, "mail "+email),
			map[string]string{"X-HysHys-Session": sessionID})
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		reqs := up.requests()
		return sentText(t, reqs[len(reqs)-1].body)
	}

	tests := []struct {
		session, email, want string
	}{
		{"s1", "jan@example.fi", "mail <EMAIL_1>"},
		{"s1", "jan@example.fi", "mail <EMAIL_1>"},
		{"s2", "anna@example.fi", "mail <EMAIL_1>"},
	}
	for _, tt := range tests {
		if got := send(tt.session, tt.email); got != tt.want {
			t.Errorf("session %s: upstream content = %q, want %q", tt.session, got, tt.want)
		}
	}
}

func TestLiveContentParts(t *testing.T) {
	up, url := startUpstream(t, 200, `{"choices":[]}`)
	h := proxy.NewLive(options(url, &fakeLog{}))

	body := `{"model":"m","messages":[{"role":"user","content":[{"type":"text","text":"mail jan@example.fi"},{"type":"image_url","image_url":{"url":"http://x/y.png"}}]}]}`
	if rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil); rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	var parts []map[string]any
	if err := json.Unmarshal(sentContent(t, up.requests()[0].body), &parts); err != nil || len(parts) != 2 {
		t.Fatalf("upstream content parts: %v", err)
	}
	if parts[0]["text"] != "mail <EMAIL_1>" {
		t.Errorf("text part = %v, want anonymized", parts[0]["text"])
	}
	wantImage := map[string]any{"type": "image_url", "image_url": map[string]any{"url": "http://x/y.png"}}
	if !reflect.DeepEqual(parts[1], wantImage) {
		t.Errorf("image part = %v, want unchanged %v", parts[1], wantImage)
	}
}

func TestLiveStreamingIsNotForwarded(t *testing.T) {
	up, url := startUpstream(t, 200, `{}`)
	log := &fakeLog{}
	h := proxy.NewLive(options(url, log))

	body := `{"model":"m","stream":true,"messages":[{"role":"user","content":"hi"}]}`
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	if rec.Code != http.StatusNotImplemented {
		t.Fatalf("status = %d, want 501", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "not_implemented") {
		t.Errorf("body = %s", rec.Body.String())
	}
	if n := len(up.requests()); n != 0 {
		t.Errorf("upstream requests = %d, want 0", n)
	}
}

func TestLiveUpstreamErrorIsPassedThrough(t *testing.T) {
	const upstreamBody = `{"error":"slow down"}`
	_, url := startUpstream(t, http.StatusTooManyRequests, upstreamBody)
	log := &fakeLog{}
	h := proxy.NewLive(options(url, log))

	rec := do(t, h, http.MethodPost, "/v1/chat/completions", userMessage(t, "hi"), nil)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", rec.Code)
	}
	if rec.Body.String() != upstreamBody {
		t.Errorf("body = %s, want %s", rec.Body.String(), upstreamBody)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q", got)
	}
	events, _ := log.snapshot()
	if len(events) != 1 || events[0].Status != http.StatusTooManyRequests {
		t.Errorf("events = %+v, want one with status 429", events)
	}
}

func TestLiveUpstreamDownGives502(t *testing.T) {
	log := &fakeLog{}
	h := proxy.NewLive(options(closedURL(t), log))

	rec := do(t, h, http.MethodPost, "/v1/chat/completions", userMessage(t, "hi"), nil)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "upstream unreachable") {
		t.Errorf("body = %s", rec.Body.String())
	}
	events, _ := log.snapshot()
	if len(events) != 1 || events[0].Status != http.StatusBadGateway {
		t.Errorf("events = %+v, want one with status 502", events)
	}
}

func TestLiveBadRequests(t *testing.T) {
	up, url := startUpstream(t, 200, `{}`)
	h := proxy.NewLive(options(url, &fakeLog{}))

	tests := []struct {
		name string
		body string
	}{
		{"not json", `not json SECRET-TEXT`},
		{"no messages", `{"model":"m","note":"SECRET-TEXT"}`},
		{"messages not an array", `{"messages":"SECRET-TEXT"}`},
		{"message not an object", `{"messages":["SECRET-TEXT"]}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := do(t, h, http.MethodPost, "/v1/chat/completions", tt.body, nil)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400", rec.Code)
			}
			if strings.Contains(rec.Body.String(), "SECRET-TEXT") {
				t.Errorf("error body echoes request content: %s", rec.Body.String())
			}
		})
	}
	if n := len(up.requests()); n != 0 {
		t.Errorf("upstream requests = %d, want 0", n)
	}
}

func TestLiveBodyTooLargeGives413(t *testing.T) {
	up, url := startUpstream(t, 200, `{}`)
	h := proxy.NewLive(options(url, &fakeLog{}))

	body := `{"messages":[{"role":"user","content":"` + strings.Repeat("a", 10<<20) + `"}]}`
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want 413", rec.Code)
	}
	if n := len(up.requests()); n != 0 {
		t.Errorf("upstream requests = %d, want 0", n)
	}
}

func TestLiveModelsForwardsUnchanged(t *testing.T) {
	const upstreamBody = `{"object":"list","data":[{"id":"m"}]}`
	up, url := startUpstream(t, 200, upstreamBody)
	log := &fakeLog{}
	h := proxy.NewLive(options(url, log))

	rec := do(t, h, http.MethodGet, "/v1/models", "", map[string]string{"Authorization": "Bearer sk-test-123"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if rec.Body.String() != upstreamBody {
		t.Errorf("body = %s, want %s", rec.Body.String(), upstreamBody)
	}
	reqs := up.requests()
	if len(reqs) != 1 || reqs[0].path != "/v1/models" {
		t.Fatalf("upstream requests = %+v", reqs)
	}
	if got := reqs[0].header.Get("Authorization"); got != "Bearer sk-test-123" {
		t.Errorf("upstream Authorization = %q", got)
	}
	if events, _ := log.snapshot(); len(events) != 0 {
		t.Errorf("events = %d, want 0", len(events))
	}
}

func TestDebugStoresPayloadWithoutUpstream(t *testing.T) {
	// The upstream runs and counts requests; debug must never reach it.
	var upstreamCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(srv.Close)

	log := &fakeLog{}
	h := proxy.NewDebug(options(srv.URL, log))

	body := `{"model":"m","messages":[{"role":"user","content":"Mail jan@example.fi now"}]}`
	headers := map[string]string{"Authorization": "Bearer sk-test-123", "X-HysHys-Client": "agentdesk"}

	rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, headers)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if rec.Body.String() != `{"status":"ok"}` {
		t.Errorf("body = %s", rec.Body.String())
	}
	if n := upstreamCalls.Load(); n != 0 {
		t.Errorf("upstream calls = %d, want 0", n)
	}

	events, debug := log.snapshot()
	if len(events) != 0 {
		t.Errorf("LogEvent calls = %d, want 0", len(events))
	}
	if len(debug) != 1 {
		t.Fatalf("debug events = %d, want 1", len(debug))
	}
	d := debug[0]
	if d.Client != "agentdesk" || d.Model != "m" {
		t.Errorf("client/model = %q/%q", d.Client, d.Model)
	}
	if !strings.Contains(d.Original, "jan@example.fi") {
		t.Errorf("Original lacks the email: %s", d.Original)
	}
	if !strings.Contains(d.Cleaned, "<EMAIL_1>") || strings.Contains(d.Cleaned, "jan@example.fi") {
		t.Errorf("Cleaned = %s", d.Cleaned)
	}

	type wantMatch struct {
		Message     int    `json:"message"`
		RuleName    string `json:"rule_name"`
		Label       string `json:"label"`
		Placeholder string `json:"placeholder"`
		Start       int    `json:"start"`
		End         int    `json:"end"`
		Value       string `json:"value"`
	}
	var matches []wantMatch
	if err := json.Unmarshal([]byte(d.Matches), &matches); err != nil {
		t.Fatalf("Matches is not JSON: %v", err)
	}
	want := []wantMatch{{Message: 0, RuleName: "email", Label: "EMAIL", Placeholder: "<EMAIL_1>", Start: 5, End: 19, Value: "jan@example.fi"}}
	if !reflect.DeepEqual(matches, want) {
		t.Errorf("Matches = %+v, want %+v", matches, want)
	}

	for name, field := range map[string]string{"Original": d.Original, "Cleaned": d.Cleaned, "Matches": d.Matches} {
		if strings.Contains(field, "sk-test-123") {
			t.Errorf("%s contains the API key", name)
		}
	}

	// Every debug request starts from a fresh session, so the placeholder is the same again.
	do(t, h, http.MethodPost, "/v1/chat/completions", body, headers)
	_, debug = log.snapshot()
	if len(debug) != 2 || !strings.Contains(debug[1].Cleaned, "<EMAIL_1>") {
		t.Errorf("second debug request did not give <EMAIL_1>")
	}
}

func TestDebugStoreErrorGives500(t *testing.T) {
	log := &fakeLog{debugErr: errors.New("disk full")}
	h := proxy.NewDebug(options(closedURL(t), log))

	rec := do(t, h, http.MethodPost, "/v1/chat/completions", userMessage(t, "hi"), nil)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "could not store debug event") {
		t.Errorf("body = %s", rec.Body.String())
	}
}
