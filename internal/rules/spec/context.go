package spec

import (
	"sort"

	"hyshys/internal/rules"
	"hyshys/internal/rules/context"
	"hyshys/internal/rules/structure"
)

// Decision table (01-concept section 8), by the spec's confidence and the profile's sensitivity:
//
//	             high   medium                          low
//	strict       on     on, no context needed           on, needs context
//	balanced     on     needs context                   needs context
//	quiet        on     needs 2 keywords or a key name  off
//
// "Needs context" means: a field name from the structure of the text (T2: JSON key, key=value, tag, table header)
// is, or contains, a keyword of the spec, or a keyword stands in the window around the value (T1). The empty
// sensitivity is balanced.
type gate struct {
	off  bool // the rule never matches (low in quiet, or an unknown confidence)
	need int  // distinct keywords T1 needs; 0 = no context step at all
}

func gateFor(confidence, sensitivity string) gate {
	switch confidence {
	case "high":
		return gate{}
	case "medium":
		switch sensitivity {
		case SensitivityStrict:
			return gate{}
		case SensitivityQuiet:
			return gate{need: 2}
		}
		return gate{need: 1}
	case "low":
		if sensitivity == SensitivityQuiet {
			return gate{off: true}
		}
		return gate{need: 1}
	}
	return gate{off: true}
}

// contextFunc builds the Rule.Context function of a spec: the keywords of every language go into one matcher.
// A field name decides first (T2), then the window around the value (T1, needing g.need distinct keywords).
// The matcher is immutable and Near and FieldNames keep no state, so the function is safe for concurrent use.
func contextFunc(s Spec, g gate) func(text string, start, end int) (bool, rules.Why) {
	var lists [][]string
	window := 0
	if s.Context != nil {
		window = s.Context.Window
		langs := make([]string, 0, len(s.Context.Keywords))
		for l := range s.Context.Keywords {
			langs = append(langs, l)
		}
		sort.Strings(langs)
		for _, l := range langs {
			lists = append(lists, s.Context.Keywords[l])
		}
	}
	m := context.New(lists...)
	return func(text string, start, end int) (bool, rules.Why) {
		for _, name := range structure.FieldNames(text, start) {
			if kw, ok := m.MatchName(name); ok {
				return true, rules.Why{Tier: "T2", Keyword: kw}
			}
		}
		if ok, kw, dist := m.NearN(text, start, end, window, g.need); ok {
			return true, rules.Why{Tier: "T1", Keyword: kw, Distance: dist}
		}
		return false, rules.Why{}
	}
}
