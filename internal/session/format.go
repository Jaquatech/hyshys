package session

import (
	"errors"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// DefaultFormat is the placeholder template when none is set: <EMAIL_1>.
const DefaultFormat = "<{LABEL}_{N}>"

// maxFormatRunes is the longest placeholder format, in characters.
const maxFormatRunes = 40

// ErrFormat is returned for an unusable placeholder format. It never contains the format itself, which may
// be a value the operator wants kept out of logs.
var ErrFormat = errors.New("placeholder format must contain {LABEL} and {N}, at most 40 characters, with no whitespace, and must end with a character after {N}")

// ValidFormat reports whether format is a usable placeholder template: it contains {LABEL} and {N}, has at most
// 40 characters, has no whitespace or control characters, and does not end with {N} (a closing character is
// needed so that EMAIL_1 is never a prefix of EMAIL_10 in a text).
func ValidFormat(format string) error {
	if utf8.RuneCountInString(format) > maxFormatRunes ||
		!strings.Contains(format, "{LABEL}") || !strings.Contains(format, "{N}") ||
		strings.HasSuffix(format, "{N}") ||
		strings.IndexFunc(format, isBlank) >= 0 {
		return ErrFormat
	}
	return nil
}

// isBlank reports whether r is whitespace or a control character.
func isBlank(r rune) bool {
	return unicode.IsSpace(r) || unicode.IsControl(r)
}

// Render fills a placeholder template: {LABEL} becomes label and {N} becomes n. It is one pass, so a label
// is never scanned for {N} or {LABEL} itself.
func Render(format, label string, n int) string {
	return strings.NewReplacer("{LABEL}", label, "{N}", strconv.Itoa(n)).Replace(format)
}

// fixedPrefix is the text before the first '{' of a format. Every placeholder starts with it, so Restore can
// skip a text that does not contain it. The default format gives "<", as before.
func fixedPrefix(format string) string {
	if i := strings.IndexByte(format, '{'); i >= 0 {
		return format[:i]
	}
	return format
}
