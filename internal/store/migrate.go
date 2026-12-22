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
	{"rule_set", "TEXT"},
	{"shadow", "INTEGER NOT NULL DEFAULT 0"},
}

// ruleColumns are the pack columns added to rules after the first schema (same rule as eventColumns).
var ruleColumns = []struct{ name, typ string }{
	{"pack_id", "INTEGER"},
	{"spec_id", "TEXT"},
	{"country", "TEXT"},
	{"category", "TEXT"},
	{"confidence", "TEXT"},
	{"retired", "INTEGER NOT NULL DEFAULT 0"},
	{"display_name", "TEXT NOT NULL DEFAULT ''"},
	{"title", "TEXT NOT NULL DEFAULT ''"},
	{"stage", "TEXT NOT NULL DEFAULT 'pre'"},
}

// relayRouteColumns are the relay_routes columns added after the first schema (rl05).
var relayRouteColumns = []struct{ name, typ string }{
	{"use_client_set", "INTEGER NOT NULL DEFAULT 0"},
}

// rulePackColumns are the rule_packs columns added after the first schema (eu05a2).
var rulePackColumns = []struct{ name, typ string }{
	{"pack_json", "TEXT NOT NULL DEFAULT ''"},
}

// ruleSetColumns are the rule_sets columns added after the first schema (eu05a2).
var ruleSetColumns = []struct{ name, typ string }{
	{"sensitivity", "TEXT NOT NULL DEFAULT 'balanced'"},
	{"label_mode", "TEXT NOT NULL DEFAULT ''"},
	{"mode", "TEXT NOT NULL DEFAULT 'enforce'"},
}

// migrateRules adds the missing pack columns to rules and the unique index on spec_id. Existing rows are kept
// (spec_id NULL, retired 0), so nothing changes for built-in and user rules.
func migrateRules(conn *sql.DB) error {
	if err := addColumns(conn, "rules", ruleColumns); err != nil {
		return err
	}
	if _, err := conn.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_rules_spec_id ON rules(spec_id) WHERE spec_id IS NOT NULL`); err != nil {
		return fmt.Errorf("index spec_id: %w", err)
	}
	return nil
}

// migrateEvents adds the missing event columns with ALTER TABLE. Existing rows are kept.
// Run it after the schema has been applied; it is a no-op on a fresh or already migrated file.
func migrateEvents(conn *sql.DB) error {
	return addColumns(conn, "events", eventColumns)
}

func addColumns(conn *sql.DB, table string, columns []struct{ name, typ string }) error {
	rows, err := conn.Query(`PRAGMA table_info(` + table + `)`)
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

	for _, c := range columns {
		if have[c.name] {
			continue
		}
		if _, err := conn.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, c.name, c.typ)); err != nil {
			return fmt.Errorf("add column %s: %w", c.name, err)
		}
	}
	return nil
}

// nullIfEmpty maps "" to SQL NULL, so empty upstream and error values are stored as NULL.
func nullIfEmpty(s string) sql.NullString {
	return sql.NullString{String: s, Valid: s != ""}
}
