package packs

import (
	"database/sql"
	"path/filepath"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
	"hyshys/internal/store"
)

func telecomRules(t *testing.T) []rules.Rule {
	t.Helper()
	pack, ok := loadPacks(t)["eu-telecom"]
	if !ok {
		t.Fatal("no eu-telecom pack")
	}
	rs, errs := spec.CompilePack(pack, spec.CompileOptions{Sensitivity: "balanced"})
	if len(errs) != 0 {
		t.Fatalf("compile: %v", errs)
	}
	return rs
}

func TestTelecomPackFind(t *testing.T) {
	rs := telecomRules(t)
	tests := []struct {
		name, text string
		labels     []string
	}{
		{"imei with keyword", "IMEI: 490154203237518", []string{"IMEI"}},
		{"bad check digit", "Order 490154203237519 shipped", nil},
		{"imsi with keyword", "IMSI 244911234567890", []string{"IMSI"}},
		{"imsi bare", "the number 244911234567890", nil},
		{"msisdn with keyword", "MSISDN +358401234567", []string{"MSISDN"}},
		// The MSISDN keyword is far from the IMEI only by design here: both keywords present, each value
		// belongs to its own rule, and the IMEI is not taken as an MSISDN.
		{"imei and msisdn", "IMEI 490154203237518 and MSISDN +358401234567", []string{"IMEI", "MSISDN"}},
		{"msisdn keyword near imei", "MSISDN list: IMEI 490154203237518", []string{"IMEI"}},
		{"msisdn keyword near imsi", "mobile number, IMSI 244911234567890", []string{"IMSI"}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ms := rules.Find(tc.text, rs)
			if len(ms) != len(tc.labels) {
				t.Fatalf("got %d matches, want %d", len(ms), len(tc.labels))
			}
			for i, m := range ms {
				if m.Label != tc.labels[i] {
					t.Errorf("match %d label = %q, want %q", i, m.Label, tc.labels[i])
				}
			}
		})
	}
}

// ov01: a context-confirmed IMEI beats the Payment card rule on the same digits.
func TestIMEIContextBeatsCard(t *testing.T) {
	var imei, card rules.Rule
	for _, r := range telecomRules(t) {
		if r.Name == "eu.imei" {
			imei = r
		}
	}
	for _, r := range rules.Builtin() {
		if r.Name == "card" {
			card = r
		}
	}
	if imei.Name == "" || card.Name == "" {
		t.Fatal("rules not found")
	}
	tests := []struct {
		name string
		text string
		rs   []rules.Rule
		rule string
	}{
		{"field name", `{"imei": "490154203237518"}`, []rules.Rule{card, imei}, "eu.imei"},
		{"field name, imei first", `{"imei": "490154203237518"}`, []rules.Rule{imei, card}, "eu.imei"},
		{"no context", `{"note": "490154203237518"}`, []rules.Rule{card, imei}, "card"},
		{"card only", `{"imei": "490154203237518"}`, []rules.Rule{card}, "card"},
		{"imei only", `{"imei": "490154203237518"}`, []rules.Rule{imei}, "eu.imei"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ms := rules.Find(tc.text, tc.rs)
			if len(ms) != 1 || ms[0].Rule != tc.rule {
				t.Fatalf("got %+v, want one match from %s", ms, tc.rule)
			}
		})
	}
}

func TestTelecomPackRowsAreOff(t *testing.T) {
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "test.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	if _, err := s.InstallPacks(ps); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	var n, on int
	err = db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(enabled), 0) FROM rules WHERE pack_id = 'eu-telecom' OR spec_id IN ('eu.imei', 'eu.imsi', 'eu.msisdn')`).Scan(&n, &on)
	if err != nil {
		t.Fatal(err)
	}
	if n != 3 || on != 0 {
		t.Errorf("telecom rows = %d, enabled = %d, want 3 and 0", n, on)
	}
}
