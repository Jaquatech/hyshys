package store

import (
	"testing"
)

func TestListActiveClientKeysExcludesRevoked(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)

	for _, q := range []string{
		`INSERT INTO client_keys(client, key_hash, key_prefix) VALUES ('agentdesk', 'hash-a', 'aaaaaaaa')`,
		`INSERT INTO client_keys(client, key_hash, key_prefix, revoked_at) VALUES ('agentdesk', 'hash-b', 'bbbbbbbb', datetime('now'))`,
		`INSERT INTO client_keys(client, key_hash, key_prefix) VALUES ('reporter', 'hash-c', 'cccccccc')`,
	} {
		if _, err := raw.Exec(q); err != nil {
			t.Fatalf("insert: %v", err)
		}
	}

	rows, err := s.ListActiveClientKeys()
	if err != nil {
		t.Fatalf("ListActiveClientKeys: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("rows = %+v, want the two active keys", rows)
	}
	for _, r := range rows {
		if r.KeyHash == "hash-b" {
			t.Fatalf("revoked key listed: %+v", r)
		}
		if r.ID == 0 || r.Client == "" || r.KeyHash == "" {
			t.Fatalf("incomplete row: %+v", r)
		}
	}
	if rows[0].Client != "agentdesk" || rows[0].KeyHash != "hash-a" || rows[1].Client != "reporter" {
		t.Fatalf("rows = %+v, want agentdesk/hash-a then reporter", rows)
	}
}

func TestListActiveClientKeysEmpty(t *testing.T) {
	s, _ := openTemp(t)
	rows, err := s.ListActiveClientKeys()
	if err != nil {
		t.Fatalf("ListActiveClientKeys: %v", err)
	}
	if len(rows) != 0 {
		t.Fatalf("rows = %+v, want none", rows)
	}
}

func TestTouchClientKeySetsLastUsed(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)
	if _, err := raw.Exec(`INSERT INTO client_keys(client, key_hash, key_prefix) VALUES ('agentdesk', 'hash-a', 'aaaaaaaa')`); err != nil {
		t.Fatalf("insert: %v", err)
	}
	rows, err := s.ListActiveClientKeys()
	if err != nil || len(rows) != 1 {
		t.Fatalf("ListActiveClientKeys: %v, rows %+v", err, rows)
	}

	var before any
	if err := raw.QueryRow(`SELECT last_used_at FROM client_keys WHERE id = ?`, rows[0].ID).Scan(&before); err != nil {
		t.Fatalf("read: %v", err)
	}
	if before != nil {
		t.Fatalf("last_used_at before touch = %v, want NULL", before)
	}

	if err := s.TouchClientKey(rows[0].ID); err != nil {
		t.Fatalf("TouchClientKey: %v", err)
	}
	var after string
	if err := raw.QueryRow(`SELECT last_used_at FROM client_keys WHERE id = ?`, rows[0].ID).Scan(&after); err != nil {
		t.Fatalf("read: %v", err)
	}
	if after == "" {
		t.Fatalf("last_used_at after touch is empty")
	}
}

func TestClientKeysDataVersionChangesOnInsertAndRevoke(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)

	v1, err := s.DataVersion()
	if err != nil {
		t.Fatalf("DataVersion: %v", err)
	}
	if _, err := raw.Exec(`INSERT INTO client_keys(client, key_hash, key_prefix) VALUES ('agentdesk', 'hash-a', 'aaaaaaaa')`); err != nil {
		t.Fatalf("insert: %v", err)
	}
	v2, err := s.DataVersion()
	if err != nil {
		t.Fatalf("DataVersion: %v", err)
	}
	if v2 == v1 {
		t.Fatalf("version after key insert: still %d, want a change", v2)
	}
	if _, err := raw.Exec(`UPDATE client_keys SET revoked_at = datetime('now') WHERE key_hash = 'hash-a'`); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	v3, err := s.DataVersion()
	if err != nil {
		t.Fatalf("DataVersion: %v", err)
	}
	if v3 == v2 {
		t.Fatalf("version after revoke: still %d, want a change", v3)
	}
}
