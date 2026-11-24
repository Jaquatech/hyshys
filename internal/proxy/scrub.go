package proxy

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sort"
	"strings"

	"hyshys/internal/rules"
	"hyshys/internal/session"
	"hyshys/internal/store"
)

// Anonymize replaces every match of rs in text with the placeholder for it in sess.
// It returns the new text and the matches; offsets are byte offsets into the input text.
func Anonymize(text string, rs []rules.Rule, sess *session.Session) (string, []rules.Match) {
	matches := rules.Find(text, rs)
	return applyMatches(text, matches, sess), matches
}

// applyMatches replaces each match (sorted by Start, non-overlapping) with its placeholder in sess.
func applyMatches(text string, matches []rules.Match, sess *session.Session) string {
	if len(matches) == 0 {
		return text
	}
	var b strings.Builder
	last := 0
	for _, m := range matches {
		b.WriteString(text[last:m.Start])
		b.WriteString(sess.Placeholder(m.Label, m.Value))
		last = m.End
	}
	b.WriteString(text[last:])
	return b.String()
}

// chatRequest is a parsed chat request. fields keeps every top-level field as it was sent.
type chatRequest struct {
	fields   map[string]json.RawMessage
	messages []map[string]json.RawMessage
	raw      json.RawMessage // the messages array as received
	model    string
	stream   bool
}

// readChat reads and validates the body. On failure it writes the error answer and returns false.
// rejection is a live request that HysHys refuses before anything is forwarded. Every field is fixed text
// chosen by the code, never request content.
type rejection struct {
	status  int    // HTTP status sent
	typ     string // error type in the answer
	message string // answer text
	class   string // event error class: rejected or not_implemented
	detail  string // event error detail
}

var (
	rejectTooLarge   = rejection{http.StatusRequestEntityTooLarge, "invalid_request_error", "request too large", "rejected", "body too large"}
	rejectUnreadable = rejection{http.StatusBadRequest, "invalid_request_error", "invalid request", "rejected", "body could not be read"}
	rejectNotJSON    = rejection{http.StatusBadRequest, "invalid_request_error", "invalid request", "rejected", "body is not valid JSON"}
	rejectNoMessages = rejection{http.StatusBadRequest, "invalid_request_error", "invalid request", "rejected", "messages missing or empty"}
	rejectBadEntry   = rejection{http.StatusBadRequest, "invalid_request_error", "invalid request", "rejected", "messages contain an invalid entry"}
	rejectProcessing = rejection{http.StatusBadRequest, "invalid_request_error", "invalid request", "rejected", "could not process the request"}
	rejectStreaming  = rejection{http.StatusNotImplemented, "not_implemented", "streaming is not supported yet", "not_implemented", "streaming is not supported yet"}
)

// readChat is parseChat for the debug listener: a refused request is answered and nothing else happens.
func readChat(w http.ResponseWriter, r *http.Request) (*chatRequest, bool) {
	req, rej := parseChat(w, r)
	if rej != nil {
		writeError(w, rej.status, rej.message, rej.typ)
		return nil, false
	}
	return req, true
}

// parseChat reads and validates a chat request body. It writes nothing; a refused request comes back as a
// rejection for the caller to answer. An empty messages list is accepted here (the debug listener keeps that).
func parseChat(w http.ResponseWriter, r *http.Request) (*chatRequest, *rejection) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxRequestBytes))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		return nil, &rejectTooLarge
	}
	if err != nil {
		return nil, &rejectUnreadable
	}

	var fields map[string]json.RawMessage
	if json.Unmarshal(body, &fields) != nil || fields == nil {
		return nil, &rejectNotJSON
	}
	raw := fields["messages"]
	if t := bytes.TrimSpace(raw); len(t) == 0 || t[0] != '[' {
		return nil, &rejectNoMessages
	}
	var messages []map[string]json.RawMessage
	if json.Unmarshal(raw, &messages) != nil {
		return nil, &rejectBadEntry
	}
	for _, msg := range messages {
		if msg == nil {
			return nil, &rejectBadEntry
		}
	}

	req := &chatRequest{fields: fields, messages: messages, raw: raw}
	_ = json.Unmarshal(fields["model"], &req.model) // missing or non-string: stays empty
	var stream bool
	req.stream = json.Unmarshal(fields["stream"], &stream) == nil && stream
	return req, nil
}

// matchRecord describes one match in the debug payload.
type matchRecord struct {
	Message     int    `json:"message"`
	RuleName    string `json:"rule_name"`
	Label       string `json:"label"`
	Placeholder string `json:"placeholder"`
	Start       int    `json:"start"`
	End         int    `json:"end"`
	Value       string `json:"value"`
	Part        *int   `json:"part,omitempty"`
}

// scrubber anonymizes the texts of one request and collects what it found.
type scrubber struct {
	rules   []rules.Rule
	sess    *session.Session
	hits    int                      // total matches
	perRule map[string]store.RuleHit // matches per rule name
	records []matchRecord            // debug payload only; the live path never stores them
}

func newScrubber(rs []rules.Rule, sess *session.Session) *scrubber {
	return &scrubber{rules: rs, sess: sess, perRule: make(map[string]store.RuleHit), records: make([]matchRecord, 0)}
}

// ruleHits returns the hits per rule, sorted by rule name.
func (s *scrubber) ruleHits() []store.RuleHit {
	out := make([]store.RuleHit, 0, len(s.perRule))
	for _, h := range s.perRule {
		out = append(out, h)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// messages anonymizes the message contents in place and returns the encoded messages array.
func (s *scrubber) messages(msgs []map[string]json.RawMessage) (json.RawMessage, error) {
	if err := s.anonymize(msgs); err != nil {
		return nil, err
	}
	return encodeJSON(msgs)
}

// anonymize replaces the values in every message content in place.
func (s *scrubber) anonymize(msgs []map[string]json.RawMessage) error {
	for i, msg := range msgs {
		if err := s.message(i, msg); err != nil {
			return err
		}
	}
	return nil
}

// withHint adds PlaceholderHint to the messages. A first system message with string content gets it
// appended after a blank line; otherwise a new system message is put first.
func withHint(msgs []map[string]json.RawMessage) []map[string]json.RawMessage {
	if len(msgs) > 0 && isStringRole(msgs[0], "system") {
		var text string
		if json.Unmarshal(msgs[0]["content"], &text) == nil {
			if enc, err := encodeJSON(text + "\n\n" + PlaceholderHint); err == nil {
				msgs[0]["content"] = enc
				return msgs
			}
		}
	}
	system := map[string]json.RawMessage{
		"role":    json.RawMessage(`"system"`),
		"content": mustEncodeString(PlaceholderHint),
	}
	return append([]map[string]json.RawMessage{system}, msgs...)
}

// isStringRole reports whether msg has the given role as a JSON string.
func isStringRole(msg map[string]json.RawMessage, role string) bool {
	var r string
	return json.Unmarshal(msg["role"], &r) == nil && r == role
}

// mustEncodeString encodes a constant string; encoding a string cannot fail.
func mustEncodeString(s string) json.RawMessage {
	enc, _ := encodeJSON(s)
	return enc
}

// message anonymizes a string content, or the text parts of an array content.
// Other parts and other content kinds are kept as they are.
func (s *scrubber) message(i int, msg map[string]json.RawMessage) error {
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
		enc, err := encodeJSON(s.text(text, i, -1))
		if err != nil {
			return err
		}
		msg["content"] = enc
	case '[':
		var parts []json.RawMessage
		if err := json.Unmarshal(content, &parts); err != nil {
			return err
		}
		for j, raw := range parts {
			enc, err := s.part(i, j, raw)
			if err != nil {
				return err
			}
			parts[j] = enc
		}
		enc, err := encodeJSON(parts)
		if err != nil {
			return err
		}
		msg["content"] = enc
	}
	return nil
}

// part anonymizes the "text" of a part with "type":"text". Any other part is returned as it was.
func (s *scrubber) part(i, j int, raw json.RawMessage) (json.RawMessage, error) {
	var part map[string]json.RawMessage
	if json.Unmarshal(raw, &part) != nil || part == nil {
		return raw, nil
	}
	var typ string
	if json.Unmarshal(part["type"], &typ) != nil || typ != "text" {
		return raw, nil
	}
	var text string
	if json.Unmarshal(part["text"], &text) != nil {
		return raw, nil
	}
	enc, err := encodeJSON(s.text(text, i, j))
	if err != nil {
		return nil, err
	}
	part["text"] = enc
	return encodeJSON(part)
}

// text anonymizes one text and records its matches. part is the part index, or -1 for plain content.
func (s *scrubber) text(text string, msg, part int) string {
	out, matches := Anonymize(text, s.rules, s.sess)
	s.hits += len(matches)
	for _, m := range matches {
		h := s.perRule[m.Rule]
		h.Name, h.Label = m.Rule, m.Label
		h.Hits++
		s.perRule[m.Rule] = h

		rec := matchRecord{
			Message:     msg,
			RuleName:    m.Rule,
			Label:       m.Label,
			Placeholder: s.sess.Placeholder(m.Label, m.Value),
			Start:       m.Start,
			End:         m.End,
			Value:       m.Value,
		}
		if part >= 0 {
			p := part
			rec.Part = &p
		}
		s.records = append(s.records, rec)
	}
	return out
}
