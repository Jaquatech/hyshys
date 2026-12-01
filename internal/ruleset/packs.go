package ruleset

import (
	"fmt"
	"sync"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
	"hyshys/internal/store"
)

// packSensitivity is the sensitivity every pack rule is compiled at (per rule set in eu05a2).
const packSensitivity = spec.SensitivityBalanced

// registry is the pack registry: every spec of the loaded packs by id, in pack order (packs by file name, specs
// in file order), the order Profile.Rules of internal/rules/eval uses.
type registry struct {
	order []string
	specs map[string]spec.Spec

	mu       sync.Mutex
	compiled map[string]rules.Rule // each spec compiled once, shared between sets
	failed   map[string]error
}

func newRegistry(packs []spec.Pack) *registry {
	g := &registry{specs: map[string]spec.Spec{}, compiled: map[string]rules.Rule{}, failed: map[string]error{}}
	for _, p := range packs {
		for _, sp := range p.Specs {
			if _, dup := g.specs[sp.ID]; !dup {
				g.order = append(g.order, sp.ID)
			}
			g.specs[sp.ID] = sp
		}
	}
	return g
}

// rule compiles the spec once. The error is the compile error; an unknown id is an error too.
func (g *registry) rule(id string) (rules.Rule, spec.Spec, error) {
	if g == nil {
		return rules.Rule{}, spec.Spec{}, fmt.Errorf("unknown spec")
	}
	sp, ok := g.specs[id]
	if !ok {
		return rules.Rule{}, spec.Spec{}, fmt.Errorf("unknown spec")
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if r, ok := g.compiled[id]; ok {
		return r, sp, nil
	}
	if err, ok := g.failed[id]; ok {
		return rules.Rule{}, sp, err
	}
	r, err := spec.Compile(sp, spec.CompileOptions{Sensitivity: packSensitivity})
	if err != nil {
		g.failed[id] = err
		return rules.Rule{}, sp, err
	}
	g.compiled[id] = r
	return r, sp, nil
}

// SetPacks gives the Set the pack registry (the packs the store installed). Pack rows in the database are
// compiled from it by spec id. Call it before the first Refresh; when a snapshot exists it is rebuilt.
func (s *Set) SetPacks(packs []spec.Pack) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reg.Store(newRegistry(packs))
	if s.cur.Load() == nil {
		return nil
	}
	_, err := s.refresh(true)
	return err
}

// SpecRule returns the compiled rule of a spec id (balanced), for the tester's draft rules. The bool is false
// when no loaded pack has that spec or it does not compile.
func (s *Set) SpecRule(id string) (rules.Rule, bool) {
	r, _, err := s.reg.Load().rule(id)
	return r, err == nil
}

// packRowsInUse picks the pack rows to compile: not retired, and switched on or a member of some rule set.
// They come back in registry order. Rows whose spec no pack defines are reported in msgs and left out.
func packRowsInUse(g *registry, rows []store.RuleRow, member map[int64]bool) (picked []store.RuleRow, msgs []string) {
	byID := map[string]store.RuleRow{}
	for _, r := range rows {
		if !r.IsPack() || r.Retired || (!r.Enabled && !member[r.ID]) {
			continue
		}
		if g != nil {
			if _, ok := g.specs[r.SpecID]; ok {
				byID[r.SpecID] = r
				continue
			}
		}
		msgs = append(msgs, fmt.Sprintf("rule %q: unknown spec", r.Name))
	}
	if g != nil {
		for _, id := range g.order {
			if r, ok := byID[id]; ok {
				picked = append(picked, r)
			}
		}
	}
	return picked, msgs
}
