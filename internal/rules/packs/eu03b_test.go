package packs

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
)

// TestConfusions runs the seed set in testdata/eu/confusions: numbers that are valid in two countries, with both
// packs selected. Exactly one placeholder, the same result every time, in the order the packs are listed (the
// first pack wins an overlap), and no panic.
func TestConfusions(t *testing.T) {
	files, err := filepath.Glob("../../../testdata/eu/confusions/*.jsonl")
	if err != nil || len(files) == 0 {
		t.Fatalf("no confusion files (%v)", err)
	}
	cases := 0
	for _, path := range files {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			if strings.TrimSpace(sc.Text()) == "" {
				continue
			}
			var c struct {
				Name        string   `json:"name"`
				Packs       []string `json:"packs"`
				Sensitivity string   `json:"sensitivity"`
				In          string   `json:"in"`
				Out         string   `json:"out"`
			}
			if err := json.Unmarshal(sc.Bytes(), &c); err != nil {
				t.Fatalf("%s: %v", path, err)
			}
			cases++
			sens := c.Sensitivity
			if sens == "" {
				sens = spec.SensitivityStrict
			}
			var extra []rules.Rule
			allPacks := loadPacks(t)
			for _, n := range c.Packs {
				compiled, errs := spec.CompilePack(allPacks[n], spec.CompileOptions{Sensitivity: sens})
				if len(errs) > 0 {
					t.Fatal(errs)
				}
				extra = append(extra, compiled...)
			}
			rs := rules.InsertBefore(rules.Builtin(), "name", extra...)
			first := placeholders(c.In, rules.Find(c.In, rs))
			for i := 0; i < 3; i++ {
				if again := placeholders(c.In, rules.Find(c.In, rs)); again != first {
					t.Errorf("%s: not deterministic: %q then %q", c.Name, first, again)
				}
			}
			if first != c.Out {
				t.Errorf("%s: got %q, want %q", c.Name, first, c.Out)
			}
			if n := strings.Count(first, "<"); n != 1 {
				t.Errorf("%s: %d placeholders, want 1", c.Name, n)
			}
		}
		f.Close()
	}
	if cases < 5 {
		t.Errorf("%d confusion cases, want at least 5", cases)
	}
}

// TestBuiltinAlias: with the hetu and ytunnus built-ins enabled the FI pack leaves out fi.hetu and fi.ytunnus;
// without them (or with other built-ins) every spec compiles.
func TestBuiltinAlias(t *testing.T) {
	fi := loadPacks(t)["country-fi"]
	names := func(opts spec.CompileOptions) []string {
		rs, errs := spec.CompilePack(fi, opts)
		if len(errs) > 0 {
			t.Fatal(errs)
		}
		var out []string
		for _, r := range rs {
			out = append(out, r.Name)
		}
		return out
	}
	all := []string{"fi.hetu", "fi.ytunnus", "fi.alv", "fi.veronumero"}
	if got := names(spec.CompileOptions{}); !slices.Equal(got, all) {
		t.Errorf("no builtins: %v", got)
	}
	if got := names(spec.CompileOptions{Builtins: []string{"email", "phone"}}); !slices.Equal(got, all) {
		t.Errorf("other builtins: %v", got)
	}
	if got := names(spec.CompileOptions{Builtins: []string{"hetu", "ytunnus"}}); !slices.Equal(got, []string{"fi.alv", "fi.veronumero"}) {
		t.Errorf("hetu and ytunnus enabled: %v", got)
	}
	if got := names(spec.CompileOptions{Builtins: []string{"hetu"}}); !slices.Equal(got, []string{"fi.ytunnus", "fi.alv", "fi.veronumero"}) {
		t.Errorf("hetu enabled: %v", got)
	}
}

// TestFIPackAcceptsWhatTheBuiltinsAccept: fi.hetu and fi.ytunnus find exactly what the built-in hetu and ytunnus
// rules find, on random candidates (valid ones, wrong check characters, impossible dates). The one known
// difference is the all-one-digit business ID 0000000-0, which the generic validator rejects.
func TestFIPackAcceptsWhatTheBuiltinsAccept(t *testing.T) {
	var hetu, ytunnus rules.Rule
	for _, r := range rules.Builtin() {
		switch r.Name {
		case "hetu":
			hetu = r
		case "ytunnus":
			ytunnus = r
		}
	}
	specs := map[string]rules.Rule{}
	rs, errs := spec.CompilePack(loadPacks(t)["country-fi"], spec.CompileOptions{})
	if len(errs) > 0 {
		t.Fatal(errs)
	}
	for _, r := range rs {
		specs[r.Name] = r
	}
	rng := rand.New(rand.NewSource(11))
	const checks = "0123456789ABCDEFHJKLMNPRSTUVWXY"
	const seps = "+-ABCDEFUVWXYZ"
	agree := func(builtin, pack rules.Rule, in string, accepted *int) {
		a := len(rules.Find(in, []rules.Rule{builtin})) == 1
		b := len(rules.Find(in, []rules.Rule{pack})) == 1
		if a != b {
			t.Errorf("%s and %s disagree on %q: %v and %v", builtin.Name, pack.Name, in, a, b)
		}
		if a {
			*accepted++
		}
	}
	okHetu, okY := 0, 0
	for i := 0; i < 30000; i++ {
		d, m, y := 1+rng.Intn(31), 1+rng.Intn(12), rng.Intn(100)
		n := fmt.Sprintf("%02d%02d%02d", d, m, y)
		z := fmt.Sprintf("%03d", rng.Intn(1000))
		sep := string(seps[rng.Intn(len(seps))])
		var c byte
		if rng.Intn(3) == 0 { // a random check character, usually wrong
			c = checks[rng.Intn(len(checks))]
		} else {
			// the right character for the date and the individual number
			var v int
			fmt.Sscanf(n+z, "%d", &v)
			c = checks[v%31]
		}
		agree(hetu, specs["fi.hetu"], "x "+n+sep+z+string(c)+" y", &okHetu)

		id := fmt.Sprintf("%07d-%d", 1+rng.Intn(9999999), rng.Intn(10))
		agree(ytunnus, specs["fi.ytunnus"], id, &okY)
	}
	if okHetu < 1000 || okY < 1000 {
		t.Errorf("only %d hetu and %d ytunnus candidates were accepted: the test does not exercise the check", okHetu, okY)
	}
}

// TestPrefiltersNeverHideAMatch: for every pack rule, a text its prefilter rejects has no regex match (checked on
// the vectors and on the benchmark texts).
func TestPrefiltersNeverHideAMatch(t *testing.T) {
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	texts := []string{benchText(64<<10, 0), benchText(64<<10, 2<<10), benchText(64<<10, -1)}
	for _, p := range ps {
		var texts = append([]string(nil), texts...)
		for _, s := range p.Specs {
			texts = append(texts, s.Vectors.Valid...)
			texts = append(texts, s.Vectors.Invalid...)
			for _, tv := range s.Vectors.Text {
				texts = append(texts, tv.In)
			}
		}
		for _, s := range p.Specs {
			r, err := spec.Compile(s, spec.CompileOptions{})
			if err != nil {
				t.Fatal(err)
			}
			if r.Prefilter == nil {
				continue
			}
			for _, text := range texts {
				if !r.Prefilter(text) && r.Re.MatchString(text) {
					t.Errorf("%s: the prefilter rejects a text the pattern matches: %.60q", s.ID, text)
				}
			}
		}
	}
}

// TestPackRulesComeAfterTheSecretRules: the packs go in front of name, so private_key, jwt, api_key, aws_key and
// secret_assign keep their priority; nothing changes in the built-in order.
func TestPackRulesComeAfterTheSecretRules(t *testing.T) {
	rs := allCountryRules(t)
	pos := map[string]int{}
	first := len(rs)
	for i, r := range rs {
		pos[r.Name] = i
		if r.Spec != nil && i < first {
			first = i
		}
	}
	for _, n := range []string{"private_key", "jwt", "api_key", "aws_key", "secret_assign"} {
		if pos[n] > first {
			t.Errorf("%s (%d) is behind the first pack rule (%d)", n, pos[n], first)
		}
	}
	var builtin []string
	for _, r := range rs {
		if r.Spec == nil {
			builtin = append(builtin, r.Name)
		}
	}
	var want []string
	for _, r := range rules.Builtin() {
		want = append(want, r.Name)
	}
	if !slices.Equal(builtin, want) {
		t.Errorf("built-in order changed: %v", builtin)
	}
}
