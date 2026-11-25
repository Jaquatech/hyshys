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

const (
	// streamIdleTimeout is how long a streamed reply may go without a byte from the upstream before it is cut.
	// A stream has no total timeout, so a healthy long reply is never cut.
	streamIdleTimeout = 5 * time.Minute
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
func (h *handler) streamChat(w http.ResponseWriter, r *http.Request, who identity, sess *session.Session, body []byte) (int, string, string) {
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	iw := newIdleWatch(streamIdleTimeout, cancel)
	defer iw.stop()

	resp, err := h.forward(h.streamClient, r.WithContext(ctx), who, http.MethodPost, chatPath, body)
	if err != nil {
		if r.Context().Err() != nil {
			return clientClosedStatus, "", clientGoneDetail
		}
		class, detail := streamFailure(err, r.Context(), iw)
		return writeUnreachable(w), class, detail
	}
	resp.Body = idleBody{ReadCloser: resp.Body, iw: iw}

	if resp.StatusCode/100 != 2 || !isEventStream(resp) {
		status, class, detail := relay(w, resp, sess)
		if class != "" && (r.Context().Err() != nil || iw.fired.Load()) {
			class, detail = streamFailure(nil, r.Context(), iw)
		}
		return status, class, detail
	}
	return relayEvents(w, resp, sess, r.Context(), iw)
}

// isEventStream reports whether the upstream answered with an event stream.
func isEventStream(resp *http.Response) bool {
	mt, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	return err == nil && mt == "text/event-stream"
}

// relayEvents copies a 2xx event stream to the client. The status and headers go out at once; then every line is
// written and flushed as it arrives, so the client sees each token live.
func relayEvents(w http.ResponseWriter, resp *http.Response, sess *session.Session, client context.Context, iw *idleWatch) (int, string, string) {
	defer resp.Body.Close()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(resp.StatusCode)

	e := &eventRelay{w: w, sess: sess, choices: make(map[int]*choiceStream), meta: make(map[string]json.RawMessage)}
	e.flush() // the headers reach the client before the first event
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(make([]byte, 0, 64<<10), maxStreamLine)
	for sc.Scan() {
		if err := e.handle(sc.Text()); err != nil {
			return resp.StatusCode, "", clientGoneDetail
		}
	}
	if err := sc.Err(); err != nil {
		if client.Err() == nil && !iw.fired.Load() {
			// The upstream broke off: the held text is still the reply's, so the client gets it before the failure.
			_ = e.finish()
		}
		class, detail := streamFailure(err, client, iw)
		return resp.StatusCode, class, detail
	}
	if err := e.finish(); err != nil {
		return resp.StatusCode, "", clientGoneDetail
	}
	return resp.StatusCode, "", ""
}

// eventRelay writes a reply stream to the client and restores the text of each choice as it passes.
type eventRelay struct {
	w       http.ResponseWriter
	sess    *session.Session
	choices map[int]*choiceStream      // one per choice index
	meta    map[string]json.RawMessage // id, object, created and model of the stream, for the final event
	done    bool                       // the held text has been written
}

// choiceStream is the restorer of one choice. legacy is set when its text came as choices[i].text.
type choiceStream struct {
	text   *session.StreamRestorer
	legacy bool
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
	if out, changed := e.restoreEvent(payload); changed {
		line = "data: " + out
	}
	return e.line(line)
}

// restoreEvent restores the text of every choice in one event. It returns the event as JSON and whether it changed.
// A payload that is not a JSON object, or an event without choice text, is left as it was.
func (e *eventRelay) restoreEvent(payload string) (string, bool) {
	var obj map[string]json.RawMessage
	if json.Unmarshal([]byte(payload), &obj) != nil || obj == nil {
		return "", false
	}
	for _, k := range []string{"id", "object", "created", "model"} {
		if v, ok := obj[k]; ok {
			e.meta[k] = v
		}
	}
	var choices []map[string]json.RawMessage
	if json.Unmarshal(obj["choices"], &choices) != nil || choices == nil {
		return "", false
	}
	changed := false
	for pos, choice := range choices {
		idx := pos
		var n int
		if json.Unmarshal(choice["index"], &n) == nil {
			idx = n
		}
		if e.restoreChoice(idx, choice) {
			changed = true
		}
	}
	if !changed {
		return "", false
	}
	enc, err := encodeJSON(choices)
	if err != nil {
		return "", false
	}
	obj["choices"] = enc
	out, err := encodeJSON(obj)
	if err != nil {
		return "", false
	}
	return string(out), true
}

// restoreChoice restores choices[i].delta.content, or the legacy choices[i].text, of one choice in place. It
// reports whether it found text. A null or missing value is not text and is left as it was.
func (e *eventRelay) restoreChoice(idx int, choice map[string]json.RawMessage) bool {
	var delta map[string]json.RawMessage
	var content *string
	if json.Unmarshal(choice["delta"], &delta) == nil && delta != nil && json.Unmarshal(delta["content"], &content) == nil && content != nil {
		enc, err := encodeJSON(e.restorer(idx, false).Write(*content))
		if err != nil {
			return false
		}
		delta["content"] = enc
		if enc, err := encodeJSON(delta); err == nil {
			choice["delta"] = enc
		}
		return true
	}
	var text *string
	if json.Unmarshal(choice["text"], &text) == nil && text != nil {
		enc, err := encodeJSON(e.restorer(idx, true).Write(*text))
		if err != nil {
			return false
		}
		choice["text"] = enc
		return true
	}
	return false
}

// restorer returns the restorer of a choice, created on first use.
func (e *eventRelay) restorer(idx int, legacy bool) *session.StreamRestorer {
	cs, ok := e.choices[idx]
	if !ok {
		cs = &choiceStream{text: e.sess.NewStreamRestorer(), legacy: legacy}
		e.choices[idx] = cs
	}
	return cs.text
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
		held := cs.text.Flush()
		if held == "" {
			continue
		}
		choice := map[string]any{"index": i}
		if cs.legacy {
			choice["text"] = held
		} else {
			choice["delta"] = map[string]string{"content": held}
		}
		ev := make(map[string]any, len(e.meta)+1)
		for k, v := range e.meta {
			ev[k] = v
		}
		ev["choices"] = []any{choice}
		enc, err := encodeJSON(ev)
		if err != nil {
			return err
		}
		if err := e.line("data: " + string(enc)); err != nil {
			return err
		}
		if err := e.line(""); err != nil {
			return err
		}
	}
	return nil
}
