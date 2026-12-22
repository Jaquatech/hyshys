package proxy

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"sort"
	"strings"
	"sync/atomic"
	"time"

	"hyshys/internal/session"
)

// streamIdleTimeout is how long a streamed reply may go without a byte from the upstream before it is cut.
// A stream has no total timeout, so a healthy long reply is never cut. A variable only so tests can shorten it.
var streamIdleTimeout = 5 * time.Minute

const (
	// maxStreamLine is the longest line of a streamed reply. A longer line fails the stream.
	maxStreamLine = 1 << 20
	// clientGoneDetail is the event detail when the client leaves before the reply ends. It is not an upstream error.
	clientGoneDetail  = "client disconnected before the reply ended"
	idleTimeoutDetail = "timeout waiting for upstream"
	lineTooLongDetail = "stream line too long"
	// clientClosedStatus is the status an event records when the client leaves before the upstream answers.
	clientClosedStatus = 499
)

// idleWatch cancels a request when nothing has been read from the upstream for the idle time. It also covers
// the wait for the upstream's answer, so a silent upstream is cut the same way.
type idleWatch struct {
	idle  time.Duration
	timer *time.Timer
	fired atomic.Bool
}

func newIdleWatch(idle time.Duration, cancel context.CancelFunc) *idleWatch {
	iw := &idleWatch{idle: idle}
	iw.timer = time.AfterFunc(idle, func() {
		iw.fired.Store(true)
		cancel()
	})
	return iw
}

// touch restarts the idle time. It is called after every read that got bytes.
func (iw *idleWatch) touch() { iw.timer.Reset(iw.idle) }

func (iw *idleWatch) stop() { iw.timer.Stop() }

// idleBody passes an upstream body through and restarts the idle time whenever bytes arrive.
type idleBody struct {
	io.ReadCloser
	iw *idleWatch
}

func (b idleBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if n > 0 {
		b.iw.touch()
	}
	return n, err
}

// streamFailure classifies a stream that ended early: the client leaving (no upstream class), the idle timeout,
// a line too long, or a transport failure. err may be nil when only the context or the idle watch is known.
func streamFailure(err error, client context.Context, iw *idleWatch) (class, detail string) {
	switch {
	case client.Err() != nil:
		return "", clientGoneDetail
	case iw.fired.Load():
		return "upstream_timeout", idleTimeoutDetail
	case errors.Is(err, bufio.ErrTooLong):
		return "upstream_unreachable", lineTooLongDetail
	}
	return transportFailure(err)
}

// streamChat forwards a request with "stream": true and relays the reply as it arrives. A reply that is not a 2xx
// event stream goes through relay, as a non-streamed reply does. It returns the status sent to the client, the event
// error class and the event error detail.
func (h *handler) streamChat(w http.ResponseWriter, r *http.Request, wr wire, who identity, target forwardTarget, sess *session.Session, body []byte) (int, string, string) {
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	iw := newIdleWatch(streamIdleTimeout, cancel)
	defer iw.stop()

	resp, err := h.forwardTo(h.streamClient, r.WithContext(ctx), who, target, http.MethodPost, wr.path, body)
	if err != nil {
		if r.Context().Err() != nil {
			return clientClosedStatus, "", clientGoneDetail
		}
		class, detail := streamFailure(err, r.Context(), iw)
		return writeUnreachable(w, wr), class, detail
	}
	resp.Body = idleBody{ReadCloser: resp.Body, iw: iw}

	isStream := wr.isStream
	if isStream == nil {
		isStream = isEventStream
	}
	if resp.StatusCode/100 != 2 || !isStream(resp) {
		status, class, detail := relay(w, resp, sess, wr)
		if class != "" && (r.Context().Err() != nil || iw.fired.Load()) {
			class, detail = streamFailure(nil, r.Context(), iw)
		}
		return status, class, detail
	}
	contentType := wr.streamContentType
	if contentType == "" {
		contentType = "text/event-stream"
	}
	if sess == nil {
		return relayStreamPassthrough(w, resp, contentType, r.Context(), iw)
	}
	return relayEvents(w, resp, wr.events(w, sess), contentType, r.Context(), iw)
}

// relayStreamPassthrough copies a 2xx stream byte-for-byte without parsing or restoring placeholders (shadow mode).
func relayStreamPassthrough(w http.ResponseWriter, resp *http.Response, fallbackCT string, client context.Context, iw *idleWatch) (int, string, string) {
	defer resp.Body.Close()
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = fallbackCT
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(resp.StatusCode)
	fl, _ := w.(http.Flusher)
	if fl != nil {
		fl.Flush()
	}
	buf := make([]byte, 32<<10)
	for {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return resp.StatusCode, "", clientGoneDetail
			}
			if fl != nil {
				fl.Flush()
			}
		}
		if err == io.EOF {
			return resp.StatusCode, "", ""
		}
		if err != nil {
			class, detail := streamFailure(err, client, iw)
			return resp.StatusCode, class, detail
		}
	}
}

// isEventStream reports whether the upstream answered with an event stream.
func isEventStream(resp *http.Response) bool {
	mt, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	return err == nil && mt == "text/event-stream"
}

// streamRelay writes a reply stream to the client line by line. handle gets each line without its line break; end
// runs once when the stream is over (broken is true when it broke off) and writes the text still held back;
// outcome gives the event error class and detail of a failure the stream itself reported, else empty.
type streamRelay interface {
	handle(line string) error
	end(broken bool) error
	outcome() (class, detail string)
}

// relayEvents copies a 2xx event stream to the client. The status and headers go out at once; then every line is
// written and flushed as it arrives, so the client sees each token live.
func relayEvents(w http.ResponseWriter, resp *http.Response, rel streamRelay, contentType string, client context.Context, iw *idleWatch) (int, string, string) {
	defer resp.Body.Close()
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(resp.StatusCode)

	if f, ok := w.(http.Flusher); ok {
		f.Flush() // the headers reach the client before the first event
	}
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(make([]byte, 0, 64<<10), maxStreamLine)
	for sc.Scan() {
		if err := rel.handle(sc.Text()); err != nil {
			return resp.StatusCode, "", clientGoneDetail
		}
	}
	if err := sc.Err(); err != nil {
		if client.Err() == nil && !iw.fired.Load() {
			// The upstream broke off: the held text is still the reply's, so the client gets it before the failure.
			_ = rel.end(true)
		}
		class, detail := streamFailure(err, client, iw)
		return resp.StatusCode, class, detail
	}
	if err := rel.end(false); err != nil {
		return resp.StatusCode, "", clientGoneDetail
	}
	class, detail := rel.outcome()
	return resp.StatusCode, class, detail
}

// newEventRelay is the event relay of the OpenAI chat format.
func newEventRelay(w http.ResponseWriter, sess *session.Session) streamRelay {
	return &eventRelay{w: w, sess: sess, choices: make(map[int]*choiceStream), meta: make(map[string]json.RawMessage)}
}

func (e *eventRelay) end(bool) error { return e.finish() }

func (e *eventRelay) outcome() (string, string) { return "", "" }

// eventRelay writes a reply stream to the client and restores the text of each choice as it passes.
type eventRelay struct {
	w       http.ResponseWriter
	sess    *session.Session
	choices map[int]*choiceStream      // one per choice index
	meta    map[string]json.RawMessage // id, object, created and model of the stream, for the final event
	done    bool                       // the held text has been written
}

// choiceStream is the restorer of one choice. legacy is set when its text came as choices[i].text. extra holds
// the restorers of the delta's other text: the refusal, the legacy function call and each tool call's arguments.
// The arguments restorers escape the restored values for a JSON string.
type choiceStream struct {
	text   *session.StreamRestorer
	legacy bool
	extra  map[extraKey]*session.StreamRestorer
}

// extraKey names one restorer of a choice: kind is "refusal", "function_call" or "tool_call"; n is the tool call index.
type extraKey struct {
	kind string
	n    int
}

// restorer returns the restorer for key, created on first use.
func (cs *choiceStream) restorer(sess *session.Session, key extraKey) *session.StreamRestorer {
	r, ok := cs.extra[key]
	if !ok {
		if key.kind == "refusal" {
			r = sess.NewStreamRestorer()
		} else {
			r = sess.NewJSONStreamRestorer()
		}
		if cs.extra == nil {
			cs.extra = make(map[extraKey]*session.StreamRestorer)
		}
		cs.extra[key] = r
	}
	return r
}

// flushExtra returns the delta objects that carry the held text of the extra restorers, in a fixed order, and
// empties them.
func (cs *choiceStream) flushExtra() []map[string]any {
	keys := make([]extraKey, 0, len(cs.extra))
	for k := range cs.extra {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(a, b int) bool {
		if keys[a].kind != keys[b].kind {
			return keys[a].kind < keys[b].kind
		}
		return keys[a].n < keys[b].n
	})
	var out []map[string]any
	for _, k := range keys {
		held := cs.extra[k].Flush()
		if held == "" {
			continue
		}
		switch k.kind {
		case "refusal":
			out = append(out, map[string]any{"refusal": held})
		case "function_call":
			out = append(out, map[string]any{"function_call": map[string]string{"arguments": held}})
		default:
			out = append(out, map[string]any{"tool_calls": []any{map[string]any{"index": k.n, "function": map[string]string{"arguments": held}}}})
		}
	}
	return out
}

// line writes one line of the reply and flushes, so the client gets it at once.
func (e *eventRelay) line(s string) error {
	if _, err := io.WriteString(e.w, s+"\n"); err != nil {
		return err
	}
	e.flush()
	return nil
}

func (e *eventRelay) flush() {
	if f, ok := e.w.(http.Flusher); ok {
		f.Flush()
	}
}

// handle writes one line. A data line holding an event with choice text is rewritten; [DONE] first writes the held
// text. Every other line passes through as it was received.
func (e *eventRelay) handle(line string) error {
	if !strings.HasPrefix(line, "data:") {
		return e.line(line)
	}
	payload := strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " ")
	if payload == "[DONE]" {
		if err := e.finish(); err != nil {
			return err
		}
		return e.line(line)
	}
	out, changed, before := e.restoreEvent(payload)
	for _, b := range before {
		if err := e.event(b); err != nil {
			return err
		}
	}
	if changed {
		line = "data: " + out
	}
	return e.line(line)
}

// event writes one data event followed by the blank line that ends it.
func (e *eventRelay) event(payload string) error {
	if err := e.line("data: " + payload); err != nil {
		return err
	}
	return e.line("")
}

// restoreEvent restores the text of every choice in one event. It returns the event as JSON, whether it changed,
// and the events to write before it: the held tool call, function call and refusal text of a choice whose
// finish_reason this event carries. A payload that is not a JSON object, or an event without choice text, is left
// as it was.
func (e *eventRelay) restoreEvent(payload string) (string, bool, []string) {
	var obj map[string]json.RawMessage
	if json.Unmarshal([]byte(payload), &obj) != nil || obj == nil {
		return "", false, nil
	}
	for _, k := range []string{"id", "object", "created", "model"} {
		if v, ok := obj[k]; ok {
			e.meta[k] = v
		}
	}
	var choices []map[string]json.RawMessage
	if json.Unmarshal(obj["choices"], &choices) != nil || choices == nil {
		return "", false, nil
	}
	changed := false
	var before []string
	for pos, choice := range choices {
		idx := pos
		var n int
		if json.Unmarshal(choice["index"], &n) == nil {
			idx = n
		}
		if e.restoreChoice(idx, choice) {
			changed = true
		}
		var fin *string
		if cs := e.choices[idx]; cs != nil && json.Unmarshal(choice["finish_reason"], &fin) == nil && fin != nil {
			before = append(before, e.extraEvents(idx, cs)...)
		}
	}
	if !changed {
		return "", false, before
	}
	enc, err := encodeJSON(choices)
	if err != nil {
		return "", false, before
	}
	obj["choices"] = enc
	out, err := encodeJSON(obj)
	if err != nil {
		return "", false, before
	}
	return string(out), true, before
}

// stream returns the state of a choice, created on first use.
func (e *eventRelay) stream(idx int, legacy bool) *choiceStream {
	cs, ok := e.choices[idx]
	if !ok {
		cs = &choiceStream{text: e.sess.NewStreamRestorer(), legacy: legacy}
		e.choices[idx] = cs
	}
	return cs
}

// restoreChoice restores choices[i].delta.content, the delta's refusal, function call and tool call arguments, or
// the legacy choices[i].text, of one choice in place. It reports whether it found text. A null or missing value is
// not text and is left as it was.
func (e *eventRelay) restoreChoice(idx int, choice map[string]json.RawMessage) bool {
	var delta map[string]json.RawMessage
	found := false
	if json.Unmarshal(choice["delta"], &delta) == nil && delta != nil {
		var content *string
		if json.Unmarshal(delta["content"], &content) == nil && content != nil {
			if enc, err := encodeJSON(e.stream(idx, false).text.Write(*content)); err == nil {
				delta["content"] = enc
				found = true
			}
		}
		if e.restoreExtra(idx, delta) {
			found = true
		}
		if found {
			if enc, err := encodeJSON(delta); err == nil {
				choice["delta"] = enc
			}
			return true
		}
	}
	var text *string
	if json.Unmarshal(choice["text"], &text) == nil && text != nil {
		enc, err := encodeJSON(e.stream(idx, true).text.Write(*text))
		if err != nil {
			return false
		}
		choice["text"] = enc
		return true
	}
	return false
}

// restoreExtra restores delta.refusal, delta.function_call.arguments and delta.tool_calls[j].function.arguments
// in place. It reports whether the delta changed.
func (e *eventRelay) restoreExtra(idx int, delta map[string]json.RawMessage) bool {
	changed := false
	if _, ok := delta["refusal"]; ok {
		if e.restoreString(idx, delta, "refusal", extraKey{kind: "refusal"}) {
			changed = true
		}
	}
	if raw, ok := delta["function_call"]; ok {
		var fc map[string]json.RawMessage
		if json.Unmarshal(raw, &fc) == nil && fc != nil && e.restoreString(idx, fc, "arguments", extraKey{kind: "function_call"}) {
			if enc, err := encodeJSON(fc); err == nil {
				delta["function_call"] = enc
				changed = true
			}
		}
	}
	if raw, ok := delta["tool_calls"]; ok {
		var calls []map[string]json.RawMessage
		if json.Unmarshal(raw, &calls) == nil && calls != nil {
			changedCalls := false
			for pos, call := range calls {
				n := pos
				var v int
				if json.Unmarshal(call["index"], &v) == nil {
					n = v
				}
				var fn map[string]json.RawMessage
				if json.Unmarshal(call["function"], &fn) != nil || fn == nil {
					continue
				}
				if e.restoreString(idx, fn, "arguments", extraKey{kind: "tool_call", n: n}) {
					if enc, err := encodeJSON(fn); err == nil {
						call["function"] = enc
						changedCalls = true
					}
				}
			}
			if changedCalls {
				if enc, err := encodeJSON(calls); err == nil {
					delta["tool_calls"] = enc
					changed = true
				}
			}
		}
	}
	return changed
}

// restoreString runs obj[field], when it is a string, through the restorer for key of choice idx. It reports
// whether the text changed (placeholder restored or part of it held back).
func (e *eventRelay) restoreString(idx int, obj map[string]json.RawMessage, field string, key extraKey) bool {
	var s *string
	if json.Unmarshal(obj[field], &s) != nil || s == nil {
		return false
	}
	out := e.stream(idx, false).restorer(e.sess, key).Write(*s)
	if out == *s {
		return false
	}
	enc, err := encodeJSON(out)
	if err != nil {
		return false
	}
	obj[field] = enc
	return true
}

// extraEvents flushes the held extra text of one choice as events, one per held piece.
func (e *eventRelay) extraEvents(idx int, cs *choiceStream) []string {
	var out []string
	for _, delta := range cs.flushExtra() {
		out = append(out, e.heldEvent(idx, "delta", delta))
	}
	return out
}

// heldEvent builds the event that carries held text for choice idx: field is "delta" or "text".
func (e *eventRelay) heldEvent(idx int, field string, value any) string {
	ev := make(map[string]any, len(e.meta)+1)
	for k, v := range e.meta {
		ev[k] = v
	}
	ev["choices"] = []any{map[string]any{"index": idx, field: value}}
	enc, err := encodeJSON(ev)
	if err != nil {
		return "{}"
	}
	return string(enc)
}

// finish writes the held text of every choice as one final event each, in choice order, with the stream's id and
// model. It runs once, before [DONE] or at the end of the upstream stream, and writes nothing when no text is held.
func (e *eventRelay) finish() error {
	if e.done {
		return nil
	}
	e.done = true
	idx := make([]int, 0, len(e.choices))
	for i := range e.choices {
		idx = append(idx, i)
	}
	sort.Ints(idx)
	for _, i := range idx {
		cs := e.choices[i]
		if held := cs.text.Flush(); held != "" {
			var ev string
			if cs.legacy {
				ev = e.heldEvent(i, "text", held)
			} else {
				ev = e.heldEvent(i, "delta", map[string]string{"content": held})
			}
			if err := e.event(ev); err != nil {
				return err
			}
		}
		for _, ev := range e.extraEvents(i, cs) {
			if err := e.event(ev); err != nil {
				return err
			}
		}
	}
	return nil
}
