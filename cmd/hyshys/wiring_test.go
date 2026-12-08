package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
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

// TestRelayUseClientSetThroughBuildRelay checks that buildRelay passes RulesForRouteClient on: a route with
// use_client_set and a valid key applies the caller's own rule set (here a pack rule only it holds), not the
// route's set, which has no rules.
func TestRelayUseClientSetThroughBuildRelay(t *testing.T) {
	h := newHarness(t)
	if err := installPacks("", h.st, h.set); err != nil {
		t.Fatal(err)
	}
	const key = "hk_relay_wiring_test_key_0001"
	sum := sha256.Sum256([]byte(key))
	h.execDB(`INSERT INTO rule_sets(name, all_rules) VALUES ('own', 0), ('small', 0);
		INSERT INTO rule_set_rules(rule_set_id, rule_id) SELECT (SELECT id FROM rule_sets WHERE name = 'small'), id FROM rules WHERE spec_id = 'fi.alv';
		INSERT INTO client_rule_sets(client, rule_set_id) VALUES ('agentx', (SELECT id FROM rule_sets WHERE name = 'small'));
		INSERT INTO client_keys(client, key_hash, key_prefix) VALUES ('agentx', '` + hex.EncodeToString(sum[:]) + `', 'hk_relay');
		INSERT INTO relay_routes(id, name, target_url, rule_set_id, use_client_set)
		VALUES ('rk', 'Keyed', '` + h.up.URL + `', (SELECT id FROM rule_sets WHERE name = 'own'), 1)`)

	var label string
	db := openSecond(t, h.dbPath)
	defer db.Close()
	if err := db.QueryRow(`SELECT label FROM rules WHERE spec_id = 'fi.alv'`).Scan(&label); err != nil {
		t.Fatalf("read label: %v", err)
	}

	relay := httptest.NewServer(buildRelay(h.cfg, h.st, h.events, h.sessions, h.set))
	t.Cleanup(relay.Close)
	body, _ := json.Marshal(map[string]any{"model": "m", "messages": []map[string]string{{"role": "user", "content": "ALV FI12345671 please"}}})
	req, err := http.NewRequest(http.MethodPost, relay.URL+"/r/rk"+chatPath, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-HysHys-Key", key)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("relay request: %v", err)
	}
	io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("relay status %d", resp.StatusCode)
	}
	_, up, _ := h.up.snapshot()
	if !strings.Contains(up, "<"+label+"_1>") {
		t.Errorf("caller's set not applied through buildRelay; upstream got %q", up)
	}
}
