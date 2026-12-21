// Package rules finds sensitive values (emails, IPv4 addresses, secrets, bank and
// card numbers, Finnish IDs, phone numbers) in text so the proxy can replace them with placeholders.
package rules

import (
	"regexp"
	"regexp/syntax"
	"sort"
	"strings"
	"time"
)

// Rule is one detector. Keep is an optional extra filter; nil keeps every match.
// Prefilter is an optional cheap check on the whole text; when it returns false the rule is
// skipped without running Re. It must return false only if Re cannot match the text.
// Group, when above 0, makes the match the span of that capture group of Re (so a rule can
// replace only the value and keep the key around it). GroupTo, when above Group, lists alternative groups: the
// first group in Group..GroupTo that took part is used. A match where none did is skipped.
type Rule struct {
	Name      string         // e.g. "email"
	Label     string         // placeholder label, e.g. "EMAIL"
	Re        *regexp.Regexp // finds candidate matches
	Keep      func(match string) bool
	Prefilter func(text string) bool
	// Finder, when set, finds the candidate spans instead of Re (Group 0, no Anchor): [start, end] byte offsets,
	// ascending and not overlapping. Re then describes the same matches and is the reference in tests; the phone
	// rule's Finder only narrows or splits Re's matches (hex words, UUIDs), see phone.go.
	Finder func(text string) [][]int
	// Desc, when set, is shown instead of Re's text in the built-in rule list (for rules whose regex is huge).
	Desc    string
	Group   int // 0 = the whole match; n > 0 = the span of capture group n
	GroupTo int // 0 = only Group; else the last of the alternative groups Group..GroupTo

	// Anchor, when not 0, is a byte every match of Re contains. With Class it lets Find search only
	// the windows around the anchors in a large text (see windowSpans). Class reports the bytes that can
	// be part of a match; AnchorOK, when set, filters anchor positions (every match must contain an
	// anchor position it accepts). All must hold for the window search to equal a full scan; Group must be 0.
	Anchor   byte
	Class    func(c byte) bool
	AnchorOK func(text string, i int) bool
	// SpanOK, when set, filters candidate spans [start, end) in text (applied in both spans and windowSpans).
	// When used with Anchor/Class, any neighbour bytes SpanOK inspects must belong to Class so windowSpans
	// stays identical to a full scan.
	SpanOK func(text string, start, end int) bool

	// Windows, when set (by WindowsFromPattern, for compiled spec rules), lets a large text be searched only in
	// the runs of bytes that can hold a match (see windows.go). Used when Group is 0, Finder is nil and Anchor is 0.
	Windows *Windows

	// Spec is set on rules compiled from a rule spec (internal/rules/spec); nil for built-in and database rules.
	Spec *SpecInfo

	// Context, when set, decides after Keep whether a candidate span [start, end) of text is accepted, from the
	// text around it (eu04). A rejected candidate is counted as context_rejected in FindDetailed. The Why of an
	// accepted candidate says what supported it (tier T1 keyword, T2 field name); a zero Why means no context was
	// needed. It is called from the concurrent search of large texts, so it must not change shared state. Nil for
	// built-in and database rules.
	Context func(text string, start, end int) (ok bool, why Why)

	// Stage is StagePre (the zero value) or StagePost. A post rule runs after every pre rule has finished and loses
	// every overlap to a pre match (see Find).
	Stage Stage
	// FinderPost, when set on a post rule, finds the candidate spans instead of Re or Finder. It gets the matches
	// accepted so far (sorted by Start); the spans are byte offsets, ascending and not overlapping, like Finder's.
	// A post rule gets the whole text (no window search), so it must be linear in the text.
	FinderPost func(text string, accepted []Match) [][]int
}

// Stage says when a rule runs: pre (the default) or post.
type Stage string

const (
	StagePre  Stage = ""
	StagePost Stage = "post"
)

// Why says what made a candidate acceptable. Tier is "T1" (a keyword near the value), "T2" (a field name from the
// structure of the text: JSON key, key=value, tag, table header). Keyword is the keyword as written in the spec;
// Distance is the number of bytes between the keyword and the value (0 for T2).
type Why struct {
	Tier     string
	Keyword  string
	Distance int
}

// maxNeeds caps the rejected candidates a rule reports (RuleStat.Needs).
const maxNeeds = 20

// NeedContext is a candidate that Rule.Context rejected: where it is, and the keywords that would have accepted it.
// It never holds the value.
type NeedContext struct {
	Start, End int
	Keywords   []string
}

// needKeywords lists the keywords of the rule's spec, flat, in language order (sorted), without duplicates.
func (r Rule) needKeywords() []string {
	if r.Spec == nil || r.Spec.Context == nil {
		return nil
	}
	langs := make([]string, 0, len(r.Spec.Context.Keywords))
	for l := range r.Spec.Context.Keywords {
		langs = append(langs, l)
	}
	sort.Strings(langs)
	var out []string
	seen := map[string]bool{}
	for _, l := range langs {
		for _, k := range r.Spec.Context.Keywords[l] {
			if !seen[k] {
				seen[k] = true
				out = append(out, k)
			}
		}
	}
	return out
}

// SpecInfo is what a compiled spec rule carries besides the matching code.
type SpecInfo struct {
	ID         string // spec id, e.g. "es.dni" (also the rule's Name)
	Country    string
	Category   string
	Confidence string       // high | medium | low
	Context    *SpecContext // nil when the spec has no context
}

// SpecContext holds the context words of a spec. spec.Compile builds Rule.Context from them (internal/rules/context); the lists here are also what a rejected candidate reports as the keywords that would have accepted it.
type SpecContext struct {
	Window   int
	Keywords map[string][]string
}

// InsertBefore returns list with extra inserted just before the first rule named name, or at the end when
// there is none. The input slice is not modified.
func InsertBefore(list []Rule, name string, extra ...Rule) []Rule {
	at := len(list)
	for i, r := range list {
		if r.Name == name {
			at = i
			break
		}
	}
	out := make([]Rule, 0, len(list)+len(extra))
	out = append(out, list[:at]...)
	out = append(out, extra...)
	return append(out, list[at:]...)
}

// PrefilterFromPattern derives a prefilter from an RE2 pattern: every match must contain a literal the
// pattern requires, or enough bytes of a required ASCII character class. It returns nil when the pattern
// has none (alternations, case-folded literals, non-ASCII classes) or does not parse. The check is
// conservative: it returns false only when the pattern cannot match.
func PrefilterFromPattern(pattern string) func(text string) bool {
	re, err := syntax.Parse(pattern, syntax.Perl)
	if err != nil {
		return nil
	}
	var lits []string
	var classes []requiredClass
	collectRequired(re, &lits, &classes)

	best := ""
	for _, l := range lits {
		if len(l) > len(best) {
			best = l
		}
	}
	var cls *requiredClass
	for i := range classes {
		c := &classes[i]
		if cls == nil || c.min > cls.min || (c.min == cls.min && c.size < cls.size) {
			cls = c
		}
	}
	switch {
	case len(best) >= 2:
		return func(text string) bool { return strings.Contains(text, best) }
	case cls != nil && (best == "" || cls.min >= 3):
		return cls.check()
	case best != "":
		return func(text string) bool { return strings.Contains(text, best) }
	}
	return nil
}

// requiredClass: a match contains at least min bytes from the set.
type requiredClass struct {
	set  [128]bool
	size int
	min  int
}

func (c *requiredClass) check() func(string) bool {
	if c.size == 10 && c.set['0'] && c.set['9'] {
		n := c.min
		return func(text string) bool { return hasDigits(text, n) }
	}
	set, n := c.set, c.min
	return func(text string) bool {
		count := 0
		for i := 0; i < len(text); i++ {
			if text[i] < 128 && set[text[i]] {
				count++
				if count >= n {
					return true
				}
			}
		}
		return false
	}
}

// classOf converts a character class to a byte set; ok is false for non-ASCII or very wide classes.
func classOf(re *syntax.Regexp, min int) (requiredClass, bool) {
	var c requiredClass
	c.min = min
	for i := 0; i+1 < len(re.Rune); i += 2 {
		lo, hi := re.Rune[i], re.Rune[i+1]
		if hi >= 128 {
			return c, false
		}
		for r := lo; r <= hi; r++ {
			if !c.set[r] {
				c.set[r] = true
				c.size++
			}
		}
	}
	return c, c.size > 0 && c.size <= 64
}

// collectRequired gathers the literals and classes that every match of re must contain.
func collectRequired(re *syntax.Regexp, lits *[]string, classes *[]requiredClass) {
	switch re.Op {
	case syntax.OpLiteral:
		if re.Flags&syntax.FoldCase == 0 {
			*lits = append(*lits, string(re.Rune))
		}
	case syntax.OpCharClass:
		if c, ok := classOf(re, 1); ok {
			*classes = append(*classes, c)
		}
	case syntax.OpCapture, syntax.OpPlus:
		collectRequired(re.Sub[0], lits, classes)
	case syntax.OpRepeat:
		if re.Min < 1 {
			return
		}
		if sub := re.Sub[0]; sub.Op == syntax.OpCharClass {
			if c, ok := classOf(sub, re.Min); ok {
				*classes = append(*classes, c)
			}
			return
		}
		collectRequired(re.Sub[0], lits, classes)
	case syntax.OpConcat:
		for _, s := range re.Sub {
			collectRequired(s, lits, classes)
		}
	}
}

// mayMatch reports whether the rule's regex needs to run on text.
func (r Rule) mayMatch(text string) bool {
	return r.Prefilter == nil || r.Prefilter(text)
}

// filterSpans applies r.SpanOK to spans when set.
func (r Rule) filterSpans(text string, spans [][]int) [][]int {
	if r.SpanOK == nil || len(spans) == 0 {
		return spans
	}
	kept := spans[:0]
	for _, loc := range spans {
		if r.SpanOK(text, loc[0], loc[1]) {
			kept = append(kept, loc)
		}
	}
	return kept
}

// spans returns the [start, end] byte offsets of the rule's candidate matches in text.
func (r Rule) spans(text string) [][]int {
	if r.Finder != nil {
		return r.Finder(text)
	}
	if r.Group == 0 {
		return r.filterSpans(text, r.Re.FindAllStringIndex(text, -1))
	}
	var spans [][]int
	for _, loc := range r.Re.FindAllStringSubmatchIndex(text, -1) {
		for g := r.Group; g <= max(r.Group, r.GroupTo) && 2*g+1 < len(loc); g++ {
			if loc[2*g] >= 0 {
				spans = append(spans, loc[2*g:2*g+2])
				break
			}
		}
	}
	return r.filterSpans(text, spans)
}

// Match is one accepted finding in the text.
type Match struct {
	Rule  string // Rule.Name
	Label string // Rule.Label
	Start int    // byte offset in the text, inclusive
	End   int    // byte offset, exclusive
	Value string // text[Start:End]
	// Why is set only for a match that a context step accepted (Rule.Context); nil means tier T0: no context was needed.
	Why *Why
}

var isoDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// Builtin returns the detectors in priority order: earlier rules win overlaps.
// name and org come just before phone, so IDs and numbers win overlaps; phone is last.
func Builtin() []Rule {
	return []Rule{
		{
			Name:      "email",
			Label:     "EMAIL",
			Re:        regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}`),
			Prefilter: prefilterEmail,
			Anchor:    '@',
			Class:     emailClass,
		},
		{
			Name:      "ipv4",
			Label:     "IPV4",
			Re:        regexp.MustCompile(`\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b`),
			Prefilter: prefilterIPv4,
			Anchor:    '.',
			Class:     ipv4Class,
			AnchorOK:  ipv4AnchorOK,
			SpanOK:    ipv4SpanOK,
		},
		privateKeyRule(),
		jwtRule(),
		apiKeyRule(),
		awsKeyRule(),
		secretAssignRule(),
		ibanRule(),
		cardRule(),
		hetuRule(),
		ytunnusRule(),
		nameRule(),
		orgRule(),
		{
			Name:      "phone",
			Label:     "PHONE",
			Re:        phoneRe,
			Finder:    findPhones,
			Prefilter: prefilterPhone,
			Keep:      keepPhone,
		},
		secretUnknownRule(),
		secretUnknownAnyRule(),
	}
}

// Find applies rules in order and returns the accepted matches sorted by Start.
// A match is accepted only if it does not overlap an already accepted match.
// Pre rules run first, in the order given (concurrently for a large text); then the post rules, one after another in
// the order given, each seeing the matches accepted so far. A pre rule wins an overlap over a post rule whatever the
// slice order.
func Find(text string, rules []Rule) []Match {
	matches, _ := findStaged(text, rules)
	return matches
}

// ruleRun is what one rule did in findStaged.
type ruleRun struct {
	res        ruleResult
	candidates int
	accepted   int
	took       time.Duration // candidate search plus merge
}

// findStaged runs the pre rules, then the post rules, and returns the matches and one ruleRun per rule in the order
// of rs.
func findStaged(text string, rs []Rule) ([]Match, []ruleRun) {
	runs := make([]ruleRun, len(rs))
	matches := make([]Match, 0)
	ranks := confidenceRanks(rs)
	var pre, post []int
	for i, r := range rs {
		if r.Stage == StagePost {
			post = append(post, i)
		} else {
			pre = append(pre, i)
		}
	}
	preRules := rs
	if len(post) > 0 {
		preRules = make([]Rule, len(pre))
		for k, i := range pre {
			preRules[k] = rs[i]
		}
	}
	for k, res := range findCandidates(text, preRules) {
		i := k
		if len(post) > 0 {
			i = pre[k]
		}
		began := time.Now()
		run := ruleRun{res: res}
		matches, run.candidates, run.accepted = addRule(matches, rs[i], text, res.cands, ranks)
		run.took = res.took + time.Since(began)
		runs[i] = run
	}
	for _, i := range post {
		began := time.Now()
		run := ruleRun{res: rs[i].candidatesAfter(text, matches)}
		matches, run.candidates, run.accepted = addRule(matches, rs[i], text, run.res.cands, ranks)
		run.took = time.Since(began)
		runs[i] = run
	}
	return matches, runs
}

// confidenceRanks maps the name of each spec rule to its confidence (low 1, medium 2, high 3); built-in and custom
// rules are absent (0). nil when no rule is a spec rule.
func confidenceRanks(rs []Rule) map[string]int {
	var ranks map[string]int
	for _, r := range rs {
		if r.Spec == nil {
			continue
		}
		if ranks == nil {
			ranks = make(map[string]int)
		}
		switch r.Spec.Confidence {
		case "high":
			ranks[r.Name] = 3
		case "medium":
			ranks[r.Name] = 2
		default:
			ranks[r.Name] = 1
		}
	}
	return ranks
}

// canDisplace reports whether a pre-stage candidate [start, end) with why and confidence rank mine displaces an
// earlier overlapping match m:
//   1. Context upgrade: the candidate has context (why != nil) and either m had none (and m is not a higher-rank
//      spec rule), or m also had context and is a lower-rank spec rule (e.g. medium validated over low format-only).
//   2. Strictly wider spec match: a spec rule (mine > 0) strictly contains m's span with at least m's confidence
//      rank and without losing context (e.g. eu.vat.es "ES 39456450L" over es.dni "39456450L").
func canDisplace(m Match, start, end int, why *Why, mine int, ranks map[string]int) bool {
	other := ranks[m.Rule]
	if why != nil {
		if m.Why == nil && mine >= other {
			return true
		}
		if m.Why != nil && other > 0 && mine > other {
			return true
		}
	}
	if mine > 0 && mine >= other && !(m.Why != nil && why == nil) {
		if start <= m.Start && end >= m.End && (end-start) > (m.End-m.Start) {
			return true
		}
	}
	return false
}

// addRule merges the accepted candidates (from Rule.candidates, so regex and Keep already ran) into accepted, which must be
// sorted by Start and pairwise non-overlapping. It returns the merged slice (sorted by Start), how many
// candidates passed Keep, and how many of those were accepted. Cost is O(len(accepted) + candidates).
// Candidates of one rule come in ascending order and do not overlap each other, so a candidate only
// has to be checked against accepted.
func addRule(accepted []Match, r Rule, text string, cands []candidate, ranks map[string]int) ([]Match, int, int) {
	var added []Match
	candidates := 0
	var removed []bool // accepted matches displaced by a context-confirmed candidate
	next := 0          // accepted[:next] ends at or before the current candidate, and so before every later one
	for _, c := range cands {
		start, end := c.start, c.end
		value := text[start:end]
		candidates++
		for next < len(accepted) && accepted[next].End <= start {
			next++
		}
		// Only accepted[next] can overlap: it ends after start, and every later one starts at or after it.
		if next < len(accepted) && start < accepted[next].End && accepted[next].Start < end {
			// Post rules never displace anything.
			if r.Stage == StagePost {
				continue
			}
			j := next
			wins := true
			mine := ranks[r.Name]
			for ; j < len(accepted) && accepted[j].Start < end; j++ {
				if !canDisplace(accepted[j], start, end, c.why, mine, ranks) {
					wins = false
					break
				}
			}
			if !wins {
				continue
			}
			if removed == nil {
				removed = make([]bool, len(accepted))
			}
			for k := next; k < j; k++ {
				removed[k] = true
			}
		}
		added = append(added, Match{
			Rule:  r.Name,
			Label: r.Label,
			Start: start,
			End:   end,
			Value: value,
			Why:   c.why,
		})
	}
	if removed != nil {
		kept := accepted[:0]
		for i, m := range accepted {
			if !removed[i] {
				kept = append(kept, m)
			}
		}
		accepted = kept
	}
	return mergeByStart(accepted, added), candidates, len(added)
}

// mergeByStart merges b into a, both sorted by Start, and returns the result sorted by Start.
// It works from the back, so a grows in place and nothing is copied twice. On equal Start,
// matches from a come first.
func mergeByStart(a, b []Match) []Match {
	if len(b) == 0 {
		return a
	}
	n := len(a)
	a = append(a, b...)
	i, j, k := n-1, len(b)-1, len(a)-1
	for j >= 0 {
		if i >= 0 && a[i].Start > b[j].Start {
			a[k] = a[i]
			i--
		} else {
			a[k] = b[j]
			j--
		}
		k--
	}
	return a
}
