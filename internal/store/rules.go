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
	Stage   string // "pre" or "post"; built-in rows carry the engine's stage (seedBuiltins corrects them), pack rows are pre

	// Pack rows only (SpecID != ""): kind is builtin, name and pattern are the spec id.
	PackID  int64 // rule_packs.id, 0 when none
	SpecID  string
	Retired bool // the spec is gone from every pack: never compiled, never in a set
}

// IsPack reports whether the row is a pack rule.
func (r RuleRow) IsPack() bool { return r.SpecID != "" }

// builtinRules are seeded on Open. A seed row is added only if no builtin row with the same pattern exists,
// so rows the user disabled stay disabled.
// The order matches rules.Builtin(), which is the priority order.
var builtinRules = []RuleRow{
	{Name: "Email", Kind: "builtin", Pattern: "email", Label: "EMAIL", Enabled: true},
	{Name: "IPv4", Kind: "builtin", Pattern: "ipv4", Label: "IPV4", Enabled: true},
	{Name: "Private key", Kind: "builtin", Pattern: "private_key", Label: "PRIVATE_KEY", Enabled: true},
	{Name: "JWT", Kind: "builtin", Pattern: "jwt", Label: "JWT", Enabled: true},
	{Name: "API key", Kind: "builtin", Pattern: "api_key", Label: "API_KEY", Enabled: true},
	{Name: "AWS key", Kind: "builtin", Pattern: "aws_key", Label: "AWS_KEY", Enabled: true},
	{Name: "Password / secret", Kind: "builtin", Pattern: "secret_assign", Label: "SECRET", Enabled: true},
	{Name: "IBAN", Kind: "builtin", Pattern: "iban", Label: "IBAN", Enabled: true},
	{Name: "Payment card", Kind: "builtin", Pattern: "card", Label: "CARD", Enabled: true},
	{Name: "Personal ID (FI)", Kind: "builtin", Pattern: "hetu", Label: "HETU", Enabled: true},
	{Name: "Business ID (FI)", Kind: "builtin", Pattern: "ytunnus", Label: "BUSINESS_ID", Enabled: true},
	{Name: "Phone", Kind: "builtin", Pattern: "phone", Label: "PHONE", Enabled: true},
	// Word-list detectors: seeded disabled until the owner turns them on. Priority comes from rules.Builtin(),
	// not from the row order here, so they still rank before phone.
	{Name: "Person name", Kind: "builtin", Pattern: "name", Label: "NAME", Enabled: false},
	{Name: "Organization", Kind: "builtin", Pattern: "org", Label: "ORG", Enabled: false},
	// Post rules (st03): found by how badly a string tokenizes. Seeded disabled.
	{Name: "Unknown secret (key word)", Kind: "builtin", Pattern: "secret_unknown", Label: "SECRET", Enabled: false, Stage: "post"},
	{Name: "Unknown secret (any)", Kind: "builtin", Pattern: "secret_unknown_any", Label: "SECRET", Enabled: false, Stage: "post"},
}

// seedBuiltins inserts the built-in rules that are missing from the rules table and gives existing ones the
// current list names.
func seedBuiltins(conn *sql.DB) error {
	for _, r := range builtinRules {
		stage := r.Stage
		if stage == "" {
			stage = "pre"
		}
		if _, err := conn.Exec(
			`INSERT INTO rules(name, kind, pattern, label, enabled, stage)
			 SELECT ?, ?, ?, ?, ?, ?
			 WHERE NOT EXISTS (SELECT 1 FROM rules WHERE kind = 'builtin' AND pattern = ?)`,
			r.Name, r.Kind, r.Pattern, r.Label, r.Enabled, stage, r.Pattern,
		); err != nil {
			return fmt.Errorf("seed rule %s: %w", r.Pattern, err)
		}
		// Rows from an older version carry the old long names. Hits are recorded by pattern, so history is
		// not affected. Only built-in rows (no spec id) are renamed; the name is set only when it differs.
		if _, err := conn.Exec(
			`UPDATE rules SET name = ? WHERE kind = 'builtin' AND spec_id IS NULL AND pattern = ? AND name <> ?`,
			r.Name, r.Pattern, r.Name,
		); err != nil {
			return fmt.Errorf("rename rule %s: %w", r.Pattern, err)
		}
		// Built-in rows from before st04a say pre for the post rules; enabled is never touched.
		if _, err := conn.Exec(
			`UPDATE rules SET stage = ? WHERE kind = 'builtin' AND spec_id IS NULL AND pattern = ? AND stage <> ?`,
			stage, r.Pattern, stage,
		); err != nil {
			return fmt.Errorf("stage rule %s: %w", r.Pattern, err)
		}
	}
	return nil
}

// ListRules returns all rules in id order (the order they were created).
func (s *Store) ListRules() ([]RuleRow, error) {
	rows, err := s.db.Query(`SELECT id, name, kind, pattern, label, enabled, COALESCE(pack_id, 0), COALESCE(spec_id, ''), retired, stage FROM rules ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: list rules: %w", err)
	}
	defer rows.Close()

	var out []RuleRow
	for rows.Next() {
		var r RuleRow
		var enabled, retired int
		if err := rows.Scan(&r.ID, &r.Name, &r.Kind, &r.Pattern, &r.Label, &enabled, &r.PackID, &r.SpecID, &retired, &r.Stage); err != nil {
			return nil, fmt.Errorf("store: scan rule: %w", err)
		}
		r.Enabled = enabled != 0
		r.Retired = retired != 0
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list rules: %w", err)
	}
	return out, nil
}
