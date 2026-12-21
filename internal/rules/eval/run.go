package eval

import (
	"fmt"
	"sort"
	"strings"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
)

// Profile is what the rules are built from: which packs, at which sensitivity, with or without the built-in rules.
type Profile struct {
	Name        string
	Sensitivity string // strict | balanced | quiet
	Packs       []spec.Pack
	Builtins    bool
}

// Profile names for ProfileByName.
const (
	ProfileDefault   = "default"    // all packs, balanced, with the built-in rules (as the proxy runs them)
	ProfileStrict    = "strict"     // the same at strict
	ProfileQuiet     = "quiet"      // the same at quiet
	ProfilePacksOnly = "packs-only" // all packs, balanced, without the built-in rules
	ProfileBuiltin   = "builtin"    // the built-in rules only
)

// ProfileNames lists the names ProfileByName knows.
func ProfileNames() []string {
	return []string{ProfileDefault, ProfileStrict, ProfileQuiet, ProfilePacksOnly, ProfileBuiltin}
}

// ProfileByName builds a named profile over packs.
func ProfileByName(name string, packs []spec.Pack) (Profile, error) {
	p := Profile{Name: name, Sensitivity: spec.SensitivityBalanced, Packs: packs, Builtins: true}
	switch name {
	case ProfileDefault:
	case ProfileStrict:
		p.Sensitivity = spec.SensitivityStrict
	case ProfileQuiet:
		p.Sensitivity = spec.SensitivityQuiet
	case ProfilePacksOnly:
		p.Builtins = false
	case ProfileBuiltin:
		p.Packs = nil
	default:
		return Profile{}, fmt.Errorf("unknown profile %q (known: %s)", name, strings.Join(ProfileNames(), ", "))
	}
	return p, nil
}

// builtinsEnabled are the built-in rules the proxy seeds as enabled: all but name, org and the two unknown-secret
// post rules (st03).
func builtinsEnabled() []rules.Rule {
	var out []rules.Rule
	for _, r := range rules.Builtin() {
		if r.Name == "name" || r.Name == "org" || r.Name == "secret_unknown" || r.Name == "secret_unknown_any" {
			continue
		}
		out = append(out, r)
	}
	return out
}

// Rules compiles the profile: the enabled built-in rules in priority order, with the pack rules inserted before
// phone (as ruleset.AddSpecRules does). A spec whose builtin_alias is enabled is left out.
func (p Profile) Rules() ([]rules.Rule, error) {
	var base []rules.Rule
	var names []string
	if p.Builtins {
		base = builtinsEnabled()
		for _, r := range base {
			names = append(names, r.Name)
		}
	}
	var specRules []rules.Rule
	for _, pk := range p.Packs {
		rs, errs := spec.CompilePack(pk, spec.CompileOptions{Sensitivity: p.Sensitivity, Builtins: names})
		if len(errs) > 0 {
			return nil, errs[0]
		}
		specRules = append(specRules, rs...)
	}
	return rules.InsertBefore(base, "phone", specRules...), nil
}

// RuleResult is what one rule did. Matches, TPExact and TPRelaxed count matches in the positives corpus: a
// match is a true positive when its label equals the label of an expected span and it has that span's exact
// boundaries (exact) or overlaps it (relaxed), whichever rule the span belongs to.
type RuleResult struct {
	Rule       string `json:"rule"`
	Label      string `json:"label"`
	Confidence string `json:"confidence,omitempty"` // empty for built-in rules
	Matches    int    `json:"matches"`
	TPExact    int    `json:"tp_exact"`
	TPRelaxed  int    `json:"tp_relaxed"`
	// HardNegFP counts matches that are false positives in the digits negatives and in the confusions.
	HardNegFP int `json:"hard_neg_fp"`
	NoiseFP   int `json:"noise_fp"`
	// ContextRejected counts candidates the context step rejected, over all corpora.
	ContextRejected int `json:"context_rejected"`
	// ContextRejectedPos counts them in the positives alone: each is a positive that was lost to the context step
	// (or, when the same value was also taken by another rule, a duplicate).
	ContextRejectedPos int `json:"context_rejected_positives"`

	PrecisionExact   float64 `json:"precision_exact"`
	PrecisionRelaxed float64 `json:"precision_relaxed"`
	// PrecisionHardNeg is the precision over the positives and the hard negatives (digits and confusions).
	PrecisionHardNeg float64 `json:"precision_hard_neg"`
}

// SpecResult is the recall side: how many of a spec's positives were found with the right label.
type SpecResult struct {
	Spec         string  `json:"spec"`
	Country      string  `json:"country"`
	Category     string  `json:"category"`
	Confidence   string  `json:"confidence"`
	Label        string  `json:"label"`
	Positives    int     `json:"positives"`
	FoundExact   int     `json:"found_exact"`
	FoundRelaxed int     `json:"found_relaxed"`
	Recall       float64 `json:"recall_exact"`
	RecallRelax  float64 `json:"recall_relaxed"`
	F1Exact      float64 `json:"f1_exact"`
	F1Relaxed    float64 `json:"f1_relaxed"`
	// WonBy counts, per rule, the positives found exactly; a rule other than the spec's own took the value.
	WonBy map[string]int `json:"won_by,omitempty"`
	// Sources counts the positives by where the value came from.
	Sources map[string]int `json:"sources,omitempty"`
	// HasRule is false when the spec was not compiled into the profile (its builtin_alias is enabled).
	HasRule bool `json:"has_rule"`
	// Precision of the spec's own rule (see RuleResult); 1 when it has no rule or made no match.
	PrecisionExact   float64 `json:"precision_exact"`
	PrecisionRelaxed float64 `json:"precision_relaxed"`
	PrecisionHardNeg float64 `json:"precision_hard_neg"`
}

// LabelResult is per label, over the positives: precision, recall and F1, exact and relaxed.
type LabelResult struct {
	Label        string  `json:"label"`
	Expected     int     `json:"expected"`
	Matches      int     `json:"matches"`
	TPExact      int     `json:"tp_exact"`
	TPRelaxed    int     `json:"tp_relaxed"`
	FoundExact   int     `json:"found_exact"`
	FoundRelaxed int     `json:"found_relaxed"`
	PrecisionEx  float64 `json:"precision_exact"`
	RecallEx     float64 `json:"recall_exact"`
	F1Ex         float64 `json:"f1_exact"`
	PrecisionRel float64 `json:"precision_relaxed"`
	RecallRel    float64 `json:"recall_relaxed"`
	F1Rel        float64 `json:"f1_relaxed"`
}

// CoverageCell is one cell of the country x category matrix: the specs of that country and category and the
// mean exact recall of their positives.
type CoverageCell struct {
	Country  string  `json:"country"`
	Category string  `json:"category"`
	Specs    int     `json:"specs"`
	Recall   float64 `json:"recall_exact"`
}

// NegativeResult is a run over a negative corpus: every match is a false positive (a label in a record's Allow
// list excepted).
type NegativeResult struct {
	Docs           int            `json:"docs,omitempty"`
	Words          int            `json:"words"`
	FalsePositives int            `json:"false_positives"`
	PerTenThousand float64        `json:"fp_per_10000_words"`
	ByRule         map[string]int `json:"by_rule,omitempty"`
	// Detected counts the matches that were allowed (phone numbers in the phone records).
	Allowed int `json:"allowed,omitempty"`
}

// ConfusionPair is one confusions file: how many records the right rule (label) took and which rule took the
// others.
type ConfusionPair struct {
	Pair    string         `json:"pair"`
	Docs    int            `json:"docs"`
	Correct int            `json:"correct"`
	Wrong   map[string]int `json:"wrong_by_rule,omitempty"` // rule that took the value with another label
	Missed  int            `json:"missed"`                  // nothing matched the value
}

// SeedResult is the outcome of confusions/seed.jsonl.
type SeedResult struct {
	Cases  int      `json:"cases"`
	Passed int      `json:"passed"`
	Failed []string `json:"failed,omitempty"`
}

// Result is a full run.
type Result struct {
	Profile     string `json:"profile"`
	Sensitivity string `json:"sensitivity"`
	Builtins    bool   `json:"builtin_rules"`

	Corpus     CorpusInfo      `json:"corpus"`
	Rules      []RuleResult    `json:"rules"`
	Specs      []SpecResult    `json:"specs"`
	Labels     []LabelResult   `json:"labels"`
	Coverage   []CoverageCell  `json:"coverage"`
	Digits     NegativeResult  `json:"digits"`
	Noise      NegativeResult  `json:"noise"`
	Confusions []ConfusionPair `json:"confusions"`
	Seed       SeedResult      `json:"seed"`
}

// CorpusInfo counts what was run.
type CorpusInfo struct {
	Positives  int `json:"positives"`
	Digits     int `json:"digits"`
	NoiseWords int `json:"noise_words"`
	Confusions int `json:"confusions"`
	SeedCases  int `json:"seed_cases"`
}

func ratio(a, b int) float64 {
	if b == 0 {
		return 1
	}
	return float64(a) / float64(b)
}

func f1(p, r float64) float64 {
	if p+r == 0 {
		return 0
	}
	return 2 * p * r / (p + r)
}

func overlaps(m rules.Match, s Span) bool { return m.Start < s.End && s.Start < m.End }

// Run evaluates a profile on a corpus.
func Run(c *Corpus, p Profile) (*Result, error) {
	rs, err := p.Rules()
	if err != nil {
		return nil, err
	}
	meta := map[string]spec.Spec{}
	for _, pk := range p.Packs {
		for _, s := range pk.Specs {
			meta[s.ID] = s
		}
	}
	res := &Result{Profile: p.Name, Sensitivity: p.Sensitivity, Builtins: p.Builtins}
	res.Corpus = CorpusInfo{Positives: len(c.Positives), Digits: len(c.Digits), NoiseWords: words(c.Noise),
		Confusions: len(c.Confusions), SeedCases: len(c.Seeds)}

	rr := map[string]*RuleResult{}
	var order []string
	for _, r := range rs {
		x := &RuleResult{Rule: r.Name, Label: r.Label}
		if r.Spec != nil {
			x.Confidence = r.Spec.Confidence
		}
		rr[r.Name] = x
		order = append(order, r.Name)
	}
	reject := func(stats []rules.RuleStat, pos bool) {
		for _, st := range stats {
			if x := rr[st.Name]; x != nil {
				x.ContextRejected += st.ContextRejected
				if pos {
					x.ContextRejectedPos += st.ContextRejected
				}
			}
		}
	}

	// Positives.
	specs := map[string]*SpecResult{}
	labels := map[string]*LabelResult{}
	label := func(l string) *LabelResult {
		if labels[l] == nil {
			labels[l] = &LabelResult{Label: l}
		}
		return labels[l]
	}
	for _, d := range c.Positives {
		ms, stats := rules.FindDetailed(d.Text, rs)
		reject(stats, true)
		foundEx := make([]bool, len(d.Spans))
		foundRel := make([]bool, len(d.Spans))
		winner := make([]string, len(d.Spans))
		for _, m := range ms {
			x := rr[m.Rule]
			x.Matches++
			lab := label(m.Label)
			lab.Matches++
			exact, relaxed := false, false
			for j, s := range d.Spans {
				if s.Label != m.Label || !overlaps(m, s) {
					continue
				}
				relaxed = true
				foundRel[j] = true
				if m.Start == s.Start && m.End == s.End {
					exact = true
					foundEx[j] = true
				}
				if winner[j] == "" || exact {
					winner[j] = m.Rule
				}
			}
			if exact {
				x.TPExact++
				lab.TPExact++
			}
			if relaxed {
				x.TPRelaxed++
				lab.TPRelaxed++
			}
		}
		for j, s := range d.Spans {
			id := s.Spec
			if id == "" {
				id = d.Spec
			}
			sr := specs[id]
			if sr == nil {
				sr = &SpecResult{Spec: id, WonBy: map[string]int{}, Sources: map[string]int{}}
				if sp, ok := meta[id]; ok {
					sr.Country, sr.Category, sr.Confidence, sr.Label = sp.Country, sp.Category, sp.Confidence, labelOf(sp)
				} else {
					sr.Label = s.Label
				}
				specs[id] = sr
			}
			sr.Positives++
			sr.Sources[d.Source]++
			lab := label(s.Label)
			lab.Expected++
			if foundRel[j] {
				sr.FoundRelaxed++
				lab.FoundRelaxed++
			}
			if foundEx[j] {
				sr.FoundExact++
				lab.FoundExact++
				sr.WonBy[winner[j]]++
			}
		}
	}

	// Digits negatives.
	res.Digits = negatives(c.Digits, rs, rr, reject)
	// Noise.
	res.Noise = noise(c.Noise, rs, rr, reject)
	// Confusions.
	res.Confusions = confusions(c.Confusions, rs, rr, reject)
	res.Seed = seeds(c.Seeds, p)

	for _, name := range order {
		x := rr[name]
		x.PrecisionExact = ratio(x.TPExact, x.Matches)
		x.PrecisionRelaxed = ratio(x.TPRelaxed, x.Matches)
		x.PrecisionHardNeg = ratio(x.TPExact, x.Matches+x.HardNegFP)
		res.Rules = append(res.Rules, *x)
	}

	ids := make([]string, 0, len(specs))
	for id := range specs {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		sr := specs[id]
		sr.Recall = ratio(sr.FoundExact, sr.Positives)
		sr.RecallRelax = ratio(sr.FoundRelaxed, sr.Positives)
		sr.PrecisionExact, sr.PrecisionRelaxed, sr.PrecisionHardNeg = 1, 1, 1
		if x := rr[id]; x != nil {
			sr.HasRule = true
			sr.PrecisionExact, sr.PrecisionRelaxed, sr.PrecisionHardNeg = x.PrecisionExact, x.PrecisionRelaxed, x.PrecisionHardNeg
		}
		sr.F1Exact = f1(sr.PrecisionExact, sr.Recall)
		sr.F1Relaxed = f1(sr.PrecisionRelaxed, sr.RecallRelax)
		res.Specs = append(res.Specs, *sr)
	}

	names := make([]string, 0, len(labels))
	for l := range labels {
		names = append(names, l)
	}
	sort.Strings(names)
	for _, l := range names {
		x := labels[l]
		x.PrecisionEx = ratio(x.TPExact, x.Matches)
		x.PrecisionRel = ratio(x.TPRelaxed, x.Matches)
		x.RecallEx = ratio(x.FoundExact, x.Expected)
		x.RecallRel = ratio(x.FoundRelaxed, x.Expected)
		x.F1Ex = f1(x.PrecisionEx, x.RecallEx)
		x.F1Rel = f1(x.PrecisionRel, x.RecallRel)
		res.Labels = append(res.Labels, *x)
	}
	res.Coverage = coverage(res.Specs)
	return res, nil
}

// coverage builds the country x category matrix over the specs that have positives.
func coverage(specs []SpecResult) []CoverageCell {
	type key struct{ c, k string }
	sum := map[key]float64{}
	n := map[key]int{}
	for _, s := range specs {
		k := key{s.Country, s.Category}
		sum[k] += s.Recall
		n[k]++
	}
	var out []CoverageCell
	for k, cnt := range n {
		out = append(out, CoverageCell{Country: k.c, Category: k.k, Specs: cnt, Recall: sum[k] / float64(cnt)})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Country != out[j].Country {
			return out[i].Country < out[j].Country
		}
		return out[i].Category < out[j].Category
	})
	return out
}

func allowed(d Doc, label string) bool {
	for _, a := range d.Allow {
		if a == label {
			return true
		}
	}
	return false
}

type rejectFn func(stats []rules.RuleStat, pos bool)

func negatives(docs []Doc, rs []rules.Rule, rr map[string]*RuleResult, reject rejectFn) NegativeResult {
	out := NegativeResult{Docs: len(docs), ByRule: map[string]int{}}
	for _, d := range docs {
		out.Words += words(d.Text)
		ms, stats := rules.FindDetailed(d.Text, rs)
		reject(stats, false)
		for _, m := range ms {
			if allowed(d, m.Label) {
				out.Allowed++
				continue
			}
			out.FalsePositives++
			out.ByRule[m.Rule]++
			rr[m.Rule].HardNegFP++
		}
	}
	out.PerTenThousand = per10k(out.FalsePositives, out.Words)
	return out
}

func noise(text string, rs []rules.Rule, rr map[string]*RuleResult, reject rejectFn) NegativeResult {
	out := NegativeResult{ByRule: map[string]int{}, Words: words(text)}
	// Line by line: a line is a record, and a candidate cannot span lines in any of these texts.
	ms, stats := rules.FindDetailed(text, rs)
	reject(stats, false)
	for _, m := range ms {
		out.FalsePositives++
		out.ByRule[m.Rule]++
		rr[m.Rule].NoiseFP++
	}
	out.PerTenThousand = per10k(out.FalsePositives, out.Words)
	return out
}

func per10k(n, words int) float64 {
	if words == 0 {
		return 0
	}
	return float64(n) * 10000 / float64(words)
}

func confusions(docs []Doc, rs []rules.Rule, rr map[string]*RuleResult, reject rejectFn) []ConfusionPair {
	pairs := map[string]*ConfusionPair{}
	var names []string
	for _, d := range docs {
		cp := pairs[d.File]
		if cp == nil {
			cp = &ConfusionPair{Pair: d.File, Wrong: map[string]int{}}
			pairs[d.File] = cp
			names = append(names, d.File)
		}
		cp.Docs++
		ms, stats := rules.FindDetailed(d.Text, rs)
		reject(stats, false)
		s := d.Spans[0]
		hit := false
		var other string
		for _, m := range ms {
			if m.Start == s.Start && m.End == s.End && m.Label == s.Label {
				hit = true
				continue
			}
			rr[m.Rule].HardNegFP++
			if overlaps(m, s) {
				other = m.Rule
			}
		}
		switch {
		case hit:
			cp.Correct++
		case other != "":
			cp.Wrong[other]++
		default:
			cp.Missed++
		}
	}
	sort.Strings(names)
	out := make([]ConfusionPair, 0, len(names))
	for _, n := range names {
		out = append(out, *pairs[n])
	}
	return out
}

func seeds(cases []SeedCase, p Profile) SeedResult {
	out := SeedResult{Cases: len(cases)}
	byName := map[string]spec.Pack{}
	for _, pk := range p.Packs {
		byName[pk.Pack] = pk
	}
	for _, sc := range cases {
		var rs []rules.Rule
		ok := true
		sens := sc.Sensitivity
		if sens == "" {
			sens = spec.SensitivityStrict
		}
		for _, name := range sc.Packs {
			pk, found := byName[name]
			if !found {
				ok = false
				break
			}
			r, errs := spec.CompilePack(pk, spec.CompileOptions{Sensitivity: sens})
			if len(errs) > 0 {
				ok = false
				break
			}
			rs = append(rs, r...)
		}
		if ok && Cleaned(sc.In, rules.Find(sc.In, rs)) == sc.Out {
			out.Passed++
		} else {
			out.Failed = append(out.Failed, sc.Name)
		}
	}
	return out
}

// Cleaned replaces each match with <LABEL_N>, numbered per label in order of appearance, the same value always
// getting the same number (the form of the pack text vectors).
func Cleaned(text string, ms []rules.Match) string {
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
