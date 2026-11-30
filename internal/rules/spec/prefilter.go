package spec

import (
	"regexp/syntax"

	"hyshys/internal/rules"
)

// minDigitRunWorth is the shortest required digit run that is worth a prefilter.
const minDigitRunWorth = 4

// prefilterFor is the prefilter of a compiled spec: the one rules.PrefilterFromPattern derives (a required
// literal, or enough bytes of a required class) and, when every match contains a run of at least
// minDigitRunWorth digits, a check that the text holds such a run. Most identifiers are digit runs, and the
// run check rejects prose with scattered digits that a count of digits alone lets through. nil when neither
// applies. It only returns false for text the pattern cannot match.
func prefilterFor(pattern string) func(string) bool {
	base := rules.PrefilterFromPattern(pattern)
	re, err := syntax.Parse(pattern, syntax.Perl)
	if err != nil {
		return base
	}
	n := requiredDigitRun(re)
	if n < minDigitRunWorth {
		return base
	}
	if base == nil {
		return func(text string) bool { return hasDigitRun(text, n) }
	}
	return func(text string) bool { return hasDigitRun(text, n) && base(text) }
}

// requiredDigitRun is a lower bound of the longest run of consecutive digits that every match of re contains.
func requiredDigitRun(re *syntax.Regexp) int {
	switch re.Op {
	case syntax.OpCharClass:
		if isDigitClass(re) {
			return 1
		}
	case syntax.OpLiteral:
		if re.Flags&syntax.FoldCase == 0 {
			return literalDigitRun(re)
		}
	case syntax.OpCapture, syntax.OpPlus:
		return requiredDigitRun(re.Sub[0])
	case syntax.OpRepeat:
		if re.Min >= 1 {
			if isDigitClass(re.Sub[0]) {
				return re.Min
			}
			return requiredDigitRun(re.Sub[0])
		}
	case syntax.OpAlternate:
		best := -1
		for _, s := range re.Sub {
			if n := requiredDigitRun(s); best < 0 || n < best {
				best = n
			}
		}
		return max(best, 0)
	case syntax.OpConcat:
		// Digit elements next to each other add up; anything else ends the run being counted.
		best, cur := 0, 0
		for _, s := range re.Sub {
			if n := pureDigits(s); n > 0 {
				cur += n
			} else {
				cur = 0
				best = max(best, requiredDigitRun(s))
			}
			best = max(best, cur)
		}
		return best
	}
	return 0
}

// pureDigits is the number of digits a sub-expression that is nothing but digits must match at least (0 when it
// is anything else or may match nothing).
func pureDigits(re *syntax.Regexp) int {
	switch re.Op {
	case syntax.OpCharClass:
		if isDigitClass(re) {
			return 1
		}
	case syntax.OpRepeat, syntax.OpPlus:
		min := re.Min
		if re.Op == syntax.OpPlus {
			min = 1
		}
		if min >= 1 && isDigitClass(re.Sub[0]) {
			return min
		}
	case syntax.OpLiteral:
		if re.Flags&syntax.FoldCase == 0 && literalDigitRun(re) == len(re.Rune) {
			return len(re.Rune)
		}
	}
	return 0
}

func literalDigitRun(re *syntax.Regexp) int {
	best, cur := 0, 0
	for _, r := range re.Rune {
		if r >= '0' && r <= '9' {
			cur++
			best = max(best, cur)
		} else {
			cur = 0
		}
	}
	return best
}

func isDigitClass(re *syntax.Regexp) bool {
	return re.Op == syntax.OpCharClass && len(re.Rune) == 2 && re.Rune[0] == '0' && re.Rune[1] == '9'
}

// hasDigitRun reports whether text holds n digits in a row. It looks at every n-th byte only: a run of n digits
// always covers one of those positions.
func hasDigitRun(text string, n int) bool {
	isDigit := func(i int) bool { return text[i] >= '0' && text[i] <= '9' }
	for i := n - 1; i < len(text); i += n {
		if !isDigit(i) {
			continue
		}
		lo, hi := i, i
		for lo > 0 && isDigit(lo-1) {
			lo--
		}
		for hi+1 < len(text) && isDigit(hi+1) {
			hi++
		}
		if hi-lo+1 >= n {
			return true
		}
	}
	return false
}
