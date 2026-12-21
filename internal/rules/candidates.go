package rules

import (
	"runtime"
	"strings"
	"sync"
	"time"
)

// largeTextSize is the text size from which Find searches rules concurrently and uses anchor windows.
const largeTextSize = 32 << 10

// candidate is one regex match that passed Keep (and Context, when the rule has one).
type candidate struct {
	start, end int
	why        *Why // nil: no context was needed
}

// ruleResult is the phase (a) output for one rule: its candidates, those Context rejected, and the time it took.
type ruleResult struct {
	cands    []candidate
	rejected int      // candidates that Rule.Context rejected
	needs    [][2]int // spans of the first maxNeeds of them
	took     time.Duration
}

// candidates returns the rule's candidates in text (regex, Keep, then Context), ascending and non-overlapping,
// with the number of candidates Context rejected and the spans of the first maxNeeds of them.
// It is the same set a full scan gives; for a large text and a rule with an Anchor it only searches
// the windows around the anchors.
func (r Rule) candidates(text string) ruleResult {
	return r.candidatesAfter(text, nil)
}

// candidatesAfter is candidates for a rule that may be post: accepted is what the earlier rules matched. A post rule
// always searches the whole text (no windows).
func (r Rule) candidatesAfter(text string, accepted []Match) ruleResult {
	if !r.mayMatch(text) {
		return ruleResult{}
	}
	var spans [][]int
	if r.Stage == StagePost {
		if r.FinderPost != nil {
			spans = r.FinderPost(text, accepted)
		} else {
			spans = r.spans(text)
		}
	} else if r.Anchor != 0 && r.Group == 0 && r.Class != nil && len(text) >= largeTextSize {
		spans = r.windowSpans(text)
	} else if r.Windows != nil && r.Anchor == 0 && r.Group == 0 && r.Finder == nil && len(text) >= largeTextSize {
		spans = r.Windows.Spans(r.Re, text)
	} else {
		spans = r.spans(text)
	}
	res := ruleResult{cands: make([]candidate, 0, len(spans))}
	for _, loc := range spans {
		if r.Keep != nil && !r.Keep(text[loc[0]:loc[1]]) {
			continue
		}
		c := candidate{start: loc[0], end: loc[1]}
		if r.Context != nil {
			ok, why := r.Context(text, loc[0], loc[1])
			if !ok {
				res.rejected++
				if len(res.needs) < maxNeeds {
					res.needs = append(res.needs, [2]int{loc[0], loc[1]})
				}
				continue
			}
			if why.Tier != "" {
				c.why = &why
			}
		}
		res.cands = append(res.cands, c)
	}
	return res
}

// windowSpans gives the same spans as spans (Group 0) but runs the regex only around the anchors.
// Every match contains an anchor byte (accepted by AnchorOK when set). A window is widened from the
// anchor in both directions over bytes of Class (bytes that can be part of a match) and takes one
// byte beyond on each side, which is not in Class. No match can contain a byte outside Class, so no
// match crosses a window edge, and a regex assertion at an edge (\b) sees the same neighbour byte as in
// the full text. Windows that touch or overlap are merged before the regex runs, so the result is
// identical to a full scan.
func (r Rule) windowSpans(text string) [][]int {
	var spans [][]int
	lo, hi := 0, 0 // current window [lo, hi)
	have := false
	flush := func() {
		if !have {
			return
		}
		for _, loc := range r.Re.FindAllStringIndex(text[lo:hi], -1) {
			s, e := loc[0]+lo, loc[1]+lo
			if r.SpanOK == nil || r.SpanOK(text, s, e) {
				spans = append(spans, []int{s, e})
			}
		}
		have = false
	}
	pos := 0
	for {
		i := strings.IndexByte(text[pos:], r.Anchor)
		if i < 0 {
			break
		}
		a := pos + i
		pos = a + 1
		if r.AnchorOK != nil && !r.AnchorOK(text, a) {
			continue
		}
		if have && a < hi {
			continue // already inside the current window
		}
		// widen backwards, not past the end of the previous window
		floor := 0
		if have {
			floor = hi
		}
		s := a
		for s > floor && r.Class(text[s-1]) {
			s--
		}
		if s > floor {
			s-- // the non-class byte before the run
		}
		// widen forwards
		e := a + 1
		for e < len(text) && r.Class(text[e]) {
			e++
		}
		if e < len(text) {
			e++ // the non-class byte after the run
		}
		if have && s <= hi {
			hi = e // touching or overlapping: extend the current window
		} else {
			flush()
			lo, hi, have = s, e, true
		}
		if pos < e {
			pos = e // anchors inside the window are covered
		}
	}
	flush()
	return spans
}

// findCandidates is phase (a): every rule's candidates, concurrently for a large text.
func findCandidates(text string, rs []Rule) []ruleResult {
	res := make([]ruleResult, len(rs))
	run := func(i int) {
		began := time.Now()
		res[i] = rs[i].candidates(text)
		res[i].took = time.Since(began)
	}
	workers := runtime.GOMAXPROCS(0)
	if len(text) < largeTextSize || workers < 2 || len(rs) < 2 {
		for i := range rs {
			run(i)
		}
		return res
	}
	if workers > len(rs) {
		workers = len(rs)
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	next := 0
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				mu.Lock()
				i := next
				next++
				mu.Unlock()
				if i >= len(rs) {
					return
				}
				run(i)
			}
		}()
	}
	wg.Wait()
	return res
}

// Anchor helpers for the built-in rules.

func emailClass(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' ||
		c == '.' || c == '_' || c == '%' || c == '+' || c == '-' || c == '@'
}

// ipv4Class: digits, dots and every ASCII word byte (so \b sees the same neighbours).
func ipv4Class(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '_'
}

// ipv4AnchorOK: an IPv4 address has a dot with a digit on each side.
func ipv4AnchorOK(text string, i int) bool {
	return i > 0 && i+1 < len(text) && text[i-1] >= '0' && text[i-1] <= '9' && text[i+1] >= '0' && text[i+1] <= '9'
}

// ipv4SpanOK rejects a 4-octet match that sits inside a 5+ group dotted-digit run (such as a French
// dotted phone 01.23.45.67.89 or an OID 1.2.3.4.5), while keeping trailing sentence dots ("192.168.1.1.").
func ipv4SpanOK(text string, start, end int) bool {
	if start >= 2 && text[start-1] == '.' && isDigit(text[start-2]) {
		return false
	}
	if end+1 < len(text) && text[end] == '.' && isDigit(text[end+1]) {
		return false
	}
	return true
}
