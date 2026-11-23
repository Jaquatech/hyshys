package rules

import (
	"sort"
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
		var locs [][]int
		if r.mayMatch(text) {
			locs = r.Re.FindAllStringIndex(text, -1)
		}
		for _, loc := range locs {
			start, end := loc[0], loc[1]
			value := text[start:end]
			if r.Keep != nil && !r.Keep(value) {
				continue
			}
			st.Candidates++
			if overlaps(matches, start, end) {
				continue
			}
			matches = append(matches, Match{
				Rule:  r.Name,
				Label: r.Label,
				Start: start,
				End:   end,
				Value: value,
			})
			st.Accepted++
		}
		st.Duration = time.Since(began)
		stats = append(stats, st)
	}
	sort.Slice(matches, func(i, j int) bool { return matches[i].Start < matches[j].Start })
	return matches, stats
}
