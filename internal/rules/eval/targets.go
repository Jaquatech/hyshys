package eval

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
)

// Targets from 07-evaluation.md section 3, checked for the default profile (balanced):
//
//   - high confidence specs: precision >= 0.999 (over the positives), recall >= 0.99 (exact span and label);
//   - medium confidence specs: precision >= 0.99 over the positives and the hard negatives (digits negatives
//     and confusions), recall >= 0.95 with context present (every positive of a medium spec has a keyword);
//   - noise: fewer than 1 false positive per 10,000 words.
//
// Low confidence specs have no target in 07; they are reported.
const (
	HighPrecision   = 0.999
	HighRecall      = 0.99
	MediumPrecision = 0.99
	MediumRecall    = 0.95
	NoiseMax        = 1.0
)

// Check is one target and its measured value. Op is ">=" (value must reach the target) or "<" (stay below it).
type Check struct {
	Key    string  `json:"key"`
	Value  float64 `json:"value"`
	Target float64 `json:"target"`
	Op     string  `json:"op"`
	Pass   bool    `json:"pass"`
}

// round4 is the precision values are stored and compared at.
func round4(v float64) float64 { return math.Round(v*10000) / 10000 }

func newCheck(key string, value, target float64, op string) Check {
	value = round4(value)
	pass := value >= target
	if op == "<" {
		pass = value < target
	}
	return Check{Key: key, Value: value, Target: target, Op: op, Pass: pass}
}

// Checks lists every target check of a result, sorted by key. A spec that has no rule in the profile (its
// built-in alias is enabled) gets no precision check; a spec without positives gets none at all.
func Checks(r *Result) []Check {
	var out []Check
	for _, s := range r.Specs {
		switch s.Confidence {
		case "high":
			out = append(out, newCheck("recall/"+s.Spec, s.Recall, HighRecall, ">="))
			if s.HasRule {
				out = append(out, newCheck("precision/"+s.Spec, s.PrecisionExact, HighPrecision, ">="))
			}
		case "medium":
			out = append(out, newCheck("recall/"+s.Spec, s.Recall, MediumRecall, ">="))
			if s.HasRule {
				out = append(out, newCheck("precision_hard_neg/"+s.Spec, s.PrecisionHardNeg, MediumPrecision, ">="))
			}
		}
	}
	if r.Noise.Words > 0 {
		out = append(out, newCheck("noise_fp_per_10000_words", r.Noise.PerTenThousand, NoiseMax, "<"))
	}
	if r.Seed.Cases > 0 {
		out = append(out, newCheck("seed_confusions_passed", ratio(r.Seed.Passed, r.Seed.Cases), 1, ">="))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out
}

// Shortfall is how far a missed check is from its target, for ordering (largest first).
func (c Check) Shortfall() float64 {
	if c.Op == "<" {
		return c.Value - c.Target
	}
	return c.Target - c.Value
}

// Misses returns the checks that miss their target, the worst first.
func Misses(checks []Check) []Check {
	var out []Check
	for _, c := range checks {
		if !c.Pass {
			out = append(out, c)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if a, b := out[i].Shortfall(), out[j].Shortfall(); a != b {
			return a > b
		}
		return out[i].Key < out[j].Key
	})
	return out
}

// Baseline is testdata/eu/baseline.json: the checks that miss their target today, with the measured value.
// The test fails for a miss that is not listed and for a listed one that got worse; it reports a listed one
// that now passes or got better.
type Baseline struct {
	Note        string          `json:"note"`
	Profile     string          `json:"profile"`
	Sensitivity string          `json:"sensitivity"`
	Misses      []BaselineEntry `json:"misses"`
}

// BaselineEntry is one accepted miss.
type BaselineEntry struct {
	Key    string  `json:"key"`
	Value  float64 `json:"value"`
	Target float64 `json:"target"`
	Op     string  `json:"op"`
}

// NewBaseline builds the baseline from the current misses.
func NewBaseline(r *Result, checks []Check) Baseline {
	b := Baseline{
		Note: "Checks that miss their 07-evaluation target today, with the measured value. " +
			"A miss that is not listed, or a listed one that got worse, fails go test ./internal/rules/eval/. " +
			"Regenerate with: go run ./cmd/hyshys-eval -write-baseline",
		Profile:     r.Profile,
		Sensitivity: r.Sensitivity,
		Misses:      []BaselineEntry{},
	}
	for _, c := range Misses(checks) {
		b.Misses = append(b.Misses, BaselineEntry{Key: c.Key, Value: c.Value, Target: c.Target, Op: c.Op})
	}
	return b
}

// ParseBaseline reads baseline.json (line endings do not matter).
func ParseBaseline(data []byte) (Baseline, error) {
	var b Baseline
	if err := json.Unmarshal(data, &b); err != nil {
		return Baseline{}, fmt.Errorf("baseline: %w", err)
	}
	return b, nil
}

// MarshalBaseline is the committed form.
func MarshalBaseline(b Baseline) ([]byte, error) {
	out, err := json.MarshalIndent(b, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(out, '\n'), nil
}

// CompareBaseline returns the problems (a miss not in the baseline, a listed miss that got worse) and the
// notes (a listed miss that now passes or improved, a listed key that is no longer measured).
func CompareBaseline(checks []Check, b Baseline) (problems, notes []string) {
	listed := map[string]BaselineEntry{}
	for _, e := range b.Misses {
		listed[e.Key] = e
	}
	seen := map[string]bool{}
	for _, c := range checks {
		seen[c.Key] = true
		e, ok := listed[c.Key]
		switch {
		case !c.Pass && !ok:
			problems = append(problems, fmt.Sprintf("%s = %.4f misses its target (%s %.4f) and is not in the baseline", c.Key, c.Value, c.Op, c.Target))
		case !c.Pass && ok && worse(c, e):
			problems = append(problems, fmt.Sprintf("%s = %.4f is worse than the baseline %.4f (target %s %.4f)", c.Key, c.Value, e.Value, c.Op, c.Target))
		case c.Pass && ok:
			notes = append(notes, fmt.Sprintf("%s now passes (%.4f, target %s %.4f): remove it from the baseline", c.Key, c.Value, c.Op, c.Target))
		case !c.Pass && ok && better(c, e):
			notes = append(notes, fmt.Sprintf("%s improved from %.4f to %.4f (target %s %.4f): update the baseline", c.Key, e.Value, c.Value, c.Op, c.Target))
		}
	}
	for _, e := range b.Misses {
		if !seen[e.Key] {
			notes = append(notes, fmt.Sprintf("%s is in the baseline but no longer measured", e.Key))
		}
	}
	sort.Strings(problems)
	sort.Strings(notes)
	return problems, notes
}

func worse(c Check, e BaselineEntry) bool {
	if c.Op == "<" {
		return c.Value > e.Value+1e-9
	}
	return c.Value < e.Value-1e-9
}

func better(c Check, e BaselineEntry) bool {
	if c.Op == "<" {
		return c.Value < e.Value-1e-9
	}
	return c.Value > e.Value+1e-9
}

// Summary is a one-line description of a check for the report.
func (c Check) Summary() string {
	return fmt.Sprintf("%s: %.4f (target %s %s)", c.Key, c.Value, c.Op, strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.4f", c.Target), "0"), "."))
}
