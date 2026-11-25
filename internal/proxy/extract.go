package proxy

import (
	"bytes"
	"encoding/json"
)

// An Extractor is one request body format. HysHys finds the text it anonymizes with Open, replaces the
// texts with Doc.Replace and writes the messages back with Doc.Encode. Everything else in the request (the
// model, the stream flag, parts that are not text) is kept as it was received.
//
// The interface works on the messages array, not the whole body: the caller keeps the other top-level
// fields. A future body format (the relay mode) can add its own Extractor without changing the scrubber.

// Segment is one text the proxy anonymizes. Message is the index of its message. Part is the index of its
// text part in an array content, or -1 when the content is a string.
type Segment struct {
	Message int
	Part    int
	Text    string
}

// Extractor opens the messages of one body format.
type Extractor interface {
	// Open reads the texts of the messages. It fails when a content has a shape the format does not know.
	Open(messages []map[string]json.RawMessage) (Doc, error)
}

// Doc is an opened messages array.
type Doc interface {
	// Segments lists the texts in document order. Replace takes an index into this list.
	Segments() []Segment
	// Replace sets the text of segment i, encoded into its message.
	Replace(i int, text string) error
	// Hint asks for a system message with the given text (see withHint). Encode adds it.
	Hint(text string)
	// Encode returns the messages array as it is now, with the hint if one was asked for.
	Encode() (json.RawMessage, error)
}

// openAIChat is the OpenAI chat format. A message content is a string, or an array of parts; a part with
// "type":"text" and a string "text" is a segment. Any other part and any other content is kept as it was.
type openAIChat struct{}

// chatDoc is an opened OpenAI messages array.
type chatDoc struct {
	msgs  []map[string]json.RawMessage
	parts [][]json.RawMessage          // per message: the content parts when the content is an array, else nil
	segs  []Segment                    // in document order
	objs  []map[string]json.RawMessage // per segment: the text part as an object, nil for a string content
	hint  string                       // text of the system message to add in Encode; "" for none
}

// Open implements Extractor.
func (openAIChat) Open(msgs []map[string]json.RawMessage) (Doc, error) {
	d := &chatDoc{msgs: msgs, parts: make([][]json.RawMessage, len(msgs))}
	for i, msg := range msgs {
		if err := d.open(i, msg); err != nil {
			return nil, err
		}
	}
	return d, nil
}

// open reads the content of message i.
func (d *chatDoc) open(i int, msg map[string]json.RawMessage) error {
	content := bytes.TrimSpace(msg["content"])
	if len(content) == 0 {
		return nil
	}
	switch content[0] {
	case '"':
		var text string
		if err := json.Unmarshal(content, &text); err != nil {
			return err
		}
		d.add(Segment{Message: i, Part: -1, Text: text}, nil)
	case '[':
		var parts []json.RawMessage
		if err := json.Unmarshal(content, &parts); err != nil {
			return err
		}
		d.parts[i] = parts
		for j, raw := range parts {
			if obj, text, ok := textPart(raw); ok {
				d.add(Segment{Message: i, Part: j, Text: text}, obj)
			}
		}
	}
	return nil
}

func (d *chatDoc) add(seg Segment, obj map[string]json.RawMessage) {
	d.segs = append(d.segs, seg)
	d.objs = append(d.objs, obj)
}

// textPart reads a content part. It is a text part when it is an object with "type":"text" and a string
// "text"; then it returns the object and the text.
func textPart(raw json.RawMessage) (map[string]json.RawMessage, string, bool) {
	var part map[string]json.RawMessage
	if json.Unmarshal(raw, &part) != nil || part == nil {
		return nil, "", false
	}
	var typ string
	if json.Unmarshal(part["type"], &typ) != nil || typ != "text" {
		return nil, "", false
	}
	var text string
	if json.Unmarshal(part["text"], &text) != nil {
		return nil, "", false
	}
	return part, text, true
}

// Segments implements Doc.
func (d *chatDoc) Segments() []Segment {
	return d.segs
}

// Replace implements Doc. A string content is encoded into its message at once; a text part is encoded into
// the part, and the parts array is encoded by Encode.
func (d *chatDoc) Replace(i int, text string) error {
	seg := d.segs[i]
	enc, err := encodeJSON(text)
	if err != nil {
		return err
	}
	if seg.Part < 0 {
		d.msgs[seg.Message]["content"] = enc
		return nil
	}
	obj := d.objs[i]
	obj["text"] = enc
	part, err := encodeJSON(obj)
	if err != nil {
		return err
	}
	d.parts[seg.Message][seg.Part] = part
	return nil
}

// Hint implements Doc.
func (d *chatDoc) Hint(text string) {
	d.hint = text
}

// Encode implements Doc. Array contents are written back first, while the message indexes still match d.parts;
// the hint comes after, so it can be added to the messages.
func (d *chatDoc) Encode() (json.RawMessage, error) {
	for i, parts := range d.parts {
		if parts == nil {
			continue
		}
		enc, err := encodeJSON(parts)
		if err != nil {
			return nil, err
		}
		d.msgs[i]["content"] = enc
	}
	msgs := d.msgs
	if d.hint != "" {
		msgs = withHint(msgs, d.hint)
	}
	return encodeJSON(msgs)
}
