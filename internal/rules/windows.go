package rules

import (
	"regexp"
	"regexp/syntax"
	"unicode"
)

// Windows lets a rule run its regex only on the parts of a large text that can hold a match (perf01). It is
// derived from the parsed pattern by WindowsFromPattern, only when the analysis is certain:
//   - every match consists of bytes of Set only (so a match lies inside one maximal run of Set bytes),
//   - every match is at least MinLen bytes long (at least 1) and holds at least MinDigits ASCII digits.
//
// A run shorter than MinLen, or with fewer than MinDigits digits, cannot hold a match. Immutable after creation,
// so it is safe for concurrent use.
type Windows struct {
	Set       [256]bool
	MinLen    int
	MinDigits int
}

// winInfo is the analysis result for one sub-expression.
type winInfo struct {
	set    [256]bool
	minLen int
	minDig int
}

func (a *winInfo) union(b *winInfo) {
	for i, v := range b.set {
		if v {
			a.set[i] = true
		}
	}
}

// WindowsFromPattern analyses an RE2 pattern (parsed like regexp.Compile does). It returns nil, and the rule
// keeps the full scan, whenever it cannot be sure: a class or literal that can match a non-ASCII rune (also
// through case folding), any, a negated class, a line or text anchor, a pattern that can match the empty
// string, a parse error, or any operator it does not handle. \b and \B are fine: windows carry one byte of
// context on each side.
func WindowsFromPattern(pattern string) *Windows {
	re, err := syntax.Parse(pattern, syntax.Perl)
	if err != nil {
		return nil
	}
	info, ok := analyzeWin(re)
	if !ok || info.minLen < 1 {
		return nil
	}
	return &Windows{Set: info.set, MinLen: info.minLen, MinDigits: info.minDig}
}

func analyzeWin(re *syntax.Regexp) (winInfo, bool) {
	var out winInfo
	switch re.Op {
	case syntax.OpEmptyMatch, syntax.OpWordBoundary, syntax.OpNoWordBoundary:
		return out, true
	case syntax.OpLiteral:
		fold := re.Flags&syntax.FoldCase != 0
		for _, r := range re.Rune {
			if r < 0 || r >= 0x80 {
				return out, false
			}
			out.set[r] = true
			if fold {
				for f := unicode.SimpleFold(r); f != r; f = unicode.SimpleFold(f) {
					if f >= 0x80 {
						return out, false // (?i)k matches U+212A, (?i)s matches U+017F
					}
					out.set[f] = true
				}
			}
			out.minLen++
			if r >= '0' && r <= '9' {
				out.minDig++
			}
		}
		return out, true
	case syntax.OpCharClass:
		if len(re.Rune) == 0 || len(re.Rune)%2 != 0 {
			return out, false
		}
		digits := true
		for i := 0; i < len(re.Rune); i += 2 {
			lo, hi := re.Rune[i], re.Rune[i+1]
			if lo < 0 || hi >= 0x80 || lo > hi {
				return out, false // includes every negated class
			}
			for c := lo; c <= hi; c++ {
				out.set[c] = true
			}
			if lo < '0' || hi > '9' {
				digits = false
			}
		}
		out.minLen = 1
		if digits {
			out.minDig = 1
		}
		return out, true
	case syntax.OpCapture:
		return analyzeWin(re.Sub[0])
	case syntax.OpStar, syntax.OpQuest:
		sub, ok := analyzeWin(re.Sub[0])
		sub.minLen, sub.minDig = 0, 0
		return sub, ok
	case syntax.OpPlus:
		return analyzeWin(re.Sub[0])
	case syntax.OpRepeat:
		if re.Min < 0 || re.Min > 1000 {
			return out, false
		}
		sub, ok := analyzeWin(re.Sub[0])
		if !ok {
			return out, false
		}
		sub.minLen *= re.Min
		sub.minDig *= re.Min
		return sub, true
	case syntax.OpConcat:
		for _, s := range re.Sub {
			sub, ok := analyzeWin(s)
			if !ok {
				return out, false
			}
			out.union(&sub)
			out.minLen += sub.minLen
			out.minDig += sub.minDig
		}
		return out, true
	case syntax.OpAlternate:
		for i, s := range re.Sub {
			sub, ok := analyzeWin(s)
			if !ok {
				return out, false
			}
			out.union(&sub)
			if i == 0 {
				out.minLen, out.minDig = sub.minLen, sub.minDig
			} else {
				out.minLen = min(out.minLen, sub.minLen)
				out.minDig = min(out.minDig, sub.minDig)
			}
		}
		return out, len(re.Sub) > 0
	}
	// OpNoMatch, OpAnyChar, OpAnyCharNotNL, line and text anchors, and anything unknown.
	return out, false
}

// windowPad is the number of context bytes a window takes on each side of a run. One is needed (and enough)
// for \b and \B to see the neighbour they see in the full text.
const windowPad = 1

// Spans gives the same result as re.FindAllStringIndex(text, -1): a match consists of Set bytes only, so it
// lies inside one maximal run of them; runs that cannot hold a match are skipped, the others are searched with
// windowPad bytes of context on each side, and windows that touch or overlap are searched as one.
func (w *Windows) Spans(re *regexp.Regexp, text string) [][]int {
	return w.SpansPad(re, text, windowPad)
}

// SpansPad is Spans with pad context bytes per side. Only tests use a pad other than 1 (a pad of 0 must make a
// pattern with \b give a different result, which proves the tests would catch a window cut one byte short).
func (w *Windows) SpansPad(re *regexp.Regexp, text string, pad int) [][]int {
	var out [][]int
	lo, hi := 0, 0 // current window [lo, hi)
	have := false
	flush := func() {
		if !have {
			return
		}
		for _, loc := range re.FindAllStringIndex(text[lo:hi], -1) {
			out = append(out, []int{loc[0] + lo, loc[1] + lo})
		}
		have = false
	}
	n := len(text)
	i := 0
	for i < n {
		if !w.Set[text[i]] {
			i++
			continue
		}
		start, digits := i, 0
		for i < n && w.Set[text[i]] {
			if c := text[i]; c >= '0' && c <= '9' {
				digits++
			}
			i++
		}
		if i-start < w.MinLen || digits < w.MinDigits {
			continue
		}
		s, e := max(start-pad, 0), min(i+pad, n)
		if have && s <= hi {
			hi = max(hi, e)
			continue
		}
		flush()
		lo, hi, have = s, e, true
	}
	flush()
	return out
}
