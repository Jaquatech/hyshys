package store

import (
	"path/filepath"
	"testing"
)

func TestRequireAPIKey(t *testing.T) {
	tests := []struct {
		name string
		row  string // value written to the settings row; empty = no row
		want bool
	}{
		{"no row means off", "", false},
		{"0 is off", "0", false},
		{"1 is on", "1", true},
		{"anything else is off", "yes", false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			st, err := Open(filepath.Join(t.TempDir(), "settings.db"))
			if err != nil {
				t.Fatalf("Open: %v", err)
			}
			defer st.Close()
			if tc.row != "" {
				if _, err := st.db.Exec(`INSERT INTO settings(key, value) VALUES (?, ?)`, SettingRequireAPIKey, tc.row); err != nil {
					t.Fatalf("insert setting: %v", err)
				}
			}
			got, err := st.RequireAPIKey()
			if err != nil {
				t.Fatalf("RequireAPIKey: %v", err)
			}
			if got != tc.want {
				t.Errorf("RequireAPIKey = %v, want %v", got, tc.want)
			}
		})
	}
}
