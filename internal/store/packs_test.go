package store

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"hyshys/internal/rules/spec"
)

func testPack(id, version string, ids ...string) spec.Pack {
	p := spec.Pack{Pack: id, Version: version, Kind: "country", Title: map[string]string{"fi": "Suomi", "en": "Finland"}, Reviewed: id == "rev"}
	for _, s := range ids {
		p.Specs = append(p.Specs, spec.Spec{ID: s, Country: "FI", Category: "tax_id", Label: strings.ToUpper(strings.ReplaceAll(s, ".", "_")), Confidence: "high"})
	}
	return p
}

// dump is every pack-related column of every rule, as text, for before/after comparison.
func dump(t *testing.T, db *sql.DB) string {
	t.Helper()
	rows, err := db.Query(`SELECT id, name, kind, pattern, label, enabled, COALESCE(pack_id,0), COALESCE(spec_id,''), COALESCE(country,''), COALESCE(category,''), COALESCE(confidence,''), retired FROM rules ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var b strings.Builder
	for rows.Next() {
		var id, enabled, pack, retired int
		var name, kind, pattern, label, specID, country, category, conf string
		if err := rows.Scan(&id, &name, &kind, &pattern, &label, &enabled, &pack, &specID, &country, &category, &conf, &retired); err != nil {
			t.Fatal(err)
		}
		fmt.Fprintln(&b, id, name, kind, pattern, label, enabled, pack, specID, country, category, conf, retired)
	}
	return b.String()
}

func TestInstallPacksAllOffAndIdempotent(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)
	packs := []spec.Pack{testPack("rev", "1", "fi.a", "fi.b"), testPack("other", "1", "eu.c")}

	rep, err := s.InstallPacks(packs)
	if err != nil {
		t.Fatal(err)
	}
	if rep.Packs != 2 || rep.Added != 3 || len(rep.Retired) != 0 {
		t.Errorf("report = %+v", rep)
	}
	var on int
	raw.QueryRow(`SELECT COUNT(*) FROM rules WHERE spec_id IS NOT NULL AND enabled <> 0`).Scan(&on)
	if on != 0 {
		t.Errorf("%d pack rules are on, want 0", on)
	}
	var kind, pattern, name string
	var reviewed int
	if err := raw.QueryRow(`SELECT kind, pattern, name FROM rules WHERE spec_id = 'fi.a'`).Scan(&kind, &pattern, &name); err != nil || kind != "builtin" || pattern != "fi.a" || name != "fi.a" {
		t.Errorf("row = %s %s %s (%v)", kind, pattern, name, err)
	}
	var title string
	raw.QueryRow(`SELECT reviewed, title FROM rule_packs WHERE pack = 'rev'`).Scan(&reviewed, &title)
	if reviewed != 1 || title != "Finland" {
		t.Errorf("pack row reviewed=%d title=%q", reviewed, title)
	}

	before := dump(t, raw)
	rep, err = s.InstallPacks(packs)
	if err != nil {
		t.Fatal(err)
	}
	if rep.Added != 0 || len(rep.Retired) != 0 || len(rep.Returned) != 0 {
		t.Errorf("second report = %+v", rep)
	}
	if after := dump(t, raw); after != before {
		t.Errorf("second install changed rows:\n%s\n--\n%s", before, after)
	}
	// Re-opening the file also changes nothing.
	s.Close()
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	if _, err := s2.InstallPacks(packs); err != nil {
		t.Fatal(err)
	}
	if after := dump(t, raw); after != before {
		t.Errorf("reopen changed rows")
	}
}

func TestInstallPacksUpgrade(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)
	if _, err := s.InstallPacks([]spec.Pack{testPack("p", "1", "fi.a", "fi.b", "fi.c")}); err != nil {
		t.Fatal(err)
	}
	// The user switches fi.a on, puts fi.b in a set and switches fi.c on.
	raw.Exec(`UPDATE rules SET enabled = 1 WHERE spec_id IN ('fi.a', 'fi.c')`)
	raw.Exec(`INSERT INTO rule_sets(name, all_rules) VALUES ('small', 0)`)
	raw.Exec(`INSERT INTO rule_set_rules(rule_set_id, rule_id) SELECT (SELECT id FROM rule_sets WHERE name='small'), id FROM rules WHERE spec_id IN ('fi.b', 'fi.c')`)
	// A user rule and a built-in flag stay as they are.
	raw.Exec(`UPDATE rules SET enabled = 0 WHERE pattern = 'phone'`)

	// Version 2: fi.a changes its label, fi.b and fi.c are gone, fi.d is new.
	v2 := testPack("p", "2", "fi.a", "fi.d")
	v2.Specs[0].Label = "NEWLABEL"
	rep, err := s.InstallPacks([]spec.Pack{v2})
	if err != nil {
		t.Fatal(err)
	}
	if rep.Added != 1 || !reflect.DeepEqual(rep.Retired, []string{"fi.b", "fi.c"}) || !reflect.DeepEqual(rep.InUse, []string{"fi.b", "fi.c"}) {
		t.Errorf("report = %+v", rep)
	}
	get := func(id string) (enabled, retired int, label string) {
		if err := raw.QueryRow(`SELECT enabled, retired, label FROM rules WHERE spec_id = ?`, id).Scan(&enabled, &retired, &label); err != nil {
			t.Fatalf("%s: %v", id, err)
		}
		return
	}
	if e, r, l := get("fi.a"); e != 1 || r != 0 || l != "NEWLABEL" {
		t.Errorf("fi.a = %d %d %s, want kept on with the new label", e, r, l)
	}
	if e, r, _ := get("fi.b"); e != 0 || r != 1 {
		t.Errorf("fi.b = %d %d, want retired", e, r)
	}
	if e, r, _ := get("fi.c"); e != 0 || r != 1 {
		t.Errorf("fi.c = %d %d, want retired and off", e, r)
	}
	if e, r, _ := get("fi.d"); e != 0 || r != 0 {
		t.Errorf("fi.d = %d %d, want new and off", e, r)
	}
	var members int
	raw.QueryRow(`SELECT COUNT(*) FROM rule_set_rules`).Scan(&members)
	if members != 2 {
		t.Errorf("memberships = %d, want 2 kept", members)
	}
	var v string
	raw.QueryRow(`SELECT version FROM rule_packs WHERE pack = 'p'`).Scan(&v)
	if v != "2" {
		t.Errorf("pack version = %s", v)
	}
	var phone int
	raw.QueryRow(`SELECT enabled FROM rules WHERE pattern = 'phone'`).Scan(&phone)
	if phone != 0 {
		t.Errorf("built-in flag changed")
	}

	// Version 3: fi.b returns. It is un-retired and stays off, still a member.
	rep, err = s.InstallPacks([]spec.Pack{testPack("p", "3", "fi.a", "fi.b", "fi.d")})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(rep.Returned, []string{"fi.b"}) || !reflect.DeepEqual(rep.Retired, []string{"fi.c"}) && len(rep.Retired) != 0 {
		t.Errorf("report = %+v", rep)
	}
	if e, r, _ := get("fi.b"); e != 0 || r != 0 {
		t.Errorf("fi.b = %d %d, want back and off", e, r)
	}
	// Retired rows that stay gone are not reported again.
	if len(rep.InUse) != 0 {
		t.Errorf("in use = %v", rep.InUse)
	}
}

// preRulePacksSchema is the schema before the pack columns, with data in every table the upgrade must keep.
const preRulePacksSchema = `
CREATE TABLE rules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('builtin','regex','keyword')),
  pattern TEXT NOT NULL, label TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE rule_sets (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, all_rules INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE rule_set_rules (rule_set_id INTEGER NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE, rule_id INTEGER NOT NULL REFERENCES rules(id) ON DELETE CASCADE, PRIMARY KEY (rule_set_id, rule_id));
CREATE TABLE client_rule_sets (client TEXT PRIMARY KEY, rule_set_id INTEGER NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE);
INSERT INTO rules(name, kind, pattern, label, enabled) VALUES ('Email address','builtin','email','EMAIL',1), ('Phone number','builtin','phone','PHONE',0), ('Mine','regex','ACME-\d+','CODE',1);
INSERT INTO rule_sets(name, all_rules) VALUES ('default', 1), ('small', 0);
INSERT INTO rule_set_rules(rule_set_id, rule_id) VALUES (2, 1), (2, 3);
INSERT INTO client_rule_sets(client, rule_set_id) VALUES ('agent', 2);
`

// The display name and the English title are written at install and updated at every start; the name stays
// the spec id, and a second install with the same packs changes nothing.
func TestInstallPacksDisplayNameAndTitle(t *testing.T) {
	s, path := openTemp(t)
	raw := rawDB(t, path)
	p := testPack("p", "1", "fi.a", "fi.b")
	p.Specs[0].Display = "Tax ID (FI)"
	p.Specs[0].Title = map[string]string{"fi": "Vero", "en": "Finnish tax ID"}
	p.Specs[1].Title = map[string]string{"fi": "Vain suomeksi"}
	if _, err := s.InstallPacks([]spec.Pack{p}); err != nil {
		t.Fatal(err)
	}
	get := func(id string) (name, display, title string) {
		if err := raw.QueryRow(`SELECT name, display_name, title FROM rules WHERE spec_id = ?`, id).Scan(&name, &display, &title); err != nil {
			t.Fatal(err)
		}
		return
	}
	if n, d, ti := get("fi.a"); n != "fi.a" || d != "Tax ID (FI)" || ti != "Finnish tax ID" {
		t.Errorf("fi.a = %q %q %q", n, d, ti)
	}
	if _, d, ti := get("fi.b"); d != "" || ti != "Vain suomeksi" {
		t.Errorf("fi.b display %q title %q", d, ti)
	}
	first := dump(t, raw)
	p.Specs[0].Display = "Tax ID (Finland)"
	if _, err := s.InstallPacks([]spec.Pack{p}); err != nil {
		t.Fatal(err)
	}
	if _, d, _ := get("fi.a"); d != "Tax ID (Finland)" {
		t.Errorf("display after update = %q", d)
	}
	p.Specs[0].Display = "Tax ID (FI)"
	if _, err := s.InstallPacks([]spec.Pack{p}); err != nil {
		t.Fatal(err)
	}
	if again := dump(t, raw); again != first {
		t.Errorf("same packs changed the rows:\n%s\n--\n%s", first, again)
	}
}

// A database from before the columns gets them (empty), and the pack metadata fills them on the next install.
func TestMigrationAddsDisplayColumns(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(preRulePacksSchema); err != nil {
		t.Fatal(err)
	}
	old.Close()
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	raw := rawDB(t, path)
	var n int
	if err := raw.QueryRow(`SELECT COUNT(*) FROM rules WHERE display_name <> '' OR title <> ''`).Scan(&n); err != nil || n != 0 {
		t.Errorf("rows with display or title after migration: %d, %v", n, err)
	}
	p := testPack("p", "1", "fi.a")
	p.Specs[0].Display = "Tax ID (FI)"
	if _, err := s.InstallPacks([]spec.Pack{p}); err != nil {
		t.Fatal(err)
	}
	var d string
	if err := raw.QueryRow(`SELECT display_name FROM rules WHERE spec_id = 'fi.a'`).Scan(&d); err != nil || d != "Tax ID (FI)" {
		t.Errorf("display = %q, %v", d, err)
	}
}

func TestMigrationFromOldSchemaKeepsData(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(preRulePacksSchema); err != nil {
		t.Fatal(err)
	}
	old.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open on the old schema: %v", err)
	}
	raw := rawDB(t, path)
	first := dump(t, raw)
	rows, err := s.ListRules()
	if err != nil {
		t.Fatal(err)
	}
	byPattern := map[string]RuleRow{}
	for _, r := range rows {
		byPattern[r.Pattern] = r
	}
	if r := byPattern["email"]; !r.Enabled || r.IsPack() || r.Retired {
		t.Errorf("email row = %+v", r)
	}
	if r := byPattern["phone"]; r.Enabled {
		t.Errorf("the user's disabled phone rule came back on")
	}
	// Built-in rows get the list names; the custom rule keeps its name.
	if r := byPattern["email"]; r.Name != "Email" {
		t.Errorf("email row name = %q, want Email", r.Name)
	}
	if r := byPattern["phone"]; r.Name != "Phone" {
		t.Errorf("phone row name = %q, want Phone", r.Name)
	}
	if r := byPattern[`ACME-\d+`]; r.Name != "Mine" {
		t.Errorf("custom rule name = %q, want Mine", r.Name)
	}
	if r := byPattern[`ACME-\d+`]; r.Kind != "regex" || r.Label != "CODE" || !r.Enabled {
		t.Errorf("user rule = %+v", r)
	}
	var members, clients int
	raw.QueryRow(`SELECT COUNT(*) FROM rule_set_rules`).Scan(&members)
	raw.QueryRow(`SELECT COUNT(*) FROM client_rule_sets WHERE client = 'agent' AND rule_set_id = 2`).Scan(&clients)
	if members != 2 || clients != 1 {
		t.Errorf("members = %d, client rows = %d", members, clients)
	}
	s.Close()

	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	if second := dump(t, raw); second != first {
		t.Errorf("second open changed the rows:\n%s\n--\n%s", first, second)
	}
}
