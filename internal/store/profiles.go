package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// ProfileRow is one row of profiles.
type ProfileRow struct {
	ID               int64
	Name             string
	JSON             string
	AppliedRuleSetID *int64
	Modified         bool
	CreatedAt        string
	UpdatedAt        string
}

// ErrProfileModified is returned when re-applying a profile whose rule set was edited by hand without force.
var ErrProfileModified = errors.New("applied rule set was modified by hand")

// ListProfiles returns all profiles ordered by name (case-insensitive), then id.
func (s *Store) ListProfiles() ([]ProfileRow, error) {
	rows, err := s.db.Query(`SELECT id, name, json, applied_rule_set_id, modified, created_at, updated_at
		FROM profiles ORDER BY name COLLATE NOCASE, id`)
	if err != nil {
		return nil, fmt.Errorf("store: list profiles: %w", err)
	}
	defer rows.Close()
	out := []ProfileRow{}
	for rows.Next() {
		var p ProfileRow
		var mod int
		if err := rows.Scan(&p.ID, &p.Name, &p.JSON, &p.AppliedRuleSetID, &mod, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, fmt.Errorf("store: scan profile: %w", err)
		}
		p.Modified = mod != 0
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list profiles: %w", err)
	}
	return out, nil
}

// GetProfile returns the profile with id.
func (s *Store) GetProfile(id int64) (ProfileRow, bool, error) {
	var p ProfileRow
	var mod int
	err := s.db.QueryRow(`SELECT id, name, json, applied_rule_set_id, modified, created_at, updated_at
		FROM profiles WHERE id = ?`, id).Scan(&p.ID, &p.Name, &p.JSON, &p.AppliedRuleSetID, &mod, &p.CreatedAt, &p.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return ProfileRow{}, false, nil
	}
	if err != nil {
		return ProfileRow{}, false, fmt.Errorf("store: get profile: %w", err)
	}
	p.Modified = mod != 0
	return p, true, nil
}

// GetProfileByName returns the profile matching name case-insensitively.
func (s *Store) GetProfileByName(name string) (ProfileRow, bool, error) {
	var p ProfileRow
	var mod int
	err := s.db.QueryRow(`SELECT id, name, json, applied_rule_set_id, modified, created_at, updated_at
		FROM profiles WHERE lower(name) = lower(?)`, name).Scan(&p.ID, &p.Name, &p.JSON, &p.AppliedRuleSetID, &mod, &p.CreatedAt, &p.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return ProfileRow{}, false, nil
	}
	if err != nil {
		return ProfileRow{}, false, fmt.Errorf("store: get profile by name: %w", err)
	}
	p.Modified = mod != 0
	return p, true, nil
}

// DeleteProfile removes the profile row, leaving any applied rule set intact as an ordinary rule set.
func (s *Store) DeleteProfile(id int64, actor string) (bool, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return false, fmt.Errorf("store: delete profile: %w", err)
	}
	defer tx.Rollback()

	var name string
	err = tx.QueryRow(`SELECT name FROM profiles WHERE id = ?`, id).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("store: delete profile: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM profiles WHERE id = ?`, id); err != nil {
		return false, fmt.Errorf("store: delete profile: %w", err)
	}
	if _, err := tx.Exec(
		`INSERT INTO audit_log(user, action, object, detail) VALUES (?, 'profile.delete', ?, '')`,
		actor, name,
	); err != nil {
		return false, fmt.Errorf("store: audit profile delete: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return false, fmt.Errorf("store: delete profile: %w", err)
	}
	return true, nil
}

// MarkRuleSetModified flags any profile linked to ruleSetID as modified by hand.
func (s *Store) MarkRuleSetModified(ruleSetID int64) error {
	_, err := s.db.Exec(
		`UPDATE profiles SET modified = 1, updated_at = datetime('now') WHERE applied_rule_set_id = ?`,
		ruleSetID,
	)
	if err != nil {
		return fmt.Errorf("store: mark rule set modified: %w", err)
	}
	return nil
}

// ApplyResolvedProfile creates or updates the profile's rule set, its memberships, its per-set allowlist,
// the profile row itself (clearing modified), and writes an audit_log entry — all in one transaction.
// It never modifies rules.enabled.
func (s *Store) ApplyResolvedProfile(name, rawJSON, sensitivity, labelMode string, ruleIDs []int64, allowlist []string, actor string, force bool) (ProfileRow, int64, error) {
	if strings.EqualFold(name, DefaultRuleSet) {
		return ProfileRow{}, 0, errors.New("store: the default rule set cannot be overwritten by a profile")
	}
	if sensitivity == "" {
		sensitivity = "balanced"
	}

	tx, err := s.db.Begin()
	if err != nil {
		return ProfileRow{}, 0, fmt.Errorf("store: apply profile: %w", err)
	}
	defer tx.Rollback()

	var profID int64
	var existingSetID sql.NullInt64
	var modified int
	profExists := false
	err = tx.QueryRow(`SELECT id, applied_rule_set_id, modified FROM profiles WHERE lower(name) = lower(?)`, name).
		Scan(&profID, &existingSetID, &modified)
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return ProfileRow{}, 0, fmt.Errorf("store: lookup profile: %w", err)
	default:
		profExists = true
		if modified != 0 && !force {
			return ProfileRow{}, 0, ErrProfileModified
		}
	}

	var setID int64
	foundSet := false
	if profExists && existingSetID.Valid {
		var tmp int64
		err := tx.QueryRow(`SELECT id FROM rule_sets WHERE id = ?`, existingSetID.Int64).Scan(&tmp)
		if err == nil {
			setID = tmp
			foundSet = true
		} else if !errors.Is(err, sql.ErrNoRows) {
			return ProfileRow{}, 0, fmt.Errorf("store: lookup linked rule set: %w", err)
		}
	}
	if !foundSet {
		var existingByName int64
		err := tx.QueryRow(`SELECT id FROM rule_sets WHERE lower(name) = lower(?)`, name).Scan(&existingByName)
		switch {
		case errors.Is(err, sql.ErrNoRows):
		case err != nil:
			return ProfileRow{}, 0, fmt.Errorf("store: lookup rule set by name: %w", err)
		default:
			if !force {
				return ProfileRow{}, 0, fmt.Errorf("store: a rule set named %q already exists", name)
			}
			setID = existingByName
			foundSet = true
		}
	}

	if foundSet {
		if _, err := tx.Exec(
			`UPDATE rule_sets SET name = ?, all_rules = 0, sensitivity = ?, label_mode = ? WHERE id = ?`,
			name, sensitivity, labelMode, setID,
		); err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: update rule set: %w", err)
		}
	} else {
		res, err := tx.Exec(
			`INSERT INTO rule_sets(name, all_rules, sensitivity, label_mode) VALUES (?, 0, ?, ?)`,
			name, sensitivity, labelMode,
		)
		if err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: create rule set: %w", err)
		}
		setID, err = res.LastInsertId()
		if err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: rule set id: %w", err)
		}
	}

	if _, err := tx.Exec(`DELETE FROM rule_set_rules WHERE rule_set_id = ?`, setID); err != nil {
		return ProfileRow{}, 0, fmt.Errorf("store: clear rule set members: %w", err)
	}
	seenID := make(map[int64]bool, len(ruleIDs))
	dedupCount := 0
	for _, rid := range ruleIDs {
		if seenID[rid] {
			continue
		}
		seenID[rid] = true
		if _, err := tx.Exec(`INSERT INTO rule_set_rules(rule_set_id, rule_id) VALUES (?, ?)`, setID, rid); err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: insert rule set member: %w", err)
		}
		dedupCount++
	}

	if _, err := tx.Exec(`DELETE FROM rule_set_allowlist WHERE rule_set_id = ?`, setID); err != nil {
		return ProfileRow{}, 0, fmt.Errorf("store: clear rule set allowlist: %w", err)
	}
	seenEntry := make(map[string]bool, len(allowlist))
	for _, entry := range allowlist {
		entry = strings.TrimSpace(entry)
		if entry == "" || seenEntry[entry] {
			continue
		}
		seenEntry[entry] = true
		if _, err := tx.Exec(`INSERT INTO rule_set_allowlist(rule_set_id, entry) VALUES (?, ?)`, setID, entry); err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: insert rule set allowlist: %w", err)
		}
	}

	if profExists {
		if _, err := tx.Exec(
			`UPDATE profiles SET name = ?, json = ?, applied_rule_set_id = ?, modified = 0, updated_at = datetime('now') WHERE id = ?`,
			name, rawJSON, setID, profID,
		); err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: update profile: %w", err)
		}
	} else {
		res, err := tx.Exec(
			`INSERT INTO profiles(name, json, applied_rule_set_id, modified) VALUES (?, ?, ?, 0)`,
			name, rawJSON, setID,
		)
		if err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: insert profile: %w", err)
		}
		profID, err = res.LastInsertId()
		if err != nil {
			return ProfileRow{}, 0, fmt.Errorf("store: profile id: %w", err)
		}
	}

	detail := fmt.Sprintf("rule_set_id=%d rules=%d sensitivity=%s", setID, dedupCount, sensitivity)
	if _, err := tx.Exec(
		`INSERT INTO audit_log(user, action, object, detail) VALUES (?, 'profile.apply', ?, ?)`,
		actor, name, TruncateDetail(detail),
	); err != nil {
		return ProfileRow{}, 0, fmt.Errorf("store: audit profile apply: %w", err)
	}

	var out ProfileRow
	var mod int
	if err := tx.QueryRow(`SELECT id, name, json, applied_rule_set_id, modified, created_at, updated_at
		FROM profiles WHERE id = ?`, profID).Scan(&out.ID, &out.Name, &out.JSON, &out.AppliedRuleSetID, &mod, &out.CreatedAt, &out.UpdatedAt); err != nil {
		return ProfileRow{}, 0, fmt.Errorf("store: read profile: %w", err)
	}
	out.Modified = mod != 0

	if err := tx.Commit(); err != nil {
		return ProfileRow{}, 0, fmt.Errorf("store: commit profile apply: %w", err)
	}
	return out, setID, nil
}
