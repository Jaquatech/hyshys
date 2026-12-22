package store

import (
	"database/sql"
	"fmt"
)

// DefaultRuleSet is the name of the rule set used for clients without an assignment. It always holds every rule.
const DefaultRuleSet = "default"

// RuleSetRow is one rule set. RuleIDs are its memberships; they are ignored when AllRules is true.
type RuleSetRow struct {
	ID          int64
	Name        string
	AllRules    bool
	Sensitivity string // "strict", "balanced" (default), or "quiet"
	LabelMode   string // "", "category", or "specific"
	Mode        string // "enforce" (default) or "shadow"
	RuleIDs     []int64
	Allowlist   []string
}

// seedDefaultRuleSet inserts the default rule set (all rules) when it is missing.
func seedDefaultRuleSet(conn *sql.DB) error {
	if _, err := conn.Exec(
		`INSERT INTO rule_sets(name, all_rules)
		 SELECT ?, 1
		 WHERE NOT EXISTS (SELECT 1 FROM rule_sets WHERE name = ?)`,
		DefaultRuleSet, DefaultRuleSet,
	); err != nil {
		return fmt.Errorf("seed default rule set: %w", err)
	}
	return nil
}

// ListRuleSets returns all rule sets in id order, each with its member rule ids and allowlist entries.
func (s *Store) ListRuleSets() ([]RuleSetRow, error) {
	rows, err := s.db.Query(`SELECT id, name, all_rules, sensitivity, label_mode, mode FROM rule_sets ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: list rule sets: %w", err)
	}
	var out []RuleSetRow
	index := make(map[int64]int)
	for rows.Next() {
		var r RuleSetRow
		var all int
		if err := rows.Scan(&r.ID, &r.Name, &all, &r.Sensitivity, &r.LabelMode, &r.Mode); err != nil {
			rows.Close()
			return nil, fmt.Errorf("store: scan rule set: %w", err)
		}
		r.AllRules = all != 0
		if r.Sensitivity == "" {
			r.Sensitivity = "balanced"
		}
		if r.Mode == "" {
			r.Mode = "enforce"
		}
		index[r.ID] = len(out)
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("store: list rule sets: %w", err)
	}
	rows.Close()

	members, err := s.db.Query(`SELECT rule_set_id, rule_id FROM rule_set_rules ORDER BY rule_set_id, rule_id`)
	if err != nil {
		return nil, fmt.Errorf("store: list rule set members: %w", err)
	}
	for members.Next() {
		var setID, ruleID int64
		if err := members.Scan(&setID, &ruleID); err != nil {
			members.Close()
			return nil, fmt.Errorf("store: scan rule set member: %w", err)
		}
		if i, ok := index[setID]; ok {
			out[i].RuleIDs = append(out[i].RuleIDs, ruleID)
		}
	}
	if err := members.Err(); err != nil {
		members.Close()
		return nil, fmt.Errorf("store: list rule set members: %w", err)
	}
	members.Close()

	allows, err := s.db.Query(`SELECT rule_set_id, entry FROM rule_set_allowlist ORDER BY rule_set_id, entry`)
	if err != nil {
		return nil, fmt.Errorf("store: list rule set allowlist: %w", err)
	}
	defer allows.Close()
	for allows.Next() {
		var setID int64
		var entry string
		if err := allows.Scan(&setID, &entry); err != nil {
			return nil, fmt.Errorf("store: scan rule set allowlist: %w", err)
		}
		if i, ok := index[setID]; ok {
			out[i].Allowlist = append(out[i].Allowlist, entry)
		}
	}
	if err := allows.Err(); err != nil {
		return nil, fmt.Errorf("store: list rule set allowlist: %w", err)
	}
	return out, nil
}

// ListClientRuleSets returns the client -> rule set id assignments.
func (s *Store) ListClientRuleSets() (map[string]int64, error) {
	rows, err := s.db.Query(`SELECT client, rule_set_id FROM client_rule_sets`)
	if err != nil {
		return nil, fmt.Errorf("store: list client rule sets: %w", err)
	}
	defer rows.Close()

	out := make(map[string]int64)
	for rows.Next() {
		var client string
		var setID int64
		if err := rows.Scan(&client, &setID); err != nil {
			return nil, fmt.Errorf("store: scan client rule set: %w", err)
		}
		out[client] = setID
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list client rule sets: %w", err)
	}
	return out, nil
}
