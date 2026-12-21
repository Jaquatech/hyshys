package store_test

import (
	"database/sql"
	"path/filepath"
	"testing"

	"hyshys/internal/store"

	_ "modernc.org/sqlite"
)

func TestUpstreamsAndModelRoutes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "upstreams.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	ups, err := st.Upstreams()
	if err != nil {
		t.Fatalf("Upstreams empty: %v", err)
	}
	if len(ups) != 0 {
		t.Fatalf("expected 0 upstreams, got %d", len(ups))
	}
	rts, err := st.ModelRoutes()
	if err != nil {
		t.Fatalf("ModelRoutes empty: %v", err)
	}
	if len(rts) != 0 {
		t.Fatalf("expected 0 model routes, got %d", len(rts))
	}

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	raw.SetMaxOpenConns(1)
	defer raw.Close()

	exec := func(q string) {
		t.Helper()
		if _, err := raw.Exec(q); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}
	exec(`INSERT INTO upstreams (id, name, base_url, api_key_enc, max_concurrent, max_queue, queue_timeout_s, enabled)
		VALUES ('ollama-local', 'Ollama Local', 'http://localhost:11434', '', 1, 4, 15, 1),
		       ('anthropic', 'Anthropic', 'https://api.anthropic.com', 'v1:00:11', 0, 32, 60, 0)`)
	exec(`INSERT INTO model_routes (pattern, upstream_id, rule_set_id, enabled)
		VALUES ('llama3.2', 'ollama-local', NULL, 1),
		       ('claude-*', 'anthropic', 1, 0)`)

	ups, err = st.Upstreams()
	if err != nil {
		t.Fatalf("Upstreams: %v", err)
	}
	if len(ups) != 2 {
		t.Fatalf("got %d upstreams, want 2", len(ups))
	}
	if ups[0].ID != "anthropic" || ups[0].Enabled || ups[0].APIKeyEnc != "v1:00:11" {
		t.Fatalf("unexpected ups[0]: %+v", ups[0])
	}
	if ups[1].ID != "ollama-local" || !ups[1].Enabled || ups[1].MaxConcurrent != 1 || ups[1].MaxQueue != 4 || ups[1].QueueTimeoutS != 15 {
		t.Fatalf("unexpected ups[1]: %+v", ups[1])
	}

	rts, err = st.ModelRoutes()
	if err != nil {
		t.Fatalf("ModelRoutes: %v", err)
	}
	if len(rts) != 2 {
		t.Fatalf("got %d routes, want 2", len(rts))
	}
	if rts[0].Pattern != "llama3.2" || rts[0].RuleSetID != nil || !rts[0].Enabled {
		t.Fatalf("unexpected rts[0]: %+v", rts[0])
	}
	if rts[1].Pattern != "claude-*" || rts[1].RuleSetID == nil || *rts[1].RuleSetID != 1 || rts[1].Enabled {
		t.Fatalf("unexpected rts[1]: %+v", rts[1])
	}
}
