package proxy

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"hyshys/internal/rules"
)

const (
	maxTesterBytes = 1 << 20
	maxTesterText  = 100000
	maxDraftRules  = 200
)

// Timing by repetition: the Windows clock is too coarse for one run of a fast rule.
const (
	totalWindow  = 2 * time.Millisecond // the whole rule set runs until this much time has passed...
	totalMaxRuns = 2000                 // ...or this many times
	ruleWindow   = time.Millisecond     // each rule alone
	ruleMaxRuns  = 500
	timingBudget = 100 * time.Millisecond // all timing together; rules after the budget report 0
)

// RuleStatus describes the rules the debug listener uses. Errors is never sent as null.
type RuleStatus struct {
	Version int64    `json:"version"`
	Loaded  int      `json:"loaded"`
	Errors  []string `json:"errors"`
	// Mode is HYSHYS_ON_RULE_ERROR: "warn" or "block".
	Mode string `json:"mode,omitempty"`
}

// rulesTestRequest is the body of POST /rules/test. Rules nil (missing or null) means the saved rules.
type rulesTestRequest struct {
	Text         *string   `json:"text"`
	Rules        []ruleDef `json:"rules"`
	IncludeSaved bool      `json:"include_saved"`
	RuleSetID    *int64    `json:"rule_set_id"` // optional: use this rule set's rules as the saved rules
	Sensitivity  string    `json:"sensitivity,omitempty"`
	LabelMode    string    `json:"label_mode,omitempty"`
}

type ruleDef struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Pattern string `json:"pattern"`
	Label   string `json:"label"`
}

type testMatch struct {
	RuleName    string `json:"rule_name"`
	Label       string `json:"label"`
	Placeholder string `json:"placeholder"`
	Start       int    `json:"start"`
	End         int    `json:"end"`
	Value       string `json:"value"`
	// Why says what made the match acceptable: tier T0 (no context needed: built-in and database rules, high
	// confidence), T1 (a keyword near the value) or T2 (a field name). Keyword and distance only for T1 and T2.
	Why testWhy `json:"why"`
}

type testWhy struct {
	Tier     string `json:"tier"`
	Keyword  string `json:"keyword,omitempty"`
	Distance *int   `json:"distance,omitempty"` // bytes between the keyword and the value; 0 for a field name
}

// testNeed is a candidate that a rule's context step rejected: where it is and the keywords that would have
// accepted it. It never carries the value.
type testNeed struct {
	RuleName string   `json:"rule_name"`
	Start    int      `json:"start"`
	End      int      `json:"end"`
	Keywords []string `json:"keywords"`
}

// maxNeedsContext caps the needs_context list of one response.
const maxNeedsContext = 20

type testRuleStat struct {
	Name       string `json:"name"`
	Label      string `json:"label"`
	Candidates int    `json:"candidates"`
	Matches    int    `json:"matches"`
	// ContextRejected counts the candidates the rule's context step rejected (0 for rules without one).
	ContextRejected int   `json:"context_rejected"`
	Nanos           int64 `json:"nanos"` // average time per run of this rule alone
	Micros          int64 `json:"micros"`
}

type testResponse struct {
	Cleaned      string         `json:"cleaned"`
	Matches      []testMatch    `json:"matches"`
	NeedsContext []testNeed     `json:"needs_context"`
	Rules        []testRuleStat `json:"rules"`
	Errors       []string       `json:"errors"`
	TotalNanos   int64          `json:"total_nanos"` // average time per run of the whole rule set
	TotalMicros  int64          `json:"total_micros"`
}

// builtinRule describes one built-in detector for GET /rules/builtin.
type builtinRule struct {
	Name       string `json:"name"`
	Label      string `json:"label"`
	Pattern    string `json:"pattern"`
	Validated  bool   `json:"validated"` // the rule has a Keep check
	Pack       string `json:"pack,omitempty"`
	Country    string `json:"country,omitempty"`
	Category   string `json:"category,omitempty"`
	Confidence string `json:"confidence,omitempty"`
}

// rulesBuiltin answers GET /rules/builtin with the built-in detectors in priority order.
func (h *handler) rulesBuiltin(w http.ResponseWriter, r *http.Request) {
	list := make([]builtinRule, 0)
	for _, rule := range rules.Builtin() {
		pattern := rule.Re.String()
		if rule.Desc != "" {
			pattern = rule.Desc // a word-list rule: its regex holds the whole name list
		}
		br := builtinRule{
			Name:      rule.Name,
			Label:     rule.Label,
			Pattern:   pattern,
			Validated: rule.Keep != nil,
		}
		if rule.Spec != nil {
			br.Country = rule.Spec.Country
			br.Category = rule.Spec.Category
			br.Confidence = rule.Spec.Confidence
		}
		list = append(list, br)
	}
	body, err := encodeJSON(list)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error", "internal_error")
		return
	}
	writeBody(w, http.StatusOK, "application/json", body)
}

// averageNanos runs fn at least once, then again until window has passed or maxRuns runs were done.
// It returns the average time per run in nanoseconds.
func averageNanos(fn func(), window time.Duration, maxRuns int) int64 {
	began := time.Now()
	runs := 0
	for runs < maxRuns {
		fn()
		runs++
		if time.Since(began) >= window {
			break
		}
	}
	return time.Since(began).Nanoseconds() / int64(runs)
}

// roundMicros converts nanoseconds to microseconds, rounded to the nearest.
func roundMicros(nanos int64) int64 {
	return (nanos + 500) / 1000
}

// rulesStatus answers GET /rules/status.
func (h *handler) rulesStatus(w http.ResponseWriter, r *http.Request) {
	var st RuleStatus
	if h.o.RuleStatus != nil {
		st = h.o.RuleStatus()
	} else {
		st.Loaded = len(h.rules())
		st.Mode = "warn"
	}
	if st.Errors == nil {
		st.Errors = []string{}
	}
	body, err := encodeJSON(st)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error", "internal_error")
		return
	}
	writeBody(w, http.StatusOK, "application/json", body)
}

// rulesTest answers POST /rules/test: it runs the rules on the text and reports the matches.
// Nothing is stored, logged or sent upstream.
func (h *handler) rulesTest(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxTesterBytes))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		writeError(w, http.StatusRequestEntityTooLarge, "request too large", "invalid_request_error")
		return
	}
	if err != nil {
		writeInvalid(w)
		return
	}
	var req rulesTestRequest
	if json.Unmarshal(body, &req) != nil || req.Text == nil ||
		len(*req.Text) > maxTesterText || len(req.Rules) > maxDraftRules {
		writeInvalid(w)
		return
	}

	saved := h.rules()
	if req.RuleSetID != nil {
		var ok bool
		if h.o.RuleSourceForSet != nil {
			saved, ok = h.o.RuleSourceForSet(*req.RuleSetID)
		}
		if !ok {
			writeError(w, http.StatusBadRequest, "unknown rule set", "invalid_request_error")
			return
		}
	}
	set, errs := h.testRules(req, saved)
	text := *req.Text

	matches, stats := rules.FindDetailed(text, set)

	// Timing: the same runs again, repeated. The phase is capped by timingBudget.
	phase := time.Now()
	totalNanos := averageNanos(func() { rules.FindDetailed(text, set) }, totalWindow, totalMaxRuns)
	ruleNanos := make([]int64, len(set))
	for i := range set {
		if time.Since(phase) >= timingBudget {
			break
		}
		one := set[i : i+1]
		ruleNanos[i] = averageNanos(func() { rules.FindDetailed(text, one) }, ruleWindow, ruleMaxRuns)
	}

	// A throw-away session: placeholders always start at 1 and live sessions are untouched.
	sess := h.o.Sessions.Detached()
	cleaned := applyMatches(text, matches, sess)

	resp := testResponse{
		Cleaned:      cleaned,
		Matches:      make([]testMatch, 0, len(matches)),
		NeedsContext: make([]testNeed, 0),
		Rules:        make([]testRuleStat, 0, len(stats)),
		Errors:       errs,
		TotalNanos:   totalNanos,
		TotalMicros:  roundMicros(totalNanos),
	}
	for _, m := range matches {
		why := testWhy{Tier: "T0"}
		if m.Why != nil {
			d := m.Why.Distance
			why = testWhy{Tier: m.Why.Tier, Keyword: m.Why.Keyword, Distance: &d}
		}
		resp.Matches = append(resp.Matches, testMatch{
			RuleName:    m.Rule,
			Label:       m.Label,
			Placeholder: sess.Placeholder(m.Label, m.Value),
			Start:       m.Start,
			End:         m.End,
			Value:       m.Value,
			Why:         why,
		})
	}
	for i, st := range stats { // one stat per rule, in rule order
		resp.Rules = append(resp.Rules, testRuleStat{
			Name:            st.Name,
			Label:           st.Label,
			Candidates:      st.Candidates,
			Matches:         st.Accepted,
			ContextRejected: st.ContextRejected,
			Nanos:           ruleNanos[i],
			Micros:          roundMicros(ruleNanos[i]),
		})
		for _, n := range st.Needs {
			if len(resp.NeedsContext) < maxNeedsContext {
				resp.NeedsContext = append(resp.NeedsContext, testNeed{RuleName: st.Name, Start: n.Start, End: n.End, Keywords: n.Keywords})
			}
		}
	}

	out, err := encodeJSON(resp)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error", "internal_error")
		return
	}
	writeBody(w, http.StatusOK, "application/json", out)
}

// testRules picks the rules for one tester request and returns them with any build errors as text.
// saved is the saved rules to use: the default set, or the chosen rule set.
func (h *handler) testRules(req rulesTestRequest, saved []rules.Rule) ([]rules.Rule, []string) {
	if req.Rules == nil {
		return saved, []string{}
	}
	var draft []rules.Rule
	errs := make([]string, 0)
	for _, d := range req.Rules {
		def := rules.Def{Name: d.Name, Kind: d.Kind, Pattern: d.Pattern, Label: d.Label}
		// A built-in name wins; otherwise a builtin draft may name a pack spec id (kept in draft order).
		if d.Kind == "builtin" && !rules.IsBuiltinName(d.Pattern) {
			if h.o.SpecRuleAt != nil && (req.Sensitivity != "" || req.LabelMode != "") {
				if r, ok := h.o.SpecRuleAt(d.Pattern, req.Sensitivity, req.LabelMode); ok {
					draft = append(draft, r)
					continue
				}
			} else if h.o.SpecRule != nil {
				if r, ok := h.o.SpecRule(d.Pattern); ok {
					draft = append(draft, r)
					continue
				}
			}
		}
		built, buildErrs := rules.Build([]rules.Def{def})
		draft = append(draft, built...)
		for _, e := range buildErrs {
			errs = append(errs, e.Error())
		}
	}
	if req.IncludeSaved {
		// Draft rules come first, so they have priority over the saved ones.
		draft = append(draft, saved...)
	}
	return draft, errs
}
