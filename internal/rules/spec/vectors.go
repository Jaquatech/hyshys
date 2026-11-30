package spec

import (
	"fmt"
	"strings"

	"hyshys/internal/rules"
)

// Failure is one test vector that did not behave as the spec says.
type Failure struct {
	Spec   string // spec id
	Kind   string // "valid", "invalid", "text" or "compile"
	Input  string
	Detail string
}

func (f Failure) String() string {
	if f.Input == "" {
		return fmt.Sprintf("%s: %s: %s", f.Spec, f.Kind, f.Detail)
	}
	return fmt.Sprintf("%s: %s %q: %s", f.Spec, f.Kind, f.Input, f.Detail)
}

// RunVectors runs the test vectors of every spec in the pack.
//
//   - valid and invalid go through the validator alone, after the spec's normalisation. A spec with no
//     validator is format only: a valid vector must match the whole pattern, an invalid one must not.
//   - text vectors run through rules.Find with only this pack's rules compiled in at the profile's
//     sensitivity (a medium spec matches bare numbers only in the strict profile; in the others a text vector
//     needs a keyword near the value or a field name, see context.go).
//     The expected text has each match replaced by <LABEL_N>, numbered per label in order of appearance, the
//     same value always getting the same number; out null means nothing may match.
func RunVectors(p Pack, profile CompileOptions) []Failure {
	var fails []Failure
	for _, s := range p.Specs {
		b, err := build(s)
		if err != nil {
			fails = append(fails, Failure{Spec: s.ID, Kind: "compile", Detail: err.Error()})
			continue
		}
		check := func(kind, in string, want bool) {
			if got := b.vectorOK(in); got != want {
				fails = append(fails, Failure{Spec: s.ID, Kind: kind, Input: in,
					Detail: fmt.Sprintf("accepted = %v, want %v", got, want)})
			}
		}
		for _, v := range s.Vectors.Valid {
			check("valid", v, true)
		}
		for _, v := range s.Vectors.Invalid {
			check("invalid", v, false)
		}
	}

	rs, errs := CompilePack(p, profile)
	for _, err := range errs {
		fails = append(fails, Failure{Spec: "pack " + p.Pack, Kind: "compile", Detail: err.Error()})
	}
	for _, s := range p.Specs {
		for _, tv := range s.Vectors.Text {
			got := cleaned(tv.In, rules.Find(tv.In, rs))
			switch {
			case tv.Out == nil && got != tv.In:
				fails = append(fails, Failure{Spec: s.ID, Kind: "text", Input: tv.In,
					Detail: fmt.Sprintf("hard negative was changed to %q", got)})
			case tv.Out != nil && got != *tv.Out:
				fails = append(fails, Failure{Spec: s.ID, Kind: "text", Input: tv.In,
					Detail: fmt.Sprintf("got %q, want %q", got, *tv.Out)})
			}
		}
	}
	return fails
}

// vectorOK is the verdict on one valid/invalid vector.
func (b *built) vectorOK(in string) bool {
	if b.validate == nil {
		loc := b.re.FindStringIndex(in)
		return loc != nil && loc[0] == 0 && loc[1] == len(in)
	}
	return b.validate(b.normalize(in))
}

// cleaned replaces each match with its placeholder.
func cleaned(text string, ms []rules.Match) string {
	var b strings.Builder
	counts := map[string]int{}
	seen := map[string]int{}
	last := 0
	for _, m := range ms {
		key := m.Label + "\x00" + m.Value
		n, ok := seen[key]
		if !ok {
			counts[m.Label]++
			n = counts[m.Label]
			seen[key] = n
		}
		b.WriteString(text[last:m.Start])
		fmt.Fprintf(&b, "<%s_%d>", m.Label, n)
		last = m.End
	}
	b.WriteString(text[last:])
	return b.String()
}
