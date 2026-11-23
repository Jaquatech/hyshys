package proxy

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"hyshys/internal/rules"
	"hyshys/internal/session"
)

const (
	maxTesterBytes = 1 << 20
	maxTesterText  = 100000
	maxDraftRules  = 50
)

// RuleStatus describes the rules the debug listener uses. Errors is never sent as null.
type RuleStatus struct {
	Version int64    `json:"version"`
	Loaded  int      `json:"loaded"`
	Errors  []string `json:"errors"`
}

// rulesTestRequest is the body of POST /rules/test. Rules nil (missing or null) means the saved rules.
type rulesTestRequest struct {
	Text         *string   `json:"text"`
	Rules        []ruleDef `json:"rules"`
	IncludeSaved bool      `json:"include_saved"`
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
}

type testRuleStat struct {
	Name       string `json:"name"`
	Label      string `json:"label"`
	Candidates int    `json:"candidates"`
	Matches    int    `json:"matches"`
	Micros     int64  `json:"micros"`
}

type testResponse struct {
	Cleaned     string         `json:"cleaned"`
	Matches     []testMatch    `json:"matches"`
	Rules       []testRuleStat `json:"rules"`
	Errors      []string       `json:"errors"`
	TotalMicros int64          `json:"total_micros"`
}

// rulesStatus answers GET /rules/status.
func (h *handler) rulesStatus(w http.ResponseWriter, r *http.Request) {
	var st RuleStatus
	if h.o.RuleStatus != nil {
		st = h.o.RuleStatus()
	} else {
		st.Loaded = len(h.rules())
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

	set, errs := h.testRules(req)
	text := *req.Text

	began := time.Now()
	matches, stats := rules.FindDetailed(text, set)
	total := time.Since(began)

	// A throw-away session: placeholders always start at 1 and live sessions are untouched.
	sess := session.NewStore(time.Minute, h.o.Now).Get("test")
	cleaned := applyMatches(text, matches, sess)

	resp := testResponse{
		Cleaned:     cleaned,
		Matches:     make([]testMatch, 0, len(matches)),
		Rules:       make([]testRuleStat, 0, len(stats)),
		Errors:      errs,
		TotalMicros: total.Microseconds(),
	}
	for _, m := range matches {
		resp.Matches = append(resp.Matches, testMatch{
			RuleName:    m.Rule,
			Label:       m.Label,
			Placeholder: sess.Placeholder(m.Label, m.Value),
			Start:       m.Start,
			End:         m.End,
			Value:       m.Value,
		})
	}
	for _, st := range stats {
		resp.Rules = append(resp.Rules, testRuleStat{
			Name:       st.Name,
			Label:      st.Label,
			Candidates: st.Candidates,
			Matches:    st.Accepted,
			Micros:     st.Duration.Microseconds(),
		})
	}

	out, err := encodeJSON(resp)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error", "internal_error")
		return
	}
	writeBody(w, http.StatusOK, "application/json", out)
}

// testRules picks the rules for one tester request and returns them with any build errors as text.
func (h *handler) testRules(req rulesTestRequest) ([]rules.Rule, []string) {
	if req.Rules == nil {
		return h.rules(), []string{}
	}
	defs := make([]rules.Def, 0, len(req.Rules))
	for _, d := range req.Rules {
		defs = append(defs, rules.Def{Name: d.Name, Kind: d.Kind, Pattern: d.Pattern, Label: d.Label})
	}
	draft, buildErrs := rules.Build(defs)
	errs := make([]string, 0, len(buildErrs))
	for _, e := range buildErrs {
		errs = append(errs, e.Error())
	}
	if req.IncludeSaved {
		// Draft rules come first, so they have priority over the saved ones.
		draft = append(draft, h.rules()...)
	}
	return draft, errs
}
