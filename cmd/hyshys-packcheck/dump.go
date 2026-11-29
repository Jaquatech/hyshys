package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"os"

	"hyshys/internal/rules/validators"
)

// stdin is where dump mode reads candidates; tests replace it.
var stdin io.Reader = os.Stdin

// dumpMode serves the cross-check script (scripts/cross-check-validators.py):
//
//	-dump NAME [-params JSON]        reads one candidate per line on stdin and
//	                                 prints "<candidate>\t1" (accepted) or "\t0"
//	-dump NAME -gen N [-seed S]      prints N numbers made by the generator
//
// The candidates are normalised strings; a line is taken as is.
func dumpMode(name, params string, gen int, seed int64, out, errOut io.Writer) int {
	var p validators.Params
	if params != "" {
		if err := json.Unmarshal([]byte(params), &p); err != nil {
			fmt.Fprintf(errOut, "-params: %v\n", err)
			return 2
		}
	}
	w := bufio.NewWriter(out)
	if gen > 0 {
		g, err := validators.Generator(name, p)
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 2
		}
		rng := rand.New(rand.NewSource(seed))
		for i := 0; i < gen; i++ {
			fmt.Fprintln(w, g(rng))
		}
		return flush(w, errOut)
	}
	f, err := validators.Get(name, p)
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 2
	}
	sc := bufio.NewScanner(stdin)
	sc.Buffer(make([]byte, 0, 64*1024), 1<<20)
	for sc.Scan() {
		v := 0
		if f(sc.Text()) {
			v = 1
		}
		fmt.Fprintf(w, "%s\t%d\n", sc.Text(), v)
	}
	if err := sc.Err(); err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	return flush(w, errOut)
}

func flush(w *bufio.Writer, errOut io.Writer) int {
	if err := w.Flush(); err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	return 0
}
