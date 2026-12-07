package testlab

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Errors Start can return; the HTTP layer maps them to 409.
var (
	ErrRelayOff = errors.New("the relay listener is off (HYSHYS_RELAY_ADDR=off); the test lab sends through it, so turn it on")
	ErrBusy     = errors.New("a test job is already running; stop it first")
)

// InvalidError is a problem with the request (400).
type InvalidError struct{ Msg string }

func (e *InvalidError) Error() string { return e.Msg }

// Job states.
const (
	StateIdle    = "idle"
	StateRunning = "running"
	StateDone    = "done"
	StateStopped = "stopped"
)

const (
	maxInflight    = 32
	requestTimeout = 30 * time.Second
	maxDrain       = 64 << 10 // bytes of an answer read and thrown away
)

// Status is the job state for GET /testlab/status. It never holds the Authorization value or the key.
type Status struct {
	State      string     `json:"state"`
	JobID      string     `json:"job_id,omitempty"`
	Route      string     `json:"route,omitempty"`
	Total      int        `json:"total"`
	Sent       int        `json:"sent"`
	OK         int        `json:"ok"`
	Failed     int        `json:"failed"`
	LastStatus int        `json:"last_status"` // HTTP status of the latest answer; 0 for none or a transport failure
	StartedAt  *time.Time `json:"started_at,omitempty"`
	FinishedAt *time.Time `json:"finished_at,omitempty"`
}

// StartRequest is the body of POST /testlab/start: the case plus the two optional header values. They live in
// memory for the running job only.
type StartRequest struct {
	Case
	Authorization string `json:"authorization,omitempty"`
	Key           string `json:"key,omitempty"`
}

type sentMsg struct {
	id     string
	recs   []Record
	status int // 0 until the answer is in; -1 for a transport failure
	done   bool
}

// Runner runs one job at a time against this process's own relay listener.
type Runner struct {
	// Relay is the base URL of the relay listener ("http://127.0.0.1:8792"); empty when the listener is off.
	Relay  string
	Client *http.Client
	Now    func() time.Time

	mu     sync.Mutex
	st     Status
	msgs   []*sentMsg
	cancel context.CancelFunc
	done   chan struct{}
}

// NewRunner returns a runner for the relay base URL (empty: off).
func NewRunner(relay string) *Runner {
	return &Runner{Relay: relay, Client: &http.Client{
		Timeout:       requestTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}, Now: time.Now, st: Status{State: StateIdle}}
}

// RelayBase turns the relay listen address into the URL the lab posts to. An empty address (listener off) gives "".
func RelayBase(addr string) string {
	if addr == "" {
		return ""
	}
	host, port := addr, ""
	if i := strings.LastIndex(addr, ":"); i >= 0 {
		host, port = addr[:i], addr[i+1:]
	}
	host = strings.Trim(host, "[]")
	switch host {
	case "", "0.0.0.0":
		host = "127.0.0.1"
	case "::":
		host = "::1"
	}
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	if port == "" {
		return "http://" + host
	}
	return "http://" + host + ":" + port
}

func headerOK(v string) bool { return !strings.ContainsAny(v, "\r\n\x00") }

// Start checks the request and starts the job in the background.
func (r *Runner) Start(req StartRequest) (Status, error) {
	if r.Relay == "" {
		return Status{}, ErrRelayOff
	}
	if !headerOK(req.Authorization) || !headerOK(req.Key) {
		return Status{}, &InvalidError{"authorization and key must not contain line breaks"}
	}
	now := r.Now()
	plan, err := Compile(req.Case, true, now)
	if err != nil {
		return Status{}, &InvalidError{err.Error()}
	}
	r.mu.Lock()
	if r.st.State == StateRunning {
		r.mu.Unlock()
		return Status{}, ErrBusy
	}
	ctx, cancel := context.WithCancel(context.Background())
	jobID := "j" + strconv.FormatInt(now.Unix(), 10)
	started := now
	r.st = Status{State: StateRunning, JobID: jobID, Route: req.Route, Total: req.Total, StartedAt: &started}
	r.msgs = nil
	r.cancel = cancel
	r.done = make(chan struct{})
	done := r.done
	st := r.st
	r.mu.Unlock()

	j := &job{
		r: r, plan: plan, ctx: ctx, id: jobID, auth: req.Authorization, key: req.Key,
		target: r.Relay + "/r/" + url.PathEscape(req.Route),
		total:  req.Total,
		every:  time.Minute / time.Duration(req.PerMinute),
	}
	go func() {
		defer close(done)
		j.run()
	}()
	return st, nil
}

// Stop ends the running job at once (requests in flight are cancelled) and waits until it has let go. It is a
// no-op when nothing runs.
func (r *Runner) Stop() Status {
	r.mu.Lock()
	cancel, done := r.cancel, r.done
	running := r.st.State == StateRunning
	r.mu.Unlock()
	if running && cancel != nil {
		cancel()
		<-done
	}
	return r.Status()
}

// Status returns a copy of the current state.
func (r *Runner) Status() Status {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.st
}

// WriteTruth writes the CSV of the last job: msg_id, field, generator, value, http_status. The status is empty
// while the answer is pending and 0 when the request failed before an answer.
func (r *Runner) WriteTruth(w io.Writer) error {
	r.mu.Lock()
	type row struct {
		id     string
		recs   []Record
		status string
	}
	rows := make([]row, len(r.msgs))
	for i, m := range r.msgs {
		s := ""
		if m.done {
			s = strconv.Itoa(max(m.status, 0))
		}
		rows[i] = row{m.id, m.recs, s}
	}
	r.mu.Unlock()

	cw := csv.NewWriter(w)
	cw.Write([]string{"msg_id", "field", "generator", "value", "http_status"})
	for _, m := range rows {
		for _, rec := range m.recs {
			cw.Write([]string{m.id, rec.Field, rec.Generator, rec.Value, m.status})
		}
	}
	cw.Flush()
	return cw.Error()
}

type job struct {
	r      *Runner
	plan   *Plan
	ctx    context.Context
	id     string
	auth   string
	key    string
	target string
	total  int
	every  time.Duration
}

func (j *job) run() {
	sem := make(chan struct{}, maxInflight)
	var wg sync.WaitGroup
	start := time.Now()
	stopped := false
loop:
	for i := 0; i < j.total; i++ {
		if i > 0 {
			t := time.NewTimer(time.Until(start.Add(time.Duration(i) * j.every)))
			select {
			case <-j.ctx.Done():
				t.Stop()
				stopped = true
				break loop
			case <-t.C:
			}
		}
		select {
		case sem <- struct{}{}:
		case <-j.ctx.Done():
			stopped = true
			break loop
		}
		id := fmt.Sprintf("%s-%06d", j.id, i+1)
		body, recs, err := j.plan.Message(i, id)
		m := &sentMsg{id: id, recs: recs}
		j.r.mu.Lock()
		j.r.msgs = append(j.r.msgs, m)
		j.r.st.Sent++
		j.r.mu.Unlock()
		if err != nil { // cannot happen after Compile; count it as a failure
			<-sem
			j.finish(m, -1)
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			j.finish(m, j.send(id, body))
		}()
	}
	wg.Wait()
	j.r.mu.Lock()
	defer j.r.mu.Unlock()
	end := j.r.Now()
	j.r.st.FinishedAt = &end
	if stopped || j.ctx.Err() != nil {
		j.r.st.State = StateStopped
	} else {
		j.r.st.State = StateDone
	}
	j.r.cancel = nil
}

// send posts one message and returns the HTTP status, or -1 when there was no answer. Error text is dropped:
// it could carry the target but never the headers, and the lab only counts.
func (j *job) send(id string, body []byte) int {
	ctx, cancel := context.WithTimeout(j.ctx, requestTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, j.target, bytes.NewReader(body))
	if err != nil {
		return -1
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Testlab-Msg-Id", id)
	if j.auth != "" {
		req.Header.Set("Authorization", j.auth)
	}
	if j.key != "" {
		req.Header.Set("X-HysHys-Key", j.key)
	}
	resp, err := j.r.Client.Do(req)
	if err != nil {
		return -1
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, io.LimitReader(resp.Body, maxDrain))
	return resp.StatusCode
}

// finish records the answer. A request cancelled by Stop is not counted as a failure and keeps no status.
func (j *job) finish(m *sentMsg, status int) {
	j.r.mu.Lock()
	defer j.r.mu.Unlock()
	if status == -1 && j.ctx.Err() != nil {
		m.status, m.done = 0, true
		return
	}
	m.status, m.done = status, true
	if status >= 200 && status < 300 {
		j.r.st.OK++
	} else {
		j.r.st.Failed++
	}
	if status > 0 {
		j.r.st.LastStatus = status
	} else {
		j.r.st.LastStatus = 0
	}
}
