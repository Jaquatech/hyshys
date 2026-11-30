// Command hyshys-eval runs the evaluation harness (research/europe/07-evaluation.md) on the corpora in testdata/eu.
//
//	go run ./cmd/hyshys-eval [-profile default] [-packs a.json,b.json] [-sensitivity balanced] [-write] [-check]
//
// It prints the per-spec table and the target misses. -write also writes eval-report.json (in the corpus
// directory) and docs/EVAL_EU.md; -write-baseline records today's misses in baseline.json; -check exits 1 for a
// miss that the baseline does not list or a listed miss that got worse (what the go test does). There is no NER
// tier yet, so there is no -ner-url or -compare.
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"hyshys/internal/rules/eval"
)

func main() { os.Exit(run(os.Args[1:], os.Stdout, os.Stderr)) }

func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("hyshys-eval", flag.ContinueOnError)
	fs.SetOutput(stderr)
	corpus := fs.String("corpus", "testdata/eu", "corpus directory")
	profile := fs.String("profile", eval.ProfileDefault, "profile: "+strings.Join(eval.ProfileNames(), ", "))
	packFiles := fs.String("packs", "", "comma-separated pack files (default: the embedded packs)")
	sens := fs.String("sensitivity", "", "override the profile's sensitivity: strict, balanced or quiet")
	write := fs.Bool("write", false, "write eval-report.json and the Markdown summary")
	doc := fs.String("doc", "docs/EVAL_EU.md", "Markdown summary path (with -write)")
	baseline := fs.String("baseline", "", "baseline file (default: <corpus>/baseline.json)")
	writeBase := fs.Bool("write-baseline", false, "record the current misses in the baseline file")
	check := fs.Bool("check", false, "exit 1 for a miss the baseline does not allow")
	explain := fs.String("explain", "", "spec or rule id: print its missed positives and false positives, then exit")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	fail := func(err error) int { fmt.Fprintln(stderr, "hyshys-eval:", err); return 1 }

	var paths []string
	if *packFiles != "" {
		paths = strings.Split(*packFiles, ",")
	}
	packs, err := eval.LoadPacks(paths)
	if err != nil {
		return fail(err)
	}
	p, err := eval.ProfileByName(*profile, packs)
	if err != nil {
		return fail(err)
	}
	if *sens != "" {
		p.Sensitivity = *sens
	}
	c, err := eval.LoadCorpus(os.DirFS(*corpus))
	if err != nil {
		return fail(err)
	}
	if *explain != "" {
		lines, err := eval.Explain(c, p, *explain, 8)
		if err != nil {
			return fail(err)
		}
		for _, l := range lines {
			fmt.Fprintln(stdout, l)
		}
		return 0
	}
	rep, err := eval.Evaluate(c, p)
	if err != nil {
		return fail(err)
	}
	r := rep.Result

	fmt.Fprintf(stdout, "profile %s, sensitivity %s, built-in rules %v; %d positives, %d digit negatives, %d noise words\n\n",
		r.Profile, r.Sensitivity, r.Builtins, r.Corpus.Positives, r.Corpus.Digits, r.Corpus.NoiseWords)
	fmt.Fprintf(stdout, "%-26s %-6s %5s %7s %7s %9s %9s\n", "SPEC", "CONF", "POS", "RECALL", "RELAXED", "PRECISION", "+HARDNEG")
	for _, s := range r.Specs {
		prec, hn := "-", "-"
		if s.HasRule {
			prec, hn = fmt.Sprintf("%.4f", s.PrecisionExact), fmt.Sprintf("%.4f", s.PrecisionHardNeg)
		}
		fmt.Fprintf(stdout, "%-26s %-6s %5d %7.4f %7.4f %9s %9s\n", s.Spec, s.Confidence, s.Positives, s.Recall, s.RecallRelax, prec, hn)
	}
	fmt.Fprintf(stdout, "\nnoise: %d false positives in %d words (%.2f per 10,000); digits: %d false positives; seed confusions %d/%d\n",
		r.Noise.FalsePositives, r.Noise.Words, r.Noise.PerTenThousand, r.Digits.FalsePositives, r.Seed.Passed, r.Seed.Cases)

	misses := eval.Misses(rep.Checks)
	fmt.Fprintf(stdout, "\n%d of %d checks miss their target\n", len(misses), len(rep.Checks))
	for _, m := range misses {
		fmt.Fprintf(stdout, "  %s\n", m.Summary())
	}

	basePath := *baseline
	if basePath == "" {
		basePath = filepath.Join(*corpus, "baseline.json")
	}
	if *writeBase {
		b, err := eval.MarshalBaseline(eval.NewBaseline(r, rep.Checks))
		if err != nil {
			return fail(err)
		}
		if err := os.WriteFile(basePath, b, 0o644); err != nil {
			return fail(err)
		}
		fmt.Fprintf(stdout, "wrote %s\n", basePath)
	}
	var base *eval.Baseline
	if data, err := os.ReadFile(basePath); err == nil {
		b, err := eval.ParseBaseline(data)
		if err != nil {
			return fail(err)
		}
		base = &b
	}
	if *write {
		out, err := eval.MarshalReport(rep)
		if err != nil {
			return fail(err)
		}
		if err := os.WriteFile(filepath.Join(*corpus, "eval-report.json"), out, 0o644); err != nil {
			return fail(err)
		}
		if err := os.WriteFile(*doc, []byte(eval.Markdown(rep, base)), 0o644); err != nil {
			return fail(err)
		}
		fmt.Fprintf(stdout, "wrote %s and %s\n", filepath.Join(*corpus, "eval-report.json"), *doc)
	}
	if *check {
		if base == nil {
			return fail(fmt.Errorf("no baseline at %s", basePath))
		}
		problems, notes := eval.CompareBaseline(rep.Checks, *base)
		for _, n := range notes {
			fmt.Fprintln(stdout, "note:", n)
		}
		for _, pr := range problems {
			fmt.Fprintln(stdout, "FAIL:", pr)
		}
		if len(problems) > 0 {
			return 1
		}
	}
	return 0
}
