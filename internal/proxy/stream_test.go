package proxy_test

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/store"
)

const (
	streamEmail = "jan@example.fi"
	// streamRequest is a streamed chat request whose message holds streamEmail.
	streamRequest = `{"model":"m","stream":true,"messages":[{"role":"user","content":"Mail jan@example.fi please"}]}`
	// lineWait is how long a test waits for the next line of a reply before it fails.
	lineWait = 5 * time.Second
)

// sseUpstream is a fake upstream that answers a request with a fixed sequence of body chunks. Each chunk is
// written and flushed in turn. before, when set, runs before chunk i and may block.
type sseUpstream struct {
	status      int
	contentType string
	chunks      []string
	before      func(i int, ctx context.Context)

	mu   sync.Mutex
	body string // the request body the upstream received
}

func (u *sseUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	data, _ := io.ReadAll(r.Body)
	u.mu.Lock()
	u.body = string(data)
	u.mu.Unlock()

	w.Header().Set("Content-Type", u.contentType)
	w.WriteHeader(u.status)
	f, _ := w.(http.Flusher)
	for i, c := range u.chunks {
		if u.before != nil {
			u.before(i, r.Context())
		}
		if r.Context().Err() != nil {
			return
		}
		_, _ = io.WriteString(w, c)
		if f != nil {
			f.Flush()
		}
	}
}

func (u *sseUpstream) received() string {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.body
}

// startSSE serves u and returns its URL.
func startSSE(t *testing.T, u *sseUpstream) string {
	t.Helper()
	srv := httptest.NewServer(u)
	t.Cleanup(srv.Close)
	return srv.URL
}

// startLive serves the live handler in front of upstream and returns its URL.
func startLive(t *testing.T, upstream string, log proxy.EventLogger) string {
	t.Helper()
	srv := httptest.NewServer(proxy.NewLive(options(upstream, log)))
	t.Cleanup(srv.Close)
	return srv.URL
}

// sseEvent is one data event with a content delta for choice index.
func sseEvent(index int, content string) string {
	b, _ := json.Marshal(content)
	return `data: {"id":"c1","object":"chat.completion.chunk","model":"m","choices":[{"index":` +
		strconv.Itoa(index) + `,"delta":{"content":` + string(b) + `}}]}` + "\n\n"
}

// sseChunk is the part of a data event the tests read back.
type sseChunk struct {
	ID      string `json:"id"`
	Model   string `json:"model"`
	Choices []struct {
		Index int `json:"index"`
		Delta struct {
			Content *string `json:"content"`
		} `json:"delta"`
	} `json:"choices"`
}

// sseLines reads the lines of a reply in a goroutine, so a test can wait for each line with a deadline.
type sseLines struct {
	t     *testing.T
	lines chan string
}

func newSSELines(t *testing.T, body io.Reader) *sseLines {
	ch := make(chan string)
	go func() {
		defer close(ch)
		sc := bufio.NewScanner(body)
		for sc.Scan() {
			ch <- sc.Text()
		}
	}()
	return &sseLines{t: t, lines: ch}
}

// next returns the next line; it fails the test when none comes within lineWait or the reply has ended.
func (s *sseLines) next() string {
	s.t.Helper()
	select {
	case line, ok := <-s.lines:
		if !ok {
			s.t.Fatal("reply ended, want another line")
		}
		return line
	case <-time.After(lineWait):
		s.t.Fatal("no line within the wait: the reply is not relayed as it arrives")
	}
	return ""
}

// rest returns the lines up to the end of the reply.
func (s *sseLines) rest() []string {
	s.t.Helper()
	var out []string
	for {
		select {
		case line, ok := <-s.lines:
			if !ok {
				return out
			}
			out = append(out, line)
		case <-time.After(lineWait):
			s.t.Fatal("reply did not end")
		}
	}
}

// contentOf returns the choice index and delta content of a data line.
func contentOf(t *testing.T, line string) (int, string) {
	t.Helper()
	var c sseChunk
	if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &c); err != nil || len(c.Choices) != 1 || c.Choices[0].Delta.Content == nil {
		t.Fatalf("line %q is not a content event", line)
	}
	return c.Choices[0].Index, *c.Choices[0].Delta.Content
}

// postChat sends body to the handler at url, with ctx, and returns the response (its body is closed on cleanup).
func postChat(t *testing.T, ctx context.Context, url, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url+"/v1/chat/completions", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST: %v", err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return resp
}

// waitEvents returns the logged events once there are n of them, or what is there after lineWait.
func waitEvents(log *fakeLog, n int) []store.Event {
	deadline := time.Now().Add(lineWait)
	for {
		events, _ := log.snapshot()
		if len(events) >= n || time.Now().After(deadline) {
			return events
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// TestLiveStreamRestoresEventByEvent: a placeholder split across two events is restored, and the first event
// reaches the client before the upstream sends the rest (the upstream waits on a gate before chunk 1).
func TestLiveStreamRestoresEventByEvent(t *testing.T) {
	gate := make(chan struct{})
	release := sync.OnceFunc(func() { close(gate) })
	defer release()
	up := &sseUpstream{status: 200, contentType: "text/event-stream",
		chunks: []string{sseEvent(0, "Hi <EMA"), sseEvent(0, "IL_1>!"), "data: [DONE]\n\n"},
		before: func(i int, _ context.Context) {
			if i == 1 {
				<-gate
			}
		}}
	log := &fakeLog{}
	live := startLive(t, startSSE(t, up), log)

	resp := postChat(t, context.Background(), live, streamRequest)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Errorf("Content-Type = %q, want text/event-stream", ct)
	}
	if cc := resp.Header.Get("Cache-Control"); cc != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", cc)
	}
	lines := newSSELines(t, resp.Body)

	first := lines.next() // arrives while the upstream still waits on the gate
	if _, content := contentOf(t, first); content != "Hi " {
		t.Errorf("first event content = %q, want %q", content, "Hi ")
	}
	if blank := lines.next(); blank != "" {
		t.Errorf("line after the event = %q, want blank", blank)
	}
	release()

	rest := lines.rest()
	if len(rest) != 4 || rest[1] != "" || rest[2] != "data: [DONE]" || rest[3] != "" {
		t.Fatalf("rest of the reply = %q, want an event, a blank line, [DONE], a blank line", rest)
	}
	if _, content := contentOf(t, rest[0]); content != streamEmail+"!" {
		t.Errorf("second event content = %q, want %q", content, streamEmail+"!")
	}

	events, _ := log.snapshot()
	if len(events) != 1 || events[0].Status != 200 || events[0].Error != "" || events[0].Hits != 1 {
		t.Errorf("events = %+v, want one 200 event with one hit and no error", events)
	}
}

// TestLiveStreamSendsCleanedRequest: the upstream gets the cleaned request with "stream": true.
func TestLiveStreamSendsCleanedRequest(t *testing.T) {
	up := &sseUpstream{status: 200, contentType: "text/event-stream", chunks: []string{"data: [DONE]\n\n"}}
	upURL := startSSE(t, up)
	live := startLive(t, upURL, &fakeLog{})

	resp := postChat(t, context.Background(), live, streamRequest)
	_ = newSSELines(t, resp.Body).rest()

	var sent struct {
		Stream   bool `json:"stream"`
		Messages []struct {
			Content string `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal([]byte(up.received()), &sent); err != nil {
		t.Fatalf("upstream body is not JSON: %v", err)
	}
	if !sent.Stream {
		t.Errorf("upstream stream = false, want true")
	}
	if len(sent.Messages) != 1 || sent.Messages[0].Content != "Mail <EMAIL_1> please" {
		t.Errorf("upstream messages = %+v, want the cleaned text", sent.Messages)
	}
	if strings.Contains(up.received(), streamEmail) {
		t.Errorf("upstream body contains the original value")
	}
}

// TestLiveStreamFlushesHeldTextBeforeDone: a held prefix that never completes is written as a final event
// before [DONE], with the stream's id and model.
func TestLiveStreamFlushesHeldTextBeforeDone(t *testing.T) {
	up := &sseUpstream{status: 200, contentType: "text/event-stream",
		chunks: []string{sseEvent(0, "Hi <EMA"), "data: [DONE]\n\n"}}
	live := startLive(t, startSSE(t, up), &fakeLog{})

	lines := newSSELines(t, postChat(t, context.Background(), live, streamRequest).Body)
	got := append([]string{lines.next(), lines.next()}, lines.rest()...)
	// Event, blank line, the held "<EMA" as its own event, blank line, [DONE], blank line.
	if len(got) != 6 || got[1] != "" || got[3] != "" || got[4] != "data: [DONE]" || got[5] != "" {
		t.Fatalf("reply lines = %q", got)
	}
	if _, content := contentOf(t, got[0]); content != "Hi " {
		t.Errorf("first content = %q, want %q", content, "Hi ")
	}
	idx, content := contentOf(t, got[2])
	if idx != 0 || content != "<EMA" {
		t.Errorf("final event = choice %d content %q, want choice 0 content %q", idx, content, "<EMA")
	}
	var final sseChunk
	if err := json.Unmarshal([]byte(strings.TrimPrefix(got[2], "data: ")), &final); err != nil {
		t.Fatal(err)
	}
	if final.ID != "c1" || final.Model != "m" {
		t.Errorf("final event id/model = %q/%q, want c1/m", final.ID, final.Model)
	}
}

// TestLiveStreamPassesOtherLinesUnchanged: a usage-only chunk, comments, other SSE fields and non-JSON data pass
// through byte for byte.
func TestLiveStreamPassesOtherLinesUnchanged(t *testing.T) {
	usage := `data: {"id":"c1","object":"chat.completion.chunk","model":"m","choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}`
	up := &sseUpstream{status: 200, contentType: "text/event-stream", chunks: []string{
		": keep-alive\n",
		"id: 9\n",
		"event: message\n",
		"data: {not json\n\n",
		usage + "\n\n",
		"data: [DONE]\n\n",
	}}
	live := startLive(t, startSSE(t, up), &fakeLog{})

	lines := newSSELines(t, postChat(t, context.Background(), live, streamRequest).Body)
	got := lines.rest()
	want := []string{": keep-alive", "id: 9", "event: message", "data: {not json", "", usage, "", "data: [DONE]", ""}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("reply lines = %q\nwant %q", got, want)
	}
}

// TestLiveStreamTwoChoicesIndependent: each choice has its own restorer, so a split in one never affects the other.
func TestLiveStreamTwoChoicesIndependent(t *testing.T) {
	up := &sseUpstream{status: 200, contentType: "text/event-stream", chunks: []string{
		sseEvent(0, "A <EM"), sseEvent(1, "B <EM"), sseEvent(0, "AIL_1>"), sseEvent(1, "AIL_1>"), "data: [DONE]\n\n",
	}}
	live := startLive(t, startSSE(t, up), &fakeLog{})

	lines := newSSELines(t, postChat(t, context.Background(), live, streamRequest).Body)
	text := map[int]string{}
	for _, line := range lines.rest() {
		if strings.HasPrefix(line, "data: {") {
			idx, content := contentOf(t, line)
			text[idx] += content
		}
	}
	if text[0] != "A "+streamEmail || text[1] != "B "+streamEmail {
		t.Errorf("choice texts = %v, want each restored independently", text)
	}
}

// TestLiveStreamUpstreamErrorPassesThrough: a non-2xx answer is relayed as a normal reply, with its error recorded.
func TestLiveStreamUpstreamErrorPassesThrough(t *testing.T) {
	const body = `{"error":{"message":"model is overloaded"}}`
	up := &sseUpstream{status: 503, contentType: "application/json", chunks: []string{body}}
	log := &fakeLog{}
	live := startLive(t, startSSE(t, up), log)

	resp := postChat(t, context.Background(), live, streamRequest)
	got, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 503 || string(got) != body {
		t.Errorf("status/body = %d %s, want 503 and the upstream body", resp.StatusCode, got)
	}
	events := waitEvents(log, 1)
	if len(events) != 1 || events[0].Status != 503 || events[0].Error != "upstream_5xx" || events[0].ErrorDetail != "model is overloaded" {
		t.Errorf("events = %+v, want one 503 upstream_5xx event with the upstream message", events)
	}
}

// TestLiveStreamClientDisconnectCancelsUpstream: when the client leaves mid-reply, the upstream request is
// cancelled, and the event records the client leaving rather than an upstream error.
func TestLiveStreamClientDisconnectCancelsUpstream(t *testing.T) {
	cancelled := make(chan struct{})
	up := &sseUpstream{status: 200, contentType: "text/event-stream",
		chunks: []string{sseEvent(0, "Hi"), sseEvent(0, " there"), "data: [DONE]\n\n"},
		before: func(i int, ctx context.Context) {
			if i == 1 {
				select {
				case <-ctx.Done():
					close(cancelled)
				case <-time.After(lineWait):
				}
			}
		}}
	log := &fakeLog{}
	live := startLive(t, startSSE(t, up), log)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	lines := newSSELines(t, postChat(t, ctx, live, streamRequest).Body)
	if _, content := contentOf(t, lines.next()); content != "Hi" {
		t.Fatalf("first content = %q, want %q", content, "Hi")
	}
	cancel()

	select {
	case <-cancelled:
	case <-time.After(lineWait):
		t.Fatal("upstream request was not cancelled after the client left")
	}
	events := waitEvents(log, 1)
	if len(events) != 1 {
		t.Fatalf("events = %+v, want one", events)
	}
	if events[0].Status != 200 || events[0].Error != "" || events[0].ErrorDetail != "client disconnected before the reply ended" {
		t.Errorf("event = %+v, want status 200, no upstream class and the client-disconnect detail", events[0])
	}
}

// TestLiveStreamLineTooLongFailsCleanly: a line over the limit ends the reply without [DONE] and is logged.
func TestLiveStreamLineTooLongFailsCleanly(t *testing.T) {
	up := &sseUpstream{status: 200, contentType: "text/event-stream", chunks: []string{
		sseEvent(0, "Hi"),
		"data: " + strings.Repeat("x", 1<<20+10) + "\n\n",
		"data: [DONE]\n\n",
	}}
	log := &fakeLog{}
	live := startLive(t, startSSE(t, up), log)

	lines := newSSELines(t, postChat(t, context.Background(), live, streamRequest).Body)
	for _, line := range lines.rest() {
		if line == "data: [DONE]" {
			t.Fatal("reply reached [DONE] after an oversized line")
		}
	}
	events := waitEvents(log, 1)
	if len(events) != 1 || events[0].Error != "upstream_unreachable" || events[0].ErrorDetail != "stream line too long" {
		t.Errorf("events = %+v, want one event with the line-too-long detail", events)
	}
}

// TestLiveStreamNullTextPassesThroughUnchanged: a null content (tool-call deltas, role and finish chunks) and a
// null legacy text are not text. The event goes through byte for byte, with its key order and the null.
func TestLiveStreamNullTextPassesThroughUnchanged(t *testing.T) {
	toolCall := `data: {"id":"x","choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0}]}}]}`
	legacy := `data: {"id":"x","choices":[{"index":0,"text":null}]}`
	up := &sseUpstream{status: 200, contentType: "text/event-stream", chunks: []string{
		toolCall + "\n\n",
		legacy + "\n\n",
		"data: [DONE]\n\n",
	}}
	live := startLive(t, startSSE(t, up), &fakeLog{})

	lines := newSSELines(t, postChat(t, context.Background(), live, streamRequest).Body)
	got := lines.rest()
	want := []string{toolCall, "", legacy, "", "data: [DONE]", ""}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("reply lines = %q\nwant %q", got, want)
	}
}

// TestLiveStreamUpstreamBreakFlushesHeldText: the upstream breaks off in the middle of a placeholder. The held
// text reaches the client as a final event, and the event records the upstream failure.
func TestLiveStreamUpstreamBreakFlushesHeldText(t *testing.T) {
	broken := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, sseEvent(0, "Hi <EMA"))
		w.(http.Flusher).Flush()
		panic(http.ErrAbortHandler) // drops the connection without the end of the body or [DONE]
	}))
	t.Cleanup(broken.Close)
	log := &fakeLog{}
	live := startLive(t, broken.URL, log)

	lines := newSSELines(t, postChat(t, context.Background(), live, streamRequest).Body)
	got := lines.rest()
	if len(got) < 4 {
		t.Fatalf("reply lines = %q, want the first event and the held text as a final event", got)
	}
	if _, content := contentOf(t, got[0]); content != "Hi " {
		t.Errorf("first content = %q, want %q", content, "Hi ")
	}
	if idx, content := contentOf(t, got[2]); idx != 0 || content != "<EMA" {
		t.Errorf("final event = choice %d content %q, want choice 0 content %q", idx, content, "<EMA")
	}
	events := waitEvents(log, 1)
	if len(events) != 1 || events[0].Error == "" {
		t.Errorf("events = %+v, want one event with an upstream error class", events)
	}
}

// TestDebugStreamAnswersDryRun: the debug listener answers a streamed request like any other, and never forwards.
func TestDebugStreamAnswersDryRun(t *testing.T) {
	up, url := startUpstream(t, 200, `{}`)
	log := &fakeLog{}
	rec := do(t, proxy.NewDebug(options(url, log)), http.MethodPost, "/v1/chat/completions", streamRequest, nil)
	if rec.Code != http.StatusOK || rec.Body.String() != `{"status":"ok"}` {
		t.Fatalf("status/body = %d %s, want 200 {\"status\":\"ok\"}", rec.Code, rec.Body.String())
	}
	if n := len(up.requests()); n != 0 {
		t.Errorf("upstream requests = %d, want 0", n)
	}
	_, debug := log.snapshot()
	if len(debug) != 1 || !strings.Contains(debug[0].Cleaned, "<EMAIL_1>") {
		t.Errorf("debug payloads = %+v, want one cleaned payload", debug)
	}
}
