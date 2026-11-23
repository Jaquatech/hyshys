package rules

import "strings"

// Prefilters are cheap checks that run before a rule's regex. Each returns false only when the
// regex cannot match the text, so skipping the rule never changes the matches. None of them uses a regex.

const (
	digits       = "0123456789"
	upperLetters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
)

func prefilterEmail(text string) bool {
	return strings.Contains(text, "@")
}

func prefilterIPv4(text string) bool {
	return strings.Contains(text, ".") && strings.ContainsAny(text, digits)
}

func prefilterPrivateKey(text string) bool {
	return strings.Contains(text, "PRIVATE KEY")
}

func prefilterJWT(text string) bool {
	return strings.Contains(text, "eyJ")
}

func prefilterAPIKey(text string) bool {
	return strings.Contains(text, "sk-") || strings.Contains(text, "gh") ||
		strings.Contains(text, "xox") || strings.Contains(text, "AIza")
}

func prefilterAWSKey(text string) bool {
	return strings.Contains(text, "AKIA") || strings.Contains(text, "ASIA")
}

func prefilterSecretAssign(text string) bool {
	return strings.ContainsAny(text, ":=")
}

func prefilterIBAN(text string) bool {
	return strings.ContainsAny(text, upperLetters) && strings.ContainsAny(text, digits)
}

func prefilterCard(text string) bool {
	return hasDigits(text, 13)
}

func prefilterHetu(text string) bool {
	return strings.ContainsAny(text, digits) && strings.ContainsAny(text, "-+ABCDEFUVWXY")
}

func prefilterYTunnus(text string) bool {
	return strings.Contains(text, "-") && strings.ContainsAny(text, digits)
}

func prefilterPhone(text string) bool {
	return hasDigits(text, 7)
}

// hasDigits reports whether text has at least n ASCII digits. It stops counting once it has n.
func hasDigits(text string, n int) bool {
	count := 0
	for i := 0; i < len(text); i++ {
		if text[i] >= '0' && text[i] <= '9' {
			count++
			if count >= n {
				return true
			}
		}
	}
	return false
}

// keywordPrefilter returns the prefilter for a keyword rule, or nil when there is none.
// The keyword regex is case-insensitive, and Go's case folding also matches "ſ" (long s) with
// "s", which strings.ToLower does not map. So the check keeps any text that contains "ſ".
// Keywords with non-ASCII letters get no prefilter, because their folding is wider than ToLower.
func keywordPrefilter(phrase string) func(text string) bool {
	lower := strings.ToLower(phrase)
	if !isASCII(lower) {
		return nil
	}
	return func(text string) bool {
		return strings.Contains(text, "ſ") || strings.Contains(strings.ToLower(text), lower)
	}
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}
