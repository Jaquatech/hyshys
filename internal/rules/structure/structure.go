// Package structure finds the field name that governs a value in structured text (tier T2, 05-smarter-detection.md):
// the key of a JSON member (also inside an escaped JSON string), of key=value and key: value, the tag of
// <key>value</key>, and the column header of a CSV or markdown table row. The names feed the context matcher as
// keywords. There is no parser: every look-back is bounded.
package structure

import (
	"strings"
	"unicode/utf8"
)

// Bounds of the look-back. The key forms look at most maxBack bytes back and never leave the value's line. A table
// header is the exception to the line rule: it is found by walking up the rows of the table, at most maxTableRows
// rows and maxTableBytes bytes, and a row is read only up to maxRowBytes before the value.
const (
	maxBack       = 200
	maxKeyBytes   = 100
	maxRowBytes   = 1024
	maxTableRows  = 64
	maxTableBytes = 16 << 10
)

// FieldNames returns the names that govern the value that starts at text[start]: the key of a key/value pair
// directly in front of it, else the tag of an element it is the content of, and the header of its column when it
// sits in a CSV or markdown table row. The result is empty when there is none. Names are returned as written.
func FieldNames(text string, start int) []string {
	if start <= 0 || start > len(text) {
		return nil
	}
	var out []string
	if k := keyBefore(text, start); k != "" {
		out = append(out, k)
	} else if k := tagBefore(text, start); k != "" {
		out = append(out, k)
	}
	if k := columnHeader(text, start); k != "" {
		out = append(out, k)
	}
	return out
}

// lineStart returns the offset where the line of text[at] starts, looking back at most limit bytes (the result is
// then not the real line start, but the horizon).
func lineStart(text string, at, limit int) int {
	lo := at - limit
	if lo < 0 {
		lo = 0
	}
	if i := strings.LastIndexByte(text[lo:at], '\n'); i >= 0 {
		return lo + i + 1
	}
	return lo
}

func isQuoteish(c byte) bool { return c == '"' || c == '\'' || c == '\\' }

// isKeyByte: the bytes of an unquoted key. Bytes of multi-byte characters count, so "Näyttö" is a key.
func isKeyByte(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' ||
		c == '_' || c == '-' || c == '.' || c >= utf8.RuneSelf
}

// keyBefore reads  key<sep>value  backwards from start, with sep ':' or '=', optional spaces around it, an
// optional quote in front of the value and an optional quote around the key ("key": "value", \"key\": \"value\",
// key=value, key: value).
func keyBefore(text string, start int) string {
	floor := lineStart(text, start, maxBack)
	i := start
	for i > floor && isQuoteish(text[i-1]) { // opening quote of the value, possibly escaped
		i--
	}
	for i > floor && (text[i-1] == ' ' || text[i-1] == '\t') {
		i--
	}
	if i <= floor || (text[i-1] != ':' && text[i-1] != '=') {
		return ""
	}
	i--
	for i > floor && (text[i-1] == ' ' || text[i-1] == '\t') {
		i--
	}
	if i <= floor {
		return ""
	}
	end := i
	if isQuoteish(text[i-1]) { // quoted key: everything back to the opening quote
		for i > floor && isQuoteish(text[i-1]) {
			i--
		}
		end = i
		for i > floor && !isQuoteish(text[i-1]) && end-i < maxKeyBytes {
			i--
		}
		if i == floor || end-i >= maxKeyBytes {
			return ""
		}
	} else {
		for i > floor && isKeyByte(text[i-1]) && end-i < maxKeyBytes {
			i--
		}
	}
	if i == end || end-i >= maxKeyBytes {
		return ""
	}
	key := text[i:end]
	for len(key) > 0 && !utf8.RuneStart(key[0]) { // a cut inside a multi-byte character
		key = key[1:]
	}
	return strings.TrimSpace(key)
}

// tagBefore reads <tag>value: the value is the content of an element whose opening tag ends right before it.
func tagBefore(text string, start int) string {
	floor := lineStart(text, start, maxBack)
	i := start
	for i > floor && (text[i-1] == ' ' || text[i-1] == '\t') {
		i--
	}
	if i <= floor || text[i-1] != '>' {
		return ""
	}
	gt := i - 1
	lt := strings.LastIndexByte(text[floor:gt], '<')
	if lt < 0 {
		return ""
	}
	tag := text[floor+lt+1 : gt]
	if tag == "" || strings.ContainsAny(tag[:1], "/!?") || strings.HasSuffix(tag, "/") {
		return ""
	}
	if sp := strings.IndexAny(tag, " \t\r"); sp >= 0 {
		tag = tag[:sp]
	}
	if c := strings.LastIndexByte(tag, ':'); c >= 0 { // namespace prefix
		tag = tag[c+1:]
	}
	if tag == "" || len(tag) > maxKeyBytes {
		return ""
	}
	return tag
}
