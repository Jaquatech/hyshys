package validators

import (
	"fmt"
	"math/rand"
	"sort"
	"strings"
	"sync"
)

// GenFunc produces one number that its validator accepts. It uses only rng, so
// the same seed gives the same numbers.
type GenFunc func(rng *rand.Rand) string

// GenFactory builds a GenFunc from the same parameters as the validator.
type GenFactory func(Params) (GenFunc, error)

var (
	genMu      sync.RWMutex
	generators = map[string]GenFactory{}
)

// RegisterGenerator adds the generator of a validator. It panics on an empty
// name, a nil factory or a duplicate, like Register.
func RegisterGenerator(name string, f GenFactory) {
	if name == "" || f == nil {
		panic("validators: RegisterGenerator needs a name and a factory")
	}
	genMu.Lock()
	defer genMu.Unlock()
	if _, dup := generators[name]; dup {
		panic("validators: duplicate generator " + name)
	}
	generators[name] = f
}

// Generate returns one valid number for the named validator and parameters.
// Parameters are checked as in Get.
func Generate(name string, rng *rand.Rand, p Params) (string, error) {
	g, err := Generator(name, p)
	if err != nil {
		return "", err
	}
	return g(rng), nil
}

// Generator builds the named generator once, for callers that need many numbers.
func Generator(name string, p Params) (GenFunc, error) {
	genMu.RLock()
	f, ok := generators[name]
	genMu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("no generator for validator %q", name)
	}
	g, err := f(p)
	if err != nil {
		return nil, fmt.Errorf("generator %q: %w", name, err)
	}
	return g, nil
}

// HasGenerator reports whether the validator has a generator.
func HasGenerator(name string) bool {
	genMu.RLock()
	defer genMu.RUnlock()
	_, ok := generators[name]
	return ok
}

// GeneratorNames lists the validators that have a generator, sorted.
func GeneratorNames() []string {
	genMu.RLock()
	defer genMu.RUnlock()
	out := make([]string, 0, len(generators))
	for n := range generators {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}

const (
	digitSet    = "0123456789"
	alnumSet    = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
	upperSet    = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
	genAttempts = 200
)

// randFrom returns n random characters of set.
func randFrom(rng *rand.Rand, set string, n int) string {
	var b strings.Builder
	b.Grow(n)
	for i := 0; i < n; i++ {
		b.WriteByte(set[rng.Intn(len(set))])
	}
	return b.String()
}

// randDigits returns n random digits; the first is not 0 when n > 1 so the
// number keeps its length when read as an integer.
func randDigits(rng *rand.Rand, n int) string {
	if n <= 0 {
		return ""
	}
	b := []byte(randFrom(rng, digitSet, n))
	if n > 1 && b[0] == '0' {
		b[0] = byte('1' + rng.Intn(9))
	}
	return string(b)
}

// lengthRange reads the optional "length" parameter: none gives (0,0), one
// number an exact length, two numbers a range.
func lengthRange(p Params) (lo, hi int, err error) {
	l, err := p.Ints("length")
	if err != nil {
		return 0, 0, err
	}
	switch len(l) {
	case 0:
		return 0, 0, nil
	case 1:
		return l[0], l[0], nil
	case 2:
		return l[0], l[1], nil
	}
	return 0, 0, fmt.Errorf("param \"length\" takes one or two numbers")
}

// pickLength chooses a length for a generator: within [lo,hi] when given (a
// range wider than 8 is cut so numbers stay short), else def.
func pickLength(rng *rand.Rand, lo, hi, def int) int {
	if hi == 0 {
		return def
	}
	if hi > lo+8 {
		hi = lo + 8
	}
	return lo + rng.Intn(hi-lo+1)
}
