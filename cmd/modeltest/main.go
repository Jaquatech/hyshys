// Command modeltest sends prompts with fictional PII through a running HysHys live proxy to real
// models and reports whether the restored answers kept the original values. It is a manual tool.
//
// Exit codes: 0 when the measurement ran (even if models fail), 1 when the proxy was unreachable
// for every request or the report could not be written, 2 for bad flags.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"hyshys/internal/modeltest"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, os.Getenv))
}

func run(args []string, stdout, stderr io.Writer, getenv func(string) string) int {
	fs := flag.NewFlagSet("modeltest", flag.ContinueOnError)
	fs.SetOutput(stderr)
	proxy := fs.String("proxy", "http://127.0.0.1:8787", "live proxy base URL")
	models := fs.String("models", "", "comma-separated model names, for example qwen3:4b,ministral-3:3b (required)")
	runs := fs.Int("runs", 3, "runs per model, scenario and hint setting")
	out := fs.String("out", "modeltest-report.md", "Markdown report path")
	timeout := fs.Duration("timeout", 180*time.Second, "timeout per request")
	hint := fs.String("hint", "both", "placeholder hint: off, on or both")
	key := fs.String("key", "", "bearer token sent to the proxy (prefer -key-env)")
	keyEnv := fs.String("key-env", "", "name of the environment variable holding the bearer token")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}

	modelList, err := modeltest.ParseModels(*models)
	if err != nil {
		return usage(stderr, err)
	}
	hints, err := modeltest.ParseHints(*hint)
	if err != nil {
		return usage(stderr, err)
	}
	if err := modeltest.ValidateProxy(*proxy); err != nil {
		return usage(stderr, err)
	}
	if *runs < 1 {
		return usage(stderr, errors.New("-runs must be at least 1"))
	}
	if *timeout <= 0 {
		return usage(stderr, errors.New("-timeout must be positive"))
	}
	token := *key
	if *keyEnv != "" {
		if *key != "" {
			return usage(stderr, errors.New("use either -key or -key-env, not both"))
		}
		token = getenv(*keyEnv)
		if token == "" {
			return usage(stderr, fmt.Errorf("environment variable %s is empty or not set", *keyEnv))
		}
	}

	cfg := modeltest.Config{
		Proxy:     *proxy,
		Models:    modelList,
		Runs:      *runs,
		Timeout:   *timeout,
		Hints:     hints,
		Key:       token,
		Scenarios: modeltest.Scenarios(),
	}
	results := modeltest.Run(context.Background(), cfg)

	meta := modeltest.Meta{
		When:   time.Now(),
		Proxy:  *proxy,
		Models: modelList,
		Runs:   *runs,
		Hints:  *hint,
		Secret: token,
	}
	if err := os.WriteFile(*out, []byte(modeltest.Report(meta, results)), 0o644); err != nil {
		fmt.Fprintf(stderr, "modeltest: cannot write report: %v\n", err)
		return 1
	}
	fmt.Fprint(stdout, modeltest.Summary(modelList, results, token))
	fmt.Fprintf(stdout, "\nReport written to %s\n", *out)

	if modeltest.AllUnreachable(results) {
		fmt.Fprintln(stderr, "modeltest: the proxy could not be reached for any request; check -proxy and that the live listener is running")
		return 1
	}
	return 0
}

func usage(stderr io.Writer, err error) int {
	fmt.Fprintf(stderr, "modeltest: %s\n", strings.TrimSpace(err.Error()))
	return 2
}
