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
	RelayRoutes() ([]store.RelayRoute, error)
	Upstreams() ([]store.UpstreamRow, error)
	ModelRoutes() ([]store.ModelRouteRow, error)
	DataVersion() (int64, error)
}

// KeyRef is an active database proxy key: the client it names and its row id.
type KeyRef struct {
	ID     int64
	Client string
}

// state is one published snapshot. It is never modified after it is stored.
type state struct {
	all           []rules.Rule                // every enabled rule, in priority order
	defaults      []rules.Rule                // rules of the default rule set
	defaultShadow bool                        // whether the default rule set is in shadow mode
	sets          map[int64][]rules.Rule      // rules per rule set id, shared compiled rules
	shadow        map[int64]bool              // rule set id -> mode == "shadow"
	clients       map[string]int64            // client name -> rule set id
	names         map[int64]string            // rule set id -> name
	keys          map[string]KeyRef           // SHA-256 hex of an active key -> its client
	keyed         map[string]bool             // clients with at least one active database key
	require       bool                        // the "Require API key" switch
	routes        map[string]store.RelayRoute // enabled relay routes by id
	upstreams     map[string]upstreamEntry    // all upstreams (enabled or disabled) by id
	modelRoutes   []store.ModelRouteRow       // enabled model routes in precedence order
	errs          []string
	version       int64
}

// Set holds the current compiled rules.
type Set struct {
	src Source
	mu  sync.Mutex // serialises Refresh; readers never take it
	cur atomic.Pointer[state]

	spec      []rules.Rule // compiled spec rules added by AddSpecRules (guarded by mu)
	masterKey []byte       // 32-byte key for decrypting upstreams.api_key_enc (guarded by mu)

	reg atomic.Pointer[registry] // pack registry from SetPacks; nil until set
}

// meta is what the set builder needs to know about one compiled rule, aligned with the rule list.
type meta struct {
	id      int64  // database row id; specRuleID for a rule from AddSpecRules
	pack    bool   // a pack rule
	enabled bool   // row switched on
	builtin bool   // a built-in (not pack, not user) row
	alias   string // pack rule: the built-in it stands in for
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

	routeRows, err := s.src.RelayRoutes()
	if err != nil {
		return false, fmt.Errorf("ruleset: list relay routes: %w", err)
	}
	routes := make(map[string]store.RelayRoute, len(routeRows))
	for _, rt := range routeRows {
		if rt.Enabled {
			routes[rt.ID] = rt
		}
	}

	upstreamRows, err := s.src.Upstreams()
	if err != nil {
		return false, fmt.Errorf("ruleset: list upstreams: %w", err)
	}
	modelRouteRows, err := s.src.ModelRoutes()
	if err != nil {
		return false, fmt.Errorf("ruleset: list model routes: %w", err)
	}
	upstreams, upstreamMsgs := loadUpstreams(upstreamRows, s.masterKey)
	modelRoutes := enabledModelRoutes(modelRouteRows)

	// Each enabled row is compiled once. Rows that fail to build are reported and left out of every set.
	var all []rules.Rule
	var metas []meta
	var msgs []string
	msgs = append(msgs, upstreamMsgs...)
	var userRows []store.RuleRow // built-in and user rows; pack rows are handled below
	anyMember := make(map[int64]bool)
	for _, set := range setRows {
		for _, id := range set.RuleIDs {
			anyMember[id] = true
		}
	}
	for _, r := range rows {
		if !r.IsPack() {
			userRows = append(userRows, r)
		}
	}
	for _, r := range enabledByPriority(userRows) {
		compiled, buildErrs := rules.Build([]rules.Def{{Name: r.Name, Kind: r.Kind, Pattern: r.Pattern, Label: r.Label, Stage: r.Stage}})
		for _, e := range buildErrs {
			msgs = append(msgs, e.Error())
		}
		for _, c := range compiled {
			all = append(all, c)
			metas = append(metas, meta{id: r.ID, enabled: true, builtin: r.Kind == "builtin"})
		}
	}
	if all == nil {
		all = []rules.Rule{}
	}

	// Pack rules (switched on, or in some rule set) and the test-only spec rules go before the first of
	// name, org, phone that is present.
	var extra []rules.Rule
	var extraMeta []meta
	reg := s.reg.Load()
	packRows, packMsgs := packRowsInUse(reg, rows, anyMember)
	msgs = append(msgs, packMsgs...)
	for _, r := range packRows {
		c, sp, err := reg.rule(r.SpecID)
		if err != nil {
			msgs = append(msgs, fmt.Sprintf("rule %q: %v", r.Name, err))
			continue
		}
		extra = append(extra, c)
		extraMeta = append(extraMeta, meta{id: r.ID, pack: true, enabled: r.Enabled, alias: sp.BuiltinAlias})
	}
	for _, c := range s.spec {
		extra = append(extra, c)
		extraMeta = append(extraMeta, meta{id: specRuleID})
	}
	if len(extra) > 0 {
		all, metas = insertSpecRules(all, metas, extra, extraMeta)
	}
	// Wrap the global all-rules snapshot with the global allowlist; each rule set merges its own allowlist below.
	allWrapped := rules.WithAllowlist(all, allow)

	sets := make(map[int64][]rules.Rule, len(setRows))
	shadow := make(map[int64]bool, len(setRows))
	names := make(map[int64]string, len(setRows))
	var defaults []rules.Rule
	defaultShadow := false
	haveDefault := false
	for _, set := range setRows {
		sens, ok := normalizeSensitivity(set.Sensitivity)
		if !ok {
			msgs = append(msgs, fmt.Sprintf("rule set %q: unknown sensitivity %q, using balanced", set.Name, set.Sensitivity))
		}
		members := make(map[int64]bool, len(set.RuleIDs))
		for _, id := range set.RuleIDs {
			members[id] = true
		}
		in := make([]bool, len(all))
		builtins := make(map[string]bool)
		for i, r := range all {
			m := metas[i]
			switch {
			case m.id == specRuleID:
				in[i] = true
			case m.pack:
				// Switched on = in every all-rules set; a member of another set works there on or off.
				in[i] = (set.AllRules && m.enabled) || (!set.AllRules && members[m.id])
			default:
				in[i] = set.AllRules || members[m.id]
				if in[i] && m.builtin {
					builtins[r.Name] = true
				}
			}
		}
		picked := make([]rules.Rule, 0, len(all))
		for i, r := range all {
			// builtin_alias: the set already has the built-in rule this spec stands in for.
			if in[i] && metas[i].pack && builtins[metas[i].alias] {
				continue
			}
			if !in[i] {
				continue
			}
			if metas[i].pack && (sens != packSensitivity || set.LabelMode != "") {
				if c, sp, err := reg.ruleAt(r.Name, sens); err == nil {
					c.Label = labelForSpec(sp, c.Label, set.LabelMode)
					picked = append(picked, c)
					continue
				}
			}
			picked = append(picked, r)
		}
		mergedAllow := allow
		if len(set.Allowlist) > 0 {
			mergedAllow = make([]string, 0, len(allow)+len(set.Allowlist))
			mergedAllow = append(mergedAllow, allow...)
			mergedAllow = append(mergedAllow, set.Allowlist...)
		}
		picked = rules.WithAllowlist(picked, mergedAllow)
		sets[set.ID] = picked
		shadow[set.ID] = strings.EqualFold(set.Mode, "shadow")
		names[set.ID] = set.Name
		if set.Name == store.DefaultRuleSet {
			defaults = picked
			defaultShadow = shadow[set.ID]
			haveDefault = true
		}
	}
	if !haveDefault {
		// The store always seeds the default set. Without it, fall back to every rule rather than
		// sending prompts through unanonymized.
		defaults = allWrapped
	}

	s.cur.Store(&state{
		all:           allWrapped,
		defaults:      defaults,
		defaultShadow: defaultShadow,
		sets:          sets,
		shadow:        shadow,
		clients:       clients,
		names:         names,
		keys:          keys,
		keyed:         keyed,
		require:       require,
		routes:        routes,
		upstreams:     upstreams,
		modelRoutes:   modelRoutes,
		errs:          msgs,
		version:       version,
	})
	return true, nil
}

// specRuleID stands in for the database id of a spec rule, which has none; such a rule is in every set.
const specRuleID = -1

// insertSpecRules puts extra into all before the first anchor rule present (at the end when none is),
// keeping ids aligned with the rules.
func insertSpecRules(all []rules.Rule, metas []meta, extra []rules.Rule, extraMeta []meta) ([]rules.Rule, []meta) {
	at := len(all)
find:
	for _, name := range specAnchors {
		for i, r := range all {
			if r.Name == name {
				at = i
				break find
			}
		}
	}
	merged := make([]rules.Rule, 0, len(all)+len(extra))
	merged = append(append(append(merged, all[:at]...), extra...), all[at:]...)
	mergedMeta := make([]meta, 0, len(merged))
	mergedMeta = append(append(append(mergedMeta, metas[:at]...), extraMeta...), metas[at:]...)
	return merged, mergedMeta
}

// Rules returns the default rule set's rules in priority order. It never returns nil, and the slice must
// not be modified.
func (s *Set) Rules() []rules.Rule {
	if cur := s.cur.Load(); cur != nil {
		return cur.defaults
	}
	return []rules.Rule{}
}

// Shadow reports whether the default rule set is in shadow mode.
func (s *Set) Shadow() bool {
	cur := s.cur.Load()
	return cur != nil && cur.defaultShadow
}

// ShadowFor reports whether the rule set assigned to client (or default) is in shadow mode.
func (s *Set) ShadowFor(client string) bool {
	cur := s.cur.Load()
	if cur == nil {
		return false
	}
	if client != "" {
		if id, ok := cur.clients[client]; ok {
			if _, ok := cur.sets[id]; ok {
				return cur.shadow[id]
			}
		}
	}
	return cur.defaultShadow
}

// ShadowForRoute reports whether the route's rule set (or default) is in shadow mode.
func (s *Set) ShadowForRoute(rt store.RelayRoute) bool {
	cur := s.cur.Load()
	if cur == nil {
		return false
	}
	if rt.RuleSetID != nil {
		if _, ok := cur.sets[*rt.RuleSetID]; ok {
			return cur.shadow[*rt.RuleSetID]
		}
	}
	return cur.defaultShadow
}

// ShadowForRouteClient reports whether the rule set chosen for a route with use_client_set and a keyed client
// (same precedence as RulesForRouteClient) is in shadow mode.
func (s *Set) ShadowForRouteClient(rt store.RelayRoute, client string) bool {
	cur := s.cur.Load()
	if cur == nil {
		return false
	}
	if client != "" {
		if id, ok := cur.clients[client]; ok {
			if _, ok := cur.sets[id]; ok {
				return cur.shadow[id]
			}
		}
	}
	if rt.RuleSetID != nil {
		if _, ok := cur.sets[*rt.RuleSetID]; ok {
			return cur.shadow[*rt.RuleSetID]
		}
	}
	return cur.defaultShadow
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

// RuleSetNameFor is the name of the rule set RulesFor(client) picks: the client's set, else `default`.
func (s *Set) RuleSetNameFor(client string) string {
	if cur := s.cur.Load(); cur != nil && client != "" {
		if id, ok := cur.clients[client]; ok {
			if _, ok := cur.sets[id]; ok {
				return cur.names[id]
			}
		}
	}
	return store.DefaultRuleSet
}

// RuleSetNameForRoute is the name of the rule set RulesForRoute(rt) picks: the route's set, else `default`
// when the route has none or the set is gone.
func (s *Set) RuleSetNameForRoute(rt store.RelayRoute) string {
	if cur := s.cur.Load(); cur != nil && rt.RuleSetID != nil {
		if _, ok := cur.sets[*rt.RuleSetID]; ok {
			return cur.names[*rt.RuleSetID]
		}
	}
	return store.DefaultRuleSet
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

// Route returns the enabled relay route with this id. A disabled or unknown route, or no snapshot yet, gives false.
func (s *Set) Route(id string) (store.RelayRoute, bool) {
	cur := s.cur.Load()
	if cur == nil {
		return store.RelayRoute{}, false
	}
	rt, ok := cur.routes[id]
	return rt, ok
}

// RulesForRoute returns the rules of the route's rule set, or the default set when the route has none or the
// set is gone. It never returns nil, and the slice must not be modified.
func (s *Set) RulesForRoute(rt store.RelayRoute) []rules.Rule {
	if rt.RuleSetID != nil {
		if picked, ok := s.RulesForSet(*rt.RuleSetID); ok {
			return picked
		}
	}
	return s.Rules()
}

// RulesForRouteClient is for a route with use_client_set: the rules and name of the client's rule set when the
// client has an assignment to a set that exists, otherwise those of the route's own set (RulesForRoute and
// RuleSetNameForRoute). Rules and name come from one snapshot.
func (s *Set) RulesForRouteClient(rt store.RelayRoute, client string) ([]rules.Rule, string) {
	cur := s.cur.Load()
	if cur == nil {
		return []rules.Rule{}, store.DefaultRuleSet
	}
	if client != "" {
		if id, ok := cur.clients[client]; ok {
			if picked, ok := cur.sets[id]; ok {
				return picked, cur.names[id]
			}
		}
	}
	if rt.RuleSetID != nil {
		if picked, ok := cur.sets[*rt.RuleSetID]; ok {
			return picked, cur.names[*rt.RuleSetID]
		}
	}
	return cur.defaults, store.DefaultRuleSet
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
