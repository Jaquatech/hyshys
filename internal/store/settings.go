package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
)

// SettingRequireAPIKey is the settings key of the "Require API key" switch. Its value is "1" (on) or "0" (off).
const SettingRequireAPIKey = "require_api_key"

// SettingAllowlist is the settings key of the allow list: a JSON array of strings. A match whose text equals an
// entry (case-insensitive, whole match) is not replaced, for every rule.
const SettingAllowlist = "allowlist"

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

// Allowlist returns the allow-list entries. A missing row, or a value that is not a JSON array of strings, gives
// an empty list: with no entries more is replaced, never less.
func (s *Store) Allowlist() ([]string, error) {
	var v string
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, SettingAllowlist).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("store: read allowlist: %w", err)
	}
	var entries []string
	if json.Unmarshal([]byte(v), &entries) != nil {
		return nil, nil
	}
	return entries, nil
}
