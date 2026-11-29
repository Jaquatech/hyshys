package proxy

import (
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strings"

	"hyshys/internal/session"
	"hyshys/internal/store"
)

// The Anthropic streaming relay. A reply is a sequence of events, each an "event: <name>" line, a "data: <json>"
// line and a blank line; the kind is the JSON "type". Only the text of "text" blocks (text_delta) and the input of
// "tool_use" blocks (input_json_delta) is restored, one restorer per block index. Every other block and delta
// (thinking, signature, citations, server_tool_use, unknown types) and every other event passes through byte for
// byte: the client sends those blocks back on the next turn and the request side does not clean them, so a restored
// value in them would reach the provider.

// anthropicBlock is the restore state of one open content block. r is nil for a block that is never restored.
type anthropicBlock struct {
	kind string // the block type from content_block_start
	r    *session.StreamRestorer
}

// anthropicRelay implements streamRelay for the Messages format.
type anthropicRelay struct {
	w      http.ResponseWriter
	sess   *session.Session
	lines  []string // the lines of the event being read; nothing is written before its data line is known
	blocks map[int]*anthropicBlock

	errClass, errDetail string // set by an error event
}

func newAnthropicRelay(w http.ResponseWriter, sess *session.Session) streamRelay {
	return &anthropicRelay{w: w, sess: sess, blocks: make(map[int]*anthropicBlock)}
}

func (a *anthropicRelay) outcome() (string, string) { return a.errClass, a.errDetail }

// handle collects the lines of an event and processes it at its blank line.
func (a *anthropicRelay) handle(line string) error {
	if line != "" {
		a.lines = append(a.lines, line)
		return nil
	}
	lines := a.lines
	a.lines = nil
	if len(lines) == 0 {
		return a.write([]string{""})
	}
	return a.event(lines, true)
}

// end writes the text still held back, in index order, once. A clean end first writes an event that was read but
// not closed by a blank line; a broken stream drops it.
func (a *anthropicRelay) end(broken bool) error {
	lines := a.lines
	a.lines = nil
	if len(lines) > 0 && !broken {
		if err := a.event(lines, false); err != nil {
			return err
		}
	}
	return a.flushAll()
}

// event writes one event, rewritten when it carries restored text.
func (a *anthropicRelay) event(lines []string, blank bool) error {
	at, n := -1, 0
	for i, l := range lines {
		if strings.HasPrefix(l, "data:") {
			at = i
			n++
		}
	}
	out := lines
	if n == 1 {
		payload := strings.TrimPrefix(strings.TrimPrefix(lines[at], "data:"), " ")
		data, changed, err := a.restore(payload)
		if err != nil {
			return err
		}
		if changed {
			out = append([]string{}, lines...)
			out[at] = "data: " + data
		}
	}
	if blank {
		out = append(append([]string{}, out...), "")
	}
	return a.write(out)
}

// write sends lines and flushes, so the client gets them at once.
func (a *anthropicRelay) write(lines []string) error {
	if _, err := io.WriteString(a.w, strings.Join(lines, "\n")+"\n"); err != nil {
		return err
	}
	if f, ok := a.w.(http.Flusher); ok {
		f.Flush()
	}
	return nil
}

// restore handles the data of one event. It writes the held text that has to come before the event, and returns
// the event's new data and whether it changed.
func (a *anthropicRelay) restore(payload string) (string, bool, error) {
	var obj map[string]json.RawMessage
	if json.Unmarshal([]byte(payload), &obj) != nil || obj == nil {
		return "", false, nil
	}
	var typ string
	_ = json.Unmarshal(obj["type"], &typ)
	var idx int
	_ = json.Unmarshal(obj["index"], &idx)
	switch typ {
	case "content_block_start":
		return a.start(obj, idx)
	case "content_block_delta":
		return a.delta(obj, idx)
	case "content_block_stop":
		err := a.flushBlock(idx)
		delete(a.blocks, idx)
		return "", false, err
	case "message_stop":
		return "", false, a.flushAll()
	case "error":
		if err := a.flushAll(); err != nil {
			return "", false, err
		}
		a.errClass = statusError(http.StatusInternalServerError)
		a.errDetail = store.TruncateDetail(jsonErrorMessage([]byte(payload)))
		if a.errDetail == "" {
			a.errDetail = "upstream sent an error event"
		}
	}
	return "", false, nil
}

// start opens the state of a block. Text already in a text block goes through its restorer.
func (a *anthropicRelay) start(obj map[string]json.RawMessage, idx int) (string, bool, error) {
	var cb map[string]json.RawMessage
	if json.Unmarshal(obj["content_block"], &cb) != nil || cb == nil {
		return "", false, nil
	}
	if err := a.flushBlock(idx); err != nil { // a block index opened twice: the old one ends here
		return "", false, err
	}
	var kind string
	_ = json.Unmarshal(cb["type"], &kind)
	b := &anthropicBlock{kind: kind}
	switch kind {
	case "text":
		b.r = a.sess.NewStreamRestorer()
	case "tool_use":
		b.r = a.sess.NewJSONStreamRestorer()
	}
	a.blocks[idx] = b
	if kind != "text" {
		return "", false, nil
	}
	return replaceString(obj, "content_block", cb, "text", b.r)
}

// delta restores a text_delta of a text block and an input_json_delta of a tool_use block.
func (a *anthropicRelay) delta(obj map[string]json.RawMessage, idx int) (string, bool, error) {
	b := a.blocks[idx]
	if b == nil || b.r == nil {
		return "", false, nil
	}
	var d map[string]json.RawMessage
	if json.Unmarshal(obj["delta"], &d) != nil || d == nil {
		return "", false, nil
	}
	var typ string
	_ = json.Unmarshal(d["type"], &typ)
	switch {
	case typ == "text_delta" && b.kind == "text":
		return replaceString(obj, "delta", d, "text", b.r)
	case typ == "input_json_delta" && b.kind == "tool_use":
		return replaceString(obj, "delta", d, "partial_json", b.r)
	}
	return "", false, nil
}

// replaceString runs inner[field], when it is a string, through r and puts the result back: inner into
// obj[key], obj as the new data. It reports false when the text came out as it went in.
func replaceString(obj map[string]json.RawMessage, key string, inner map[string]json.RawMessage, field string, r *session.StreamRestorer) (string, bool, error) {
	var s *string
	if json.Unmarshal(inner[field], &s) != nil || s == nil {
		return "", false, nil
	}
	out := r.Write(*s)
	if out == *s {
		return "", false, nil
	}
	enc, err := encodeJSON(out)
	if err != nil {
		return "", false, nil
	}
	inner[field] = enc
	if enc, err = encodeJSON(inner); err != nil {
		return "", false, nil
	}
	obj[key] = enc
	data, err := encodeJSON(obj)
	if err != nil {
		return "", false, nil
	}
	return string(data), true, nil
}

// flushBlock writes the held text of block idx as one extra content_block_delta event of the block's delta type.
func (a *anthropicRelay) flushBlock(idx int) error {
	b := a.blocks[idx]
	if b == nil || b.r == nil {
		return nil
	}
	held := b.r.Flush()
	if held == "" {
		return nil
	}
	type heldDelta struct {
		Type        string `json:"type"`
		Text        string `json:"text,omitempty"`
		PartialJSON string `json:"partial_json,omitempty"`
	}
	delta := heldDelta{Type: "text_delta", Text: held}
	if b.kind == "tool_use" {
		delta = heldDelta{Type: "input_json_delta", PartialJSON: held}
	}
	data, err := encodeJSON(struct {
		Type  string    `json:"type"`
		Index int       `json:"index"`
		Delta heldDelta `json:"delta"`
	}{"content_block_delta", idx, delta})
	if err != nil {
		return nil
	}
	return a.write([]string{"event: content_block_delta", "data: " + string(data), ""})
}

// flushAll writes the held text of every open block in index order and closes them, so it writes at most once.
func (a *anthropicRelay) flushAll() error {
	idx := make([]int, 0, len(a.blocks))
	for i := range a.blocks {
		idx = append(idx, i)
	}
	sort.Ints(idx)
	for _, i := range idx {
		err := a.flushBlock(i)
		delete(a.blocks, i)
		if err != nil {
			return err
		}
	}
	return nil
}
