package eval

import (
	"fmt"
	"strings"

	"hyshys/internal/rules"
)

// Explain says why records go wrong for one spec or rule id (hyshys-eval -explain): the positives of the spec
// that were not found exactly, with what the rules matched in them, and every false positive of the rule in the
// digits negatives, the noise and the confusions. The corpora are synthetic, so the lines may show values.
// At most max lines per section.
func Explain(c *Corpus, p Profile, id string, max int) ([]string, error) {
	rs, err := p.Rules()
	if err != nil {
		return nil, err
	}
	var out []string
	section := func(title string) { out = append(out, "== "+title) }
	n := 0
	section("positives of " + id + " not found exactly")
	for _, d := range c.Positives {
		if d.Spec != id || n >= max {
			continue
		}
		ms, stats := rules.FindDetailed(d.Text, rs)
		s := d.Spans[0]
		ok := false
		var got []string
		for _, m := range ms {
			if m.Start == s.Start && m.End == s.End && m.Label == s.Label {
				ok = true
			}
			got = append(got, fmt.Sprintf("%s/%s %q", m.Rule, m.Label, m.Value))
		}
		if ok {
			continue
		}
		n++
		rej := ""
		for _, st := range stats {
			if st.Name == id && st.ContextRejected > 0 {
				rej = fmt.Sprintf(" context_rejected=%d", st.ContextRejected)
			}
		}
		out = append(out, fmt.Sprintf("%s value=%q source=%s matches=[%s]%s", d.ID, d.Text[s.Start:s.End], d.Source, strings.Join(got, "; "), rej))
	}
	fp := func(title string, text string, label func(m rules.Match) bool) {
		section(title)
		k := 0
		ms := rules.Find(text, rs)
		for _, m := range ms {
			if m.Rule == id && label(m) && k < max {
				k++
				out = append(out, fmt.Sprintf("%q in %q", m.Value, excerpt(text, m.Start, m.End)))
			}
		}
	}
	section("false positives of " + id + " in digits negatives")
	k := 0
	for _, d := range c.Digits {
		for _, m := range rules.Find(d.Text, rs) {
			if m.Rule == id && !allowed(d, m.Label) && k < max {
				k++
				out = append(out, fmt.Sprintf("%s %q in %q", d.ID, m.Value, d.Text))
			}
		}
	}
	fp("false positives of "+id+" in the noise", c.Noise, func(rules.Match) bool { return true })
	section("false positives of " + id + " in the positives")
	k = 0
	for _, d := range c.Positives {
		for _, m := range rules.Find(d.Text, rs) {
			if m.Rule != id || k >= max {
				continue
			}
			hit := false
			for _, s := range d.Spans {
				if s.Label == m.Label && m.Start == s.Start && m.End == s.End {
					hit = true
				}
			}
			if !hit {
				k++
				out = append(out, fmt.Sprintf("%s (spec %s) %q in %q", d.ID, d.Spec, m.Value, d.Text))
			}
		}
	}
	return out, nil
}

func excerpt(text string, start, end int) string {
	a, b := start-30, end+30
	if a < 0 {
		a = 0
	}
	if b > len(text) {
		b = len(text)
	}
	return strings.ReplaceAll(text[a:b], "\n", " ")
}
