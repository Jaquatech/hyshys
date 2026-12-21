package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"hyshys/internal/config"
	"hyshys/internal/proxy"
	"hyshys/internal/ruleset"
	"hyshys/internal/session"
	"hyshys/internal/store"
	"hyshys/internal/version"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

const (
	testKey   = "sk-test-123"
	testEmail = "jan@example.fi"
	chatPath  = "/v1/chat/completions"
	chatBody  = `{"model":"m","messages":[{"role":"user","content":"Mail jan@example.fi"}]}`
	fakeReply = `{"choices":[{"index":0,"message":{"role":"assistant","content":"Echo: <EMAIL_1>"}}]}`
)

// fakeUpstream stands in for the LLM API. It counts chat requests and remembers the last one.
type fakeUpstream struct {
	*httptest.Server
	mu       sync.Mutex
	requests int
	body     string
	auth     string
}

func newFakeUpstream(t *testing.T) *fakeUpstream {
	t.Helper()
	up := &fakeUpstream{}
	up.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != chatPath {
			http.NotFound(w, r)
			return
		}
		data, _ := io.ReadAll(r.Body)
		up.mu.Lock()
		up.requests++
		up.body = string(data)
		up.auth = r.Header.Get("Authorization")
		up.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, fakeReply)
	}))
	t.Cleanup(up.Close)
	return up
}

func (u *fakeUpstream) snapshot() (requests int, body, auth string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.requests, u.body, u.auth
}

// harness serves both handlers from buildHandlers over a real store in a temp directory.
type harness struct {
	t        *testing.T
	up       *fakeUpstream
	st       *store.Store
	events   *store.EventQueue
	set      *ruleset.Set
	dbPath   string
	cfg      config.Config
	sessions *session.Store
	live     *httptest.Server
	debug    *httptest.Server
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	return newHarnessMode(t, "")
}

// newHarnessMode is newHarness with HYSHYS_ON_RULE_ERROR set to mode ("" -> default).
func newHarnessMode(t *testing.T, mode string) *harness {
	t.Helper()
	up := newFakeUpstream(t)
	dbPath := filepath.Join(t.TempDir(), "hyshys.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })

	cfg := config.Config{
		LiveAddr:       "127.0.0.1:0",
		DebugAddr:      "127.0.0.1:0",
		Upstream:       up.URL,
		DBPath:         dbPath,
		DebugRetention: 24 * time.Hour,
		OnRuleError:    mode,
	}
	set := ruleset.New(st)
	if _, err := set.Refresh(); err != nil {
		t.Fatalf("load rules: %v", err)
	}
	events := store.NewEventQueue(st)
	t.Cleanup(func() { events.Close() }) // runs before st.Close (cleanups run last in, first out)
	sessions := session.NewStore(30*time.Minute, nil)
	live, debug := buildHandlers(cfg, st, events, sessions, set)
	h := &harness{t: t, up: up, st: st, set: set, dbPath: dbPath, events: events, cfg: cfg, sessions: sessions}
	h.live = httptest.NewServer(live)
	t.Cleanup(h.live.Close)
	h.debug = httptest.NewServer(debug)
	t.Cleanup(h.debug.Close)
	return h
}

// postChat sends the test chat body and returns the status and reply body.
func postChat(t *testing.T, base string, headers map[string]string) (int, []byte) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, base+chatPath, strings.NewReader(chatBody))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if host := headers["Host"]; host != "" {
		req.Host = host // net/http ignores a Host header; the field sets it
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST %s: %v", chatPath, err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode, data
}

// openSecond opens a second connection to the harness database. The busy timeout makes a write wait for the
// proxy's background event writer instead of failing with SQLITE_BUSY.
func openSecond(t testing.TB, dbPath string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", dbPath+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatalf("open second connection: %v", err)
	}
	return db
}

// readRows runs query on a second connection to the same file and returns every cell as text.
func readRows(t *testing.T, dbPath, query string) [][]string {
	t.Helper()
	db := openSecond(t, dbPath)
	defer db.Close()
	rows, err := db.Query(query)
	if err != nil {
		t.Fatalf("query: %v", err)
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		t.Fatal(err)
	}
	var out [][]string
	for rows.Next() {
		vals := make([]sql.NullString, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			t.Fatal(err)
		}
		row := make([]string, len(cols))
		for i, v := range vals {
			row[i] = v.String
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// waitForEvents polls until events holds want rows. The live handler logs after it has replied, so the row may come a moment late.
func (h *harness) waitForEvents(want int) [][]string {
	h.t.Helper()
	const query = `SELECT hits, status, client, model, session_id FROM events ORDER BY id`
	deadline := time.Now().Add(2 * time.Second)
	for {
		rows := readRows(h.t, h.dbPath, query)
		if len(rows) >= want || time.Now().After(deadline) {
			return rows
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func getJSON(t *testing.T, url string) (int, map[string]string) {
	t.Helper()
	resp, err := http.Get(url)
	if err != nil {
		t.Fatalf("GET %s: %v", url, err)
	}
	defer resp.Body.Close()
	var out map[string]string
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode %s: %v", url, err)
	}
	return resp.StatusCode, out
}

func TestBadHostNeverReachesUpstream(t *testing.T) {
	h := newHarness(t)
	for name, base := range map[string]string{"live": h.live.URL, "debug": h.debug.URL} {
		status, _ := postChat(t, base, map[string]string{"Host": "evil.example"})
		if status != http.StatusMisdirectedRequest {
			t.Errorf("%s: status %d, want 421", name, status)
		}
	}
	if n, _, _ := h.up.snapshot(); n != 0 {
		t.Fatalf("upstream got %d requests, want 0", n)
	}
}

func TestHealthAndVersion(t *testing.T) {
	h := newHarness(t)
	tests := []struct {
		name string
		url  string
		want map[string]string
	}{
		{"live healthz", h.live.URL + "/healthz", map[string]string{"status": "ok", "name": "hyshys-live"}},
		{"debug healthz", h.debug.URL + "/healthz", map[string]string{"status": "ok", "name": "hyshys-debug"}},
		{"live version", h.live.URL + "/version", map[string]string{"name": "hyshys", "version": version.Version}},
		{"debug version", h.debug.URL + "/version", map[string]string{"name": "hyshys", "version": version.Version}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			status, got := getJSON(t, tt.url)
			if status != http.StatusOK {
				t.Fatalf("status = %d, want 200", status)
			}
			// Version answers also carry commit and built; their values depend on how the test binary
			// was built (often "unknown"), so only require that they are present.
			for _, k := range []string{"commit", "built"} {
				if v, ok := got[k]; ok && v == "" {
					t.Errorf("%s is empty", k)
				}
				delete(got, k)
			}
			if len(got) != len(tt.want) {
				t.Fatalf("body = %v, want %v", got, tt.want)
			}
			for k, v := range tt.want {
				if got[k] != v {
					t.Errorf("%s = %q, want %q", k, got[k], v)
				}
			}
		})
	}
}

// With Require API key on, /healthz and /version stay open on the live listener (they are mounted
// outside the proxy handler), while a keyless chat request is refused.
func TestHealthAndVersionOpenWhenKeyRequired(t *testing.T) {
	h := newHarness(t)
	db := openSecond(t, h.dbPath)
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO settings(key, value) VALUES ('require_api_key', '1')
		ON CONFLICT(key) DO UPDATE SET value = excluded.value`); err != nil {
		t.Fatal(err)
	}
	if _, err := h.set.Refresh(); err != nil {
		t.Fatal(err)
	}
	if !h.set.RequireKey() {
		t.Fatal("require key not on after refresh")
	}
	if status, _ := postChat(t, h.live.URL, nil); status != http.StatusUnauthorized {
		t.Fatalf("keyless chat: status %d, want 401", status)
	}
	for _, path := range []string{"/healthz", "/version"} {
		if status, _ := getJSON(t, h.live.URL+path); status != http.StatusOK {
			t.Errorf("GET %s without key: status %d, want 200", path, status)
		}
	}
}

func TestWrongMethodIsRejected(t *testing.T) {
	h := newHarness(t)
	for _, base := range []string{h.live.URL, h.debug.URL} {
		resp, err := http.Get(base + chatPath)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusMethodNotAllowed {
			t.Errorf("GET %s%s status = %d, want 405", base, chatPath, resp.StatusCode)
		}
	}
}

func TestLiveEndToEnd(t *testing.T) {
	h := newHarness(t)
	status, body := postChat(t, h.live.URL, map[string]string{"Authorization": "Bearer " + testKey})
	if status != http.StatusOK {
		t.Fatalf("status = %d, want 200", status)
	}

	var reply struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(body, &reply); err != nil {
		t.Fatalf("decode reply: %v", err)
	}
	if len(reply.Choices) != 1 || reply.Choices[0].Message.Content != "Echo: "+testEmail {
		t.Errorf("reply content not restored, got %d choices", len(reply.Choices))
	}

	requests, upBody, upAuth := h.up.snapshot()
	if requests != 1 {
		t.Fatalf("upstream requests = %d, want 1", requests)
	}
	if upAuth != "Bearer "+testKey {
		t.Errorf("upstream Authorization not forwarded unchanged")
	}
	var sent struct {
		Messages []struct {
			Content string `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal([]byte(upBody), &sent); err != nil {
		t.Fatalf("decode upstream body: %v", err)
	}
	if len(sent.Messages) != 1 || sent.Messages[0].Content != "Mail <EMAIL_1>" {
		t.Errorf("upstream got an unexpected message content")
	}

	rows := h.waitForEvents(1)
	if len(rows) != 1 {
		t.Fatalf("events rows = %d, want 1", len(rows))
	}
	if rows[0][0] != "1" || rows[0][1] != "200" {
		t.Errorf("event hits/status = %q/%q, want 1/200", rows[0][0], rows[0][1])
	}
}

func TestDebugEndToEnd(t *testing.T) {
	h := newHarness(t)
	status, body := postChat(t, h.debug.URL, map[string]string{"Authorization": "Bearer " + testKey})
	if status != http.StatusOK {
		t.Fatalf("status = %d, want 200", status)
	}
	if got := strings.TrimSpace(string(body)); got != `{"status":"ok"}` {
		t.Errorf("body = %q, want {\"status\":\"ok\"}", got)
	}
	if requests, _, _ := h.up.snapshot(); requests != 0 {
		t.Errorf("debug request reached upstream %d times, want 0", requests)
	}
	n, err := h.st.CountDebug()
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("debug rows = %d, want 1", n)
	}
	rows := readRows(t, h.dbPath, `SELECT cleaned FROM debug_events`)
	if len(rows) != 1 || !strings.Contains(rows[0][0], "<EMAIL_1>") {
		t.Errorf("debug row does not hold the anonymized payload")
	}
}

func TestPrivacyNoKeyInFileAndNoEmailInEvents(t *testing.T) {
	h := newHarness(t)
	auth := map[string]string{"Authorization": "Bearer " + testKey}
	postChat(t, h.live.URL, auth)
	postChat(t, h.debug.URL, auth)
	h.waitForEvents(1)

	for _, row := range readRows(t, h.dbPath, `SELECT session_id, client, model FROM events`) {
		for _, cell := range row {
			if strings.Contains(cell, testEmail) {
				t.Errorf("events row holds the email")
			}
		}
	}

	// The main file and the WAL may both hold data, so check both.
	for _, p := range []string{h.dbPath, h.dbPath + "-wal"} {
		data, err := os.ReadFile(p)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(data, []byte(testKey)) {
			t.Errorf("API key found in %s", filepath.Base(p))
		}
	}
}

// ruleMatch is the part of a /rules/test match these tests check.
type ruleMatch struct {
	Label string `json:"label"`
}

// postRulesTest sends text to POST /rules/test on base and returns the status and the matches.
func postRulesTest(t *testing.T, base, text string) (int, []ruleMatch) {
	t.Helper()
	body, err := json.Marshal(map[string]string{"text": text})
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.Post(base+"/rules/test", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("POST /rules/test: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return resp.StatusCode, nil
	}
	var out struct {
		Matches []ruleMatch `json:"matches"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode /rules/test: %v", err)
	}
	return resp.StatusCode, out.Matches
}

func hasLabel(matches []ruleMatch, label string) bool {
	for _, m := range matches {
		if m.Label == label {
			return true
		}
	}
	return false
}

func TestDebugRulesTestFindsEmail(t *testing.T) {
	h := newHarness(t)
	status, matches := postRulesTest(t, h.debug.URL, "Mail "+testEmail)
	if status != http.StatusOK {
		t.Fatalf("status = %d, want 200", status)
	}
	if !hasLabel(matches, "EMAIL") {
		t.Errorf("matches = %+v, want an EMAIL match", matches)
	}
}

func TestLiveRulesTestIsNotFound(t *testing.T) {
	h := newHarness(t)
	status, _ := postRulesTest(t, h.live.URL, "Mail "+testEmail)
	if status != http.StatusNotFound {
		t.Errorf("live /rules/test status = %d, want 404", status)
	}
}

func TestDebugRulesStatusReportsLoadedRules(t *testing.T) {
	h := newHarness(t)
	resp, err := http.Get(h.debug.URL + "/rules/status")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
	var got proxy.RuleStatus
	if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if got.Loaded < 12 {
		t.Errorf("loaded = %d, want >= 12 built-in rules", got.Loaded)
	}
	if got.Errors == nil {
		t.Errorf("errors is null, want []")
	}
}

func TestRuleEditIsPickedUpWithoutRestart(t *testing.T) {
	h := newHarness(t)
	const phrase = "Projekti Orion"
	if _, matches := postRulesTest(t, h.debug.URL, phrase); hasLabel(matches, "PROJECT") {
		t.Fatalf("keyword matched before it was added")
	}

	// Another process (the admin API) writes the rule on its own connection.
	db := openSecond(t, h.dbPath)
	defer db.Close()
	_, err := db.Exec(`INSERT INTO rules (name, kind, pattern, label, enabled) VALUES (?, 'keyword', ?, 'PROJECT', 1)`,
		"Project name", phrase)
	if err != nil {
		t.Fatalf("insert rule: %v", err)
	}

	if _, err := h.set.Refresh(); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if _, matches := postRulesTest(t, h.debug.URL, phrase); !hasLabel(matches, "PROJECT") {
		t.Errorf("matches = %+v, want the new PROJECT keyword", matches)
	}
}

// addBadRule inserts a regex rule RE2 refuses (lookahead) and reloads the snapshot.
func (h *harness) addBadRule() {
	h.t.Helper()
	db := openSecond(h.t, h.dbPath)
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO rules (name, kind, pattern, label, enabled) VALUES ('Broken', 'regex', '(?=x)y', 'BAD', 1)`); err != nil {
		h.t.Fatalf("insert rule: %v", err)
	}
	if _, err := h.set.Refresh(); err != nil {
		h.t.Fatalf("refresh: %v", err)
	}
	if _, _, errs := h.set.Status(); len(errs) == 0 {
		h.t.Fatal("bad rule produced no build error")
	}
}

func TestBlockModeRefusesWhileRulesBroken(t *testing.T) {
	h := newHarnessMode(t, "block")
	h.addBadRule()
	status, body := postChat(t, h.live.URL, nil)
	if status != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", status)
	}
	if !strings.Contains(string(body), `"type":"rules_error"`) {
		t.Errorf("body is not a rules_error: %s", body)
	}
	if requests, _, _ := h.up.snapshot(); requests != 0 {
		t.Errorf("upstream called %d times, want 0", requests)
	}
	h.events.Flush()
	rows := readRows(t, h.dbPath, `SELECT status, error, error_detail FROM events`)
	if len(rows) != 1 || rows[0][0] != "503" || rows[0][1] != "rejected" || rows[0][2] != "rule build error" {
		t.Errorf("events = %v, want one rejected/rule build error", rows)
	}
}

func TestBlockModeWithoutErrorsRoundTrips(t *testing.T) {
	h := newHarnessMode(t, "block")
	if status, _ := postChat(t, h.live.URL, nil); status != http.StatusOK {
		t.Fatalf("status = %d, want 200", status)
	}
	if requests, _, _ := h.up.snapshot(); requests != 1 {
		t.Errorf("upstream requests = %d, want 1", requests)
	}
}

func TestWarnModeForwardsWithBadRule(t *testing.T) {
	h := newHarnessMode(t, "warn")
	h.addBadRule()
	if status, _ := postChat(t, h.live.URL, nil); status != http.StatusOK {
		t.Fatalf("status = %d, want 200", status)
	}
	if requests, _, _ := h.up.snapshot(); requests != 1 {
		t.Errorf("upstream requests = %d, want 1", requests)
	}
}

func TestBlockModeDebugListenerKeepsWorking(t *testing.T) {
	h := newHarnessMode(t, "block")
	h.addBadRule()
	if status, _ := postChat(t, h.debug.URL, nil); status != http.StatusOK {
		t.Fatalf("status = %d, want 200", status)
	}
	if n, err := h.st.CountDebug(); err != nil || n != 1 {
		t.Errorf("debug rows = %d (err %v), want 1", n, err)
	}
}

func TestRulesStatusHasMode(t *testing.T) {
	for _, mode := range []string{"", "warn", "block"} {
		want := mode
		if want == "" {
			want = "warn"
		}
		h := newHarnessMode(t, mode)
		resp, err := http.Get(h.debug.URL + "/rules/status")
		if err != nil {
			t.Fatal(err)
		}
		var got proxy.RuleStatus
		err = json.NewDecoder(resp.Body).Decode(&got)
		resp.Body.Close()
		if err != nil {
			t.Fatal(err)
		}
		if got.Mode != want {
			t.Errorf("mode %q: status mode = %q, want %q", mode, got.Mode, want)
		}
	}
}

func TestPurgeOnce(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "hyshys.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	now := time.Now()
	for _, ts := range []time.Time{now.Add(-48 * time.Hour), now} {
		if err := st.LogDebug(store.DebugEvent{TS: ts, Original: "[]", Cleaned: "[]", Matches: "[]"}); err != nil {
			t.Fatal(err)
		}
	}

	// Sessions use a one minute TTL on a clock the test controls.
	clock := now
	sessions := session.NewStore(time.Minute, func() time.Time { return clock })
	sessions.Get("old")
	clock = now.Add(90 * time.Second)
	sessions.Get("fresh")
	clock = now.Add(2 * time.Minute) // "old" has expired; "fresh" is still alive
	if got := sessions.Len(); got != 2 {
		t.Fatalf("sessions before purge = %d, want 2", got)
	}

	purgeOnce(st, sessions, 24*time.Hour, clock)

	n, err := st.CountDebug()
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Errorf("debug rows after purge = %d, want 1", n)
	}
	if got := sessions.Len(); got != 1 {
		t.Errorf("sessions after purge = %d, want 1", got)
	}
}

// The test lab (tl01) is on the debug listener only; with the relay listener off a start is refused with 409.
func TestTestlabOnDebugOnly(t *testing.T) {
	h := newHarness(t)
	get := func(base, path string) int {
		resp, err := http.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if c := get(h.debug.URL, "/testlab/status"); c != http.StatusOK {
		t.Errorf("debug /testlab/status = %d, want 200", c)
	}
	if c := get(h.live.URL, "/testlab/status"); c == http.StatusOK {
		t.Errorf("live /testlab/status = %d, must not be served", c)
	}
	resp, err := http.Post(h.debug.URL+"/testlab/start", "application/json", strings.NewReader(
		`{"route":"r","message":{"a":"x"},"per_minute":10,"total":1}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusConflict {
		t.Errorf("start with the relay off = %d, want 409", resp.StatusCode)
	}
}

func TestOllamaRoutesMounted(t *testing.T) {
	h := newHarness(t)
	resp, err := http.Post(h.debug.URL+"/api/chat", "application/json", strings.NewReader(
		`{"model":"llama3.2","messages":[{"role":"user","content":"Mail anna@example.com"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(body) != `{"status":"ok"}` {
		t.Fatalf("debug /api/chat = %d %s, want 200 ok", resp.StatusCode, string(body))
	}
	// Live /api/chat is mounted and returns Ollama's error shape.
	liveResp, err := http.Post(h.live.URL+"/api/chat", "application/json", strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	liveBody, _ := io.ReadAll(liveResp.Body)
	liveResp.Body.Close()
	if liveResp.StatusCode != http.StatusBadRequest || !strings.Contains(string(liveBody), `"error":`) {
		t.Errorf("live /api/chat empty body = %d %s, want 400 {\"error\":...}", liveResp.StatusCode, string(liveBody))
	}
}
