package store

import "testing"

func TestDataVersionChangesOnlyForOtherConnections(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)

	v1, err := s.DataVersion()
	if err != nil {
		t.Fatalf("DataVersion: %v", err)
	}
	v2, err := s.DataVersion()
	if err != nil {
		t.Fatalf("DataVersion: %v", err)
	}
	if v1 != v2 {
		t.Fatalf("version without writes: %d then %d, want equal", v1, v2)
	}

	if _, err := raw.Exec(`INSERT INTO rules(name, kind, pattern, label) VALUES('x', 'keyword', 'x', 'X')`); err != nil {
		t.Fatalf("raw insert: %v", err)
	}
	v3, err := s.DataVersion()
	if err != nil {
		t.Fatalf("DataVersion: %v", err)
	}
	if v3 == v1 {
		t.Fatalf("version after other connection write: still %d, want a change", v3)
	}

	if err := s.LogEvent(Event{Client: "test", Model: "m"}); err != nil {
		t.Fatalf("LogEvent: %v", err)
	}
	v4, err := s.DataVersion()
	if err != nil {
		t.Fatalf("DataVersion: %v", err)
	}
	if v4 != v3 {
		t.Fatalf("version after own write: %d, want unchanged %d", v4, v3)
	}
}
