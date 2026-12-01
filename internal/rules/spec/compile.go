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
// Keep is the validator alone. The context decision is Rule.Context, applied after Keep, from the spec's
// confidence and the sensitivity (see gateFor in context.go): high always matches; medium matches without
// context in strict, else needs a keyword or field name (two keywords in quiet); low needs context, and is off
// in quiet (the regex never runs).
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

	g := gateFor(s.Confidence, opts.Sensitivity)
	prefilter := prefilterFor(s.Pattern)
	var ctx func(text string, start, end int) (bool, rules.Why)
	switch {
	case g.off:
		prefilter = func(string) bool { return false } // the rule is off: skip its regex
	case g.need > 0:
		ctx = contextFunc(s, g)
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
		Keep:      b.accepts,
		Prefilter: prefilter,
		Windows:   rules.WindowsFromPattern(s.Pattern),
		Context:   ctx,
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
