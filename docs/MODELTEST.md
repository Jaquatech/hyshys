# Model test tool

`go run ./cmd/modeltest` sends realistic prompts with fictional PII through a running HysHys live proxy to real
models and reports whether each model kept the placeholders intact, so the restored answer contains the original
values. It is a manual measurement: it never runs in CI, and `go test` never calls the network.

## Prerequisites

1. Start the proxy with its live listener (default `127.0.0.1:8787`).
2. Make sure the model server behind the proxy is running (for example local Ollama). The proxy forwards to the
   upstream it is configured for; the tool itself only talks to the proxy.

## Run

```sh
go run ./cmd/modeltest -models qwen3:4b,ministral-3:3b
```

Cloud providers: keep the token out of the command line and history by naming an environment variable:

```sh
export HYSHYS_MODELTEST_KEY=...            # set in your shell, never commit it
go run ./cmd/modeltest -models gpt-4o-mini -key-env HYSHYS_MODELTEST_KEY
```

## Flags

| Flag | Default | Meaning |
|---|---|---|
| `-proxy` | `http://127.0.0.1:8787` | Live proxy base URL. Must be http or https. |
| `-models` | (required) | Comma-separated model names, passed through as the `model` field. |
| `-runs` | `3` | Runs per model, scenario and hint setting. |
| `-out` | `modeltest-report.md` | Markdown report path. Overwritten. |
| `-timeout` | `180s` | Timeout per request. |
| `-hint` | `both` | Placeholder hint: `off`, `on` or `both`. `both` runs every scenario twice. |
| `-key` | (empty) | Bearer token sent to the proxy. Empty means no `Authorization` header. |
| `-key-env` | (empty) | Name of the environment variable holding the token. Use instead of `-key`. |

Exit codes: `0` when the measurement ran (even if models fail), `1` when the proxy could not be reached for any
request or the report could not be written, `2` for bad flags.

The key is never printed and never written to the report. The tool does not log request bodies.

## What is sent

Each request is `POST {proxy}/v1/chat/completions` with the body
`{"model", "messages", "stream": false, "temperature": 0, "seed": 7}` and the header `X-HysHys-Client: modeltest`.
With hint `on`, a system message comes first:

> Placeholders such as <EMAIL_1> stand for redacted values. Reuse them exactly as written, including the angle brackets.

## Scenarios

The six scenarios are data in `internal/modeltest/scenarios.go`. All values are fictional.

| Scenario | What it asks | Expected values |
|---|---|---|
| `echo` | Repeat a paragraph exactly | email, IPv4, IBAN, phone, password value |
| `summarize` | Two-sentence summary of a support ticket | customer email |
| `reply_email` | Short reply email with a refund confirmation | email, IBAN |
| `json_extract` | JSON with keys `email`, `ip`, `iban` only | email, IP, IBAN; also JSON validity |
| `translate_fi` | Translate to Finnish, keep names and numbers | email, phone |
| `code_secret` | Add a comment above a config snippet | API key value, IP |

## Reading the report

The report has four parts:

1. **Header**: date, proxy, models, runs per setting and hint setting.
2. **One table per model**, one row per scenario and hint setting:
   - `Runs`: number of runs in the row.
   - `ok`, `mangled`, `unrestored`, `dropped`, `error`: counts **per expected value**. A scenario with five values
     and three runs has 15 checks, so the counts in that row add up to 15.
   - `Median latency`: over runs that got an HTTP response.
   - `Median chars`: over runs without an error.
   - `JSON valid`: for `json_extract` only, the number of answers that parse as JSON.
3. **Summary**: per model, the share of checks that are `ok` with hint off and with hint on.
4. **Examples**: up to two answers per model that had a mangled, unrestored or dropped value, cut at 200 characters.

Statuses for one expected value:

| Status | Meaning |
|---|---|
| `ok` | The restored answer contains the value exactly. A leftover placeholder next to it still counts as ok. |
| `mangled` | The value is missing and the answer has a placeholder-like leftover that is not the exact `<LABEL_N>` form, for example `EMAIL_1`, `[EMAIL_1]` or `<email_1>`. Restore did not handle it. |
| `unrestored` | The value is missing and the exact `<LABEL_N>` form is left in the answer. |
| `dropped` | The value and any placeholder-like text are missing. |
| `error` | No usable answer: HTTP status other than 200, timeout, or a response that is not an OpenAI-style chat response. |

Placeholder-like text is matched with `(?i)[<\[{(]?\s*[A-Z][A-Z0-9]*_\d+\s*[>\]})]?`.

## Tests

`go test ./internal/modeltest/ ./cmd/modeltest/` runs against `httptest` servers only. The fake proxy answers per
model name (`good`, `json`, `leftover`, `bad`, `broken`, `slow`), so the counts, the 500 case and the timeout case
are checked without a real model.
