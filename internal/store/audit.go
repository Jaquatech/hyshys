package store

import "fmt"

// AuditEntry is one metadata-only row of audit_log. It never holds prompt text or secrets.
type AuditEntry struct {
	ID     int64
	At     string
	User   string
	Action string
	Object string
	Detail string
}

// AppendAudit records a configuration action in audit_log.
func (s *Store) AppendAudit(user, action, object, detail string) error {
	_, err := s.db.Exec(
		`INSERT INTO audit_log(user, action, object, detail) VALUES (?, ?, ?, ?)`,
		user, action, object, TruncateDetail(detail),
	)
	if err != nil {
		return fmt.Errorf("store: append audit: %w", err)
	}
	return nil
}

// ListAudit returns audit_log rows newest first (id DESC). limit defaults to 50 and is capped at 200.
// When beforeID > 0, only rows with id < beforeID are returned.
func (s *Store) ListAudit(limit int, beforeID int64) ([]AuditEntry, error) {
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	var q string
	var args []any
	if beforeID > 0 {
		q = `SELECT id, at, user, action, object, detail FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?`
		args = []any{beforeID, limit}
	} else {
		q = `SELECT id, at, user, action, object, detail FROM audit_log ORDER BY id DESC LIMIT ?`
		args = []any{limit}
	}
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, fmt.Errorf("store: list audit: %w", err)
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		if err := rows.Scan(&e.ID, &e.At, &e.User, &e.Action, &e.Object, &e.Detail); err != nil {
			return nil, fmt.Errorf("store: scan audit: %w", err)
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list audit: %w", err)
	}
	return out, nil
}
