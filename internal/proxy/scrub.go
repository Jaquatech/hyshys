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
	rawBody  []byte          // the entire request body as received (forwarded unchanged in shadow mode)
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
)

// parseChat reads and validates a chat request body. It writes nothing; a refused request comes back as a
// rejection for the caller to answer. An empty messages list is accepted here (the debug listener keeps that).
func parseChat(w http.ResponseWriter, r *http.Request, defaultStream bool) (*chatRequest, *rejection) {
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

	req := &chatRequest{fields: fields, messages: messages, raw: raw, rawBody: body, stream: defaultStream}
	_ = json.Unmarshal(fields["model"], &req.model) // missing or non-string: stays empty
	var stream *bool
	if json.Unmarshal(fields["stream"], &stream) == nil && stream != nil {
		req.stream = *stream
	}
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
	Field       string `json:"field,omitempty"`
	Call        *int   `json:"call,omitempty"`
}

// scrubber anonymizes the texts of one request and collects what it found.
// In shadow mode it only counts matches and context-rejected candidates without modifying text or touching a session.
type scrubber struct {
	rules    []rules.Rule
	sess     *session.Session
	shadow   bool
	hits     int                      // total matches
	perRule  map[string]store.RuleHit // matches per rule name
	rejected map[string]int           // shadow mode: context-rejected candidate counts per rule name
	records  []matchRecord            // debug payload only; the live path never stores them
}

func newScrubber(rs []rules.Rule, sess *session.Session) *scrubber {
	return &scrubber{rules: rs, sess: sess, perRule: make(map[string]store.RuleHit), records: make([]matchRecord, 0)}
}

func newShadowScrubber(rs []rules.Rule) *scrubber {
	return &scrubber{
		rules:    rs,
		shadow:   true,
		perRule:  make(map[string]store.RuleHit),
		rejected: make(map[string]int),
	}
}

// find runs the detector rules on text. In shadow mode it also records per-rule context-rejected counts.
func (s *scrubber) find(text string) []rules.Match {
	if !s.shadow {
		return rules.Find(text, s.rules)
	}
	matches, stats := rules.FindDetailed(text, s.rules)
	for _, st := range stats {
		if st.ContextRejected > 0 {
			s.rejected[st.Name] += st.ContextRejected
		}
	}
	return matches
}

// countOnly records match counts per rule without creating placeholders or debug records.
func (s *scrubber) countOnly(matches []rules.Match) {
	s.hits += len(matches)
	for _, m := range matches {
		h := s.perRule[m.Rule]
		h.Name, h.Label = m.Rule, m.Label
		h.Hits++
		s.perRule[m.Rule] = h
	}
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

// scrub anonymizes every segment of doc in order and records the matches.
func (s *scrubber) scrub(doc Doc) error {
	for i, seg := range doc.Segments() {
		if err := doc.Replace(i, s.field(seg.Text, seg)); err != nil {
			return err
		}
	}
	return nil
}

// scrubUser anonymizes the top-level "user" field when it is a JSON string and writes it back; any other
// value is left as it was. Its matches are recorded with message -1.
func (s *scrubber) scrubUser(fields map[string]json.RawMessage) error {
	text, ok := rawString(fields["user"])
	if !ok {
		return nil
	}
	out := s.field(text, Segment{Message: -1, Part: -1, Field: "user", Call: -1})
	if out == text {
		return nil
	}
	enc, err := encodeJSON(out)
	if err != nil {
		return err
	}
	fields["user"] = enc
	return nil
}

// withHint adds the hint text as a system message to the messages. A first system message with string content
// gets it appended after a blank line; otherwise a new system message is put first.
func withHint(msgs []map[string]json.RawMessage, hint string) []map[string]json.RawMessage {
	if len(msgs) > 0 && isStringRole(msgs[0], "system") {
		var text string
		if json.Unmarshal(msgs[0]["content"], &text) == nil {
			if enc, err := encodeJSON(text + "\n\n" + hint); err == nil {
				msgs[0]["content"] = enc
				return msgs
			}
		}
	}
	system := map[string]json.RawMessage{
		"role":    json.RawMessage(`"system"`),
		"content": mustEncodeString(hint),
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

// text anonymizes one text and records its matches. part is the part index, or -1 for plain content.
func (s *scrubber) text(text string, msg, part int) string {
	return s.field(text, Segment{Message: msg, Part: part, Field: FieldContent, Call: -1})
}

// nameSafe removes the characters the OpenAI API does not allow in a message name.
func nameSafe(placeholder string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '_', r == '-':
			return r
		}
		return -1
	}, placeholder)
}

// field anonymizes one text of the place described by seg (its Text is ignored) and records its matches.
// In a name field a value becomes its placeholder without the characters a name may not hold; that form is
// registered as an alias, so it restores to the same original.
func (s *scrubber) field(text string, seg Segment) string {
	if seg.Field == FieldToolInput {
		return s.toolInput(text, seg)
	}
	if isArgumentsField(seg.Field) && strings.Contains(text, `\`) && json.Valid([]byte(text)) {
		return s.escapedArguments(text, seg)
	}
	return s.apply(text, seg, s.find(text))
}

// apply replaces the matches in text with placeholders and records them.
// In shadow mode it only counts matches and returns text unchanged.
func (s *scrubber) apply(text string, seg Segment, matches []rules.Match) string {
	if s.shadow {
		s.countOnly(matches)
		return text
	}
	out := text
	if len(matches) > 0 {
		if seg.Field == FieldName {
			var b strings.Builder
			last := 0
			for _, m := range matches {
				ph := s.sess.Placeholder(m.Label, m.Value)
				alias := nameSafe(ph)
				s.sess.Alias(ph, alias)
				b.WriteString(text[last:m.Start])
				b.WriteString(alias)
				last = m.End
			}
			b.WriteString(text[last:])
			out = b.String()
		} else {
			out = applyMatches(text, matches, s.sess)
		}
	}
	s.record(seg, matches, 0)
	return out
}

// record counts the matches and, for the debug payload, keeps a record of each; base is added to the offsets.
func (s *scrubber) record(seg Segment, matches []rules.Match, base int) {
	msg, part := seg.Message, seg.Part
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
			Start:       base + m.Start,
			End:         base + m.End,
			Value:       m.Value,
			Field:       seg.Field,
		}
		if part >= 0 {
			p := part
			rec.Part = &p
		}
		if seg.Call >= 0 {
			c := seg.Call
			rec.Call = &c
		}
		s.records = append(s.records, rec)
	}
}
