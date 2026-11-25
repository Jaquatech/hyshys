package store

import (
	"database/sql"
	"fmt"
)

// eventColumns are the columns added to events after the first schema. CREATE TABLE IF NOT EXISTS
// does not add them to an existing table, so they are added here when missing. Existing rows take the
// default: mode llm, route_id NULL.
var eventColumns = []struct{ name, typ string }{
	{"upstream", "TEXT"},
	{"error", "TEXT"},
	{"error_detail", "TEXT"},
	{"mode", "TEXT NOT NULL DEFAULT 'llm'"},
	{"route_id", "TEXT"},
}

// migrateEvents adds the missing event columns with ALTER TABLE. Existing rows are kept.
// Run it after the schema has been applied; it is a no-op on a fresh or already migrated file.
func migrateEvents(conn *sql.DB) error {
	rows, err := conn.Query(`PRAGMA table_info(events)`)
	if err != nil {
		return fmt.Errorf("table info: %w", err)
	}
	have := make(map[string]bool)
	for rows.Next() {
		var cid, notNull, pk int
		var name, typ, dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			rows.Close()
			return fmt.Errorf("scan table info: %w", err)
		}
		have[name.String] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("read table info: %w", err)
	}
	rows.Close()

	for _, c := range eventColumns {
		if have[c.name] {
			continue
		}
		if _, err := conn.Exec(fmt.Sprintf("ALTER TABLE events ADD COLUMN %s %s", c.name, c.typ)); err != nil {
			return fmt.Errorf("add column %s: %w", c.name, err)
		}
	}
	return nil
}

// nullIfEmpty maps "" to SQL NULL, so empty upstream and error values are stored as NULL.
func nullIfEmpty(s string) sql.NullString {
	return sql.NullString{String: s, Valid: s != ""}
}
