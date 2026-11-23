package store

import (
	"database/sql"
	"fmt"
)

// RuleRow is one row of the rules table.
type RuleRow struct {
	ID      int64
	Name    string
	Kind    string
	Pattern string
	Label   string
	Enabled bool
}

// builtinRules are seeded on Open. A seed row is added only if no builtin row with the same pattern exists,
// so rows the user disabled stay disabled.
var builtinRules = []RuleRow{
	{Name: "Email address", Kind: "builtin", Pattern: "email", Label: "EMAIL", Enabled: true},
	{Name: "IPv4 address", Kind: "builtin", Pattern: "ipv4", Label: "IPV4", Enabled: true},
	{Name: "Phone number", Kind: "builtin", Pattern: "phone", Label: "PHONE", Enabled: true},
}

// seedBuiltins inserts the built-in rules that are missing from the rules table.
func seedBuiltins(conn *sql.DB) error {
	for _, r := range builtinRules {
		if _, err := conn.Exec(
			`INSERT INTO rules(name, kind, pattern, label, enabled)
			 SELECT ?, ?, ?, ?, 1
			 WHERE NOT EXISTS (SELECT 1 FROM rules WHERE kind = 'builtin' AND pattern = ?)`,
			r.Name, r.Kind, r.Pattern, r.Label, r.Pattern,
		); err != nil {
			return fmt.Errorf("seed rule %s: %w", r.Pattern, err)
		}
	}
	return nil
}

// ListRules returns all rules in id order (the order they were created).
func (s *Store) ListRules() ([]RuleRow, error) {
	rows, err := s.db.Query(`SELECT id, name, kind, pattern, label, enabled FROM rules ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: list rules: %w", err)
	}
	defer rows.Close()

	var out []RuleRow
	for rows.Next() {
		var r RuleRow
		var enabled int
		if err := rows.Scan(&r.ID, &r.Name, &r.Kind, &r.Pattern, &r.Label, &enabled); err != nil {
			return nil, fmt.Errorf("store: scan rule: %w", err)
		}
		r.Enabled = enabled != 0
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list rules: %w", err)
	}
	return out, nil
}
