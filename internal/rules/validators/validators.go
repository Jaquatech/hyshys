// Package validators holds the registry of named check functions that rule specs
// refer to (see internal/rules/spec). A validator is a pure function on a
// normalised string. Packages register in init; constructors read their
// parameters once, so the returned Func does no setup work per candidate.
package validators

import (
	"encoding/json"
	"fmt"
	"sort"
	"sync"
)

// Func reports whether a normalised candidate passes the check.
type Func func(normalised string) bool

// ExplainFunc says why a candidate fails ("check digit expected 7, found 3").
// It is optional and meant for the Playground; it may allocate.
type ExplainFunc func(normalised string) string

// Explainer is implemented by values that can explain a verdict.
type Explainer interface {
	Explain(normalised string) string
}

// Explain adapts an ExplainFunc to the Explainer interface.
func (f ExplainFunc) Explain(normalised string) string { return f(normalised) }

// Params are the raw JSON parameters of a validator reference in a spec.
type Params map[string]json.RawMessage

// Has reports whether key is present.
func (p Params) Has(key string) bool { _, ok := p[key]; return ok }

// Ints decodes key as a list of integers. A single number is accepted as a
// one-element list. A missing key gives nil.
func (p Params) Ints(key string) ([]int, error) {
	raw, ok := p[key]
	if !ok {
		return nil, nil
	}
	var list []int
	if err := json.Unmarshal(raw, &list); err == nil {
		return list, nil
	}
	var one int
	if err := json.Unmarshal(raw, &one); err != nil {
		return nil, fmt.Errorf("param %q must be an integer or a list of integers", key)
	}
	return []int{one}, nil
}

// Int decodes key as an integer, def when missing.
func (p Params) Int(key string, def int) (int, error) {
	raw, ok := p[key]
	if !ok {
		return def, nil
	}
	var n int
	if err := json.Unmarshal(raw, &n); err != nil {
		return 0, fmt.Errorf("param %q must be an integer", key)
	}
	return n, nil
}

// String decodes key as a string, def when missing.
func (p Params) String(key, def string) (string, error) {
	raw, ok := p[key]
	if !ok {
		return def, nil
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return "", fmt.Errorf("param %q must be a string", key)
	}
	return s, nil
}

// StringMap decodes key as an object of strings. A missing key gives nil.
func (p Params) StringMap(key string) (map[string]string, error) {
	raw, ok := p[key]
	if !ok {
		return nil, nil
	}
	var m map[string]string
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("param %q must be an object of strings", key)
	}
	return m, nil
}

// Unknown returns an error naming the first parameter not in known, so a
// misspelt parameter in a spec is not silently ignored.
func (p Params) Unknown(known ...string) error {
	names := make([]string, 0, len(p))
	for k := range p {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		found := false
		for _, n := range known {
			if n == k {
				found = true
				break
			}
		}
		if !found {
			return fmt.Errorf("unknown param %q", k)
		}
	}
	return nil
}

// Factory builds a Func from the parameters of a spec.
type Factory func(Params) (Func, error)

var (
	mu       sync.RWMutex
	registry = map[string]Factory{}
)

// Register adds a validator. It panics on an empty name, a nil factory or a
// duplicate name, since these are programming errors found at start.
func Register(name string, f Factory) {
	if name == "" || f == nil {
		panic("validators: Register needs a name and a factory")
	}
	mu.Lock()
	defer mu.Unlock()
	if _, dup := registry[name]; dup {
		panic("validators: duplicate validator " + name)
	}
	registry[name] = f
}

// Get builds the named validator with the given parameters (nil is allowed).
func Get(name string, p Params) (Func, error) {
	mu.RLock()
	f, ok := registry[name]
	mu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("unknown validator %q", name)
	}
	fn, err := f(p)
	if err != nil {
		return nil, fmt.Errorf("validator %q: %w", name, err)
	}
	return fn, nil
}

// Has reports whether a validator is registered.
func Has(name string) bool {
	mu.RLock()
	defer mu.RUnlock()
	_, ok := registry[name]
	return ok
}

// Names lists the registered validators, sorted.
func Names() []string {
	mu.RLock()
	defer mu.RUnlock()
	out := make([]string, 0, len(registry))
	for n := range registry {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}

// repeated reports whether s is empty or one character repeated: such a string
// is never a valid identifier unless a standard says so.
func repeated(s string) bool {
	if s == "" {
		return true
	}
	for i := 1; i < len(s); i++ {
		if s[i] != s[0] {
			return false
		}
	}
	return true
}
