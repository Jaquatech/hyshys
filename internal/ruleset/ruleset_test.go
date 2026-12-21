package ruleset

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"hyshys/internal/rules"
	"hyshys/internal/store"

	_ "modernc.org/sqlite"
)

// openStore opens a real store on a temp file and a second raw connection for edits, as the Node UI would.
func openStore(t *testing.T) (*store.Store, *sql.DB) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { s.Close() })

	raw, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	raw.SetMaxOpenConns(1)
	t.Cleanup(func() { raw.Close() })
	mustExec(t, raw, `PRAGMA busy_timeout = 5000`)
	return s, raw
}

func mustExec(t *testing.T, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.Exec(query, args...); err != nil {
		t.Fatalf("exec %q: %v", query, err)
	}
}

func names(rs []rules.Rule) []string {
	out := make([]string, 0, len(rs))
	for _, r := range rs {
		out = append(out, r.Name)
	}
	return out
}

func contains(rs []rules.Rule, name string) bool {
	for _, r := range rs {
		if r.Name == name {
			return true
		}
	}
	return false
}

func mustRefresh(t *testing.T, set *Set) bool {
	t.Helper()
	changed, err := set.Refresh()
	if err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	return changed
}

func TestRulesForSetByID(t *testing.T) {
	st, raw := openStore(t)
	set := New(st)
	if _, ok := set.RulesForSet(1); ok {
		t.Error("RulesForSet before Refresh = true, want false")
	}
	mustRefresh(t, set)
	var id int64
	if err := raw.QueryRow(`SELECT id FROM rule_sets WHERE name = 'default'`).Scan(&id); err != nil {
		t.Fatalf("default id: %v", err)
	}
	got, ok := set.RulesForSet(id)
	if !ok || len(got) != len(set.Rules()) {
		t.Errorf("RulesForSet(default) = %d rules, ok %v; want %d, true", len(got), ok, len(set.Rules()))
	}
	if _, ok := set.RulesForSet(id + 1000); ok {
		t.Error("RulesForSet(unknown) = true, want false")
	}
}

func TestAllowlistDropsMatchesAndFollowsTheDatabase(t *testing.T) {
	s, raw := openStore(t)
	set := New(s)
	// The word-list rules are seeded disabled; the owner turns the name rule on.
	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE pattern = 'name'`)
	mustRefresh(t, set)

	text := "Matti Meikäläinen mailed jan@example.com"
	if got := rules.Find(text, set.Rules()); len(got) != 2 {
		t.Fatalf("before the allow list: %d matches, want 2", len(got))
	}

	mustExec(t, raw, `INSERT INTO settings(key, value) VALUES ('allowlist', '["matti meikäläinen"]')`)
	mustRefresh(t, set)
	got := rules.Find(text, set.Rules())
	if len(got) != 1 || got[0].Rule != "email" {
		t.Fatalf("with the allow list: %+v, want only the email", got)
	}
}

func TestRulesBeforeRefreshIsEmptyNotNil(t *testing.T) {
	s, _ := openStore(t)
	set := New(s)
	got := set.Rules()
	if got == nil || len(got) != 0 {
		t.Fatalf("Rules before Refresh = %v, want empty non-nil slice", got)
	}
	if v, n, errs := set.Status(); v != 0 || n != 0 || len(errs) != 0 {
		t.Fatalf("Status before Refresh = %d, %d, %v", v, n, errs)
	}
}

func TestRefreshLoadsBuiltinsAndSkipsWhenUnchanged(t *testing.T) {
	s, _ := openStore(t)
	set := New(s)

	if !mustRefresh(t, set) {
		t.Fatal("first Refresh: changed = false, want true")
	}
	for _, want := range []string{"email", "ipv4", "phone"} {
		if !contains(set.Rules(), want) {
			t.Errorf("Rules() missing %q; got %v", want, names(set.Rules()))
		}
	}
	if mustRefresh(t, set) {
		t.Fatal("second Refresh without changes: changed = true, want false")
	}
}

func TestRefreshPriorityOrder(t *testing.T) {
	s, raw := openStore(t)
	set := New(s)
	// name, org and the secret_unknown rules are seeded disabled; enable them so the whole builtin tail is checked.
	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE pattern IN ('name', 'org', 'secret_unknown', 'secret_unknown_any')`)
	mustRefresh(t, set)

	// Insert regex first, keyword second: keywords must still come first.
	mustExec(t, raw, `INSERT INTO rules(name, kind, pattern, label) VALUES('project id', 'regex', 'PROJ-\d{4}', 'PROJECT')`)
	mustExec(t, raw, `INSERT INTO rules(name, kind, pattern, label) VALUES('codename', 'keyword', 'Aurora', 'CODENAME')`)

	if !mustRefresh(t, set) {
		t.Fatal("Refresh after inserts: changed = false, want true")
	}
	got := set.Rules()

	if len(got) < 2 || got[0].Label != "CODENAME" || got[1].Label != "PROJECT" {
		t.Fatalf("first two rules = %v, want keyword CODENAME then regex PROJECT", names(got))
	}

	// The builtin tail must follow rules.Builtin() order.
	var wantBuiltin []string
	for _, b := range rules.Builtin() {
		wantBuiltin = append(wantBuiltin, b.Name)
	}
	gotBuiltin := names(got[2:])
	if strings.Join(gotBuiltin, ",") != strings.Join(wantBuiltin, ",") {
		t.Fatalf("builtin tail = %v, want %v", gotBuiltin, wantBuiltin)
	}
}

func TestDisableAndReenableBuiltin(t *testing.T) {
	s, raw := openStore(t)
	set := New(s)
	mustRefresh(t, set)

	mustExec(t, raw, `UPDATE rules SET enabled = 0 WHERE kind = 'builtin' AND pattern = 'email'`)
	if !mustRefresh(t, set) {
		t.Fatal("Refresh after disable: changed = false, want true")
	}
	if contains(set.Rules(), "email") {
		t.Fatal("email still loaded after disable")
	}

	mustExec(t, raw, `UPDATE rules SET enabled = 1 WHERE kind = 'builtin' AND pattern = 'email'`)
	if !mustRefresh(t, set) {
		t.Fatal("Refresh after re-enable: changed = false, want true")
	}
	if !contains(set.Rules(), "email") {
		t.Fatal("email not back after re-enable")
	}
}

func TestBadRuleIsReportedAndOthersLoad(t *testing.T) {
	s, raw := openStore(t)
	set := New(s)
	mustExec(t, raw, `INSERT INTO rules(name, kind, pattern, label) VALUES('broken', 'regex', '(', 'BROKEN')`)
	mustRefresh(t, set)

	_, loaded, errs := set.Status()
	if len(errs) != 1 {
		t.Fatalf("Status errs = %v, want exactly one", errs)
	}
	if strings.Contains(errs[0], "(") {
		t.Fatalf("error text leaks the pattern: %q", errs[0])
	}
	if !contains(set.Rules(), "email") || loaded != len(set.Rules()) {
		t.Fatalf("other rules did not load: loaded=%d rules=%v", loaded, names(set.Rules()))
	}
}

// fakeSource lets a test make ListRules or DataVersion fail on demand.
type fakeSource struct {
	rows    []store.RuleRow
	sets    []store.RuleSetRow
	clients map[string]int64
	keys    []store.ClientKeyRow
	require bool
	allow   []string
	version int64
	listErr error
	versErr error
}

func (f *fakeSource) ListRules() ([]store.RuleRow, error) {
	if f.listErr != nil {
		return nil, f.listErr
	}
	return f.rows, nil
}

func (f *fakeSource) ListRuleSets() ([]store.RuleSetRow, error) {
	return f.sets, nil
}

func (f *fakeSource) ListClientRuleSets() (map[string]int64, error) {
	return f.clients, nil
}

func (f *fakeSource) ListActiveClientKeys() ([]store.ClientKeyRow, error) {
	return f.keys, nil
}

func (f *fakeSource) RequireAPIKey() (bool, error) {
	return f.require, nil
}

func (f *fakeSource) Allowlist() ([]string, error) {
	return f.allow, nil
}

func (f *fakeSource) RelayRoutes() ([]store.RelayRoute, error) {
	return nil, nil
}

func (f *fakeSource) Upstreams() ([]store.UpstreamRow, error) {
	return nil, nil
}

func (f *fakeSource) ModelRoutes() ([]store.ModelRouteRow, error) {
	return nil, nil
}

func (f *fakeSource) DataVersion() (int64, error) {
	if f.versErr != nil {
		return 0, f.versErr
	}
	return f.version, nil
}

func TestRefreshErrorKeepsPreviousRules(t *testing.T) {
	src := &fakeSource{
		rows:    []store.RuleRow{{ID: 1, Name: "Aurora", Kind: "keyword", Pattern: "Aurora", Label: "CODENAME", Enabled: true}},
		version: 1,
	}
	set := New(src)
	if !mustRefresh(t, set) {
		t.Fatal("first Refresh: changed = false, want true")
	}
	before := names(set.Rules())

	src.version = 2
	src.listErr = errors.New("database is locked")
	if _, err := set.Refresh(); err == nil {
		t.Fatal("Refresh with failing ListRules: err = nil, want error")
	}
	if got := names(set.Rules()); strings.Join(got, ",") != strings.Join(before, ",") {
		t.Fatalf("rules after failed refresh = %v, want %v", got, before)
	}

	src.listErr = nil
	src.versErr = errors.New("database is locked")
	if _, err := set.Refresh(); err == nil {
		t.Fatal("Refresh with failing DataVersion: err = nil, want error")
	}
	if got := names(set.Rules()); strings.Join(got, ",") != strings.Join(before, ",") {
		t.Fatalf("rules after failed version read = %v, want %v", got, before)
	}
}

func TestRunPicksUpChangesAndStops(t *testing.T) {
	s, raw := openStore(t)
	set := New(s)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		set.Run(ctx, 20*time.Millisecond)
		close(done)
	}()
	t.Cleanup(cancel)

	mustExec(t, raw, `INSERT INTO rules(name, kind, pattern, label) VALUES('night', 'keyword', 'Nightfall', 'NIGHT')`)

	deadline := time.Now().Add(2 * time.Second)
	found := false
	for time.Now().Before(deadline) {
		for _, r := range set.Rules() {
			if r.Label == "NIGHT" {
				found = true
			}
		}
		if found {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !found {
		t.Fatal("Run did not load the new rule within 2 seconds")
	}

	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Run did not return within 1 second of cancel")
	}
}

func TestConcurrentRulesAndRefresh(t *testing.T) {
	s, raw := openStore(t)
	set := New(s)
	mustRefresh(t, set)

	stop := make(chan struct{})
	var wg sync.WaitGroup
	for g := 0; g < 20; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				for _, r := range set.Rules() {
					if r.Re == nil {
						t.Errorf("rule %q has nil Re", r.Name)
						return
					}
				}
				runtime.Gosched() // let Refresh and the database work run on busy machines
			}
		}()
	}

	for i := 0; i < 50; i++ {
		mustExec(t, raw, fmt.Sprintf(`INSERT INTO rules(name, kind, pattern, label) VALUES('term%d', 'keyword', 'term%d', 'TERM')`, i, i))
		mustRefresh(t, set)
	}
	close(stop)
	wg.Wait()
}
