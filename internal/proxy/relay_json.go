package proxy

import (
	"bytes"
	"encoding/json"
	"errors"
	"unicode/utf8"

	"hyshys/internal/rules"
)

// maxJSONDepth is the deepest nesting of arrays and objects the relay accepts.
const maxJSONDepth = 64

var errRelayJSON = errors.New("invalid JSON")

// jsonLeaf is a string or number value in a JSON body: its byte span in the body (a string includes its quotes)
// and the name of its nearest object key.
type jsonLeaf struct {
	start, end int
	key        string
	isString   bool
}

// jsonScanner is a strict RFC 8259 recursive-descent reader. It builds no tree; it only records the leaves.
type jsonScanner struct {
	b      []byte
	pos    int
	leaves []jsonLeaf
}

// scanJSONLeaves checks that body is exactly one JSON value and returns its string and number values in
// order. Object keys are not leaves. Nesting deeper than maxJSONDepth is an error.
func scanJSONLeaves(body []byte) ([]jsonLeaf, error) {
	s := &jsonScanner{b: body}
	s.space()
	if err := s.value("", 0); err != nil {
		return nil, err
	}
	s.space()
	if s.pos != len(s.b) {
		return nil, errRelayJSON
	}
	return s.leaves, nil
}

func (s *jsonScanner) space() {
	for s.pos < len(s.b) {
		switch s.b[s.pos] {
		case ' ', '\t', '\n', '\r':
			s.pos++
		default:
			return
		}
	}
}

func (s *jsonScanner) value(key string, depth int) error {
	if s.pos >= len(s.b) {
		return errRelayJSON
	}
	switch c := s.b[s.pos]; {
	case c == '{':
		return s.object(depth + 1)
	case c == '[':
		return s.array(key, depth+1)
	case c == '"':
		start := s.pos
		if err := s.str(); err != nil {
			return err
		}
		s.leaves = append(s.leaves, jsonLeaf{start: start, end: s.pos, key: key, isString: true})
		return nil
	case c == '-' || (c >= '0' && c <= '9'):
		start := s.pos
		if err := s.number(); err != nil {
			return err
		}
		s.leaves = append(s.leaves, jsonLeaf{start: start, end: s.pos, key: key})
		return nil
	default:
		for _, lit := range []string{"true", "false", "null"} {
			if bytes.HasPrefix(s.b[s.pos:], []byte(lit)) {
				s.pos += len(lit)
				return nil
			}
		}
		return errRelayJSON
	}
}

func (s *jsonScanner) object(depth int) error {
	if depth > maxJSONDepth {
		return errRelayJSON
	}
	s.pos++ // {
	s.space()
	if s.pos < len(s.b) && s.b[s.pos] == '}' {
		s.pos++
		return nil
	}
	for {
		s.space()
		if s.pos >= len(s.b) || s.b[s.pos] != '"' {
			return errRelayJSON
		}
		start := s.pos
		if err := s.str(); err != nil {
			return err
		}
		var key string
		if json.Unmarshal(s.b[start:s.pos], &key) != nil {
			return errRelayJSON
		}
		s.space()
		if s.pos >= len(s.b) || s.b[s.pos] != ':' {
			return errRelayJSON
		}
		s.pos++
		s.space()
		if err := s.value(key, depth); err != nil {
			return err
		}
		s.space()
		if s.pos >= len(s.b) {
			return errRelayJSON
		}
		switch s.b[s.pos] {
		case ',':
			s.pos++
		case '}':
			s.pos++
			return nil
		default:
			return errRelayJSON
		}
	}
}

// array visits the elements with the key of the array itself.
func (s *jsonScanner) array(key string, depth int) error {
	if depth > maxJSONDepth {
		return errRelayJSON
	}
	s.pos++ // [
	s.space()
	if s.pos < len(s.b) && s.b[s.pos] == ']' {
		s.pos++
		return nil
	}
	for {
		s.space()
		if err := s.value(key, depth); err != nil {
			return err
		}
		s.space()
		if s.pos >= len(s.b) {
			return errRelayJSON
		}
		switch s.b[s.pos] {
		case ',':
			s.pos++
		case ']':
			s.pos++
			return nil
		default:
			return errRelayJSON
		}
	}
}

// str advances over a string literal, including both quotes, and checks escapes, control characters and UTF-8.
func (s *jsonScanner) str() error {
	s.pos++ // opening quote
	for s.pos < len(s.b) {
		c := s.b[s.pos]
		switch {
		case c == '"':
			s.pos++
			return nil
		case c < 0x20:
			return errRelayJSON
		case c == '\\':
			s.pos++
			if s.pos >= len(s.b) {
				return errRelayJSON
			}
			switch s.b[s.pos] {
			case '"', '\\', '/', 'b', 'f', 'n', 'r', 't':
				s.pos++
			case 'u':
				if s.pos+4 >= len(s.b) {
					return errRelayJSON
				}
				for _, h := range s.b[s.pos+1 : s.pos+5] {
					if !isHex(h) {
						return errRelayJSON
					}
				}
				s.pos += 5
			default:
				return errRelayJSON
			}
		case c < utf8.RuneSelf:
			s.pos++
		default:
			r, n := utf8.DecodeRune(s.b[s.pos:])
			if r == utf8.RuneError && n == 1 {
				return errRelayJSON
			}
			s.pos += n
		}
	}
	return errRelayJSON
}

func isHex(c byte) bool {
	return c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

func (s *jsonScanner) digits() bool {
	n := 0
	for s.pos < len(s.b) && s.b[s.pos] >= '0' && s.b[s.pos] <= '9' {
		s.pos++
		n++
	}
	return n > 0
}

// number advances over a number literal: -? int frac? exp?, no leading zeros.
func (s *jsonScanner) number() error {
	if s.b[s.pos] == '-' {
		s.pos++
	}
	if s.pos >= len(s.b) {
		return errRelayJSON
	}
	if s.b[s.pos] == '0' {
		s.pos++
	} else if !s.digits() {
		return errRelayJSON
	}
	if s.pos < len(s.b) && s.b[s.pos] == '.' {
		s.pos++
		if !s.digits() {
			return errRelayJSON
		}
	}
	if s.pos < len(s.b) && (s.b[s.pos] == 'e' || s.b[s.pos] == 'E') {
		s.pos++
		if s.pos < len(s.b) && (s.b[s.pos] == '+' || s.b[s.pos] == '-') {
			s.pos++
		}
		if !s.digits() {
			return errRelayJSON
		}
	}
	return nil
}

// cleanJSONBody replaces the personal values in every string and number of body, one value at a time, and
// returns the new body. Everything else keeps the bytes it had. Matches are counted and recorded in sc.
// Placeholders come from sc's session. An error means body is not one valid JSON value.
func cleanJSONBody(body []byte, sc *scrubber) ([]byte, error) {
	leaves, err := scanJSONLeaves(body)
	if err != nil {
		return nil, err
	}
	var out []byte // allocated on the first change
	last := 0
	for _, lf := range leaves {
		repl, changed := cleanLeaf(body, lf, sc)
		if !changed {
			continue
		}
		if out == nil {
			out = make([]byte, 0, len(body)+64)
		}
		out = append(out, body[last:lf.start]...)
		out = append(out, repl...)
		last = lf.end
	}
	if out == nil {
		return body, nil
	}
	return append(out, body[last:]...), nil
}

// cleanLeaf returns the replacement for one value and whether it changed.
func cleanLeaf(body []byte, lf jsonLeaf, sc *scrubber) ([]byte, bool) {
	var value string
	if lf.isString {
		if json.Unmarshal(body[lf.start:lf.end], &value) != nil || value == "" {
			return nil, false
		}
	} else {
		value = string(body[lf.start:lf.end])
	}

	// The rules see the value as it would stand in a JSON document, so field names count as context.
	var prefix string
	if lf.key != "" {
		if k, err := encodeJSON(lf.key); err == nil {
			prefix = string(k) + ": "
		}
	}
	text := prefix
	if lf.isString {
		text += `"` + value + `"`
	} else {
		text += value
	}
	lo := len(prefix)
	if lf.isString {
		lo++
	}
	hi := lo + len(value)

	var inside []rules.Match
	for _, m := range sc.find(text) {
		if m.Start >= lo && m.End <= hi {
			m.Start -= lo
			m.End -= lo
			inside = append(inside, m)
		}
	}
	if len(inside) == 0 {
		return nil, false
	}

	if !lf.isString {
		// A number is replaced only when one match is the whole literal.
		if len(inside) != 1 || inside[0].Start != 0 || inside[0].End != len(value) {
			return nil, false
		}
		if sc.shadow {
			sc.countOnly(inside)
			return nil, false
		}
		sc.record(Segment{Message: -1, Part: -1, Field: lf.key, Call: -1}, inside, 0)
		enc, err := encodeJSON(sc.sess.Placeholder(inside[0].Label, inside[0].Value))
		return enc, err == nil
	}
	if sc.shadow {
		sc.countOnly(inside)
		return nil, false
	}
	cleaned := applyMatches(value, inside, sc.sess)
	sc.record(Segment{Message: -1, Part: -1, Field: lf.key, Call: -1}, inside, 0)
	enc, err := encodeJSON(cleaned)
	return enc, err == nil
}
