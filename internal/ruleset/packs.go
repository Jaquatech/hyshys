package ruleset

import (
	"fmt"
	"strings"
	"sync"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
	"hyshys/internal/store"
)

// packSensitivity is the default sensitivity for pack rules when a rule set does not specify one.
const packSensitivity = spec.SensitivityBalanced

type compileKey struct {
	id          string
	sensitivity string
}

// registry is the pack registry: every spec of the loaded packs by id, in pack order (packs by file name, specs
// in file order), the order Profile.Rules of internal/rules/eval uses.
type registry struct {
	order []string
	specs map[string]spec.Spec

	mu       sync.Mutex
	compiled map[compileKey]rules.Rule // each (spec, sensitivity) compiled once, shared between sets
	failed   map[compileKey]error
}

func newRegistry(packs []spec.Pack) *registry {
	g := &registry{
		specs:    map[string]spec.Spec{},
		compiled: map[compileKey]rules.Rule{},
		failed:   map[compileKey]error{},
	}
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

func normalizeSensitivity(s string) (string, bool) {
	switch s {
	case "", spec.SensitivityBalanced:
		return spec.SensitivityBalanced, true
	case spec.SensitivityStrict:
		return spec.SensitivityStrict, true
	case spec.SensitivityQuiet:
		return spec.SensitivityQuiet, true
	default:
		return spec.SensitivityBalanced, false
	}
}

// labelForSpec applies a rule set's label_mode ("", "category", or "specific") to a pack rule's compiled label.
func labelForSpec(sp spec.Spec, compiledLabel, labelMode string) string {
	switch labelMode {
	case "category":
		if sp.Category != "" && sp.Category != "OTHER" {
			return sp.Category
		}
		return compiledLabel
	case "specific":
		if sp.Label != "" {
			return sp.Label
		}
		rest := sp.ID
		if strings.HasPrefix(rest, "eu.") {
			rest = strings.TrimPrefix(rest, "eu.")
		} else if _, after, ok := strings.Cut(rest, "."); ok && after != "" {
			rest = after
		} else {
			return compiledLabel
		}
		rest = strings.ReplaceAll(strings.ReplaceAll(rest, ".", "_"), "-", "_")
		return strings.ToUpper(rest)
	default:
		return compiledLabel
	}
}

// rule compiles the spec once at balanced sensitivity. The error is the compile error; an unknown id is an error too.
func (g *registry) rule(id string) (rules.Rule, spec.Spec, error) {
	return g.ruleAt(id, packSensitivity)
}

// ruleAt compiles the spec once for the given sensitivity.
func (g *registry) ruleAt(id, sensitivity string) (rules.Rule, spec.Spec, error) {
	if g == nil {
		return rules.Rule{}, spec.Spec{}, fmt.Errorf("unknown spec")
	}
	sp, ok := g.specs[id]
	if !ok {
		return rules.Rule{}, spec.Spec{}, fmt.Errorf("unknown spec")
	}
	sens, _ := normalizeSensitivity(sensitivity)
	key := compileKey{id: id, sensitivity: sens}
	g.mu.Lock()
	defer g.mu.Unlock()
	if r, ok := g.compiled[key]; ok {
		return r, sp, nil
	}
	if err, ok := g.failed[key]; ok {
		return rules.Rule{}, sp, err
	}
	r, err := spec.Compile(sp, spec.CompileOptions{Sensitivity: sens})
	if err != nil {
		g.failed[key] = err
		return rules.Rule{}, sp, err
	}
	g.compiled[key] = r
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

// SpecRuleAt returns the compiled rule of a spec id at the given sensitivity and label mode, for profile previews
// in the tester. Empty sensitivity defaults to balanced; empty labelMode keeps the spec's compiled label.
func (s *Set) SpecRuleAt(id, sensitivity, labelMode string) (rules.Rule, bool) {
	r, sp, err := s.reg.Load().ruleAt(id, sensitivity)
	if err != nil {
		return rules.Rule{}, false
	}
	if labelMode != "" {
		r.Label = labelForSpec(sp, r.Label, labelMode)
	}
	return r, true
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
