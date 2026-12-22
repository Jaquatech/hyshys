package proxy

import (
	"encoding/json"
	"strconv"
	"strings"
	"unicode/utf16"

	"hyshys/internal/rules"
)

// isArgumentsField reports whether a segment holds the arguments of a tool call: a JSON document inside a JSON
// string, which can still hold escapes after the outer decode.
func isArgumentsField(field string) bool {
	return field == FieldToolArguments || field == FieldFunctionArguments
}

// escapedArguments anonymizes arguments text that is valid JSON and holds a backslash, so that a value written
// with escapes is found exactly as if it were written literally:
//  1. \uXXXX escapes (and \/) become literal characters where JSON allows that;
//  2. a string literal that still holds escapes (\" \\ \n ...) is checked on its decoded value, and a literal
//     with a match is written again with the placeholders in it;
//  3. the usual scan runs over the whole text, ignoring the literals step 2 already handled.
//
// When nothing matches the text is returned as it was received. Offsets of the matches refer to the rewritten text.
func (s *scrubber) escapedArguments(text string, seg Segment) string {
	t1 := unescapeLiterals(text)
	t2, protected, changed := s.cleanEscapedStrings(t1, seg)

	var kept []rules.Match
	for _, m := range s.find(t2) {
		if overlapsAny(m, protected) {
			continue
		}
		if strings.Contains(m.Value, `\`) {
			// The value is raw JSON text; keep the decoded value so the restore escapes it exactly once.
			var dv string
			if json.Unmarshal([]byte(`"`+m.Value+`"`), &dv) == nil {
				m.Value = dv
			}
		}
		kept = append(kept, m)
	}
	if s.shadow {
		s.countOnly(kept)
		return text
	}
	if len(kept) == 0 && !changed {
		return text
	}
	return s.apply(t2, seg, kept)
}

func overlapsAny(m rules.Match, spans [][2]int) bool {
	for _, sp := range spans {
		if m.Start < sp[1] && sp[0] < m.End {
			return true
		}
	}
	return false
}

// cleanEscapedStrings is step 2: it walks the string literals of the JSON text and anonymizes the decoded value of
// every literal that holds a backslash. It returns the new text, the spans (in the new text) of the literals it
// rewrote, and whether anything was rewritten.
func (s *scrubber) cleanEscapedStrings(text string, seg Segment) (string, [][2]int, bool) {
	var (
		b         strings.Builder
		protected [][2]int
		last      int
		changed   bool
	)
	for i := 0; i < len(text); i++ {
		if text[i] != '"' {
			continue
		}
		j := i + 1
		for j < len(text) && text[j] != '"' {
			if text[j] == '\\' {
				j++
			}
			j++
		}
		if j >= len(text) {
			break
		}
		lit := text[i : j+1]
		start := i
		i = j // the loop moves on past the closing quote
		if !strings.Contains(lit, `\`) {
			continue
		}
		var decoded string
		if json.Unmarshal([]byte(lit), &decoded) != nil {
			continue
		}
		matches := s.find(decoded)
		if len(matches) == 0 {
			continue
		}
		if s.shadow {
			s.countOnly(matches)
			protected = append(protected, [2]int{start, j + 1})
			continue
		}
		enc, err := encodeJSON(applyMatches(decoded, matches, s.sess))
		if err != nil {
			continue
		}
		s.record(seg, matches, start+1)
		b.WriteString(text[last:start])
		protected = append(protected, [2]int{b.Len(), b.Len() + len(enc)})
		b.Write(enc)
		last = j + 1
		changed = true
	}
	if !changed {
		return text, nil, false
	}
	b.WriteString(text[last:])
	return b.String(), protected, true
}

// unescapeLiterals is step 1: \uXXXX escapes and \/ become the literal character, except where JSON needs the
// escape (a quote, a backslash, a control character, a lone surrogate). \\ is one unit, so \\u0040 stays as it is.
func unescapeLiterals(text string) string {
	if !strings.Contains(text, `\`) {
		return text
	}
	var b strings.Builder
	last := 0
	for i := 0; i+1 < len(text); {
		if text[i] != '\\' {
			i++
			continue
		}
		switch text[i+1] {
		case '/':
			b.WriteString(text[last:i])
			b.WriteByte('/')
			i += 2
			last = i
		case 'u':
			if r, n := decodeUnicodeEscape(text[i:]); n > 0 {
				b.WriteString(text[last:i])
				b.WriteRune(r)
				i += n
				last = i
			} else {
				i += 2
			}
		default:
			i += 2
		}
	}
	b.WriteString(text[last:])
	return b.String()
}

// decodeUnicodeEscape reads \uXXXX (or a surrogate pair) at the start of t. n is the length in bytes, 0 when t
// does not start with an escape that may be written literally.
func decodeUnicodeEscape(t string) (rune, int) {
	u, ok := hex4(t)
	if !ok {
		return 0, 0
	}
	if u >= 0xD800 && u < 0xDC00 {
		lo, ok := hex4(t[6:])
		if !ok || !strings.HasPrefix(t[6:], `\u`) || lo < 0xDC00 || lo >= 0xE000 {
			return 0, 0
		}
		return utf16.DecodeRune(u, lo), 12
	}
	if u >= 0xDC00 && u < 0xE000 || u < 0x20 || u == '"' || u == '\\' {
		return 0, 0
	}
	return u, 6
}

// hex4 reads the four hex digits after a leading \u in t.
func hex4(t string) (rune, bool) {
	if len(t) < 6 || t[0] != '\\' || t[1] != 'u' {
		return 0, false
	}
	n, err := strconv.ParseUint(t[2:6], 16, 32)
	if err != nil || strings.ContainsAny(t[2:6], "+-_") {
		return 0, false
	}
	return rune(n), true
}
