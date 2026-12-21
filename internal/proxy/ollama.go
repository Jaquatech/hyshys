package proxy

import (
	"bytes"
	"encoding/json"
	"errors"
	"mime"
	"net/http"

	"hyshys/internal/session"
)

// The native Ollama chat format (POST /api/chat), NDJSON streaming (default) or non-streaming ("stream": false).
// The NDJSON stream relay lives in ollama_stream.go.
//
// Request texts: each message's "content" (a JSON string; null/missing skipped; other types rejected) and
// "tool_calls[].function.arguments" (JSON object/array values scrubbed via mapJSONStrings without touching keys,
// or JSON string values scrubbed as text). "thinking", "images", "tool_name" and other fields pass through untouched.

var ollamaWire = wire{
	path:              ollamaChatPath,
	events:            newOllamaRelay,
	open:              func(_ *handler, _ *chatRequest) Extractor { return ollamaChat{} },
	top:               func(_ *scrubber, _ map[string]json.RawMessage) error { return nil },
	restore:           restoreOllamaReply,
	fail:              writeOllamaError,
	defaultStream:     true,
	isStream:          isOllamaStream,
	streamContentType: "application/x-ndjson",
	original:          func(req *chatRequest) string { return string(req.raw) },
	cleaned:           func(_ *chatRequest, messages json.RawMessage) string { return string(messages) },
}

// isOllamaStream reports whether a 2xx /api/chat response should be relayed line by line as NDJSON.
func isOllamaStream(resp *http.Response) bool {
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		return true
	}
	mt, _, err := mime.ParseMediaType(ct)
	if err != nil {
		return false
	}
	return mt == "application/x-ndjson" || mt == "application/ndjson" || mt == "application/json"
}

// writeOllamaError answers with Ollama's {"error": "..."} shape. Only fixed messages are passed in.
func writeOllamaError(w http.ResponseWriter, status int, message, _ string) {
	body, _ := json.Marshal(map[string]string{"error": message})
	writeBody(w, status, "application/json", body)
}

type ollamaChat struct{}

type ollamaDoc struct {
	msgs []map[string]json.RawMessage
	segs []Segment
	sets []func(string) error
	hint string
}

// Open implements Extractor for the Ollama /api/chat messages array.
func (ollamaChat) Open(msgs []map[string]json.RawMessage) (Doc, error) {
	d := &ollamaDoc{msgs: msgs}
	for i, msg := range msgs {
		if err := d.openContent(i, msg); err != nil {
			return nil, err
		}
		d.openToolCalls(i, msg)
	}
	return d, nil
}

func (d *ollamaDoc) add(seg Segment, set func(string) error) {
	d.segs = append(d.segs, seg)
	d.sets = append(d.sets, set)
}

func (d *ollamaDoc) openContent(i int, msg map[string]json.RawMessage) error {
	raw := bytes.TrimSpace(msg["content"])
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return nil
	}
	if raw[0] != '"' {
		return errors.New("ollama content must be a string")
	}
	var text string
	if err := json.Unmarshal(raw, &text); err != nil {
		return err
	}
	d.add(Segment{Message: i, Part: -1, Field: FieldContent, Call: -1, Text: text}, func(t string) error {
		msg["content"] = mustEncodeString(t)
		return nil
	})
	return nil
}

func (d *ollamaDoc) openToolCalls(i int, msg map[string]json.RawMessage) {
	var calls []map[string]json.RawMessage
	if json.Unmarshal(msg["tool_calls"], &calls) != nil || calls == nil {
		return
	}
	for j := range calls {
		j := j
		if calls[j] == nil {
			continue
		}
		var fn map[string]json.RawMessage
		if json.Unmarshal(calls[j]["function"], &fn) != nil || fn == nil {
			continue
		}
		args := bytes.TrimSpace(fn["arguments"])
		if len(args) == 0 || bytes.Equal(args, []byte("null")) {
			continue
		}
		if args[0] == '{' || args[0] == '[' {
			d.add(Segment{Message: i, Part: -1, Field: FieldToolInput, Call: j, Text: string(args)}, func(t string) error {
				return setOllamaToolArguments(msg, calls, j, fn, json.RawMessage(t))
			})
		} else if s, ok := rawString(args); ok {
			d.add(Segment{Message: i, Part: -1, Field: FieldToolArguments, Call: j, Text: s}, func(t string) error {
				return setOllamaToolArguments(msg, calls, j, fn, mustEncodeString(t))
			})
		}
	}
}

func setOllamaToolArguments(msg map[string]json.RawMessage, calls []map[string]json.RawMessage, j int, fn map[string]json.RawMessage, val json.RawMessage) error {
	fn["arguments"] = val
	fnEnc, err := encodeJSON(fn)
	if err != nil {
		return err
	}
	calls[j]["function"] = fnEnc
	callsEnc, err := encodeJSON(calls)
	if err != nil {
		return err
	}
	msg["tool_calls"] = callsEnc
	return nil
}

// Segments implements Doc.
func (d *ollamaDoc) Segments() []Segment { return d.segs }

// Replace implements Doc.
func (d *ollamaDoc) Replace(i int, text string) error { return d.sets[i](text) }

// Hint implements Doc.
func (d *ollamaDoc) Hint(text string) { d.hint = text }

// Encode implements Doc.
func (d *ollamaDoc) Encode() (json.RawMessage, error) {
	out := d.msgs
	if d.hint != "" {
		out = withHint(out, d.hint)
	}
	return encodeJSON(out)
}

// restoreOllamaReply restores placeholders in a non-streaming /api/chat JSON reply.
func restoreOllamaReply(body []byte, sess *session.Session) (json.RawMessage, error) {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(body, &obj); err != nil || obj == nil {
		return nil, errNotObject
	}
	changed, err := restoreOllamaMessage(obj, sess)
	if err != nil {
		return nil, err
	}
	if !changed {
		return encodeJSON(obj)
	}
	return encodeJSON(obj)
}

// restoreOllamaMessage restores message.content and message.tool_calls[].function.arguments, leaving thinking untouched.
func restoreOllamaMessage(obj map[string]json.RawMessage, sess *session.Session) (bool, error) {
	var msg map[string]json.RawMessage
	if json.Unmarshal(obj["message"], &msg) != nil || msg == nil {
		return false, nil
	}
	changed := false
	var s *string
	if json.Unmarshal(msg["content"], &s) == nil && s != nil {
		out := sess.Restore(*s)
		if out != *s {
			msg["content"] = mustEncodeString(out)
			changed = true
		}
	}
	tcChanged, err := restoreOllamaToolCalls(msg, sess)
	if err != nil {
		return false, err
	}
	if tcChanged {
		changed = true
	}
	if changed {
		enc, err := encodeJSON(msg)
		if err != nil {
			return false, err
		}
		obj["message"] = enc
	}
	return changed, nil
}

// restoreOllamaToolCalls restores function.arguments inside msg["tool_calls"], supporting both JSON object/array
// arguments and string-encoded JSON/text arguments.
func restoreOllamaToolCalls(msg map[string]json.RawMessage, sess *session.Session) (bool, error) {
	raw, ok := msg["tool_calls"]
	if !ok {
		return false, nil
	}
	var calls []map[string]json.RawMessage
	if json.Unmarshal(raw, &calls) != nil || calls == nil {
		return false, nil
	}
	changed := false
	for i, call := range calls {
		if call == nil {
			continue
		}
		var fn map[string]json.RawMessage
		if json.Unmarshal(call["function"], &fn) != nil || fn == nil {
			continue
		}
		args := bytes.TrimSpace(fn["arguments"])
		if len(args) == 0 || bytes.Equal(args, []byte("null")) {
			continue
		}
		if args[0] == '{' || args[0] == '[' {
			out, err := mapJSONStrings(args, sess.Restore)
			if err != nil {
				return false, err
			}
			if !bytes.Equal(out, args) {
				fn["arguments"] = out
				enc, err := encodeJSON(fn)
				if err != nil {
					return false, err
				}
				calls[i]["function"] = enc
				changed = true
			}
		} else {
			var next json.RawMessage
			if err := restoreArguments(call["function"], sess, func(v json.RawMessage) { next = v }); err != nil {
				return false, err
			}
			if next != nil && !bytes.Equal(next, call["function"]) {
				calls[i]["function"] = next
				changed = true
			}
		}
	}
	if !changed {
		return false, nil
	}
	enc, err := encodeJSON(calls)
	if err != nil {
		return false, err
	}
	msg["tool_calls"] = enc
	return true, nil
}
