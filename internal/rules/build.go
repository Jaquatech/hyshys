package rules

import (
	"fmt"
	"regexp"
	"sort"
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
	// Stage is "", "pre" or "post"; "" and "pre" mean the same. A built-in keeps the stage it declares.
	Stage string
}

// maxKeywordPattern is the longest keyword pattern (all phrases, one per line), in bytes.
const maxKeywordPattern = 20000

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

// IsBuiltinName reports whether name (case-insensitive) is a built-in rule.
func IsBuiltinName(name string) bool {
	for _, b := range Builtin() {
		if strings.EqualFold(b.Name, name) {
			return true
		}
	}
	return false
}

func buildOne(def Def) (Rule, error) {
	var stage Stage
	switch def.Stage {
	case "", "pre":
	case "post":
		stage = StagePost
	default:
		return Rule{}, fmt.Errorf("unknown stage")
	}
	r, err := buildKind(def)
	if err != nil || def.Kind == "builtin" {
		return r, err
	}
	r.Stage = stage
	return r, nil
}

func buildKind(def Def) (Rule, error) {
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
		// The pattern holds one phrase per line (a deny list). Empty lines are skipped.
		var phrases []string
		for _, line := range strings.Split(def.Pattern, "\n") {
			if p := strings.TrimSpace(line); p != "" {
				if len(p) > 200 {
					return Rule{}, fmt.Errorf("each phrase must be at most 200 bytes")
				}
				phrases = append(phrases, p)
			}
		}
		if len(phrases) < 1 {
			return Rule{}, fmt.Errorf("pattern must be 1 to 200 bytes")
		}
		if len(def.Pattern) > maxKeywordPattern {
			return Rule{}, fmt.Errorf("pattern must be at most %d bytes", maxKeywordPattern)
		}
		// Longest phrase first, so with "Acme" and "Acme Oy" the longer one wins (leftmost-first matching).
		sort.SliceStable(phrases, func(i, j int) bool { return len(phrases[i]) > len(phrases[j]) })
		parts := make([]string, len(phrases))
		for i, phrase := range phrases {
			var b strings.Builder
			if first, _ := utf8.DecodeRuneInString(phrase); isWordRune(first) {
				b.WriteString(`\b`)
			}
			b.WriteString(regexp.QuoteMeta(phrase))
			if last, _ := utf8.DecodeLastRuneInString(phrase); isWordRune(last) {
				b.WriteString(`\b`)
			}
			parts[i] = b.String()
		}
		re, err := regexp.Compile("(?i)(?:" + strings.Join(parts, "|") + ")")
		if err != nil {
			return Rule{}, fmt.Errorf("invalid pattern")
		}
		r := Rule{Name: def.Name, Label: def.Label, Re: re}
		if len(phrases) == 1 {
			r.Prefilter = keywordPrefilter(phrases[0])
		}
		return r, nil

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
