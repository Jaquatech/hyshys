package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// execDB runs statements on a second connection and refreshes the rules.
func (h *harness) execDB(query string, args ...any) {
	h.t.Helper()
	db, err := sql.Open("sqlite", h.dbPath)
	if err != nil {
		h.t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(query, args...); err != nil {
		h.t.Fatalf("exec: %v", err)
	}
	if _, err := h.set.Refresh(); err != nil {
		h.t.Fatal(err)
	}
}

// chatWith sends one chat message as client and returns the content the upstream received.
func (h *harness) chatWith(client, content string) string {
	h.t.Helper()
	body, _ := json.Marshal(map[string]any{"model": "m", "messages": []map[string]string{{"role": "user", "content": content}}})
	req, _ := http.NewRequest(http.MethodPost, h.live.URL+chatPath, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-HysHys-Client", client)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	_, up, _ := h.up.snapshot()
	var sent struct {
		Messages []struct {
			Content string `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal([]byte(up), &sent); err != nil || len(sent.Messages) == 0 {
		h.t.Fatalf("upstream body: %v", err)
	}
	return sent.Messages[0].Content
}

func TestPackRulesThroughTheProxy(t *testing.T) {
	h := newHarness(t)
	if err := installPacks("", h.st, h.set); err != nil {
		t.Fatal(err)
	}
	h.execDB(`INSERT INTO rule_sets(name, all_rules) VALUES ('small', 0);
		INSERT INTO client_rule_sets(client, rule_set_id) SELECT 'agent', id FROM rule_sets WHERE name = 'small'`)
	h.execDB(`INSERT INTO rule_set_rules(rule_set_id, rule_id) SELECT (SELECT id FROM rule_sets WHERE name = 'small'), id FROM rules WHERE spec_id = 'fi.alv'`)

	// A text only fi.alv names precisely: the VAT number "FI12345671" would also look like a phone number to the
	// built-in rule, so look for the ALV label instead of the digits.
	const text = "ALV FI12345671 please"
	// Off and in the small set: the agent is masked by it, an unknown client is not (phone may still mask digits).
	var label string
	db, _ := sql.Open("sqlite", h.dbPath)
	defer db.Close()
	db.QueryRow(`SELECT label FROM rules WHERE spec_id = 'fi.alv'`).Scan(&label)
	if got := h.chatWith("agent", text); !strings.Contains(got, "<"+label+"_1>") {
		t.Errorf("agent not masked by the pack rule: %q", got)
	}
	if got := h.chatWith("stranger", text); strings.Contains(got, "<"+label+"_") {
		t.Errorf("unknown client masked by a rule that is off: %q", got)
	}
	// Switched on: the default set has it too.
	h.execDB(`UPDATE rules SET enabled = 1 WHERE spec_id = 'fi.alv'`)
	if got := h.chatWith("stranger", text); !strings.Contains(got, "<"+label+"_1>") {
		t.Errorf("unknown client not masked once the rule is on: %q", got)
	}
}

func TestTesterDraftWithSpecID(t *testing.T) {
	h := newHarness(t)
	if err := installPacks("", h.st, h.set); err != nil {
		t.Fatal(err)
	}
	post := func(rule map[string]string) (matches []struct {
		RuleName string `json:"rule_name"`
	}, errs []string) {
		body, _ := json.Marshal(map[string]any{"text": "ALV FI12345671 ok", "rules": []map[string]string{rule}})
		resp, err := http.Post(h.debug.URL+"/rules/test", "application/json", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out struct {
			Matches []struct {
				RuleName string `json:"rule_name"`
			} `json:"matches"`
			Errors []string `json:"errors"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatal(err)
		}
		return out.Matches, out.Errors
	}
	m, errs := post(map[string]string{"name": "x", "kind": "builtin", "pattern": "fi.alv", "label": "X"})
	if len(errs) != 0 || len(m) != 1 || m[0].RuleName != "fi.alv" {
		t.Errorf("matches = %+v, errors = %v", m, errs)
	}
	_, errs = post(map[string]string{"name": "x", "kind": "builtin", "pattern": "xx.nope", "label": "X"})
	if len(errs) != 1 || !strings.Contains(errs[0], "unknown built-in") {
		t.Errorf("errors = %v, want an unknown built-in error", errs)
	}
}

func TestInstallPacksBrokenDirStopsTheStart(t *testing.T) {
	h := newHarness(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "broken.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	err := installPacks(dir, h.st, h.set)
	if err == nil || !strings.Contains(err.Error(), "broken.json") {
		t.Fatalf("err = %v, want it to name broken.json", err)
	}
}
