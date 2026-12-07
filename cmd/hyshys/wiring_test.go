package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// TestEventsCarryRuleSetName checks the wiring of buildHandlers and buildRelay: a relay event and a chat event
// log the name of the rule set that was applied, not "default".
func TestEventsCarryRuleSetName(t *testing.T) {
	h := newHarness(t)
	db := openSecond(t, h.dbPath)
	defer db.Close()
	for _, q := range []string{
		`INSERT INTO rule_sets (name) VALUES ('X')`,
		`INSERT INTO relay_routes (id, name, target_url, rule_set_id)
		 VALUES ('rt', 'Route', '` + h.up.URL + `', (SELECT id FROM rule_sets WHERE name = 'X'))`,
		`INSERT INTO client_rule_sets (client, rule_set_id) VALUES ('cx', (SELECT id FROM rule_sets WHERE name = 'X'))`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("setup: %v", err)
		}
	}
	if _, err := h.set.Refresh(); err != nil {
		t.Fatalf("refresh: %v", err)
	}

	cfg := h.cfg
	relay := httptest.NewServer(buildRelay(cfg, h.st, h.events, h.sessions, h.set))
	t.Cleanup(relay.Close)

	req, err := http.NewRequest(http.MethodPost, relay.URL+"/r/rt"+chatPath, strings.NewReader(chatBody))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("relay request: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("relay status %d", resp.StatusCode)
	}

	if status, _ := postChat(t, h.live.URL, map[string]string{"X-HysHys-Client": "cx"}); status != http.StatusOK {
		t.Fatalf("chat status %d", status)
	}

	deadline := time.Now().Add(2 * time.Second)
	var rows [][]string
	for {
		rows = readRows(t, h.dbPath, `SELECT mode, COALESCE(rule_set, '') FROM events ORDER BY id`)
		if len(rows) >= 2 || time.Now().After(deadline) {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(rows) != 2 {
		t.Fatalf("want 2 events, got %d", len(rows))
	}
	got := map[string]string{}
	for _, r := range rows {
		got[r[0]] = r[1]
	}
	for _, mode := range []string{"relay", "llm"} {
		if got[mode] != "X" {
			t.Errorf("%s event rule_set = %q, want X", mode, got[mode])
		}
	}
}
