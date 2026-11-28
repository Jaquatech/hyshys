package store

import (
	"path/filepath"
	"testing"
)

func TestAllowlist(t *testing.T) {
	tests := []struct {
		name string
		row  string // value of the settings row; empty = no row
		want []string
	}{
		{"no row", "", nil},
		{"entries", `["Acme Oy","Matti Meikäläinen"]`, []string{"Acme Oy", "Matti Meikäläinen"}},
		{"not json", "Acme Oy", nil},
		{"not strings", `[1,2]`, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			st, err := Open(filepath.Join(t.TempDir(), "allow.db"))
			if err != nil {
				t.Fatalf("Open: %v", err)
			}
			defer st.Close()
			if tc.row != "" {
				if _, err := st.db.Exec(`INSERT INTO settings(key, value) VALUES (?, ?)`, SettingAllowlist, tc.row); err != nil {
					t.Fatalf("insert setting: %v", err)
				}
			}
			got, err := st.Allowlist()
			if err != nil {
				t.Fatalf("Allowlist: %v", err)
			}
			if len(got) != len(tc.want) {
				t.Fatalf("Allowlist = %v, want %v", got, tc.want)
			}
			for i := range got {
				if got[i] != tc.want[i] {
					t.Fatalf("Allowlist = %v, want %v", got, tc.want)
				}
			}
		})
	}
}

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
