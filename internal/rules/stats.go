package rules

import (
	"time"
)

// RuleStat describes what one rule did in a FindDetailed call.
type RuleStat struct {
	Name       string
	Label      string
	Candidates int           // regex matches that passed Keep
	Accepted   int           // candidates that were kept (not overlapping an earlier rule's match)
	Duration   time.Duration // time spent on this rule
}

// FindDetailed is Find with one RuleStat per rule, in rule order. The matches are the same as Find's.
func FindDetailed(text string, rs []Rule) ([]Match, []RuleStat) {
	matches := make([]Match, 0)
	stats := make([]RuleStat, 0, len(rs))
	for _, r := range rs {
		began := time.Now()
		st := RuleStat{Name: r.Name, Label: r.Label}
		matches, st.Candidates, st.Accepted = addRule(matches, r, text)
		st.Duration = time.Since(began)
		stats = append(stats, st)
	}
	return matches, stats
}
