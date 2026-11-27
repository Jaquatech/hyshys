package store

import (
	"testing"
	"time"
)

func count(t *testing.T, s *Store, query string) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(query).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

// addEvent inserts an event with a given age, a session and one rule hit.
func addEvent(t *testing.T, s *Store, session string, age time.Duration) {
	t.Helper()
	if _, err := s.db.Exec(`INSERT OR IGNORE INTO sessions(id) VALUES (?)`, session); err != nil {
		t.Fatal(err)
	}
	ts := time.Now().UTC().Add(-age).Format(timeLayout)
	res, err := s.db.Exec(`INSERT INTO events(session_id, ts, client, model, hits, status) VALUES (?,?,?,?,?,?)`,
		session, ts, "c", "m", 1, 200)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	if _, err := s.db.Exec(`INSERT INTO event_rules(event_id, rule_name, label, hits) VALUES (?,?,?,?)`,
		id, "email", "EMAIL", 1); err != nil {
		t.Fatal(err)
	}
}

func TestPurgeEvents(t *testing.T) {
	s, _ := openTemp(t)
	day := 24 * time.Hour
	addEvent(t, s, "old", 100*day)
	addEvent(t, s, "new", 10*day)
	if _, err := s.db.Exec(`INSERT INTO sessions(id) VALUES ('orphan')`); err != nil {
		t.Fatal(err)
	}

	removed, err := s.PurgeEvents(time.Now().Add(-90 * day))
	if err != nil || removed != 1 {
		t.Fatalf("PurgeEvents = %d, %v; want 1", removed, err)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM events`); n != 1 {
		t.Errorf("events = %d, want 1", n)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM event_rules`); n != 1 {
		t.Errorf("event_rules = %d, want 1 (cascade)", n)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM sessions WHERE id = 'new'`); n != 1 {
		t.Error("referenced session was removed")
	}
	if n := count(t, s, `SELECT COUNT(*) FROM sessions WHERE id IN ('old','orphan')`); n != 0 {
		t.Errorf("unreferenced sessions left: %d", n)
	}
}

func TestPurgeEventsBatches(t *testing.T) {
	s, _ := openTemp(t)
	old := time.Now().UTC().Add(-100 * 24 * time.Hour).Format(timeLayout)
	if _, err := s.db.Exec(
		`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 12000)
		 INSERT INTO events(ts, client, model, hits, status) SELECT ?, 'c', 'm', 0, 200 FROM n`, old); err != nil {
		t.Fatal(err)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM events`); n != 12000 {
		t.Fatalf("seeded %d rows", n)
	}
	removed, err := s.PurgeEvents(time.Now().Add(-90 * 24 * time.Hour))
	if err != nil || removed != 12000 {
		t.Fatalf("PurgeEvents = %d, %v; want 12000", removed, err)
	}
	if n := count(t, s, `SELECT COUNT(*) FROM events`); n != 0 {
		t.Errorf("events left: %d", n)
	}
}

func TestPurgeUserSessions(t *testing.T) {
	s, _ := openTemp(t)
	if _, err := s.db.Exec(`INSERT INTO users(id, username, password_hash, role) VALUES (1,'a','x','admin')`); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	for h, d := range map[string]time.Duration{"gone": -time.Hour, "kept": time.Hour} {
		if _, err := s.db.Exec(`INSERT INTO user_sessions(token_hash, user_id, expires_at) VALUES (?,1,?)`,
			h, now.Add(d).Format(timeLayout)); err != nil {
			t.Fatal(err)
		}
	}
	n, err := s.PurgeUserSessions(now)
	if err != nil || n != 1 {
		t.Fatalf("PurgeUserSessions = %d, %v; want 1", n, err)
	}
	if c := count(t, s, `SELECT COUNT(*) FROM user_sessions WHERE token_hash = 'kept'`); c != 1 {
		t.Error("live sign-in session removed")
	}
}
