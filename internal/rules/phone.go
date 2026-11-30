package rules

import "regexp"

// The built-in phone rule keeps the regex `phoneRe`, but its spans come from findPhones, which cuts out the parts of
// a candidate that lie inside a hex word (hash, trace id) or a UUID. Keep then checks what is left, and rejects a
// written date.

var phoneRe = regexp.MustCompile(`\+?\d[\d ().\-]{5,}\d`)

// phoneDate matches exactly a written date (dd.mm.yyyy or yyyy-mm-dd, year 19xx or 20xx), optionally followed by one
// space and an hour: the regex takes "2024-11-18 22" from "2024-11-18 22:04:13".
var phoneDate = regexp.MustCompile(`^(?:(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])\.(?:19|20)\d\d|(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))(?: (?:[01]\d|2[0-3]))?$`)

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

func isAlnum(c byte) bool {
	return isDigit(c) || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z'
}

func isHexByte(c byte) bool {
	return isDigit(c) || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

// wordAt returns the bounds [ws, we) of the run of ASCII letters and digits that contains text[i].
func wordAt(text string, i int) (int, int) {
	ws, we := i, i+1
	for ws > 0 && isAlnum(text[ws-1]) {
		ws--
	}
	for we < len(text) && isAlnum(text[we]) {
		we++
	}
	return ws, we
}

// isHexWord reports whether text[ws:we] is a hex word: at least 16 characters, only hex digits, at least one letter.
func isHexWord(text string, ws, we int) bool {
	if we-ws < 16 {
		return false
	}
	letter := false
	for i := ws; i < we; i++ {
		c := text[i]
		if !isHexByte(c) {
			return false
		}
		if !isDigit(c) {
			letter = true
		}
	}
	return letter
}

// uuidAt reports whether a UUID (8-4-4-4-12 hex digits) starts at i, with no ASCII letter or digit before or after.
func uuidAt(text string, i int) bool {
	if i+36 > len(text) || !isHexByte(text[i]) {
		return false
	}
	if i > 0 && isAlnum(text[i-1]) {
		return false
	}
	if i+36 < len(text) && isAlnum(text[i+36]) {
		return false
	}
	for k := 0; k < 36; k++ {
		c := text[i+k]
		if k == 8 || k == 13 || k == 18 || k == 23 {
			if c != '-' {
				return false
			}
		} else if !isHexByte(c) {
			return false
		}
	}
	return true
}

// trimSpan drops non-digits from both ends of [s, e); ok is false when no digit is left.
func trimSpan(text string, s, e int) (int, int, bool) {
	for s < e && !isDigit(text[s]) {
		s++
	}
	for e > s && !isDigit(text[e-1]) {
		e--
	}
	return s, e, s < e
}

// findPhones returns the phone candidate spans of text. A candidate starting with '+' is never changed. For any other
// one, a hex word at its start or end and every UUID it overlaps are cut away, and the rest is a candidate (or more
// than one) of its own for Keep to check.
func findPhones(text string) [][]int {
	var spans [][]int
	for _, loc := range phoneRe.FindAllStringIndex(text, -1) {
		s, e := loc[0], loc[1]
		if text[s] == '+' {
			spans = append(spans, []int{s, e})
			continue
		}
		if ws, we := wordAt(text, s); isHexWord(text, ws, we) {
			s = we
		}
		if s >= e {
			continue
		}
		if ws, we := wordAt(text, e-1); isHexWord(text, ws, we) {
			e = ws
		}
		var ok bool
		if s, e, ok = trimSpan(text, s, e); !ok {
			continue
		}
		// Cut out UUIDs: a UUID overlaps [s, e) when it starts in (s-36, e).
		pos := s
		for i := max(0, s-35); i < e; i++ {
			if !uuidAt(text, i) {
				continue
			}
			if i > pos {
				if ps, pe, ok := trimSpan(text, pos, i); ok {
					spans = append(spans, []int{ps, pe})
				}
			}
			pos = max(pos, i+36)
			i += 35
		}
		if pos < e {
			if ps, pe, ok := trimSpan(text, pos, e); ok {
				spans = append(spans, []int{ps, pe})
			}
		}
	}
	return spans
}

// keepPhone: 8 to 15 digits, and not a written date or an ISO date.
func keepPhone(match string) bool {
	digits := 0
	for i := 0; i < len(match); i++ {
		if isDigit(match[i]) {
			digits++
		}
	}
	// At least 8 digits: short references such as 2024-118 are not phone numbers.
	return digits >= 8 && digits <= 15 && !isoDate.MatchString(match) && !phoneDate.MatchString(match)
}
