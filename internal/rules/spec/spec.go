// Package spec defines a detector as data: the JSON types of a rule spec and a
// pack of specs, a strict loader and the validation rules from
// research/europe/01-concept.md sections 2 to 7. compile.go turns specs into
// rules.Rule values and vectors.go runs their test vectors; spec.go itself
// (types, loader, Validate) uses no engine code.
package spec

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"hyshys/internal/rules/validators"
)

// MaxDisplay is the longest Spec.Display in characters.
const MaxDisplay = 40

// SchemaVersion is the only schema this package reads.
const SchemaVersion = 1

// Spec describes one identifier type.
type Spec struct {
	Schema        int               `json:"schema"`
	ID            string            `json:"id"`
	Country       string            `json:"country"`
	Category      string            `json:"category"`
	Label         string            `json:"label,omitempty"`
	Display       string            `json:"display,omitempty"` // list name in the admin UI, at most MaxDisplay characters
	Title         map[string]string `json:"title,omitempty"`
	Pattern       string            `json:"pattern"`
	Normalize     string            `json:"normalize,omitempty"`
	Validator     *ValidatorRef     `json:"validator,omitempty"`
	Confidence    string            `json:"confidence"`
	Context       *Context          `json:"context,omitempty"`
	Languages     []string          `json:"languages,omitempty"`
	Tags          []string          `json:"tags,omitempty"`
	DefaultAction string            `json:"default_action,omitempty"`
	Notes         string            `json:"notes,omitempty"`
	// Reviewed is false (or absent) until the spec has been checked by a native speaker and against the
	// official documents. DefaultOff marks a spec that a profile should leave off unless asked. Both are only
	// kept: the compiler and the engine do not read them (eu05a decides what profiles do).
	Reviewed   bool `json:"reviewed,omitempty"`
	DefaultOff bool `json:"default_off,omitempty"`
	// BuiltinAlias names the built-in rule that detects the same identifier (fi.hetu: "hetu"). CompilePack
	// leaves the spec out when that built-in is enabled (CompileOptions.Builtins), so nothing is found twice.
	BuiltinAlias string  `json:"builtin_alias,omitempty"`
	Vectors      Vectors `json:"vectors"`
}

// ValidatorRef names a registered validator and its parameters.
type ValidatorRef struct {
	Name   string            `json:"name"`
	Params validators.Params `json:"params,omitempty"`
}

// Context lists the words that make a candidate more believable.
type Context struct {
	// Window is the number of bytes looked at before the value (0 = default).
	Window int `json:"window,omitempty"`
	// Keywords per language code.
	Keywords map[string][]string `json:"keywords,omitempty"`
}

// Vectors are the test vectors of a spec. Synthetic marks numbers that are
// documentation examples or generated, never real data.
type Vectors struct {
	Valid     []string     `json:"valid"`
	Invalid   []string     `json:"invalid"`
	Text      []TextVector `json:"text,omitempty"`
	Synthetic bool         `json:"synthetic,omitempty"`
}

// TextVector is an end-to-end case. Out nil means "must not match" (a hard
// negative).
type TextVector struct {
	In  string  `json:"in"`
	Out *string `json:"out"`
}

// Pack is a file holding a list of specs.
type Pack struct {
	Schema    int               `json:"schema"`
	Pack      string            `json:"pack"`
	Version   string            `json:"version"`
	Title     map[string]string `json:"title,omitempty"`
	Kind      string            `json:"kind,omitempty"`
	Countries []string          `json:"countries,omitempty"`
	Languages []string          `json:"languages,omitempty"`
	Requires  []string          `json:"requires,omitempty"`
	// Reviewed: the whole pack has been reviewed. Sources: the official pages the specs were written from.
	// Both are only kept (eu05a decides what packs and profiles do with them).
	Reviewed bool     `json:"reviewed,omitempty"`
	Sources  []Source `json:"sources,omitempty"`
	Specs    []Spec   `json:"specs"`
}

// Source is a page a pack was written from. Accessed ("YYYY-MM-DD") is given only for pages that were
// actually opened.
type Source struct {
	URL      string `json:"url"`
	Accessed string `json:"accessed,omitempty"`
}

// Minimum vector counts (01-concept section 6).
const (
	MinValid         = 2
	MinInvalid       = 3
	MinHardNegatives = 2
)

// LoadPack reads one pack. Unknown fields and trailing data are errors. The
// result is not validated: call Validate.
func LoadPack(r io.Reader) (Pack, error) {
	var p Pack
	dec := json.NewDecoder(r)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return Pack{}, fmt.Errorf("pack: %w", err)
	}
	var extra json.RawMessage
	if err := dec.Decode(&extra); err != io.EOF {
		return Pack{}, fmt.Errorf("pack: unexpected data after the JSON document")
	}
	return p, nil
}

var (
	idRe       = regexp.MustCompile(`^(?:eu|[a-z]{2})\.[a-z0-9][a-z0-9_]*(?:\.[a-z]{2})?$`)
	countryRe  = regexp.MustCompile(`^(?:[A-Z]{2}|EU)$`)
	labelRe    = regexp.MustCompile(`^[A-Z0-9_]+$`)
	languageRe = regexp.MustCompile(`^[a-z]{2,3}$`)
)

var (
	categories = set("NATIONAL_ID", "TAX_ID_PERSON", "SOCIAL_SECURITY", "HEALTH_ID", "DOCUMENT", "VAT",
		"COMPANY_ID", "TAX_ID_COMPANY", "BANK", "PAYMENT_REF", "POSTAL", "PHONE", "VEHICLE", "HR",
		"INSURANCE", "OTHER")
	normalizers = set("", "digits", "alnum_upper", "none")
	confidences = set("high", "medium", "low")
	actions     = set("", "placeholder", "mask", "hash", "drop", "block")
	packKinds   = set("", "core", "country", "domain", "custom")
)

func set(v ...string) map[string]bool {
	m := make(map[string]bool, len(v))
	for _, s := range v {
		m[s] = true
	}
	return m
}

// Validate checks a pack and returns every problem found (nil when none).
// Errors for a spec start with its id.
func Validate(p Pack) []error {
	var errs []error
	add := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	if p.Schema != SchemaVersion {
		add("pack: schema must be %d, got %d", SchemaVersion, p.Schema)
	}
	if p.Pack == "" {
		add("pack: name is required")
	}
	if p.Version == "" {
		add("pack %q: version is required", p.Pack)
	}
	if !packKinds[p.Kind] {
		add("pack %q: unknown kind %q", p.Pack, p.Kind)
	}
	for i, src := range p.Sources {
		if strings.TrimSpace(src.URL) == "" {
			add("pack %q: sources[%d]: url is required", p.Pack, i)
		}
		if src.Accessed != "" {
			if _, err := time.Parse("2006-01-02", src.Accessed); err != nil {
				add("pack %q: sources[%d]: accessed %q must be a date YYYY-MM-DD", p.Pack, i, src.Accessed)
			}
		}
	}
	seen := map[string]bool{}
	for i := range p.Specs {
		s := &p.Specs[i]
		name := s.ID
		if name == "" {
			name = fmt.Sprintf("specs[%d]", i)
		} else if seen[s.ID] {
			add("%s: duplicate id", s.ID)
		}
		seen[s.ID] = true
		for _, e := range validateSpec(s) {
			errs = append(errs, fmt.Errorf("%s: %w", name, e))
		}
	}
	return errs
}

func validateSpec(s *Spec) []error {
	var errs []error
	add := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	if s.Schema != SchemaVersion {
		add("schema must be %d, got %d", SchemaVersion, s.Schema)
	}
	switch {
	case !idRe.MatchString(s.ID):
		add("id must look like <cc>.<name>, eu.<name> or eu.<name>.<cc> (lower case)")
	case !countryRe.MatchString(s.Country):
		add("country must be an ISO 3166-1 alpha-2 code or EU")
	default:
		if parts := strings.Split(s.ID, "."); len(parts) == 3 {
			// eu.vat.<cc>: the country is the one named after the last dot (VIES code EL is GR).
			if parts[0] != "eu" {
				add("only eu.<name>.<cc> ids have a country suffix")
			} else if want := countryOfSuffix(parts[2]); s.Country != want {
				add("id suffix %q does not match country %q", parts[2], s.Country)
			}
		} else if want := lower(s.Country); s.ID[:2] != want {
			add("id prefix %q does not match country %q", s.ID[:2], s.Country)
		}
	}
	if !categories[s.Category] {
		add("unknown category %q", s.Category)
	}
	if s.Label != "" && !labelRe.MatchString(s.Label) {
		add("label %q must match [A-Z0-9_]+", s.Label)
	}
	if n := utf8.RuneCountInString(s.Display); n > MaxDisplay {
		add("display is %d characters, at most %d", n, MaxDisplay)
	}
	if s.Pattern == "" {
		add("pattern is required")
	} else if _, err := regexp.Compile(s.Pattern); err != nil {
		add("pattern does not compile with RE2: %v", err)
	}
	if !normalizers[s.Normalize] {
		add("unknown normalize %q", s.Normalize)
	}
	if !confidences[s.Confidence] {
		add("confidence must be high, medium or low, got %q", s.Confidence)
	}
	if !actions[s.DefaultAction] {
		add("unknown default_action %q", s.DefaultAction)
	}
	for _, l := range s.Languages {
		if !languageRe.MatchString(l) {
			add("bad language code %q", l)
		}
	}
	if s.BuiltinAlias != "" && !isBuiltinName(s.BuiltinAlias) {
		add("builtin_alias %q is not a built-in rule", s.BuiltinAlias)
	}
	if s.Validator != nil && s.Validator.Name == "" {
		add("validator needs a name")
	}
	if s.Validator == nil && s.Confidence != "low" && confidences[s.Confidence] {
		add("confidence %q needs a validator (no validator means low)", s.Confidence)
	}
	if s.Confidence == "medium" || s.Confidence == "low" {
		errs = append(errs, contextErrors(s)...)
	}
	errs = append(errs, vectorErrors(s)...)
	return errs
}

// contextErrors: medium and low need keywords in en and in one more language.
func contextErrors(s *Spec) []error {
	var errs []error
	add := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }
	if s.Context == nil || len(s.Context.Keywords) == 0 {
		add("confidence %q needs context keywords in en and one more language", s.Confidence)
		return errs
	}
	if s.Context.Window < 0 {
		add("context window must not be negative")
	}
	other := false
	for lang, words := range s.Context.Keywords {
		if !languageRe.MatchString(lang) {
			add("bad context language code %q", lang)
		}
		n := 0
		for _, w := range words {
			if w != "" {
				n++
			}
		}
		if n == 0 {
			add("context keywords for %q are empty", lang)
		} else if lang != "en" {
			other = true
		}
	}
	if len(s.Context.Keywords["en"]) == 0 {
		add("context keywords need an en list")
	}
	if !other {
		add("context keywords need one language besides en")
	}
	return errs
}

func vectorErrors(s *Spec) []error {
	var errs []error
	add := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }
	v := s.Vectors
	if len(v.Valid) < MinValid {
		add("needs at least %d valid vectors, has %d", MinValid, len(v.Valid))
	}
	if len(v.Invalid) < MinInvalid {
		add("needs at least %d invalid vectors, has %d", MinInvalid, len(v.Invalid))
	}
	if s.Confidence == "medium" || s.Confidence == "low" {
		neg := 0
		for _, t := range v.Text {
			if t.Out == nil {
				neg++
			}
		}
		if neg < MinHardNegatives {
			add("confidence %q needs at least %d hard negatives (text vectors with out null), has %d",
				s.Confidence, MinHardNegatives, neg)
		}
	}
	return errs
}

func lower(s string) string { return string(bytes.ToLower([]byte(s))) }

// countryOfSuffix maps the country suffix of an eu.<name>.<cc> id to the spec's country: the VIES code
// "el" is Greece (GR); every other suffix is the upper-case code.
func countryOfSuffix(cc string) string {
	if cc == "el" {
		return "GR"
	}
	return strings.ToUpper(cc)
}
