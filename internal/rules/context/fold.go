package context

import (
	"unicode"
	"unicode/utf8"
)

// Folding turns text into the form keywords are compared in: lower case, accents removed, every run of
// non-letters and non-digits one space. The same function folds keywords and text, so "Péslak", "PESLAK" and
// "peslak" meet. Languages (03-domain-packs.md): German ß -> ss, Nordic æ ø å ä ö, Polish ą ć ę ł ń ó ś ź ż,
// Turkish dotted and dotless i (İ ı -> i), Greek tonos and final sigma, and the accents of the Romance languages.
// ü -> u (not ue), so "Führerschein" and "Fuhrerschein" match each other but not "Fuehrerschein": a keyword
// folds the same way as the text, and a Finnish ö must stay o ("henkilötunnus" is often typed "henkilotunnus").

// latinFold maps the accented letters to their base letters.
var latinFold = func() map[rune]string {
	m := map[rune]string{}
	add := func(base string, letters string) {
		for _, r := range letters {
			m[r] = base
		}
	}
	add("a", "àáâãäåāăąǎ")
	add("c", "çćĉċč")
	add("d", "ďđ")
	add("e", "èéêëēĕėęě")
	add("g", "ĝğġģ")
	add("h", "ĥħ")
	add("i", "ìíîïĩīĭįıİ")
	add("j", "ĵ")
	add("k", "ķ")
	add("l", "ĺļľŀł")
	add("n", "ñńņňŉ")
	add("o", "òóôõöøōŏőơ")
	add("r", "ŕŗř")
	add("s", "śŝşšș")
	add("t", "ţťŧț")
	add("u", "ùúûüũūŭůűųư")
	add("w", "ŵ")
	add("y", "ýÿŷ")
	add("z", "źżž")
	// Upper case forms are folded through unicode.ToLower first; these have no simple lower case partner here.
	m['ß'] = "ss"
	m['ẞ'] = "ss"
	m['æ'] = "ae"
	m['Æ'] = "ae"
	m['œ'] = "oe"
	m['Œ'] = "oe"
	m['þ'] = "th"
	m['Þ'] = "th"
	m['ð'] = "d"
	m['Ð'] = "d"
	// Greek: tonos and dialytika removed, final sigma is sigma.
	add("α", "άΆ")
	add("ε", "έΈ")
	add("η", "ήΉ")
	add("ι", "ίΊϊΐΪ")
	add("ο", "όΌ")
	add("υ", "ύΎϋΰΫ")
	add("ω", "ώΏ")
	add("σ", "ς")
	return m
}()

// isWord reports whether r is part of a word (letter or digit).
func isWord(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }

// foldAppend appends the folded form of s to buf and, for every appended byte, the byte offset in the original
// text it came from (base plus the offset of its source rune in s) to pos. A run of separators becomes one space,
// and none is added when buf already ends in one (so a left sentinel space absorbs a leading separator). Combining
// marks are dropped, so decomposed accents fold too.
func foldAppend(buf []byte, pos []int32, s string, base int) ([]byte, []int32) {
	sep := func(at int) {
		if n := len(buf); n > 0 && buf[n-1] != ' ' {
			buf = append(buf, ' ')
			pos = append(pos, int32(base+at))
		}
	}
	for i := 0; i < len(s); {
		c := s[i]
		if c < utf8.RuneSelf {
			switch {
			case c >= 'a' && c <= 'z' || c >= '0' && c <= '9':
				buf = append(buf, c)
				pos = append(pos, int32(base+i))
			case c >= 'A' && c <= 'Z':
				buf = append(buf, c+'a'-'A')
				pos = append(pos, int32(base+i))
			default:
				sep(i)
			}
			i++
			continue
		}
		r, size := utf8.DecodeRuneInString(s[i:])
		switch {
		case unicode.IsMark(r):
		case !isWord(r):
			sep(i)
		default:
			f, ok := latinFold[r]
			if !ok {
				if f, ok = latinFold[unicode.ToLower(r)]; !ok {
					f = string(unicode.ToLower(r))
				}
			}
			for j := 0; j < len(f); j++ {
				buf = append(buf, f[j])
				pos = append(pos, int32(base+i))
			}
		}
		i += size
	}
	return buf, pos
}

// Fold returns the folded form of s: lower case, accents removed, separators collapsed to single spaces,
// no leading or trailing space.
func Fold(s string) string {
	buf, _ := foldAppend(make([]byte, 0, len(s)), make([]int32, 0, len(s)), s, 0)
	for len(buf) > 0 && buf[len(buf)-1] == ' ' {
		buf = buf[:len(buf)-1]
	}
	for len(buf) > 0 && buf[0] == ' ' {
		buf = buf[1:]
	}
	return string(buf)
}
