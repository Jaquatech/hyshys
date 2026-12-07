package proxy_test

import (
	"database/sql"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"hyshys/internal/proxy"
	"hyshys/internal/rules"
	"hyshys/internal/ruleset"
	"hyshys/internal/store"

	_ "modernc.org/sqlite"
)

const (
	keyNarrow = "proxy-key-narrow"
	keyOther  = "proxy-key-other"
)

// ruleSetBody has an email and a phone number. The email rule and the phone rule both match it.
const ruleSetBody = `{"model":"m","messages":[{"role":"user","content":"Mail jan@example.fi or call +358 40 123 4567"}]}`

// ruleSetSource builds a real store with one rule set: "email-only" holds only the email rule and is
// assigned to client "agentdesk". Every other client uses the default set. It returns RulesFor.
func ruleSetSource(t *testing.T) func(string) []rules.Rule { return ruleSetSet(t).RulesFor }

// ruleSetSet is the *ruleset.Set behind ruleSetSource.
func ruleSetSet(t *testing.T) *ruleset.Set {
	t.Helper()
	path := filepath.Join(t.TempDir(), "rule-sets.db")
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
	return set
}

func TestLiveEventRuleSetName(t *testing.T) {
	tests := []struct{ name, key, want string }{
		{"assigned client", keyNarrow, "email-only"},
		{"unassigned client", keyOther, "default"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, url := startUpstream(t, 200, `{"choices":[]}`)
			log := &fakeLog{}
			o := options(url, log)
			o.ClientKeys = ruleSetKeys()
			set := ruleSetSet(t)
			o.RuleSourceFor = set.RulesFor
			o.RuleSetNameFor = set.RuleSetNameFor
			h := proxy.NewLive(o)
			do(t, h, http.MethodPost, "/v1/chat/completions", ruleSetBody,
				map[string]string{"Authorization": "Bearer " + tt.key})
			events, _ := log.snapshot()
			if len(events) != 1 || events[0].RuleSet != tt.want {
				t.Errorf("events = %+v, want one with rule set %q", events, tt.want)
			}
		})
	}
}

func mustRaw(t *testing.T, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.Exec(query, args...); err != nil {
		t.Fatalf("exec %q: %v", query, err)
	}
}

// ruleSetKeys maps one proxy key to the set-assigned client and one to an unassigned client.
func ruleSetKeys() map[string]string {
	return map[string]string{keyNarrow: "agentdesk", keyOther: "other"}
}

func TestRuleSetLiveCleansPerClient(t *testing.T) {
	tests := []struct {
		name     string
		key      string
		wantText string
	}{
		{name: "assigned client keeps the phone number", key: keyNarrow,
			wantText: "Mail <EMAIL_1> or call +358 40 123 4567"},
		{name: "unassigned client is cleaned with the default set", key: keyOther,
			wantText: "Mail <EMAIL_1> or call <PHONE_1>"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			up, url := startUpstream(t, 200, `{"choices":[]}`)
			log := &fakeLog{}
			o := options(url, log)
			o.ClientKeys = ruleSetKeys()
			o.RuleSourceFor = ruleSetSource(t)
			h := proxy.NewLive(o)

			do(t, h, http.MethodPost, "/v1/chat/completions", ruleSetBody,
				map[string]string{"Authorization": "Bearer " + tt.key})

			got := up.requests()
			if len(got) != 1 {
				t.Fatalf("upstream requests = %d, want 1", len(got))
			}
			if text := sentText(t, got[0].body); text != tt.wantText {
				t.Errorf("upstream text = %q, want %q", text, tt.wantText)
			}
			if strings.Contains(got[0].body, "jan@example.fi") {
				t.Error("upstream body still has the email address")
			}
		})
	}
}

func TestRuleSetDebugCleansPerClient(t *testing.T) {
	tests := []struct {
		name     string
		key      string
		wantText string
		wantHits int
	}{
		{name: "assigned client keeps the phone number", key: keyNarrow,
			wantText: "Mail <EMAIL_1> or call +358 40 123 4567", wantHits: 1},
		{name: "unassigned client is cleaned with the default set", key: keyOther,
			wantText: "Mail <EMAIL_1> or call <PHONE_1>", wantHits: 2},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			log := &fakeLog{}
			o := options("http://127.0.0.1:1", log)
			o.ClientKeys = ruleSetKeys()
			o.RuleSourceFor = ruleSetSource(t)
			h := proxy.NewDebug(o)

			rec := do(t, h, http.MethodPost, "/v1/chat/completions", ruleSetBody,
				map[string]string{"Authorization": "Bearer " + tt.key})
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			_, debug := log.snapshot()
			if len(debug) != 1 {
				t.Fatalf("debug rows = %d, want 1", len(debug))
			}
			// Cleaned holds the messages array only; wrap it so sentText can read it.
			if text := sentText(t, `{"messages":`+debug[0].Cleaned+`}`); text != tt.wantText {
				t.Errorf("debug cleaned = %q, want %q", text, tt.wantText)
			}
			if n := strings.Count(debug[0].Matches, `"rule_name"`); n != tt.wantHits {
				t.Errorf("debug matches = %d, want %d (%s)", n, tt.wantHits, debug[0].Matches)
			}
		})
	}
}

// An unassigned client with RuleSourceFor set gets exactly the output it gets without it (today's behaviour).
func TestRuleSetUnassignedClientUnchangedWithoutSets(t *testing.T) {
	run := func(o proxy.Options) string {
		up, url := startUpstream(t, 200, `{"choices":[]}`)
		o.Upstream = url
		o.Log = &fakeLog{}
		do(t, proxy.NewLive(o), http.MethodPost, "/v1/chat/completions", ruleSetBody,
			map[string]string{"Authorization": "Bearer " + keyOther})
		got := up.requests()
		if len(got) != 1 {
			t.Fatalf("upstream requests = %d, want 1", len(got))
		}
		return got[0].body
	}

	plain := options("", nil)
	plain.ClientKeys = ruleSetKeys()
	withSets := plain
	withSets.RuleSourceFor = ruleSetSource(t)

	if a, b := run(plain), run(withSets); a != b {
		t.Errorf("unassigned client body differs:\nwithout sets: %s\nwith sets:    %s", a, b)
	}
}
