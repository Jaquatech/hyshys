package store

import "fmt"

// ClientKeyRow is one active proxy key from client_keys. KeyHash is the lowercase hex SHA-256 of the key.
type ClientKeyRow struct {
	ID      int64
	Client  string
	KeyHash string
}

// ListActiveClientKeys returns the keys that are not revoked. Revoked keys never appear here.
func (s *Store) ListActiveClientKeys() ([]ClientKeyRow, error) {
	rows, err := s.db.Query(`SELECT id, client, key_hash FROM client_keys WHERE revoked_at IS NULL ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: list client keys: %w", err)
	}
	defer rows.Close()

	var out []ClientKeyRow
	for rows.Next() {
		var r ClientKeyRow
		if err := rows.Scan(&r.ID, &r.Client, &r.KeyHash); err != nil {
			return nil, fmt.Errorf("store: scan client key: %w", err)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list client keys: %w", err)
	}
	return out, nil
}

// TouchClientKey sets last_used_at of one key to now (UTC, SQLite datetime format).
func (s *Store) TouchClientKey(id int64) error {
	if _, err := s.db.Exec(`UPDATE client_keys SET last_used_at = datetime('now') WHERE id = ?`, id); err != nil {
		return fmt.Errorf("store: touch client key: %w", err)
	}
	return nil
}
