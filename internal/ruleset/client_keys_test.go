package ruleset

import (
	"errors"
	"testing"

	"hyshys/internal/store"
)

func TestKeyForFindsActiveKeysOnly(t *testing.T) {
	s, raw := openStore(t)
	set := New(s)

	if _, err := set.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	if _, ok := set.KeyFor("hash-a"); ok {
		t.Fatalf("KeyFor before any key: matched")
	}

	mustExec(t, raw, `INSERT INTO client_keys(client, key_hash, key_prefix) VALUES ('agentdesk', 'hash-a', 'aaaaaaaa')`)
	mustExec(t, raw, `INSERT INTO client_keys(client, key_hash, key_prefix, revoked_at) VALUES ('reporter', 'hash-b', 'bbbbbbbb', datetime('now'))`)
	changed, err := set.Refresh()
	if err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	if !changed {
		t.Fatalf("Refresh after key insert: no new snapshot")
	}

	ref, ok := set.KeyFor("hash-a")
	if !ok || ref.Client != "agentdesk" || ref.ID == 0 {
		t.Fatalf("KeyFor(hash-a) = %+v, %v; want agentdesk", ref, ok)
	}
	if _, ok := set.KeyFor("hash-b"); ok {
		t.Fatalf("KeyFor(revoked) matched")
	}

	mustExec(t, raw, `UPDATE client_keys SET revoked_at = datetime('now') WHERE key_hash = 'hash-a'`)
	if _, err := set.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	if _, ok := set.KeyFor("hash-a"); ok {
		t.Fatalf("KeyFor after revoke: still matched")
	}
}

func TestKeyForBeforeRefreshAndOnListError(t *testing.T) {
	if _, ok := New(&fakeSource{}).KeyFor("x"); ok {
		t.Fatalf("KeyFor on empty Set matched")
	}

	src := &fakeSource{keys: []store.ClientKeyRow{{ID: 1, Client: "agentdesk", KeyHash: "hash-a"}}}
	set := New(src)
	if _, err := set.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	src.keys = nil
	src.version++
	src.listErr = errors.New("database is locked")
	if _, err := set.Refresh(); err == nil {
		t.Fatalf("Refresh with failing list: no error")
	}
	if _, ok := set.KeyFor("hash-a"); !ok {
		t.Fatalf("failed refresh dropped the previous keys")
	}
}
