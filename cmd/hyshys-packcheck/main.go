// Command hyshys-packcheck validates rule packs and runs all their test vectors.
//
//	go run ./cmd/hyshys-packcheck [-sensitivity strict|balanced|quiet] internal/rules/packs/*.json
//
// With -dump NAME it is the oracle side of scripts/cross-check-validators.py instead (see dump.go).
//
// It prints one line per spec and exits 1 on any load, validation, compile or vector failure.
// The default sensitivity is strict, so text vectors of medium specs can be checked before context
// matching (eu04) exists.
package main

import (
	"flag"
	"fmt"
	"io"
	"os"

	"hyshys/internal/rules/spec"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("hyshys-packcheck", flag.ContinueOnError)
	fs.SetOutput(stderr)
	sens := fs.String("sensitivity", spec.SensitivityStrict, "profile for text vectors: strict, balanced or quiet")
	dump := fs.String("dump", "", "validator name: read candidates on stdin and print the verdicts (cross-check script)")
	params := fs.String("params", "", "with -dump: the validator parameters as JSON")
	gen := fs.Int("gen", 0, "with -dump: print this many generated valid numbers instead")
	seed := fs.Int64("seed", 1, "with -gen: random seed")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if *dump != "" {
		return dumpMode(*dump, *params, *gen, *seed, stdout, stderr)
	}
	if fs.NArg() == 0 {
		fmt.Fprintln(stderr, "usage: hyshys-packcheck [-sensitivity strict|balanced|quiet] pack.json...")
		fmt.Fprintln(stderr, "       hyshys-packcheck -dump NAME [-params JSON] [-gen N] [-seed S]")
		return 2
	}
	opts := spec.CompileOptions{Sensitivity: *sens}

	bad := 0
	for _, path := range fs.Args() {
		bad += checkFile(path, opts, stdout)
	}
	if bad > 0 {
		fmt.Fprintf(stdout, "FAIL: %d problem(s)\n", bad)
		return 1
	}
	fmt.Fprintln(stdout, "ok")
	return 0
}

// checkFile checks one pack file and returns the number of problems.
func checkFile(path string, opts spec.CompileOptions, out io.Writer) int {
	f, err := os.Open(path)
	if err != nil {
		fmt.Fprintf(out, "%s: %v\n", path, err)
		return 1
	}
	defer f.Close()
	p, err := spec.LoadPack(f)
	if err != nil {
		fmt.Fprintf(out, "%s: %v\n", path, err)
		return 1
	}

	problems := 0
	for _, e := range spec.Validate(p) {
		fmt.Fprintf(out, "%s: %v\n", path, e)
		problems++
	}
	fails := spec.RunVectors(p, opts)
	byID := map[string][]spec.Failure{}
	for _, fl := range fails {
		byID[fl.Spec] = append(byID[fl.Spec], fl)
	}

	fmt.Fprintf(out, "%s: pack %s %s, %d specs\n", path, p.Pack, p.Version, len(p.Specs))
	fmt.Fprintf(out, "  %-24s %-6s %5s %7s %5s  %s\n", "SPEC", "CONF", "VALID", "INVALID", "TEXT", "RESULT")
	for _, s := range p.Specs {
		status := "ok"
		if n := len(byID[s.ID]); n > 0 {
			status = fmt.Sprintf("FAIL (%d)", n)
		}
		fmt.Fprintf(out, "  %-24s %-6s %5d %7d %5d  %s\n", s.ID, s.Confidence,
			len(s.Vectors.Valid), len(s.Vectors.Invalid), len(s.Vectors.Text), status)
	}
	for _, fl := range fails {
		fmt.Fprintf(out, "  %s\n", fl)
		problems++
	}
	return problems
}
