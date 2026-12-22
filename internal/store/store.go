// Package store writes proxy events and debug dry-runs to the shared SQLite file.
// Live events carry metadata only; debug_events holds payloads for the debug listener.
package store

import (
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"hyshys/db"

	_ "modernc.org/sqlite"
)

// timeLayout matches SQLite's datetime('now') so rows written here sort and compare with the schema defaults.
const timeLayout = "2006-01-02 15:04:05"

// Store is a handle to the shared SQLite file.
type Store struct {
	db *sql.DB
}

// Open opens (or creates) the SQLite file at path, sets WAL mode and applies the schema.
// The schema is idempotent, so opening an existing file is safe.
func Open(path string) (*Store, error) {
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("store: open %s: %w", path, err)
	}
	// One connection keeps writes serialised and makes PRAGMA settings apply to every query.
	conn.SetMaxOpenConns(1)

	if _, err := conn.Exec("PRAGMA busy_timeout = 5000"); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: set busy_timeout: %w", err)
	}
	// Foreign keys are per connection; the schema sets them too, this keeps it explicit.
	if _, err := conn.Exec("PRAGMA foreign_keys = ON"); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: enable foreign keys: %w", err)
	}
	if _, err := conn.Exec(db.Schema); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: apply schema: %w", err)
	}
	if err := migrateEvents(conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: migrate events: %w", err)
	}
	if err := migrateRules(conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: migrate rules: %w", err)
	}
	if err := addColumns(conn, "relay_routes", relayRouteColumns); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: migrate relay routes: %w", err)
	}
	if err := addColumns(conn, "rule_packs", rulePackColumns); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: migrate rule packs: %w", err)
	}
	if err := addColumns(conn, "rule_sets", ruleSetColumns); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: migrate rule sets: %w", err)
	}
	if err := seedBuiltins(conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: seed rules: %w", err)
	}
	if err := seedDefaultRuleSet(conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("store: seed rule sets: %w", err)
	}
	return &Store{db: conn}, nil
}

// Close releases the underlying database handle.
func (s *Store) Close() error {
	return s.db.Close()
}

// Event is one proxied request. It holds metadata only: no prompt text, headers or keys.
type Event struct {
	TS              time.Time // when the request happened; zero value means now (UTC)
	SessionID       string    // may be empty
	Client          string
	Model           string
	Hits            int
	Status          int
	DurationMS      int64
	Upstream        string         // host of the upstream; empty -> NULL
	Error           string         // empty -> NULL (ok), else upstream_unreachable, upstream_timeout, upstream_4xx, upstream_5xx, rejected or not_implemented
	ErrorDetail     string         // empty -> NULL; a short reason, cut by TruncateDetail when stored
	RuleHits        []RuleHit      // hits per rule; stored in event_rules
	Mode            string         // "llm" (default when empty) or "relay"
	RouteID         string         // relay route id; empty -> NULL
	RuleSet         string         // name of the rule set applied; empty -> NULL
	Shadow          bool           // true when evaluated in shadow mode (counts only, request unchanged)
	ContextRejected map[string]int // shadow mode only: per-rule context-rejected candidate counts
}

// MaxDetailRunes is the longest stored error detail, in characters.
const MaxDetailRunes = 200

// TruncateDetail makes s a stored error detail: control characters (newlines, tabs) become spaces, the text is
// cut to at most MaxDetailRunes characters at a rune boundary, and surrounding spaces are trimmed.
func TruncateDetail(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, s)
	if utf8.RuneCountInString(s) > MaxDetailRunes {
		n := 0
		for i := range s {
			if n == MaxDetailRunes {
				s = s[:i]
				break
			}
			n++
		}
	}
	return strings.TrimSpace(s)
}

// RuleHit is the number of matches one rule made in one event.
type RuleHit struct {
	Name  string
	Label string
	Hits  int
}

// LogEvent records a proxied request and its rule hits in one transaction. The session row is created on first use.
func (s *Store) LogEvent(e Event) error {
	return s.LogEvents([]Event{e})
}

// LogEvents records several events in one transaction, in order. Either all are stored or none.
func (s *Store) LogEvents(events []Event) error {
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: begin event: %w", err)
	}
	defer tx.Rollback()
	for _, e := range events {
		if err := insertEvent(tx, e); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: commit event: %w", err)
	}
	return nil
}

// insertEvent writes one event, its session row and its rule hits inside tx.
func insertEvent(tx *sql.Tx, e Event) error {
	ts := e.TS
	if ts.IsZero() {
		ts = time.Now()
	}

	var sessionID sql.NullString
	if e.SessionID != "" {
		if _, err := tx.Exec(
			`INSERT OR IGNORE INTO sessions(id, client, model) VALUES (?,?,?)`,
			e.SessionID, e.Client, e.Model,
		); err != nil {
			return fmt.Errorf("store: insert session: %w", err)
		}
		sessionID = sql.NullString{String: e.SessionID, Valid: true}
	}

	mode := e.Mode
	if mode == "" {
		mode = "llm"
	}
	shadow := 0
	if e.Shadow {
		shadow = 1
	}
	res, err := tx.Exec(
		`INSERT INTO events(ts, session_id, client, model, hits, status, duration_ms, upstream, error, error_detail, mode, route_id, rule_set, shadow) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		ts.UTC().Format(timeLayout), sessionID, e.Client, e.Model, e.Hits, e.Status, e.DurationMS, nullIfEmpty(e.Upstream), nullIfEmpty(e.Error),
		nullIfEmpty(TruncateDetail(e.ErrorDetail)), mode, nullIfEmpty(e.RouteID), nullIfEmpty(e.RuleSet), shadow,
	)
	if err != nil {
		return fmt.Errorf("store: insert event: %w", err)
	}
	eventID, err := res.LastInsertId()
	if err != nil {
		return fmt.Errorf("store: event id: %w", err)
	}
	for _, rh := range e.RuleHits {
		if _, err := tx.Exec(
			`INSERT INTO event_rules(event_id, rule_name, label, hits) VALUES (?,?,?,?)`,
			eventID, rh.Name, rh.Label, rh.Hits,
		); err != nil {
			return fmt.Errorf("store: insert rule hits: %w", err)
		}
	}
	if e.Shadow && len(e.ContextRejected) > 0 {
		names := make([]string, 0, len(e.ContextRejected))
		for name, count := range e.ContextRejected {
			if count > 0 {
				names = append(names, name)
			}
		}
		sort.Strings(names)
		for _, name := range names {
			if _, err := tx.Exec(
				`INSERT INTO shadow_rejections(event_id, rule_name, rejected) VALUES (?,?,?)`,
				eventID, name, e.ContextRejected[name],
			); err != nil {
				return fmt.Errorf("store: insert shadow rejections: %w", err)
			}
		}
	}
	return nil
}

// DebugEvent is one debug dry-run. Original, Cleaned and Matches are JSON text, stored as is.
type DebugEvent struct {
	TS       time.Time // zero value means now (UTC)
	Client   string
	Model    string
	Original string
	Cleaned  string
	Matches  string
}

// LogDebug stores a debug dry-run with its full payload.
func (s *Store) LogDebug(d DebugEvent) error {
	ts := d.TS
	if ts.IsZero() {
		ts = time.Now()
	}
	_, err := s.db.Exec(
		`INSERT INTO debug_events(ts, client, model, original, cleaned, matches) VALUES (?,?,?,?,?,?)`,
		ts.UTC().Format(timeLayout), d.Client, d.Model, d.Original, d.Cleaned, d.Matches,
	)
	if err != nil {
		return fmt.Errorf("store: insert debug event: %w", err)
	}
	return nil
}

// PurgeDebug deletes debug rows older than before and returns how many were removed.
func (s *Store) PurgeDebug(before time.Time) (int64, error) {
	res, err := s.db.Exec(`DELETE FROM debug_events WHERE ts < ?`, before.UTC().Format(timeLayout))
	if err != nil {
		return 0, fmt.Errorf("store: purge debug events: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("store: purge debug events: %w", err)
	}
	return n, nil
}

// purgeBatch is how many event rows one DELETE removes, so a long purge never holds the write lock for long.
const purgeBatch = 5000

// PurgeEvents deletes events older than before, 5000 rows per statement (event_rules follow by cascade), then the
// sessions no event refers to any more. It returns the number of events removed.
func (s *Store) PurgeEvents(before time.Time) (int64, error) {
	cutoff := before.UTC().Format(timeLayout)
	var total int64
	for {
		res, err := s.db.Exec(
			`DELETE FROM events WHERE id IN (SELECT id FROM events WHERE ts < ? LIMIT ?)`, cutoff, purgeBatch)
		if err != nil {
			return total, fmt.Errorf("store: purge events: %w", err)
		}
		n, err := res.RowsAffected()
		if err != nil {
			return total, fmt.Errorf("store: purge events: %w", err)
		}
		total += n
		if n < purgeBatch {
			break
		}
	}
	if _, err := s.db.Exec(
		`DELETE FROM sessions WHERE id NOT IN (SELECT DISTINCT session_id FROM events WHERE session_id IS NOT NULL)`,
	); err != nil {
		return total, fmt.Errorf("store: purge sessions: %w", err)
	}
	return total, nil
}

// PurgeUserSessions deletes admin sign-in sessions whose expires_at is before now and returns how many were removed.
func (s *Store) PurgeUserSessions(now time.Time) (int64, error) {
	res, err := s.db.Exec(`DELETE FROM user_sessions WHERE expires_at < ?`, now.UTC().Format(timeLayout))
	if err != nil {
		return 0, fmt.Errorf("store: purge user sessions: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("store: purge user sessions: %w", err)
	}
	return n, nil
}

// CountDebug returns the number of stored debug rows.
func (s *Store) CountDebug() (int64, error) {
	var n int64
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM debug_events`).Scan(&n); err != nil {
		return 0, fmt.Errorf("store: count debug events: %w", err)
	}
	return n, nil
}
