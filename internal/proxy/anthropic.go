package proxy

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"

	"hyshys/internal/rules"
	"hyshys/internal/session"
)

// The Anthropic Messages format (POST /v1/messages), non-streaming.
//
// Request texts: the top-level "system" (a string, or blocks), and per message the content (a string, or
// blocks): "text" blocks, the "input" of "tool_use" blocks and the "content" of "tool_result" blocks (a string,
// or text blocks). Any other block (image, document, thinking, unknown) stays exactly as received.

// Field kinds of the Anthropic format (see the Field constants in extract.go).
const (
	FieldSystem     = "system"
	FieldToolInput  = "tool_input"
	FieldToolResult = "tool_result"
)

// blocks is a JSON array of content blocks. Only a block that was changed is encoded again; the others keep the
// bytes received.
type blocks struct {
	items   []json.RawMessage
	objs    []map[string]json.RawMessage // decoded blocks; nil when the item is not an object
	touched []bool
	kids    map[int]*blocks // content arrays of tool_result blocks, by block index
	any     bool            // some block (or kid) was changed
}

func openBlocks(raw json.RawMessage) (*blocks, error) {
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, err
	}
	b := &blocks{items: items, objs: make([]map[string]json.RawMessage, len(items)), touched: make([]bool, len(items))}
	for i, it := range items {
		var obj map[string]json.RawMessage
		if json.Unmarshal(it, &obj) == nil {
			b.objs[i] = obj
		}
	}
	return b, nil
}

func (b *blocks) typeOf(i int) string {
	var t string
	if b.objs[i] != nil {
		_ = json.Unmarshal(b.objs[i]["type"], &t)
	}
	return t
}

// set writes value under key into block i.
func (b *blocks) set(i int, key string, value json.RawMessage) {
	b.objs[i][key] = value
	b.touched[i] = true
	b.any = true
}

func (b *blocks) encode() (json.RawMessage, error) {
	for i, t := range b.touched {
		if !t {
			continue
		}
		if kid := b.kids[i]; kid != nil && kid.any {
			enc, err := kid.encode()
			if err != nil {
				return nil, err
			}
			b.objs[i]["content"] = enc
		}
		enc, err := encodeJSON(b.objs[i])
		if err != nil {
			return nil, err
		}
		b.items[i] = enc
	}
	return encodeJSON(b.items)
}

// anthropicMessages is the Anthropic Messages extractor. Unlike the OpenAI one it also reads and writes the
// top-level "system" field, so it holds the request's fields; Encode puts the system back into them.
type anthropicMessages struct {
	fields map[string]json.RawMessage
}

type anthropicDoc struct {
	fields map[string]json.RawMessage
	msgs   []map[string]json.RawMessage
	bodies []*blocks // per message: its content blocks, nil for a string or missing content
	system *blocks   // the system blocks, nil for a string or missing system
	segs   []Segment
	sets   []func(string) error
	hint   string
}

// Open implements Extractor.
func (e anthropicMessages) Open(msgs []map[string]json.RawMessage) (Doc, error) {
	d := &anthropicDoc{fields: e.fields, msgs: msgs, bodies: make([]*blocks, len(msgs))}
	if err := d.openSystem(); err != nil {
		return nil, err
	}
	for i, msg := range msgs {
		if err := d.openContent(i, msg); err != nil {
			return nil, err
		}
	}
	return d, nil
}

func (d *anthropicDoc) add(seg Segment, set func(string) error) {
	d.segs = append(d.segs, seg)
	d.sets = append(d.sets, set)
}

func (d *anthropicDoc) openSystem() error {
	raw := bytes.TrimSpace(d.fields["system"])
	if len(raw) == 0 {
		return nil
	}
	switch raw[0] {
	case '"':
		text, _ := rawString(raw)
		d.add(Segment{Message: -1, Part: -1, Field: FieldSystem, Call: -1, Text: text}, func(t string) error {
			d.fields["system"] = mustEncodeString(t)
			return nil
		})
	case '[':
		b, err := openBlocks(raw)
		if err != nil {
			return err
		}
		d.system = b
		d.scan(b, -1, FieldSystem)
	}
	return nil
}

func (d *anthropicDoc) openContent(i int, msg map[string]json.RawMessage) error {
	raw := bytes.TrimSpace(msg["content"])
	if len(raw) == 0 {
		return nil
	}
	switch raw[0] {
	case '"':
		text, _ := rawString(raw)
		d.add(Segment{Message: i, Part: -1, Field: FieldContent, Call: -1, Text: text}, func(t string) error {
			msg["content"] = mustEncodeString(t)
			return nil
		})
	case '[':
		b, err := openBlocks(raw)
		if err != nil {
			return err
		}
		d.bodies[i] = b
		d.scan(b, i, FieldContent)
	}
	return nil
}

// scan lists the texts of the blocks b of message mi (-1 for the system). textField is the field kind of a text
// block.
func (d *anthropicDoc) scan(b *blocks, mi int, textField string) {
	for j := range b.items {
		j := j
		obj := b.objs[j]
		if obj == nil {
			continue
		}
		switch b.typeOf(j) {
		case "text":
			if text, ok := rawString(obj["text"]); ok {
				d.add(Segment{Message: mi, Part: j, Field: textField, Call: -1, Text: text}, func(t string) error {
					b.set(j, "text", mustEncodeString(t))
					return nil
				})
			}
		case "tool_use":
			if in := bytes.TrimSpace(obj["input"]); len(in) > 0 && mi >= 0 {
				d.add(Segment{Message: mi, Part: j, Field: FieldToolInput, Call: -1, Text: string(in)}, func(t string) error {
					b.set(j, "input", json.RawMessage(t))
					return nil
				})
			}
		case "tool_result":
			if mi < 0 {
				continue
			}
			d.scanResult(b, mi, j)
		}
	}
}

// scanResult lists the texts of the tool_result block j: a string content, or the text blocks of an array.
func (d *anthropicDoc) scanResult(b *blocks, mi, j int) {
	content := bytes.TrimSpace(b.objs[j]["content"])
	if len(content) == 0 {
		return
	}
	switch content[0] {
	case '"':
		text, _ := rawString(content)
		d.add(Segment{Message: mi, Part: j, Field: FieldToolResult, Call: -1, Text: text}, func(t string) error {
			b.set(j, "content", mustEncodeString(t))
			return nil
		})
	case '[':
		kid, err := openBlocks(content)
		if err != nil {
			return
		}
		if b.kids == nil {
			b.kids = make(map[int]*blocks)
		}
		b.kids[j] = kid
		for k := range kid.items {
			k := k
			if kid.typeOf(k) != "text" {
				continue
			}
			if text, ok := rawString(kid.objs[k]["text"]); ok {
				d.add(Segment{Message: mi, Part: j, Field: FieldToolResult, Call: k, Text: text}, func(t string) error {
					kid.set(k, "text", mustEncodeString(t))
					b.touched[j] = true
					b.any = true
					return nil
				})
			}
		}
	}
}

// Segments implements Doc.
func (d *anthropicDoc) Segments() []Segment { return d.segs }

// Replace implements Doc.
func (d *anthropicDoc) Replace(i int, text string) error { return d.sets[i](text) }

// Hint implements Doc.
func (d *anthropicDoc) Hint(text string) { d.hint = text }

// Encode implements Doc: it writes the changed system into the request fields and returns the messages array.
// The hint goes into the top-level system: appended to a string, added as a text block to an array, or set when
// there is no system.
func (d *anthropicDoc) Encode() (json.RawMessage, error) {
	for i, b := range d.bodies {
		if b == nil || !b.any {
			continue
		}
		enc, err := b.encode()
		if err != nil {
			return nil, err
		}
		d.msgs[i]["content"] = enc
	}
	if d.system != nil && d.system.any {
		enc, err := d.system.encode()
		if err != nil {
			return nil, err
		}
		d.fields["system"] = enc
	}
	if d.hint != "" {
		if err := d.addHint(); err != nil {
			return nil, err
		}
	}
	return encodeJSON(d.msgs)
}

func (d *anthropicDoc) addHint() error {
	cur := d.fields["system"]
	if d.system != nil {
		enc, err := d.system.encode()
		if err != nil {
			return err
		}
		var items []json.RawMessage
		if err := json.Unmarshal(enc, &items); err != nil {
			return err
		}
		items = append(items, json.RawMessage(`{"type":"text","text":`+string(mustEncodeString(d.hint))+`}`))
		out, err := encodeJSON(items)
		if err != nil {
			return err
		}
		d.fields["system"] = out
		return nil
	}
	if text, ok := rawString(cur); ok && text != "" {
		d.fields["system"] = mustEncodeString(text + "\n\n" + d.hint)
		return nil
	}
	d.fields["system"] = mustEncodeString(d.hint)
	return nil
}

// mapJSONStrings copies the JSON document doc with f applied to every string value. Keys, numbers and the
// order of keys are kept.
func mapJSONStrings(doc []byte, f func(string) string) ([]byte, error) {
	dec := json.NewDecoder(bytes.NewReader(doc))
	dec.UseNumber()
	var buf bytes.Buffer
	tok, err := dec.Token()
	if err != nil {
		return nil, err
	}
	if err := walkJSON(dec, &buf, tok, f); err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, io.ErrUnexpectedEOF
	}
	return buf.Bytes(), nil
}

func walkJSON(dec *json.Decoder, buf *bytes.Buffer, tok json.Token, f func(string) string) error {
	switch t := tok.(type) {
	case json.Delim:
		closing := byte(']')
		obj := t == '{'
		buf.WriteByte(byte(t))
		if obj {
			closing = '}'
		}
		first := true
		for dec.More() {
			if !first {
				buf.WriteByte(',')
			}
			first = false
			if obj {
				kt, err := dec.Token()
				if err != nil {
					return err
				}
				key, _ := kt.(string)
				buf.Write(mustEncodeString(key))
				buf.WriteByte(':')
			}
			vt, err := dec.Token()
			if err != nil {
				return err
			}
			if err := walkJSON(dec, buf, vt, f); err != nil {
				return err
			}
		}
		if _, err := dec.Token(); err != nil {
			return err
		}
		buf.WriteByte(closing)
	case string:
		buf.Write(mustEncodeString(f(t)))
	case json.Number:
		buf.WriteString(t.String())
	case bool:
		if t {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
	case nil:
		buf.WriteString("null")
	}
	return nil
}

// toolInput anonymizes the JSON text of a tool_use input: every string value is checked on its decoded value, so
// escapes in the received text do not hide a match; keys are not touched. With no match the text is returned as
// it was received. A text that is not JSON is cleaned as plain text.
func (s *scrubber) toolInput(text string, seg Segment) string {
	before := s.hits
	out, err := mapJSONStrings([]byte(text), func(v string) string {
		return s.apply(v, seg, rules.Find(v, s.rules))
	})
	if err != nil {
		s.hits = before
		return s.apply(text, seg, rules.Find(text, s.rules))
	}
	if s.hits == before {
		return text
	}
	return string(out)
}

// scrubMetadata anonymizes metadata.user_id when it is a JSON string, like scrubUser does for the OpenAI user.
func (s *scrubber) scrubMetadata(fields map[string]json.RawMessage) error {
	var md map[string]json.RawMessage
	if json.Unmarshal(fields["metadata"], &md) != nil || md == nil {
		return nil
	}
	text, ok := rawString(md["user_id"])
	if !ok {
		return nil
	}
	out := s.field(text, Segment{Message: -1, Part: -1, Field: "user_id", Call: -1})
	if out == text {
		return nil
	}
	md["user_id"] = mustEncodeString(out)
	enc, err := encodeJSON(md)
	if err != nil {
		return err
	}
	fields["metadata"] = enc
	return nil
}

// restoreAnthropicReply restores the placeholders in the content blocks of a Messages reply: the text of "text"
// blocks and every string value of the input of "tool_use" blocks. Other blocks (thinking, ...) stay as they are.
// It fails when body is not a JSON object, so the caller passes the body through.
func restoreAnthropicReply(body []byte, sess *session.Session) (json.RawMessage, error) {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(body, &obj); err != nil || obj == nil {
		return nil, errNotObject
	}
	b, err := openBlocks(obj["content"])
	if err != nil {
		return encodeJSON(obj) // no content array: nothing to restore
	}
	for j := range b.items {
		switch b.typeOf(j) {
		case "text":
			if text, ok := rawString(b.objs[j]["text"]); ok {
				b.set(j, "text", mustEncodeString(sess.Restore(text)))
			}
		case "tool_use":
			if in := bytes.TrimSpace(b.objs[j]["input"]); len(in) > 0 {
				out, err := mapJSONStrings(in, sess.Restore)
				if err != nil {
					return nil, err
				}
				b.set(j, "input", out)
			}
		}
	}
	if b.any {
		enc, err := b.encode()
		if err != nil {
			return nil, err
		}
		obj["content"] = enc
	}
	return encodeJSON(obj)
}

// writeAnthropicError answers with the Anthropic error shape. Only fixed messages are passed in.
func writeAnthropicError(w http.ResponseWriter, status int, message, typ string) {
	switch {
	case typ == "invalid_request_error" && status == http.StatusRequestEntityTooLarge:
		typ = "request_too_large"
	case typ == "upstream_error", typ == "internal_error":
		typ = "api_error"
	}
	body, _ := json.Marshal(map[string]any{"type": "error", "error": map[string]string{"type": typ, "message": message}})
	writeBody(w, status, "application/json", body)
}

// rejectStream answers a streaming request on /v1/messages: not supported yet, and never forwarded.
var rejectStream = rejection{http.StatusNotImplemented, "invalid_request_error", "streaming is not supported on /v1/messages yet", "not_implemented", "streaming not supported on /v1/messages"}

// debugPayload is the stored original or cleaned payload of a /v1/messages debug request.
type debugPayload struct {
	System   json.RawMessage `json:"system,omitempty"`
	Messages json.RawMessage `json:"messages"`
}
