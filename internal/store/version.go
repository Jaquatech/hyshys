package store

import "fmt"

// DataVersion returns SQLite's data_version counter for this store's connection. SQLite changes it when
// another connection (for example the Node UI in another process) commits to the file. Writes made through
// this store's own connection do not change it, so callers can use it to detect outside edits cheaply.
func (s *Store) DataVersion() (int64, error) {
	var v int64
	if err := s.db.QueryRow(`PRAGMA data_version`).Scan(&v); err != nil {
		return 0, fmt.Errorf("store: data_version: %w", err)
	}
	return v, nil
}
