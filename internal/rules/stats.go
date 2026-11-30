package rules

import (
	"time"
)

// RuleStat describes what one rule did in a FindDetailed call.
type RuleStat struct {
	Name       string
	Label      string
	Candidates int           // regex matches that passed Keep and Context
	Accepted   int           // candidates that were kept (not overlapping an earlier rule's match)
	Duration   time.Duration // time spent on this rule
	// ContextRejected counts the candidates that passed the regex and Keep but that Rule.Context rejected.
	ContextRejected int
	// Needs lists the first maxNeeds of them (span and the keywords that would have accepted them), no values.
	Needs []NeedContext
}

// FindDetailed is Find with one RuleStat per rule, in rule order. The matches are the same as Find's.
func FindDetailed(text string, rs []Rule) ([]Match, []RuleStat) {
	matches := make([]Match, 0)
	stats := make([]RuleStat, 0, len(rs))
	for i, res := range findCandidates(text, rs) {
		r := rs[i]
		began := time.Now()
		st := RuleStat{Name: r.Name, Label: r.Label, ContextRejected: res.rejected}
		matches, st.Candidates, st.Accepted = addRule(matches, r, text, res.cands)
		if len(res.needs) > 0 {
			kw := r.needKeywords()
			if len(kw) > maxNeeds {
				kw = kw[:maxNeeds]
			}
			for _, sp := range res.needs {
				st.Needs = append(st.Needs, NeedContext{Start: sp[0], End: sp[1], Keywords: kw})
			}
		}
		st.Duration = res.took + time.Since(began)
		stats = append(stats, st)
	}
	return matches, stats
}
