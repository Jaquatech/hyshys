// Command evalgen writes the synthetic evaluation corpora (research/europe/07-evaluation.md) into testdata/eu:
//
//	go run ./cmd/evalgen [-seed N] [-per-spec N] [-out testdata/eu] [-packs a.json,b.json]
//
// Valid numbers come from the generator of each spec's validator, laid out like the spec's valid vectors;
// specs without a usable generator use the valid vectors (listed on stdout). The same packs and seed give the
// same bytes. Files it replaces: positives/*.jsonl, negatives/digits.jsonl, negatives/noise.txt and every
// confusions/*.jsonl except seed.jsonl (handwritten, never touched).
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"hyshys/internal/rules/eval"
)

func main() { os.Exit(run(os.Args[1:], os.Stdout, os.Stderr)) }

func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("evalgen", flag.ContinueOnError)
	fs.SetOutput(stderr)
	seed := fs.Int64("seed", 1, "random seed")
	per := fs.Int("per-spec", 24, "positives per spec")
	out := fs.String("out", "testdata/eu", "corpus directory")
	packFiles := fs.String("packs", "", "comma-separated pack files (default: the embedded packs)")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	var paths []string
	if *packFiles != "" {
		paths = strings.Split(*packFiles, ",")
	}
	packs, err := eval.LoadPacks(paths)
	if err != nil {
		fmt.Fprintln(stderr, "evalgen:", err)
		return 1
	}
	g, err := eval.Generate(packs, eval.Options{Seed: *seed, PerSpec: *per})
	if err != nil {
		fmt.Fprintln(stderr, "evalgen:", err)
		return 1
	}

	// Remove the files a previous run generated, so a spec that is gone leaves nothing behind.
	for _, pattern := range []string{"positives/*.jsonl", "confusions/*.jsonl", "confusions/generated/*.jsonl"} {
		old, _ := filepath.Glob(filepath.Join(*out, pattern))
		for _, f := range old {
			if filepath.Base(f) == "seed.jsonl" {
				continue
			}
			if err := os.Remove(f); err != nil {
				fmt.Fprintln(stderr, "evalgen:", err)
				return 1
			}
		}
	}
	names := make([]string, 0, len(g.Files))
	for n := range g.Files {
		names = append(names, n)
	}
	sort.Strings(names)
	total := 0
	for _, n := range names {
		path := filepath.Join(*out, filepath.FromSlash(n))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			fmt.Fprintln(stderr, "evalgen:", err)
			return 1
		}
		if err := os.WriteFile(path, g.Files[n], 0o644); err != nil {
			fmt.Fprintln(stderr, "evalgen:", err)
			return 1
		}
		total += len(g.Files[n])
	}
	fmt.Fprintf(stdout, "wrote %d files, %d bytes, to %s (seed %d)\n", len(names), total, *out, *seed)
	ids := make([]string, 0, len(g.VectorSpecs))
	for id := range g.VectorSpecs {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	fmt.Fprintf(stdout, "%d specs use valid vectors for some or all positives:\n", len(ids))
	for _, id := range ids {
		u := g.VectorSpecs[id]
		fmt.Fprintf(stdout, "  %-28s %2d of %2d  %s\n", id, u.Count, u.Total, u.Reason)
	}
	if total > 5<<20 {
		fmt.Fprintln(stderr, "evalgen: warning: the corpora are over 5 MB; commit only files under 5 MB in total")
	}
	return 0
}
