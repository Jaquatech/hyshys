package eval

import (
	"bytes"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"math/rand"
	"sort"
	"strings"

	"hyshys/internal/rules"
	"hyshys/internal/rules/spec"
	"hyshys/internal/rules/validators"
)

// Generated is the output of Generate: file contents by path relative to the corpus directory, and the specs
// whose positives could not all be generated (they use valid vectors).
type Generated struct {
	Files map[string][]byte
	// VectorSpecs lists, per spec id, how many positives were taken from the spec's valid vectors rather than
	// generated, with the reason. Only specs with at least one such positive are listed.
	VectorSpecs map[string]VectorUse
}

// VectorUse says why a spec's positives came from its valid vectors.
type VectorUse struct {
	Count  int    `json:"count"`
	Total  int    `json:"total"`
	Reason string `json:"reason"`
}

// Options of Generate.
type Options struct {
	Seed    int64
	PerSpec int // positives per spec (default 24)
}

// Generate builds every generated corpus file from the packs: positives/<cc>.jsonl, negatives/digits.jsonl,
// negatives/noise.txt and confusions/<a>-<b>.jsonl. The same packs and options give the same bytes. Each spec
// has its own random stream (seed and spec id), so adding a spec does not change the others' values.
func Generate(packs []spec.Pack, o Options) (*Generated, error) {
	if o.PerSpec <= 0 {
		o.PerSpec = 24
	}
	g := &Generated{Files: map[string][]byte{}, VectorSpecs: map[string]VectorUse{}}

	var sources []*valueSource
	for _, p := range packs {
		for _, s := range p.Specs {
			vs, err := newValueSource(s)
			if err != nil {
				return nil, err
			}
			sources = append(sources, vs)
		}
	}

	byCountry := map[string][]Doc{}
	for _, vs := range sources {
		rng := rngFor(o.Seed, vs.s.ID)
		docs := positivesFor(vs, rng, o.PerSpec)
		fromVector := 0
		for _, d := range docs {
			if d.Source == SourceVector {
				fromVector++
			}
		}
		if fromVector > 0 {
			g.VectorSpecs[vs.s.ID] = VectorUse{Count: fromVector, Total: len(docs), Reason: vs.reason()}
		}
		cc := countryFile(vs.s.Country)
		byCountry[cc] = append(byCountry[cc], docs...)
	}
	for cc, docs := range byCountry {
		b, err := jsonl(docs)
		if err != nil {
			return nil, err
		}
		g.Files["positives/"+cc+".jsonl"] = b
	}

	digits := digitDocs(rngFor(o.Seed, "negatives/digits"), packs)
	b, err := jsonl(digits)
	if err != nil {
		return nil, err
	}
	g.Files["negatives/digits.jsonl"] = b
	g.Files["negatives/noise.txt"] = []byte(noiseText(rngFor(o.Seed, "negatives/noise")))

	conf, err := confusionFiles(sources, o.Seed)
	if err != nil {
		return nil, err
	}
	for name, b := range conf {
		g.Files[name] = b
	}
	return g, nil
}

// countryFile is the file name part of a spec country: lower case, "eu" for EU.
func countryFile(country string) string { return strings.ToLower(country) }

func rngFor(seed int64, key string) *rand.Rand {
	h := fnv.New64a()
	h.Write([]byte(key))
	return rand.New(rand.NewSource(seed*1000003 ^ int64(h.Sum64()>>1)))
}

func jsonl[T any](items []T) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	for _, it := range items {
		if err := enc.Encode(it); err != nil {
			return nil, err
		}
	}
	return buf.Bytes(), nil
}

// valueSource produces values for one spec: generated numbers laid out like the spec's valid vectors.
type valueSource struct {
	s    spec.Spec
	rule rules.Rule
	gen  validators.GenFunc // nil: no generator for this spec
	kept func(byte) bool    // the characters the validator sees; nil: it sees the text as is
	why  string             // why the spec has no generator output
}

func newValueSource(s spec.Spec) (*valueSource, error) {
	r, err := spec.Compile(s, spec.CompileOptions{})
	if err != nil {
		return nil, err
	}
	vs := &valueSource{s: s, rule: r}
	switch {
	case s.Validator == nil:
		vs.why = "format only (no validator)"
	case !validators.HasGenerator(s.Validator.Name):
		vs.why = "validator " + s.Validator.Name + " has no generator"
	default:
		g, err := validators.Generator(s.Validator.Name, s.Validator.Params)
		if err != nil {
			vs.why = err.Error()
		} else {
			vs.gen = g
		}
	}
	switch s.Normalize {
	case "digits":
		vs.kept = func(c byte) bool { return c >= '0' && c <= '9' }
	case "alnum_upper":
		vs.kept = func(c byte) bool {
			return c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z'
		}
	}
	return vs, nil
}

func (v *valueSource) reason() string {
	if v.why != "" {
		return v.why
	}
	return "no generated number fits the pattern"
}

// accepts: the candidate is one whole match of the spec's pattern and passes its validator.
func (v *valueSource) accepts(cand string) bool {
	loc := v.rule.Re.FindStringIndex(cand)
	if loc == nil || loc[0] != 0 || loc[1] != len(cand) {
		return false
	}
	return v.rule.Keep == nil || v.rule.Keep(cand)
}

// next returns the i-th value and where it came from.
func (v *valueSource) next(rng *rand.Rand, i int) (string, string) {
	valid := v.s.Vectors.Valid
	if v.gen != nil {
		for try := 0; try < 20; try++ {
			g := v.gen(rng)
			if v.kept == nil {
				if v.accepts(g) {
					return g, SourceGenerated
				}
				continue
			}
			for _, k := range rng.Perm(len(valid)) {
				if c, ok := align(valid[k], g, v.kept); ok && v.accepts(c) {
					return c, SourceGenerated
				}
				// A generator that writes the country prefix where the vector has none.
				if len(g) > 2 && isUpper(g[0]) && isUpper(g[1]) {
					if c, ok := align(valid[k], g[2:], v.kept); ok && v.accepts(c) {
						return c, SourceGenerated
					}
				}
			}
			// Numbers of another length than every vector: the generator's own form.
			if v.accepts(g) {
				return g, SourceGenerated
			}
		}
	}
	return valid[i%len(valid)], SourceVector
}

func isUpper(c byte) bool { return c >= 'A' && c <= 'Z' }

// align lays the generated number g out like the valid vector tmpl: the characters of tmpl the validator sees
// (kept) are replaced by those of g, counted from the end, so a prefix of tmpl that g lacks (the country
// letters of a VAT number) stays; separators stay where they are. It fails when g is longer.
func align(tmpl, g string, kept func(byte) bool) (string, bool) {
	var pos []int
	for i := 0; i < len(tmpl); i++ {
		if kept(tmpl[i]) {
			pos = append(pos, i)
		}
	}
	if len(g) > len(pos) {
		return "", false
	}
	b := []byte(tmpl)
	off := len(pos) - len(g)
	for j := 0; j < len(g); j++ {
		b[pos[off+j]] = g[j]
	}
	return string(b), true
}

// labelOf is the placeholder label a compiled spec gets.
func labelOf(s spec.Spec) string {
	if s.Label != "" {
		return s.Label
	}
	return s.Category
}

// positivesFor builds the positives of one spec.
func positivesFor(vs *valueSource, rng *rand.Rand, n int) []Doc {
	s := vs.s
	cc := countryFile(s.Country)
	lang := langOf(cc)
	tpls := templates[lang]
	docs := make([]Doc, 0, n)
	for i := 0; i < n; i++ {
		value, src := vs.next(rng, i)
		tm := tpls[i%len(tpls)]
		// High-confidence specs need no keyword: every second positive carries a neutral word instead.
		kw := neutral[lang]
		if s.Confidence != "high" || i%2 == 0 {
			if k := pickKeyword(s, lang, rng); k != "" {
				kw = k
			}
		}
		text, start := fill(tm.Text, kw, value)
		docs = append(docs, Doc{
			ID:      fmt.Sprintf("%s-%03d", s.ID, i+1),
			Spec:    s.ID,
			Country: cc,
			Kind:    tm.Kind,
			Lang:    lang,
			Source:  src,
			Text:    text,
			Spans:   []Span{{Start: start, End: start + len(value), Label: labelOf(s), Spec: s.ID}},
		})
	}
	return docs
}

// fill puts the keyword and the value into a template and returns the text and the value's byte offset.
func fill(t, kw, value string) (string, int) {
	parts := strings.SplitN(t, "{V}", 2)
	before := strings.ReplaceAll(parts[0], "{KW}", kw)
	after := strings.ReplaceAll(parts[1], "{KW}", kw)
	return before + value + after, len(before)
}

// pickKeyword chooses one of the spec's own context keywords: in the template's language in 7 of 10 cases when
// the spec has any, else English, else the first language in order.
func pickKeyword(s spec.Spec, lang string, rng *rand.Rand) string {
	if s.Context == nil {
		return ""
	}
	kws := s.Context.Keywords
	var list []string
	if l := kws[lang]; len(l) > 0 && rng.Intn(10) < 7 {
		list = l
	} else if l := kws["en"]; len(l) > 0 {
		list = l
	} else {
		langs := make([]string, 0, len(kws))
		for l := range kws {
			langs = append(langs, l)
		}
		sort.Strings(langs)
		for _, l := range langs {
			if len(kws[l]) > 0 {
				list = kws[l]
				break
			}
		}
	}
	if len(list) == 0 {
		return ""
	}
	return list[rng.Intn(len(list))]
}

// confusionFiles finds numbers that two specs of different kinds both accept (a 10-digit string that is a valid
// Polish NIP and a valid Swedish organisation number) and writes them to confusions/<cc>-<cc>.jsonl, the
// country codes sorted (confusions/generated/, so the seed cases of confusions/ stay alone there). Each record is the value of spec A in a sentence with A's keyword; the expectation is A's
// label. A pair is only looked for in the direction A generates, B accepts; B must have a validator.
func confusionFiles(sources []*valueSource, seed int64) (map[string][]byte, error) {
	perFile := map[string][]Doc{}
	for _, a := range sources {
		if a.gen == nil {
			continue
		}
		for _, b := range sources {
			if a == b || b.s.Validator == nil || (a.s.Country == b.s.Country && a.s.Category == b.s.Category) {
				continue
			}
			rng := rngFor(seed, "confusion|"+a.s.ID+"|"+b.s.ID)
			var found []string
			for try := 0; try < 80 && len(found) < 3; try++ {
				v, src := a.next(rng, try)
				if src != SourceGenerated {
					break
				}
				for _, cand := range []string{v, compact(v)} {
					if a.accepts(cand) && b.accepts(cand) && !containsStr(found, cand) {
						found = append(found, cand)
						break
					}
				}
			}
			if len(found) == 0 {
				continue
			}
			ccs := []string{countryFile(a.s.Country), countryFile(b.s.Country)}
			sort.Strings(ccs)
			// In a subdirectory: packs.TestConfusions reads every confusions/*.jsonl as seed cases.
			file := "confusions/generated/" + ccs[0] + "-" + ccs[1] + ".jsonl"
			lang := langOf(countryFile(a.s.Country))
			tpls := templates[lang]
			for i, value := range found {
				tm := tpls[i%len(tpls)]
				kw := pickKeyword(a.s, lang, rng)
				if kw == "" {
					kw = neutral[lang]
				}
				text, start := fill(tm.Text, kw, value)
				perFile[file] = append(perFile[file], Doc{
					ID:      fmt.Sprintf("%s~%s-%d", a.s.ID, b.s.ID, i+1),
					Spec:    a.s.ID,
					Other:   b.s.ID,
					Country: countryFile(a.s.Country),
					Kind:    "confusion",
					Lang:    lang,
					Source:  SourceGenerated,
					Text:    text,
					Spans:   []Span{{Start: start, End: start + len(value), Label: labelOf(a.s), Spec: a.s.ID}},
				})
			}
		}
	}
	out := map[string][]byte{}
	for name, docs := range perFile {
		b, err := jsonl(docs)
		if err != nil {
			return nil, err
		}
		out[name] = b
	}
	return out, nil
}

// compact removes the separators of a printed number.
func compact(s string) string {
	return strings.NewReplacer(" ", "", ".", "", "-", "", ",", "", "/", "").Replace(s)
}

func containsStr(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
