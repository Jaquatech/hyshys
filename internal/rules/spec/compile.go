package spec

import (
	"fmt"
	"regexp"
	"strings"

	"hyshys/internal/rules"
	"hyshys/internal/rules/validators"
)

// Sensitivity profiles (01-concept section 8). The empty string means balanced.
const (
	SensitivityStrict   = "strict"
	SensitivityBalanced = "balanced"
	SensitivityQuiet    = "quiet"
)

// CompileOptions are the settings that change how a spec is compiled.
type CompileOptions struct {
	Sensitivity string // strict | balanced | quiet | "" (balanced)
	// Countries are the selected ISO country codes. Only PhoneRule uses them for now: with none, the phone
	// rule keeps its default 8 to 15 digit check.
	Countries []string
	// Builtins are the names of the enabled built-in rules. CompilePack skips a spec whose BuiltinAlias is in
	// the list; with none every spec compiles.
	Builtins []string
}

// isBuiltinName reports whether name is a built-in rule (checked for builtin_alias).
func isBuiltinName(name string) bool {
	for _, r := range rules.Builtin() {
		if r.Name == name {
			return true
		}
	}
	return false
}

// PhoneRule returns the built-in phone rule for the compile options: the default rule when no country is
// selected, else the rule that also checks the number against the selected countries' E.164 calling codes
// and number lengths (rules.PhoneRule).
func PhoneRule(opts CompileOptions) (rules.Rule, error) {
	return rules.PhoneRule(opts.Countries)
}

// Compile turns a spec into an ordinary rule: Name is the spec id, Label is the spec's label or its category,
// Re is the pattern, Keep normalises the match and runs the validator, and Prefilter is derived from the
// pattern (nil when none can be derived). Compile does not run Validate; it reports a bad pattern, an
// unknown validator or bad parameters.
//
// Context matching is task eu04 and is not done here. Until it lands the confidence decides alone: a high
// rule keeps every match that passes its validator; a medium rule keeps those only when Sensitivity is
// "strict" (strict accepts medium without context); a low rule keeps nothing, since it needs context
// whatever the profile. Once eu04 exists, medium and low will also accept a match with a keyword in its window.
func Compile(s Spec, opts CompileOptions) (rules.Rule, error) {
	switch opts.Sensitivity {
	case "", SensitivityStrict, SensitivityBalanced, SensitivityQuiet:
	default:
		return rules.Rule{}, fmt.Errorf("%s: unknown sensitivity %q", s.ID, opts.Sensitivity)
	}
	b, err := build(s)
	if err != nil {
		return rules.Rule{}, fmt.Errorf("%s: %w", s.ID, err)
	}

	keep := b.accepts
	switch {
	case s.Confidence == "high":
	case s.Confidence == "medium" && opts.Sensitivity == SensitivityStrict:
	default: // medium outside strict, low, or unknown: nothing until eu04
		keep = func(string) bool { return false }
	}

	label := s.Label
	if label == "" {
		label = s.Category
	}
	info := &rules.SpecInfo{ID: s.ID, Country: s.Country, Category: s.Category, Confidence: s.Confidence}
	if s.Context != nil {
		info.Context = &rules.SpecContext{Window: s.Context.Window, Keywords: s.Context.Keywords}
	}
	return rules.Rule{
		Name:      s.ID,
		Label:     label,
		Re:        b.re,
		Keep:      keep,
		Prefilter: prefilterFor(s.Pattern),
		Spec:      info,
	}, nil
}

// CompilePack compiles every spec of a pack in file order. Specs that fail are reported and left out; so are
// specs whose BuiltinAlias is in opts.Builtins.
func CompilePack(p Pack, opts CompileOptions) ([]rules.Rule, []error) {
	var out []rules.Rule
	var errs []error
	for _, s := range p.Specs {
		if s.BuiltinAlias != "" && contains(opts.Builtins, s.BuiltinAlias) {
			continue
		}
		r, err := Compile(s, opts)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		out = append(out, r)
	}
	return out, errs
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// built is the compiled form of a spec, before the confidence gate.
type built struct {
	re        *regexp.Regexp
	normalize func(string) string
	validate  validators.Func // nil: format only
}

// accepts normalises a match and runs the validator. A spec without a validator accepts every match.
func (b *built) accepts(match string) bool {
	if b.validate == nil {
		return true
	}
	return b.validate(b.normalize(match))
}

func build(s Spec) (*built, error) {
	re, err := regexp.Compile(s.Pattern)
	if err != nil {
		return nil, fmt.Errorf("pattern: %w", err)
	}
	norm, err := normalizer(s.Normalize)
	if err != nil {
		return nil, err
	}
	b := &built{re: re, normalize: norm}
	if s.Validator != nil {
		if b.validate, err = validators.Get(s.Validator.Name, s.Validator.Params); err != nil {
			return nil, err
		}
	}
	return b, nil
}

// normalizer returns the function that turns a match into the string a validator sees.
func normalizer(kind string) (func(string) string, error) {
	switch kind {
	case "", "none":
		return func(s string) string { return s }, nil
	case "digits":
		return func(s string) string { return filter(s, false) }, nil
	case "alnum_upper":
		return func(s string) string { return filter(s, true) }, nil
	}
	return nil, fmt.Errorf("unknown normalize %q", kind)
}

// filter keeps ASCII digits (and, with letters, ASCII letters upper-cased) and drops every other byte. When
// nothing is dropped and nothing changes the input is returned as is.
func filter(s string, letters bool) string {
	clean := true
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !(c >= '0' && c <= '9' || letters && c >= 'A' && c <= 'Z') {
			clean = false
			break
		}
	}
	if clean {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c >= '0' && c <= '9':
		case letters && c >= 'a' && c <= 'z':
			c -= 'a' - 'A'
		case letters && c >= 'A' && c <= 'Z':
		default:
			continue
		}
		b.WriteByte(c)
	}
	return b.String()
}
