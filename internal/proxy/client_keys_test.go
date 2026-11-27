package proxy_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"log"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/ruleset"
	"hyshys/internal/store"

	_ "modernc.org/sqlite"
)

const (
	tokenDB      = "proxy-db-key-agentdesk-0001"
	tokenDBOther = "proxy-db-key-reporter-0002"
	tokenDBGone  = "proxy-db-key-revoked-0003"
	tokenDup     = "proxy-key-shared-by-env-and-db"
)

// keyFixture is a real store in a temp file, the rule set source built from it, and a second connection to the
// same file that plays the admin UI. The "email-only" set holds only the email rule and is assigned to agentdesk.
type keyFixture struct {
	path string
	st   *store.Store
	raw  *sql.DB
	set  *ruleset.Set
}

func newKeyFixture(t *testing.T) *keyFixture {
	t.Helper()
	path := filepath.Join(t.TempDir(), "client-keys.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { st.Close() })

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	raw.SetMaxOpenConns(1)
	t.Cleanup(func() { raw.Close() })

	var emailID int64
	if err := raw.QueryRow(`SELECT id FROM rules WHERE kind = 'builtin' AND pattern = 'email'`).Scan(&emailID); err != nil {
		t.Fatalf("email rule: %v", err)
	}
	mustRaw(t, raw, `INSERT INTO rule_sets(name, all_rules) VALUES ('email-only', 0)`)
	var setID int64
	if err := raw.QueryRow(`SELECT id FROM rule_sets WHERE name = 'email-only'`).Scan(&setID); err != nil {
		t.Fatalf("set id: %v", err)
	}
	mustRaw(t, raw, `INSERT INTO rule_set_rules(rule_set_id, rule_id) VALUES (?, ?)`, setID, emailID)
	mustRaw(t, raw, `INSERT INTO client_rule_sets(client, rule_set_id) VALUES ('agentdesk', ?)`, setID)

	set := ruleset.New(st)
	if _, err := set.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	return &keyFixture{path: path, st: st, raw: raw, set: set}
}

// addKey inserts a key row for token. The full token is never stored; only its hash and prefix.
func (f *keyFixture) addKey(t *testing.T, client, token string, revoked bool) {
	t.Helper()
	revokedAt := "NULL"
	if revoked {
		revokedAt = "datetime('now')"
	}
	mustRaw(t, f.raw,
		`INSERT INTO client_keys(client, key_hash, key_prefix, revoked_at) VALUES (?, ?, ?, `+revokedAt+`)`,
		client, tokenHash(token), token[:8])
}

// refresh reloads the rule set and keys, as the proxy does every second.
func (f *keyFixture) refresh(t *testing.T) {
	t.Helper()
	if _, err := f.set.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}
}

// options returns live options that look keys up in the fixture and record last_used_at in the store.
func (f *keyFixture) options(upstream string, log proxy.EventLogger) proxy.Options {
	o := options(upstream, log)
	o.RuleSourceFor = f.set.RulesFor
	o.KeyFor = f.set.KeyFor
	o.HasKeys = f.set.HasKeys
	o.TouchKey = f.st.TouchClientKey
	return o
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// waitFor polls cond until it holds or two seconds pass.
func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func bearer(token string) map[string]string {
	return map[string]string{"Authorization": "Bearer " + token}
}

func TestDatabaseKeyIdentifiesClientAndPicksRuleSet(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.refresh(t)

	up, url := startUpstream(t, 200, `{"choices":[]}`)
	logs := &fakeLog{}
	h := proxy.NewLive(f.options(url, logs))
	do(t, h, http.MethodPost, "/v1/chat/completions", ruleSetBody, bearer(tokenDB))

	events, _ := logs.snapshot()
	if len(events) != 1 || events[0].Client != "agentdesk" {
		t.Fatalf("events = %+v, want one event for agentdesk", events)
	}
	got := up.requests()
	if len(got) != 1 {
		t.Fatalf("upstream requests = %d, want 1", len(got))
	}
	if auth := got[0].header.Get("Authorization"); auth != "" {
		t.Errorf("upstream Authorization = %q, want none (no upstream key set)", auth)
	}
	text := sentText(t, got[0].body)
	if !strings.Contains(text, "<EMAIL_1>") {
		t.Errorf("email not replaced by the agentdesk set: %q", text)
	}
	if !strings.Contains(text, "+358 40 123 4567") {
		t.Errorf("phone replaced although agentdesk's set has only the email rule: %q", text)
	}
}

func TestDatabaseKeyUpstreamKeyReplacesOwnKey(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.refresh(t)

	up, url := startUpstream(t, 200, `{"choices":[]}`)
	o := f.options(url, &fakeLog{})
	o.UpstreamKey = upstreamKey
	do(t, proxy.NewLive(o), http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDB))

	got := up.requests()
	if len(got) != 1 {
		t.Fatalf("upstream requests = %d, want 1", len(got))
	}
	if auth := got[0].header.Get("Authorization"); auth != "Bearer "+upstreamKey {
		t.Errorf("upstream Authorization = %q, want the upstream key", auth)
	}
}

func TestRevokedDatabaseKeyFallsBackToHeader(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDBGone, true)
	f.refresh(t)

	tests := []struct {
		name       string
		headers    map[string]string
		wantClient string
	}{
		{
			name:       "revoked key with header names the header client",
			headers:    map[string]string{"Authorization": "Bearer " + tokenDBGone, "X-HysHys-Client": "reporter"},
			wantClient: "reporter",
		},
		{
			name:       "revoked key without header is unnamed",
			headers:    bearer(tokenDBGone),
			wantClient: "",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			up, url := startUpstream(t, 200, `{"choices":[]}`)
			logs := &fakeLog{}
			do(t, proxy.NewLive(f.options(url, logs)), http.MethodPost, "/v1/chat/completions", chatBody, tt.headers)

			events, _ := logs.snapshot()
			if len(events) != 1 || events[0].Client != tt.wantClient {
				t.Fatalf("events = %+v, want client %q", events, tt.wantClient)
			}
			got := up.requests()
			if len(got) != 1 || got[0].header.Get("Authorization") != "Bearer "+tokenDBGone {
				t.Fatalf("revoked key not forwarded unchanged: %+v", got)
			}
		})
	}
}

func TestEnvKeysStillWorkWithDatabaseKeys(t *testing.T) {
	f := newKeyFixture(t)
	f.refresh(t)

	up, url := startUpstream(t, 200, `{"choices":[]}`)
	logs := &fakeLog{}
	o := f.options(url, logs)
	o.ClientKeys = clientKeys()
	do(t, proxy.NewLive(o), http.MethodPost, "/v1/chat/completions", chatBody, bearer(keyAgentDesk))

	events, _ := logs.snapshot()
	if len(events) != 1 || events[0].Client != "agentdesk" {
		t.Fatalf("events = %+v, want agentdesk from the env key", events)
	}
	if got := up.requests(); len(got) != 1 || got[0].header.Get("Authorization") != "" {
		t.Fatalf("env key was forwarded upstream: %+v", got)
	}
}

func TestDatabaseKeyWinsOverEnvDuplicate(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "from-database", tokenDup, false)
	f.refresh(t)

	_, url := startUpstream(t, 200, `{"choices":[]}`)
	logs := &fakeLog{}
	o := f.options(url, logs)
	o.ClientKeys = map[string]string{tokenDup: "from-env"}
	do(t, proxy.NewLive(o), http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDup))

	events, _ := logs.snapshot()
	if len(events) != 1 || events[0].Client != "from-database" {
		t.Fatalf("events = %+v, want from-database to win", events)
	}
}

func TestDatabaseKeyAddedAfterStartWorksWithoutRestart(t *testing.T) {
	f := newKeyFixture(t)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		f.set.Run(ctx, 20*time.Millisecond)
	}()
	// Registered after the store's cleanup, so it runs first: Run stops before the store closes.
	t.Cleanup(func() {
		cancel()
		<-done
	})

	_, url := startUpstream(t, 200, `{"choices":[]}`)
	logs := &fakeLog{}
	h := proxy.NewLive(f.options(url, logs))
	lastClient := func() string {
		events, _ := logs.snapshot()
		if len(events) == 0 {
			return "<none>"
		}
		return events[len(events)-1].Client
	}

	do(t, h, http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDB))
	if got := lastClient(); got != "" {
		t.Fatalf("before the key exists: client %q, want unnamed", got)
	}

	f.addKey(t, "agentdesk", tokenDB, false)
	waitFor(t, "the new key to identify agentdesk", func() bool {
		do(t, h, http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDB))
		return lastClient() == "agentdesk"
	})
}

func TestDatabaseKeyLastUsedIsWrittenOncePerMinute(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.refresh(t)

	var mu sync.Mutex
	touches := 0
	count := func() int {
		mu.Lock()
		defer mu.Unlock()
		return touches
	}
	clock := time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC)

	_, url := startUpstream(t, 200, `{"choices":[]}`)
	o := f.options(url, &fakeLog{})
	o.Now = func() time.Time { return clock }
	o.TouchKey = func(id int64) error {
		err := f.st.TouchClientKey(id)
		mu.Lock()
		touches++
		mu.Unlock()
		return err
	}
	h := proxy.NewLive(o)

	do(t, h, http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDB))
	waitFor(t, "first last_used_at write", func() bool { return count() == 1 })

	var lastUsed sql.NullString
	if err := f.raw.QueryRow(`SELECT last_used_at FROM client_keys WHERE key_hash = ?`, tokenHash(tokenDB)).Scan(&lastUsed); err != nil {
		t.Fatalf("read last_used_at: %v", err)
	}
	if !lastUsed.Valid {
		t.Fatalf("last_used_at is NULL after a request")
	}

	clock = clock.Add(30 * time.Second)
	do(t, h, http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDB))
	time.Sleep(50 * time.Millisecond)
	if got := count(); got != 1 {
		t.Fatalf("writes within 60 s = %d, want 1", got)
	}

	clock = clock.Add(31 * time.Second)
	do(t, h, http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDB))
	waitFor(t, "second last_used_at write after 60 s", func() bool { return count() == 2 })
}

func TestDatabaseKeyTokenNeverStoredOrLogged(t *testing.T) {
	f := newKeyFixture(t)
	f.addKey(t, "agentdesk", tokenDB, false)
	f.refresh(t)

	var buf bytes.Buffer
	old := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(old)

	_, url := startUpstream(t, 200, `{"choices":[]}`)
	logs := &fakeLog{}
	h := proxy.NewLive(f.options(url, logs))
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", chatBody, bearer(tokenDB))
	do(t, h, http.MethodPost, "/v1/chat/completions", `{"model":"m"}`, bearer(tokenDB)) // rejected request
	waitFor(t, "last_used_at write", func() bool {
		var v sql.NullString
		return f.raw.QueryRow(`SELECT last_used_at FROM client_keys`).Scan(&v) == nil && v.Valid
	})

	events, _ := logs.snapshot()
	seen := []string{rec.Body.String(), buf.String(), dumpTables(t, f.path, "events", "event_rules", "sessions", "client_keys")}
	for _, e := range events {
		seen = append(seen, e.Client, e.Model, e.ErrorDetail, e.Error, e.Upstream)
	}
	for i, s := range seen {
		if strings.Contains(s, tokenDB) {
			t.Errorf("token found in output %d", i)
		}
	}
}
