package session

import "unicode/utf16"

// This file restores placeholders in text that sits inside a JSON string (the arguments of a tool call). There a
// placeholder may be written literally or with \uXXXX escapes (Go's json.Marshal writes < > & as < >
// &), so the text is matched unit by unit instead of with a plain replacer.

type jsonEntry struct {
	ph      string // the placeholder
	escaped string // its original, escaped as JSON string content
}

type matchState int

const (
	matchNone matchState = iota
	matchPartial
	matchFull
)

// scanJSON restores the placeholders in text and returns the result. A placeholder is found written literally or
// with \uXXXX escapes for any of its characters (hex digits in either case); an escaped backslash (\\) is one
// unit, so \\u003c is literal text and nothing is replaced there. Originals are written as JSON string content.
// Text that is not a placeholder is copied unchanged.
//
// With final false the text may be the start of a stream: a tail that could still become a placeholder (also in
// the middle of an escape) is not scanned but counted in hold, its length in bytes, and left out of the result;
// the caller prepends it to the next chunk. With final true hold is always 0.
func (ix *restoreIndex) scanJSON(text string, final bool) (out string, hold int) {
	if len(ix.jsonEntries) == 0 {
		return text, 0
	}
	var b []byte
	last := 0
	i := 0
	for i < len(text) {
		c := text[i]
		if c != '\\' && !ix.first[c] {
			i++
			continue
		}
		bestEnd, bestEsc := -1, ""
		partial := false
		for _, e := range ix.jsonEntries {
			end, st := matchRendered(text, i, e.ph)
			if st == matchPartial {
				partial = true
				break
			}
			if st == matchFull && bestEnd < 0 {
				bestEnd, bestEsc = end, e.escaped
			}
		}
		if partial && !final {
			return finishScan(b, text, last, i), len(text) - i
		}
		if bestEnd >= 0 {
			b = append(b, text[last:i]...)
			b = append(b, bestEsc...)
			i, last = bestEnd, bestEnd
			continue
		}
		if c == '\\' && i+1 < len(text) && text[i+1] != 'u' {
			i += 2 // an escape such as \\ or \": its second character does not start anything
			continue
		}
		i++
	}
	return finishScan(b, text, last, len(text)), 0
}

// finishScan returns the result: text unchanged when nothing was replaced, else the built bytes plus text[last:end].
func finishScan(b []byte, text string, last, end int) string {
	if b == nil {
		return text[:end]
	}
	return string(append(b, text[last:end]...))
}

// matchRendered compares placeholder ph with text from i, where each character of ph may be written literally or
// as an escape. It returns matchFull and the end index, matchPartial when text ends while still matching, else
// matchNone.
func matchRendered(text string, i int, ph string) (int, matchState) {
	for _, r := range ph {
		if i >= len(text) {
			return i, matchPartial
		}
		n, st := matchRune(text[i:], r)
		switch st {
		case matchNone:
			return 0, matchNone
		case matchPartial:
			return len(text), matchPartial
		}
		i += n
	}
	return i, matchFull
}

// matchRune matches one character r at the start of t in any of its JSON spellings.
func matchRune(t string, r rune) (int, matchState) {
	if n, st := matchSpelling(t, string(r), false); st != matchNone {
		return n, st
	}
	if r == '"' || r == '\\' || r < 0x20 {
		return 0, matchNone // these are only ever written with their own escapes, never as \uXXXX here
	}
	if r == '/' {
		if n, st := matchSpelling(t, `\/`, false); st != matchNone {
			return n, st
		}
	}
	esc := hexEscape(r)
	return matchSpelling(t, esc, true)
}

// hexEscape writes r as \uXXXX (lower case), or as a surrogate pair above the basic plane.
func hexEscape(r rune) string {
	const digits = "0123456789abcdef"
	one := func(u rune) string {
		return string([]byte{'\\', 'u', digits[u>>12&15], digits[u>>8&15], digits[u>>4&15], digits[u&15]})
	}
	if r >= 0x10000 {
		hi, lo := utf16.EncodeRune(r)
		return one(hi) + one(lo)
	}
	return one(r)
}

// matchSpelling compares t with the spelling s; fold ignores the case of ASCII letters.
func matchSpelling(t, s string, fold bool) (int, matchState) {
	m := min(len(t), len(s))
	for k := 0; k < m; k++ {
		a, c := t[k], s[k]
		if fold {
			a, c = lower(a), lower(c)
		}
		if a != c {
			return 0, matchNone
		}
	}
	if len(t) < len(s) {
		return len(t), matchPartial
	}
	return len(s), matchFull
}

func lower(c byte) byte {
	if c >= 'A' && c <= 'Z' {
		return c + 'a' - 'A'
	}
	return c
}
