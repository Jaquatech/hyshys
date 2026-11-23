package rules

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Def is one rule definition as stored in the rules table.
// Kind is "builtin", "regex" or "keyword". For builtin, Pattern is the built-in name.
type Def struct {
	Name    string
	Kind    string
	Pattern string
	Label   string
}

var labelRe = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,23}$`)

// Build compiles definitions into rules, keeping the input order (priority).
// A bad definition adds one error and is skipped; the others still build.
func Build(defs []Def) ([]Rule, []error) {
	var out []Rule
	var errs []error
	for _, def := range defs {
		r, err := buildOne(def)
		if err != nil {
			errs = append(errs, fmt.Errorf("rule %q: %w", def.Name, err))
			continue
		}
		out = append(out, r)
	}
	return out, errs
}

func buildOne(def Def) (Rule, error) {
	switch def.Kind {
	case "builtin":
		for _, b := range Builtin() {
			if strings.EqualFold(b.Name, def.Pattern) {
				return b, nil
			}
		}
		return Rule{}, fmt.Errorf("unknown built-in")

	case "regex":
		if err := checkLabel(def.Label); err != nil {
			return Rule{}, err
		}
		if len(def.Pattern) < 1 || len(def.Pattern) > 500 {
			return Rule{}, fmt.Errorf("pattern must be 1 to 500 bytes")
		}
		re, err := regexp.Compile(def.Pattern)
		if err != nil {
			return Rule{}, fmt.Errorf("invalid pattern")
		}
		if re.MatchString("") {
			return Rule{}, fmt.Errorf("pattern matches empty text")
		}
		return Rule{Name: def.Name, Label: def.Label, Re: re}, nil

	case "keyword":
		if err := checkLabel(def.Label); err != nil {
			return Rule{}, err
		}
		phrase := strings.TrimSpace(def.Pattern)
		if len(phrase) < 1 || len(phrase) > 200 {
			return Rule{}, fmt.Errorf("pattern must be 1 to 200 bytes")
		}
		var b strings.Builder
		b.WriteString("(?i)")
		if first, _ := utf8.DecodeRuneInString(phrase); isWordRune(first) {
			b.WriteString(`\b`)
		}
		b.WriteString(regexp.QuoteMeta(phrase))
		if last, _ := utf8.DecodeLastRuneInString(phrase); isWordRune(last) {
			b.WriteString(`\b`)
		}
		re, err := regexp.Compile(b.String())
		if err != nil {
			return Rule{}, fmt.Errorf("invalid pattern")
		}
		return Rule{Name: def.Name, Label: def.Label, Re: re, Prefilter: keywordPrefilter(phrase)}, nil

	default:
		return Rule{}, fmt.Errorf("unknown kind")
	}
}

func checkLabel(label string) error {
	if !labelRe.MatchString(label) {
		return fmt.Errorf("label must be upper case letters, digits and _")
	}
	return nil
}

// isWordRune reports whether r is a letter, digit or underscore, so \b belongs next to it.
func isWordRune(r rune) bool {
	return r == '_' || unicode.IsLetter(r) || unicode.IsDigit(r)
}
