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

// Source is where rule rows and the change counter come from. *store.Store satisfies it.
type Source interface {
	ListRules() ([]store.RuleRow, error)
	DataVersion() (int64, error)
}

// state is one published snapshot. It is never modified after it is stored.
type state struct {
	rules   []rules.Rule
	errs    []string
	version int64
}

// Set holds the current compiled rules.
type Set struct {
	src Source
	mu  sync.Mutex // serialises Refresh; readers never take it
	cur atomic.Pointer[state]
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

	version, err := s.src.DataVersion()
	if err != nil {
		return false, fmt.Errorf("ruleset: data version: %w", err)
	}
	if cur := s.cur.Load(); cur != nil && cur.version == version {
		return false, nil
	}

	rows, err := s.src.ListRules()
	if err != nil {
		return false, fmt.Errorf("ruleset: list rules: %w", err)
	}

	compiled, buildErrs := rules.Build(defs(rows))
	if compiled == nil {
		compiled = []rules.Rule{}
	}
	msgs := make([]string, 0, len(buildErrs))
	for _, e := range buildErrs {
		msgs = append(msgs, e.Error())
	}
	s.cur.Store(&state{rules: compiled, errs: msgs, version: version})
	return true, nil
}

// Rules returns the current compiled rules in priority order. It never returns nil, and the slice must
// not be modified.
func (s *Set) Rules() []rules.Rule {
	if cur := s.cur.Load(); cur != nil {
		return cur.rules
	}
	return []rules.Rule{}
}

// Status reports the data version of the current snapshot, how many rules loaded, and the build errors.
func (s *Set) Status() (version int64, loaded int, errs []string) {
	cur := s.cur.Load()
	if cur == nil {
		return 0, 0, nil
	}
	return cur.version, len(cur.rules), append([]string(nil), cur.errs...)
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

// defs keeps the enabled rows, orders them by priority and converts them to rule definitions.
func defs(rows []store.RuleRow) []rules.Def {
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

	out := make([]rules.Def, 0, len(enabled))
	for _, r := range enabled {
		out = append(out, rules.Def{Name: r.Name, Kind: r.Kind, Pattern: r.Pattern, Label: r.Label})
	}
	return out
}
