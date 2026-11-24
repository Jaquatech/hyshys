package modeltest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"
)

// Config describes one measurement: every model x scenario x hint x run, sequentially.
type Config struct {
	Proxy       string
	Models      []string
	Runs        int
	Timeout     time.Duration // per request
	Hints       []bool
	Key         string   // bearer token for the proxy; empty = no Authorization header
	Temperature float64  // negative = the temperature field is not sent
	Headers     []Header // extra request headers
	Scenarios   []Scenario
	HTTP        *http.Client // nil = a plain client
}

// Check is the outcome for one expected value in one run.
type Check struct {
	Expected string
	Status   Status
}

// Result is one run of one scenario against one model.
type Result struct {
	Model      string
	Scenario   string
	Hint       bool
	Run        int
	HTTPStatus int // 0 when no HTTP response arrived
	Latency    time.Duration
	Answer     string // restored answer, kept in memory for the report examples only
	AnswerLen  int    // answer length in characters
	Checks     []Check
	JSON       bool // set for JSON scenarios
	JSONValid  bool // the answer parses as JSON, with a Markdown code fence removed first
	JSONFenced bool // the valid JSON was wrapped in a Markdown code fence
	Err        string
	Timeout    bool
}

// jsonValid reports whether the answer is a JSON object once surrounding whitespace is trimmed and an
// optional Markdown code fence (```json or ```, on its own lines) is removed. fenced is true only when
// the fence was removed and the inside parses.
func jsonValid(answer string) (valid, fenced bool) {
	s := strings.TrimSpace(answer)
	lines := strings.Split(s, "\n")
	first := strings.TrimSpace(lines[0])
	if len(lines) >= 2 && strings.HasPrefix(first, "```") &&
		(strings.TrimSpace(first[3:]) == "" || strings.TrimSpace(first[3:]) == "json") &&
		strings.TrimSpace(lines[len(lines)-1]) == "```" {
		inner := strings.Join(lines[1:len(lines)-1], "\n")
		if json.Valid([]byte(inner)) {
			return true, true
		}
	}
	return json.Valid([]byte(s)), false
}

// Run sends every request in order and returns one Result per run.
func Run(ctx context.Context, cfg Config) []Result {
	client := cfg.HTTP
	if client == nil {
		client = &http.Client{}
	}
	var out []Result
	for _, model := range cfg.Models {
		for _, sc := range cfg.Scenarios {
			for _, hint := range cfg.Hints {
				for run := 1; run <= cfg.Runs; run++ {
					out = append(out, runOnce(ctx, client, cfg, model, sc, hint, run))
				}
			}
		}
	}
	return out
}

// AllUnreachable reports whether no request got an HTTP response and none timed out,
// which means the proxy could not be reached at all.
func AllUnreachable(results []Result) bool {
	if len(results) == 0 {
		return false
	}
	for _, r := range results {
		if r.HTTPStatus != 0 || r.Timeout {
			return false
		}
	}
	return true
}

func runOnce(ctx context.Context, client *http.Client, cfg Config, model string, sc Scenario, hint bool, run int) (res Result) {
	res = Result{Model: model, Scenario: sc.Name, Hint: hint, Run: run, JSON: sc.JSON}
	start := time.Now()
	defer func() { res.Latency = time.Since(start) }()

	fail := func(msg string) Result {
		res.Err = msg
		res.Checks = errorChecks(sc.Expect)
		return res
	}

	rctx, cancel := context.WithTimeout(ctx, cfg.Timeout)
	defer cancel()
	req, err := NewRequest(rctx, cfg.Proxy, model, Messages(sc.Prompt), RequestOptions{
		Key: cfg.Key, Temperature: cfg.Temperature, Headers: cfg.Headers, Hint: HintValue(hint),
	})
	if err != nil {
		return fail("could not build request")
	}
	resp, err := client.Do(req)
	if err != nil {
		res.Timeout = isTimeout(err)
		return fail(describeTransport(err, res.Timeout, cfg.Timeout))
	}
	defer resp.Body.Close()
	res.HTTPStatus = resp.StatusCode
	if resp.StatusCode != http.StatusOK {
		msg := fmt.Sprintf("HTTP %d", resp.StatusCode)
		if resp.StatusCode == http.StatusBadRequest {
			// A 400 usually means the provider rejected a parameter; its message says which one.
			if detail := providerMessage(resp.Body); detail != "" {
				msg += ": " + SafeDetail(detail, Secrets(cfg.Key, cfg.Headers))
			}
		}
		return fail(msg)
	}
	answer, err := ParseAnswer(resp.Body)
	if err != nil {
		return fail(err.Error())
	}
	res.Answer = answer
	res.AnswerLen = utf8.RuneCountInString(answer)
	for _, want := range sc.Expect {
		res.Checks = append(res.Checks, Check{Expected: want, Status: Classify(want, answer)})
	}
	if sc.JSON {
		res.JSONValid, res.JSONFenced = jsonValid(answer)
	}
	return res
}

func errorChecks(expect []string) []Check {
	checks := make([]Check, 0, len(expect))
	for _, want := range expect {
		checks = append(checks, Check{Expected: want, Status: StatusError})
	}
	return checks
}

func isTimeout(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var ne net.Error
	return errors.As(err, &ne) && ne.Timeout()
}

// describeTransport gives a short reason without the URL, the request body or any key.
func describeTransport(err error, timeout bool, limit time.Duration) string {
	if timeout {
		return fmt.Sprintf("timeout after %s", limit)
	}
	var ue *url.Error
	if errors.As(err, &ue) && ue.Err != nil {
		return "request failed: " + ue.Err.Error()
	}
	return "request failed"
}
