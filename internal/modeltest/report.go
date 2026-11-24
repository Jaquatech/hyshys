package modeltest

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// Meta is the header information of a report. Secret is redacted from all output.
type Meta struct {
	When   time.Time
	Proxy  string
	Models []string
	Runs   int
	Hints  string
	Secret string
}

// group collects the runs of one model, scenario and hint setting.
type group struct {
	model, scenario string
	hint            bool
	runs            int
	counts          map[Status]int
	latencies       []time.Duration
	chars           []int
	json            bool
	jsonValid       int
}

// groupResults groups results in first-seen order.
func groupResults(results []Result) []*group {
	index := map[string]*group{}
	var order []*group
	for _, r := range results {
		key := fmt.Sprintf("%s\x00%s\x00%t", r.Model, r.Scenario, r.Hint)
		g, ok := index[key]
		if !ok {
			g = &group{model: r.Model, scenario: r.Scenario, hint: r.Hint, counts: map[Status]int{}, json: r.JSON}
			index[key] = g
			order = append(order, g)
		}
		g.runs++
		for _, c := range r.Checks {
			g.counts[c.Status]++
		}
		if r.HTTPStatus != 0 {
			g.latencies = append(g.latencies, r.Latency)
		}
		if r.Err == "" {
			g.chars = append(g.chars, r.AnswerLen)
		}
		if r.JSON && r.JSONValid {
			g.jsonValid++
		}
	}
	return order
}

func hintLabel(on bool) string {
	if on {
		return "on"
	}
	return "off"
}

// Report renders the full Markdown report.
func Report(meta Meta, results []Result) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# HysHys model test report\n\n")
	fmt.Fprintf(&b, "- Date: %s\n", meta.When.Format("2006-01-02 15:04 MST"))
	fmt.Fprintf(&b, "- Proxy: %s\n", meta.Proxy)
	fmt.Fprintf(&b, "- Models: %s\n", strings.Join(meta.Models, ", "))
	fmt.Fprintf(&b, "- Runs per setting: %d\n", meta.Runs)
	fmt.Fprintf(&b, "- Hint settings: %s\n\n", meta.Hints)
	fmt.Fprintf(&b, "Counts are per expected value: each scenario has one check per value, and each run adds one count per check.\n\n")

	groups := groupResults(results)
	for _, model := range meta.Models {
		fmt.Fprintf(&b, "## Model %s\n\n", model)
		b.WriteString("| Scenario | Hint | Runs | ok | mangled | unrestored | dropped | error | Median latency | Median chars | JSON valid |\n")
		b.WriteString("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n")
		for _, g := range groups {
			if g.model != model {
				continue
			}
			jsonCol := "-"
			if g.json {
				jsonCol = fmt.Sprintf("%d/%d", g.jsonValid, g.runs)
			}
			fmt.Fprintf(&b, "| %s | %s | %d | %d | %d | %d | %d | %d | %s | %s | %s |\n",
				g.scenario, hintLabel(g.hint), g.runs,
				g.counts[StatusOK], g.counts[StatusMangled], g.counts[StatusUnrestored],
				g.counts[StatusDropped], g.counts[StatusError],
				medianLatency(g.latencies), medianInt(g.chars), jsonCol)
		}
		b.WriteString("\n")
	}

	b.WriteString("## Summary\n\n")
	b.WriteString(Summary(meta.Models, results, meta.Secret))
	b.WriteString("\n## Examples\n\n")
	b.WriteString(examples(meta.Models, results))

	return redact(b.String(), meta.Secret)
}

// Summary renders the per-model overall ok rate with hint off and on, as a Markdown table.
func Summary(models []string, results []Result, secret string) string {
	var b strings.Builder
	b.WriteString("| Model | Hint off ok rate | Hint on ok rate |\n")
	b.WriteString("|---|---:|---:|\n")
	for _, model := range models {
		off := okRate(results, model, false)
		on := okRate(results, model, true)
		fmt.Fprintf(&b, "| %s | %s | %s |\n", model, off, on)
	}
	return redact(b.String(), secret)
}

// okRate returns "pct% (ok/total)" over all checks of one model and hint setting, or "-" if none ran.
func okRate(results []Result, model string, hint bool) string {
	ok, total := 0, 0
	for _, r := range results {
		if r.Model != model || r.Hint != hint {
			continue
		}
		for _, c := range r.Checks {
			total++
			if c.Status == StatusOK {
				ok++
			}
		}
	}
	if total == 0 {
		return "-"
	}
	return fmt.Sprintf("%.1f%% (%d/%d)", 100*float64(ok)/float64(total), ok, total)
}

// examples lists up to two answers per model that had a mangled, unrestored or dropped value.
func examples(models []string, results []Result) string {
	var b strings.Builder
	for _, model := range models {
		var lines []string
		for _, r := range results {
			if r.Model != model || r.Err != "" {
				continue
			}
			for _, c := range r.Checks {
				if c.Status == StatusMangled || c.Status == StatusUnrestored || c.Status == StatusDropped {
					lines = append(lines, fmt.Sprintf("- %s, hint %s, run %d, `%s` (value %q): `%s`",
						r.Scenario, hintLabel(r.Hint), r.Run, c.Status, c.Expected, excerpt(r.Answer, 200)))
					break
				}
			}
			if len(lines) == 2 {
				break
			}
		}
		fmt.Fprintf(&b, "### %s\n\n", model)
		if len(lines) == 0 {
			b.WriteString("No mangled, unrestored or dropped answers.\n\n")
			continue
		}
		b.WriteString(strings.Join(lines, "\n") + "\n\n")
	}
	return b.String()
}

// excerpt collapses whitespace and cuts s to at most n runes.
func excerpt(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	s = strings.ReplaceAll(s, "`", "'")
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "..."
}

func redact(s, secret string) string {
	if secret == "" {
		return s
	}
	return strings.ReplaceAll(s, secret, "<redacted>")
}

func medianLatency(ds []time.Duration) string {
	if len(ds) == 0 {
		return "-"
	}
	sorted := append([]time.Duration(nil), ds...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	m := sorted[len(sorted)/2]
	if len(sorted)%2 == 0 {
		m = (sorted[len(sorted)/2-1] + sorted[len(sorted)/2]) / 2
	}
	return m.Round(time.Millisecond).String()
}

func medianInt(xs []int) string {
	if len(xs) == 0 {
		return "-"
	}
	sorted := append([]int(nil), xs...)
	sort.Ints(sorted)
	if len(sorted)%2 == 0 {
		return fmt.Sprintf("%d", (sorted[len(sorted)/2-1]+sorted[len(sorted)/2])/2)
	}
	return fmt.Sprintf("%d", sorted[len(sorted)/2])
}
