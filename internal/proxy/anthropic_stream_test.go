package proxy_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/rules"
	"hyshys/internal/store"
)

const (
	antRequest = `{"model":"claude-x","max_tokens":10,"stream":true,"messages":[{"role":"user","content":"Mail jan@example.fi please"}]}`
	antPH      = "<EMAIL_1>"
	antValue   = "jan@example.fi"
)

func antEv(name, data string) string { return "event: " + name + "\ndata: " + data + "\n\n" }

func antStart(idx int, block string) string {
	return antEv("content_block_start", `{"type":"content_block_start","index":`+strconv.Itoa(idx)+`,"content_block":`+block+`}`)
}

func antDelta(idx int, delta string) string {
	return antEv("content_block_delta", `{"type":"content_block_delta","index":`+strconv.Itoa(idx)+`,"delta":`+delta+`}`)
}

func antText(idx int, text string) string {
	b, _ := json.Marshal(text)
	return antDelta(idx, `{"type":"text_delta","text":`+string(b)+`}`)
}

func antJSON(idx int, part string) string {
	b, _ := json.Marshal(part)
	return antDelta(idx, `{"type":"input_json_delta","partial_json":`+string(b)+`}`)
}

func antStop(idx int) string {
	return antEv("content_block_stop", `{"type":"content_block_stop","index":`+strconv.Itoa(idx)+`}`)
}

const (
	antTextStart = `{"type":"text","text":""}`
	antToolStart = `{"type":"tool_use","id":"tu","name":"send","input":{}}`
	antMsgStop   = "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"
)

// antRun streams chunks through the live handler (request antRequest) and returns the reply body and the events.
func antRun(t *testing.T, o func(*proxy.Options), chunks ...string) (string, []store.Event) {
	t.Helper()
	up := &sseUpstream{status: 200, contentType: "text/event-stream", chunks: chunks}
	log := &fakeLog{}
	opt := options(startSSE(t, up), log)
	if o != nil {
		o(&opt)
	}
	srv := httptest.NewServer(proxy.NewLive(opt))
	t.Cleanup(srv.Close)
	resp := postMessages(t, context.Background(), srv.URL, antRequest)
	data, _ := io.ReadAll(resp.Body)
	return string(data), waitEvents(log, 1)
}

func postMessages(t *testing.T, ctx context.Context, url, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url+"/v1/messages", strings.NewReader(body))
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

// antCollect joins the text and partial_json of the delta events of a reply per block index.
func antCollect(t *testing.T, body string) map[int]string {
	t.Helper()
	out := map[int]string{}
	for _, line := range strings.Split(body, "\n") {
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var ev struct {
			Type  string `json:"type"`
			Index int    `json:"index"`
			Delta struct {
				Text string `json:"text"`
				JSON string `json:"partial_json"`
			} `json:"delta"`
		}
		if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &ev); err != nil {
			t.Fatalf("bad data line %q", line)
		}
		if ev.Type == "content_block_delta" {
			out[ev.Index] += ev.Delta.Text + ev.Delta.JSON
		}
	}
	return out
}

func TestMessagesStreamForwardsCleanedAndRestores(t *testing.T) {
	rules2, _ := rules.Build([]rules.Def{{Name: "person", Kind: "keyword", Pattern: `Ann "Q" Lee`, Label: "PERSON"}})
	up := &sseUpstream{status: 200, contentType: "text/event-stream", chunks: []string{
		antEv("message_start", `{"type":"message_start","message":{"id":"m1"}}`),
		antStart(0, antTextStart),
		antText(0, "Write to <EM"), antText(0, "AIL_1>."),
		antStop(0),
		antStart(1, antToolStart),
		antJSON(1, `{"to":"<EMAIL_1>","who":"<PER`), antJSON(1, `SON_1>"}`),
		antStop(1),
		antMsgStop,
	}}
	log := &fakeLog{}
	o := options(startSSE(t, up), log)
	o.Rules = append(o.Rules, rules2...)
	srv := httptest.NewServer(proxy.NewLive(o))
	t.Cleanup(srv.Close)

	req := `{"model":"claude-x","max_tokens":10,"stream":true,"messages":[{"role":"user","content":"Mail jan@example.fi about Ann \"Q\" Lee"}]}`
	data, _ := io.ReadAll(postMessages(t, context.Background(), srv.URL, req).Body)

	sent := up.received()
	if strings.Contains(sent, antValue) || strings.Contains(sent, `Ann \"Q\" Lee`) || !strings.Contains(sent, `"stream":true`) || !strings.Contains(sent, antPH) {
		t.Errorf("upstream request was not cleaned and streamed: %s", sent)
	}
	got := antCollect(t, string(data))
	if got[0] != "Write to "+antValue+"." {
		t.Errorf("text = %q", got[0])
	}
	if want := `{"to":"` + antValue + `","who":"Ann \"Q\" Lee"}`; got[1] != want {
		t.Errorf("tool input = %q, want %q", got[1], want)
	}
	var in map[string]string
	if err := json.Unmarshal([]byte(got[1]), &in); err != nil || in["who"] != `Ann "Q" Lee` {
		t.Errorf("tool input is not valid JSON with the original value: %v", err)
	}
	events := waitEvents(log, 1)
	if len(events) != 1 || events[0].Status != 200 || events[0].Error != "" || events[0].Hits != 2 {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesStreamSplitAtEveryByte(t *testing.T) {
	text := "go <EMAIL_1> now"
	tool := `{"to":"<EMAIL_1>"}`
	for k := 1; k < len(text); k++ {
		body, _ := antRun(t, nil, antStart(0, antTextStart), antText(0, text[:k]), antText(0, text[k:]), antStop(0), antMsgStop)
		if got := antCollect(t, body)[0]; got != "go "+antValue+" now" {
			t.Fatalf("text split at %d = %q", k, got)
		}
	}
	for k := 1; k < len(tool); k++ {
		body, _ := antRun(t, nil, antStart(0, antToolStart), antJSON(0, tool[:k]), antJSON(0, tool[k:]), antStop(0), antMsgStop)
		if got := antCollect(t, body)[0]; got != `{"to":"`+antValue+`"}` {
			t.Fatalf("tool input split at %d = %q", k, got)
		}
	}
}

func TestMessagesStreamInterleavedBlocksDoNotShare(t *testing.T) {
	body, _ := antRun(t, nil,
		antStart(0, antTextStart), antStart(1, antTextStart),
		antText(0, "x <EMA"), antText(1, "y <EMAIL_"), antText(0, "IL_1> x"), antText(1, "1> y"),
		antStop(1), antStop(0), antMsgStop)
	got := antCollect(t, body)
	if got[0] != "x "+antValue+" x" || got[1] != "y "+antValue+" y" {
		t.Errorf("blocks = %q", got)
	}
}

func TestMessagesStreamHeldTextBeforeStop(t *testing.T) {
	body, _ := antRun(t, nil, antStart(0, antTextStart), antText(0, "hi <EMA"), antStop(0), antMsgStop)
	held := antEv("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"<EMA"}}`)
	i, j := strings.Index(body, held), strings.Index(body, "event: content_block_stop")
	if i < 0 || j < 0 || i > j || strings.Count(body, "<EMA") != 1 {
		t.Errorf("held text not written once before the stop:\n%s", body)
	}
}

func TestMessagesStreamBreakOffWritesHeldTextOnce(t *testing.T) {
	// message_stop without content_block_stop; two open blocks are flushed in index order.
	body, _ := antRun(t, nil, antStart(1, antToolStart), antStart(0, antTextStart),
		antJSON(1, `{"a":"<EM`), antText(0, "hi <EMA"), antMsgStop)
	i0 := strings.Index(body, `"index":0,"delta":{"type":"text_delta","text":"<EMA"}`)
	i1 := strings.Index(body, `"index":1,"delta":{"type":"input_json_delta","partial_json":"<EM"}`)
	stop := strings.Index(body, "event: message_stop")
	if i0 < 0 || i1 < i0 || stop < i1 || strings.Count(body, "<EMA") != 1 {
		t.Errorf("held text order wrong:\n%s", body)
	}

	// The body ends with no message_stop at all.
	body, _ = antRun(t, nil, antStart(0, antTextStart), antText(0, "hi <EMA"))
	if strings.Count(body, `"text":"<EMA"`) != 1 {
		t.Errorf("held text at the end of the body:\n%s", body)
	}

	// The upstream drops the connection.
	broken := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, antStart(0, antTextStart)+antText(0, "hi <EMA")+"event: ping\nda")
		w.(http.Flusher).Flush()
		panic(http.ErrAbortHandler)
	}))
	t.Cleanup(broken.Close)
	log := &fakeLog{}
	srv := httptest.NewServer(proxy.NewLive(options(broken.URL, log)))
	t.Cleanup(srv.Close)
	data, _ := io.ReadAll(postMessages(t, context.Background(), srv.URL, antRequest).Body)
	if strings.Count(string(data), `"text":"<EMA"`) != 1 || strings.Contains(string(data), "event: ping") {
		t.Errorf("broken stream body:\n%s", data)
	}
	if events := waitEvents(log, 1); len(events) != 1 || events[0].Error == "" {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesStreamErrorEventPassesAndIsRecorded(t *testing.T) {
	errEv := antEv("error", `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded <EMAIL_1> `+strings.Repeat("x", 400)+`"}}`)
	body, events := antRun(t, nil, antStart(0, antTextStart), antText(0, "hi <EMA"), errEv)
	if !strings.HasSuffix(body, errEv) {
		t.Errorf("error event changed or not last:\n%s", body)
	}
	if strings.Index(body, `"text":"<EMA"`) < 0 || strings.Index(body, `"text":"<EMA"`) > strings.Index(body, "event: error") {
		t.Errorf("held text not before the error event:\n%s", body)
	}
	if len(events) != 1 || events[0].Status != 200 || events[0].Error != "upstream_5xx" ||
		!strings.HasPrefix(events[0].ErrorDetail, "Overloaded ") || len(events[0].ErrorDetail) > 220 {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesStreamOtherBlocksPassUnchanged(t *testing.T) {
	chunks := []string{
		antEv("message_start", `{"type":"message_start","message":{"id":"m1"}}`),
		antStart(0, `{"type":"thinking","thinking":"<EMAIL_1>"}`),
		antDelta(0, `{"type":"thinking_delta","thinking":"<EMAIL_1>"}`),
		antDelta(0, `{"type":"signature_delta","signature":"<EMAIL_1>"}`),
		antStop(0),
		antStart(1, `{"type":"server_tool_use","id":"s","name":"web_search","input":{}}`),
		antJSON(1, `{"q":"<EMAIL_1>"}`),
		antStop(1),
		antStart(2, `{"type":"text","text":""}`),
		antDelta(2, `{"type":"citations_delta","citation":{"cited_text":"<EMAIL_1>"}}`),
		antDelta(2, `{"type":"future_delta","text":"<EMAIL_1>"}`),
		antStop(2),
		antStart(3, `{"type":"mystery","text":"<EMAIL_1>"}`),
		antText(3, "<EMAIL_1>"),
		antStop(3),
		"event: ping\ndata: {\"type\": \"ping\"}\n\n",
		"event: future\ndata: {\"type\":\"future\",\"x\":\"<EMAIL_1>\"}\n\n",
		antMsgStop,
	}
	body, _ := antRun(t, nil, chunks...)
	if want := strings.Join(chunks, ""); body != want {
		t.Errorf("reply changed:\n%s\nwant\n%s", body, want)
	}
}

func TestMessagesStreamNon2xxKeepsAnthropicShape(t *testing.T) {
	const errBody = `{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}`
	up := &sseUpstream{status: 429, contentType: "application/json", chunks: []string{errBody}}
	log := &fakeLog{}
	srv := httptest.NewServer(proxy.NewLive(options(startSSE(t, up), log)))
	t.Cleanup(srv.Close)
	resp := postMessages(t, context.Background(), srv.URL, antRequest)
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 429 || string(data) != errBody {
		t.Errorf("status/body = %d %s", resp.StatusCode, data)
	}
	if events := waitEvents(log, 1); len(events) != 1 || events[0].Error != "upstream_4xx" || events[0].ErrorDetail != "slow down" {
		t.Errorf("events = %+v", events)
	}

	// An unreachable upstream answers in the Anthropic shape too.
	log = &fakeLog{}
	srv2 := httptest.NewServer(proxy.NewLive(options(closedURL(t), log)))
	t.Cleanup(srv2.Close)
	resp = postMessages(t, context.Background(), srv2.URL, antRequest)
	data, _ = io.ReadAll(resp.Body)
	var shape struct {
		Type string `json:"type"`
	}
	if resp.StatusCode != http.StatusBadGateway || json.Unmarshal(data, &shape) != nil || shape.Type != "error" {
		t.Errorf("unreachable: %d %s", resp.StatusCode, data)
	}
}

func TestMessagesStreamClientDisconnect(t *testing.T) {
	cancelled := make(chan struct{})
	up := &sseUpstream{status: 200, contentType: "text/event-stream",
		chunks: []string{antStart(0, antTextStart), antText(0, "Hi"), antText(0, " there"), antMsgStop},
		before: func(i int, ctx context.Context) {
			if i == 2 {
				select {
				case <-ctx.Done():
					close(cancelled)
				case <-time.After(lineWait):
				}
			}
		}}
	log := &fakeLog{}
	srv := httptest.NewServer(proxy.NewLive(options(startSSE(t, up), log)))
	t.Cleanup(srv.Close)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	lines := newSSELines(t, postMessages(t, ctx, srv.URL, antRequest).Body)
	for { // up to the first text delta
		if strings.Contains(lines.next(), `"text":"Hi"`) {
			break
		}
	}
	cancel()
	select {
	case <-cancelled:
	case <-time.After(lineWait):
		t.Fatal("upstream request was not cancelled after the client left")
	}
	events := waitEvents(log, 1)
	if len(events) != 1 || events[0].Status != 200 || events[0].Error != "" || events[0].ErrorDetail != "client disconnected before the reply ended" {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesStreamCleanEndWritesHeldTextOnce(t *testing.T) {
	// The upstream closes the body after the text delta: no content_block_stop, no message_stop.
	body, events := antRun(t, nil, antStart(0, antTextStart), antText(0, "hi <EMA"))
	if strings.Count(body, "<EMA") != 1 || strings.Contains(body, "event: content_block_stop") {
		t.Errorf("held text not written exactly once at a clean end:\n%s", body)
	}
	if len(events) != 1 || events[0].Error != "" || events[0].ErrorDetail != "" {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesStreamIdleTimeoutWritesNoHeldText(t *testing.T) {
	restore := proxy.SetStreamIdleTimeout(300 * time.Millisecond)
	t.Cleanup(restore)
	// The upstream sends "hi <EMA", then stalls until the idle watch cancels its request.
	up := &sseUpstream{status: 200, contentType: "text/event-stream",
		chunks: []string{antStart(0, antTextStart), antText(0, "hi <EMA"), ""},
		before: func(i int, ctx context.Context) {
			if i == 2 {
				select {
				case <-ctx.Done():
				case <-time.After(lineWait):
				}
			}
		}}
	log := &fakeLog{}
	srv := httptest.NewServer(proxy.NewLive(options(startSSE(t, up), log)))
	t.Cleanup(srv.Close)

	data, _ := io.ReadAll(postMessages(t, context.Background(), srv.URL, antRequest).Body)
	if strings.Contains(string(data), "<EMA") {
		t.Errorf("held text written after the idle timeout:\n%s", data)
	}
	events := waitEvents(log, 1)
	if len(events) != 1 || events[0].Status != 200 || events[0].Error != "upstream_timeout" || events[0].ErrorDetail != "timeout waiting for upstream" {
		t.Errorf("events = %+v", events)
	}
}

func TestMessagesStreamFlushesEventAtOnce(t *testing.T) {
	gate := make(chan struct{})
	up := &sseUpstream{status: 200, contentType: "text/event-stream",
		chunks: []string{antStart(0, antTextStart), antText(0, "Hi"), antMsgStop},
		before: func(i int, ctx context.Context) {
			if i == 2 {
				select {
				case <-gate:
				case <-ctx.Done():
				}
			}
		}}
	srv := httptest.NewServer(proxy.NewLive(options(startSSE(t, up), &fakeLog{})))
	t.Cleanup(srv.Close)
	defer close(gate)
	lines := newSSELines(t, postMessages(t, context.Background(), srv.URL, antRequest).Body)
	for { // the text event arrives while the upstream still waits
		if strings.Contains(lines.next(), `"text":"Hi"`) {
			return
		}
	}
}
