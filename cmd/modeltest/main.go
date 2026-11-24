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
	"net/url"
	"os"
	"strings"
	"time"

	"hyshys/internal/modeltest"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, os.Getenv))
}

// headerFlags collects the repeatable -header flag. A malformed value is flagged without being kept,
// and the flag package's own error text (which echoes the raw value) is never printed.
type headerFlags struct {
	headers []modeltest.Header
	bad     bool
}

func (h *headerFlags) String() string { return "" }

func (h *headerFlags) Set(s string) error {
	hd, err := modeltest.ParseHeader(s)
	if err != nil {
		h.bad = true
		return err
	}
	h.headers = append(h.headers, hd)
	return nil
}

func run(args []string, stdout, stderr io.Writer, getenv func(string) string) int {
	fs := flag.NewFlagSet("modeltest", flag.ContinueOnError)
	fs.SetOutput(io.Discard) // parse errors are printed below, without raw flag values
	proxy := fs.String("proxy", "http://127.0.0.1:8787", "live proxy base URL")
	models := fs.String("models", "", "comma-separated model names, for example qwen3:4b,ministral-3:3b (required)")
	runs := fs.Int("runs", 3, "runs per model, scenario and hint setting")
	out := fs.String("out", "", "Markdown report path (default modeltest-report-<label>.md)")
	timeout := fs.Duration("timeout", 180*time.Second, "timeout per request")
	hint := fs.String("hint", "both", "placeholder hint the proxy is asked for per request (X-HysHys-Hint): off, on or both")
	key := fs.String("key", "", "bearer token sent to the proxy (prefer -key-env)")
	keyEnv := fs.String("key-env", "", "name of the environment variable holding the bearer token")
	temperature := fs.Float64("temperature", 0, "sampling temperature; a negative value leaves the field out")
	label := fs.String("label", "", "provider label shown in the report, for example ollama-local (default: the proxy host)")
	where := fs.String("where", "local", "where the model runs: local or cloud (the report says whether data leaves this machine)")
	var headers headerFlags
	fs.Var(&headers, "header", `extra request header "Name: value", repeatable (values are never printed)`)
	if err := fs.Parse(args); err != nil {
		switch {
		case errors.Is(err, flag.ErrHelp):
			fs.SetOutput(stderr)
			fs.PrintDefaults()
			return 0
		case headers.bad:
			return usage(stderr, errors.New(`-header must look like "Name: value"`))
		}
		return usage(stderr, err)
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
	whereValue, err := modeltest.ParseWhere(*where)
	if err != nil {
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
	providerLabel := strings.TrimSpace(*label)
	if providerLabel == "" {
		u, _ := url.Parse(*proxy) // ValidateProxy has already checked it
		providerLabel = u.Host
	}
	reportPath := *out
	if reportPath == "" {
		reportPath = "modeltest-report-" + modeltest.FileSlug(providerLabel) + ".md"
	}
	secrets := modeltest.Secrets(token, headers.headers)

	cfg := modeltest.Config{
		Proxy:       *proxy,
		Models:      modelList,
		Runs:        *runs,
		Timeout:     *timeout,
		Hints:       hints,
		Key:         token,
		Temperature: *temperature,
		Headers:     headers.headers,
		Scenarios:   modeltest.Scenarios(),
	}
	results := modeltest.Run(context.Background(), cfg)

	meta := modeltest.Meta{
		When:    time.Now(),
		Label:   providerLabel,
		Where:   whereValue,
		Proxy:   *proxy,
		Models:  modelList,
		Runs:    *runs,
		Hints:   *hint,
		Headers: modeltest.HeaderNames(headers.headers),
		Secrets: secrets,
	}
	if err := os.WriteFile(reportPath, []byte(modeltest.Report(meta, results)), 0o644); err != nil {
		fmt.Fprintf(stderr, "modeltest: cannot write report: %v\n", err)
		return 1
	}
	fmt.Fprint(stdout, modeltest.Summary(providerLabel, modelList, results, secrets))
	fmt.Fprintf(stdout, "\nReport written to %s\n", reportPath)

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
