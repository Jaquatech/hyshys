// Package ruleset keeps the compiled detection rules in memory and reloads them when the database changes.
// The request path only reads an atomically swapped snapshot; it never touches the database.
package ruleset

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"hyshys/internal/rules"
	"hyshys/internal/store"
)

// Source is where rule rows, rule sets, client assignments, proxy keys, settings and the change counter come
// from. *store.Store satisfies it.
type Source interface {
	ListRules() ([]store.RuleRow, error)
	ListRuleSets() ([]store.RuleSetRow, error)
	ListClientRuleSets() (map[string]int64, error)
	ListActiveClientKeys() ([]store.ClientKeyRow, error)
	RequireAPIKey() (bool, error)
	Allowlist() ([]string, error)
	DataVersion() (int64, error)
}

// KeyRef is an active database proxy key: the client it names and its row id.
type KeyRef struct {
	ID     int64
	Client string
}

// state is one published snapshot. It is never modified after it is stored.
type state struct {
	all      []rules.Rule           // every enabled rule, in priority order
	defaults []rules.Rule           // rules of the default rule set
	sets     map[int64][]rules.Rule // rules per rule set id, shared compiled rules
	clients  map[string]int64       // client name -> rule set id
	keys     map[string]KeyRef      // SHA-256 hex of an active key -> its client
	keyed    map[string]bool        // clients with at least one active database key
	require  bool                   // the "Require API key" switch
	errs     []string
	version  int64
}

// Set holds the current compiled rules.
type Set struct {
	src Source
	mu  sync.Mutex // serialises Refresh; readers never take it
	cur atomic.Pointer[state]

	spec []rules.Rule // compiled spec rules added by AddSpecRules (guarded by mu)
}

// New returns an empty Set. Call Refresh or Run to load rules.
func New(src Source) *Set {
	return &Set{src: src}
}

// Refresh reloads the rules if the database changed since the last load. It reports whether a new
// snapshot was published. On error the previous snapshot stays in use.
func (s *Set) Refresh() (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.refresh(false)
}

// specAnchors are the built-in rules that spec rules go in front of, in order. The first one present in
// the list is used: name and org are disabled by default, so phone is often the one.
var specAnchors = []string{"name", "org", "phone"}

// AddSpecRules adds compiled spec rules (see internal/rules/spec) to every rule set, before name, org and
// phone, and publishes a new snapshot at once. They stay through later refreshes. It is for tests only:
// production wiring is task eu05a. The rules are not rows in the database, so a rule set does not
// list them and they are in every set.
func (s *Set) AddSpecRules(extra ...rules.Rule) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.spec = append(s.spec, extra...)
	_, err := s.refresh(true)
	return err
}

// refresh does the work of Refresh with s.mu held; force reloads even when the data version is unchanged.
func (s *Set) refresh(force bool) (bool, error) {
	version, err := s.src.DataVersion()
	if err != nil {
		return false, fmt.Errorf("ruleset: data version: %w", err)
	}
	if cur := s.cur.Load(); !force && cur != nil && cur.version == version {
		return false, nil
	}

	rows, err := s.src.ListRules()
	if err != nil {
		return false, fmt.Errorf("ruleset: list rules: %w", err)
	}
	setRows, err := s.src.ListRuleSets()
	if err != nil {
		return false, fmt.Errorf("ruleset: list rule sets: %w", err)
	}
	clients, err := s.src.ListClientRuleSets()
	if err != nil {
		return false, fmt.Errorf("ruleset: list client rule sets: %w", err)
	}
	keyRows, err := s.src.ListActiveClientKeys()
	if err != nil {
		return false, fmt.Errorf("ruleset: list client keys: %w", err)
	}
	keys := make(map[string]KeyRef, len(keyRows))
	keyed := make(map[string]bool)
	for _, k := range keyRows {
		keys[k.KeyHash] = KeyRef{ID: k.ID, Client: k.Client}
		keyed[k.Client] = true
	}
	require, err := s.src.RequireAPIKey()
	if err != nil {
		return false, fmt.Errorf("ruleset: read require api key: %w", err)
	}

	allow, err := s.src.Allowlist()
	if err != nil {
		return false, fmt.Errorf("ruleset: read allowlist: %w", err)
	}

	// Each enabled row is compiled once. Rows that fail to build are reported and left out of every set.
	var all []rules.Rule
	var allIDs []int64
	var msgs []string
	for _, r := range enabledByPriority(rows) {
		compiled, buildErrs := rules.Build([]rules.Def{{Name: r.Name, Kind: r.Kind, Pattern: r.Pattern, Label: r.Label}})
		for _, e := range buildErrs {
			msgs = append(msgs, e.Error())
		}
		for _, c := range compiled {
			all = append(all, c)
			allIDs = append(allIDs, r.ID)
		}
	}
	if all == nil {
		all = []rules.Rule{}
	}
	if len(s.spec) > 0 {
		all, allIDs = insertSpecRules(all, allIDs, s.spec)
	}
	// The allow list is part of every compiled rule, so every set, the tester and the proxy honour it.
	all = rules.WithAllowlist(all, allow)

	sets := make(map[int64][]rules.Rule, len(setRows))
	var defaults []rules.Rule
	haveDefault := false
	for _, set := range setRows {
		members := make(map[int64]bool, len(set.RuleIDs))
		for _, id := range set.RuleIDs {
			members[id] = true
		}
		picked := make([]rules.Rule, 0, len(all))
		for i, r := range all {
			if set.AllRules || allIDs[i] == specRuleID || members[allIDs[i]] {
				picked = append(picked, r)
			}
		}
		sets[set.ID] = picked
		if set.Name == store.DefaultRuleSet {
			defaults = picked
			haveDefault = true
		}
	}
	if !haveDefault {
		// The store always seeds the default set. Without it, fall back to every rule rather than
		// sending prompts through unanonymized.
		defaults = all
	}

	s.cur.Store(&state{
		all:      all,
		defaults: defaults,
		sets:     sets,
		clients:  clients,
		keys:     keys,
		keyed:    keyed,
		require:  require,
		errs:     msgs,
		version:  version,
	})
	return true, nil
}

// specRuleID stands in for the database id of a spec rule, which has none; such a rule is in every set.
const specRuleID = -1

// insertSpecRules puts extra into all before the first anchor rule present (at the end when none is),
// keeping ids aligned with the rules.
func insertSpecRules(all []rules.Rule, ids []int64, extra []rules.Rule) ([]rules.Rule, []int64) {
	anchor := ""
	for _, name := range specAnchors {
		for _, r := range all {
			if r.Name == name {
				anchor = name
				break
			}
		}
		if anchor != "" {
			break
		}
	}
	merged := rules.InsertBefore(all, anchor, extra...)
	mergedIDs := make([]int64, 0, len(merged))
	next := 0
	for _, r := range merged {
		if r.Spec != nil {
			mergedIDs = append(mergedIDs, specRuleID)
		} else {
			mergedIDs = append(mergedIDs, ids[next])
			next++
		}
	}
	return merged, mergedIDs
}

// Rules returns the default rule set's rules in priority order. It never returns nil, and the slice must
// not be modified.
func (s *Set) Rules() []rules.Rule {
	if cur := s.cur.Load(); cur != nil {
		return cur.defaults
	}
	return []rules.Rule{}
}

// RulesFor returns the rules for one client: its assigned rule set when it has one and the set exists,
// otherwise the default rule set. The client name is matched exactly. It never returns nil, and the slice
// must not be modified.
func (s *Set) RulesFor(client string) []rules.Rule {
	cur := s.cur.Load()
	if cur == nil {
		return []rules.Rule{}
	}
	if client != "" {
		if id, ok := cur.clients[client]; ok {
			if picked, ok := cur.sets[id]; ok {
				return picked
			}
		}
	}
	return cur.defaults
}

// RulesForSet returns the rules of the rule set with this id, from the same snapshot RulesFor reads. The
// bool is false when no such set exists. The slice must not be modified.
func (s *Set) RulesForSet(id int64) ([]rules.Rule, bool) {
	cur := s.cur.Load()
	if cur == nil {
		return nil, false
	}
	picked, ok := cur.sets[id]
	return picked, ok
}

// KeyFor looks up an active database proxy key by the lowercase hex SHA-256 of its token. Revoked keys are
// not in the snapshot, so they never match. The lookup is lock-free.
func (s *Set) KeyFor(tokenHash string) (KeyRef, bool) {
	cur := s.cur.Load()
	if cur == nil {
		return KeyRef{}, false
	}
	ref, ok := cur.keys[tokenHash]
	return ref, ok
}

// HasKeys reports whether the client has at least one active database proxy key. Such a client's name is
// only usable with a key. False before the first load. The read is lock-free.
func (s *Set) HasKeys(client string) bool {
	cur := s.cur.Load()
	return cur != nil && cur.keyed[client]
}

// RequireKey reports whether requests without a valid proxy key are refused (the "Require API key" switch).
// It is false before the first load. The read is lock-free.
func (s *Set) RequireKey() bool {
	cur := s.cur.Load()
	return cur != nil && cur.require
}

// Status reports the data version of the current snapshot, how many rules loaded, and the build errors.
func (s *Set) Status() (version int64, loaded int, errs []string) {
	cur := s.cur.Load()
	if cur == nil {
		return 0, 0, nil
	}
	return cur.version, len(cur.all), append([]string(nil), cur.errs...)
}

// Run refreshes once immediately and then every `every` until ctx is done. Errors are ignored, so the
// previous rules stay in use.
func (s *Set) Run(ctx context.Context, every time.Duration) {
	if every <= 0 {
		every = time.Second
	}
	_, _ = s.Refresh()

	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			_, _ = s.Refresh()
		}
	}
}

// Group ranks: user keyword rules beat user regex rules, which beat built-in detectors.
const (
	rankKeyword = iota
	rankRegex
	rankBuiltin
	rankOther // unknown kinds; rules.Build reports them as errors
)

// enabledByPriority keeps the enabled rows and orders them by priority.
func enabledByPriority(rows []store.RuleRow) []store.RuleRow {
	builtinPos := make(map[string]int)
	for i, b := range rules.Builtin() {
		builtinPos[strings.ToLower(b.Name)] = i
	}
	// position returns the sort key inside a group. Builtins follow rules.Builtin() order; unknown
	// built-in names go after the known ones.
	position := func(r store.RuleRow) (rank, pos int64) {
		switch r.Kind {
		case "keyword":
			return rankKeyword, r.ID
		case "regex":
			return rankRegex, r.ID
		case "builtin":
			if p, ok := builtinPos[strings.ToLower(r.Pattern)]; ok {
				return rankBuiltin, int64(p)
			}
			return rankBuiltin, int64(len(builtinPos))
		default:
			return rankOther, r.ID
		}
	}

	enabled := make([]store.RuleRow, 0, len(rows))
	for _, r := range rows {
		if r.Enabled {
			enabled = append(enabled, r)
		}
	}
	sort.SliceStable(enabled, func(i, j int) bool {
		ri, pi := position(enabled[i])
		rj, pj := position(enabled[j])
		if ri != rj {
			return ri < rj
		}
		if pi != pj {
			return pi < pj
		}
		return enabled[i].ID < enabled[j].ID
	})
	return enabled
}
