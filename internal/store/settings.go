package store

import (
	"database/sql"
	"errors"
	"fmt"
)

// SettingRequireAPIKey is the settings key of the "Require API key" switch. Its value is "1" (on) or "0" (off).
const SettingRequireAPIKey = "require_api_key"

// RequireAPIKey reports whether the "Require API key" switch is on. A missing row means off.
func (s *Store) RequireAPIKey() (bool, error) {
	var v string
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, SettingRequireAPIKey).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("store: read require_api_key: %w", err)
	}
	return v == "1", nil
}
