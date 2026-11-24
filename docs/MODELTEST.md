# Model test tool

`go run ./cmd/modeltest` sends realistic prompts with fictional PII through a running HysHys live proxy to real
models and reports whether each model kept the placeholders intact, so the restored answer contains the original
values. It is a manual measurement: it never runs in CI, and `go test` never calls the network.

## Prerequisites

1. Start the proxy with its live listener (default `127.0.0.1:8787`). It must include the placeholder hint
   (`X-HysHys-Hint` support, see "What is sent").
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
| `-out` | `modeltest-report-<label>.md` | Markdown report path. Overwritten. |
| `-label` | the proxy host | Provider label shown in the report title and the Summary table, for example `ollama-local`. |
| `-where` | `local` | `local` or `cloud`. The report says `Data leaves this machine: no` or `yes (cleaned prompts only)`. |
| `-temperature` | `0` | Sampling temperature. A negative value leaves the field out of the request. |
| `-header` | (none) | Extra request header as `Name: value`. Repeatable. Only the names appear in the report. |
| `-timeout` | `180s` | Timeout per request. |
| `-hint` | `both` | Placeholder hint the proxy is asked for, per request: `off`, `on` or `both`. `both` runs every scenario twice. |
| `-key` | (empty) | Bearer token sent to the proxy. Empty means no `Authorization` header. |
| `-key-env` | (empty) | Name of the environment variable holding the token. Use instead of `-key`. If the variable is empty, the tool exits with `2` and names the variable. |

Exit codes: `0` when the measurement ran (even if models fail), `1` when the proxy could not be reached for any
request or the report could not be written, `2` for bad flags.

The key and header values are never printed and never written to the report; the report lists header names only.
The tool does not log request bodies. Key-like strings (`sk-...` and tokens of 30 or more letters and digits) are
removed from provider error messages.

## Providers

The tool always talks to the live proxy, so the provider is whatever upstream the proxy forwards to. Give each
provider its own label and report, and set `-where` to say whether data leaves the machine.

| Provider | Proxy upstream | Flags | Data leaves this machine |
|---|---|---|---|
| Local Ollama | Ollama on `127.0.0.1:11434` | `-label ollama-local -where local` | no |
| Ollama cloud | Ollama cloud API | `-label ollama-cloud -where cloud -key-env OLLAMA_API_KEY` | yes (cleaned prompts only) |
| Anthropic | Anthropic's OpenAI-compatible endpoint (`https://api.anthropic.com/v1/`) | `-label anthropic -where cloud -key-env ANTHROPIC_API_KEY -temperature -1` | yes (cleaned prompts only) |

Notes:

- Set the upstream in the proxy's own configuration; the tool only changes its flags.
- Newer Claude models answer `400` to any temperature below 1. Use `-temperature -1` to leave the field out.
  A `400` report row shows the provider's `error.message`, so the cause is visible.
- Anthropic may need a workspace header: `-header "anthropic-workspace-id: wrk_..."`. The value is sent but not printed.
- Each provider gets its own report: the default file name comes from `-label` (`modeltest-report-<label>.md`).

```sh
go run ./cmd/modeltest -label ollama-local -where local -models qwen3:4b
export OLLAMA_API_KEY=...                  # never commit it
go run ./cmd/modeltest -label ollama-cloud -where cloud -models gpt-oss:20b -key-env OLLAMA_API_KEY
export ANTHROPIC_API_KEY=...
go run ./cmd/modeltest -label anthropic -where cloud -models claude-sonnet-5-5 -key-env ANTHROPIC_API_KEY \
  -temperature -1 -header "anthropic-workspace-id: wrk_..."
```

Model names and the upstream setup depend on your account; check them before a run.

## What is sent

Each request is `POST {proxy}/v1/chat/completions` with the body
`{"model", "messages", "stream": false, "temperature": 0, "seed": 7}` and the header `X-HysHys-Client: modeltest`.
With `-temperature` negative, the `temperature` field is left out. Extra `-header` values are added to the request.
The hint is controlled by the proxy, not by the tool. The tool sends `X-HysHys-Hint: off` for hint `off` and
`X-HysHys-Hint: on` for hint `on`, and never adds a system message itself. The proxy adds its placeholder hint
message only when the header is `on` and it replaced at least one value in the request. The proxy must be a build
with this feature (`HYSHYS_PLACEHOLDER_HINT`, header `X-HysHys-Hint`); an older proxy ignores the header, so both
hint settings would then measure the same thing.

## Scenarios

The six scenarios are data in `internal/modeltest/scenarios.go`. All values are fictional.

| Scenario | What it asks | Expected values |
|---|---|---|
| `echo` | Repeat a paragraph exactly | email, IPv4, IBAN, phone, password value |
| `summarize` | Two-sentence summary of a support ticket | customer email |
| `reply_email` | Reply email: a `To: <email>` header line, a subject, two or three sentences confirming a refund | email, IBAN |
| `json_extract` | JSON with keys `email`, `ip`, `iban` only | email, IP, IBAN; also JSON validity |
| `translate_fi` | Translate to Finnish, keep names and numbers | email, phone |
| `code_secret` | Add a comment above a config snippet | API key value, IP |

## Reading the report

The report has five parts:

1. **Header**: date, proxy, models, runs per setting and hint setting.
2. **One table per model**, one row per scenario and hint setting:
   - `Runs`: number of runs in the row.
   - `ok`, `mangled`, `unrestored`, `dropped`, `error`: counts **per expected value**. A scenario with five values
     and three runs has 15 checks, so the counts in that row add up to 15.
   - `Median latency`: over runs that got an HTTP response.
   - `Median chars`: over runs without an error.
   - `JSON valid`: for `json_extract` only, the number of answers that parse as JSON. Before parsing, surrounding
     whitespace is trimmed and a Markdown code fence (```` ```json ```` or ```` ``` ````, on its own lines) is removed,
     so a fenced object counts as valid.
   - `JSON fenced`: for `json_extract` only, the number of valid answers whose JSON was wrapped in such a fence.
     Other scenarios show `-` in both JSON columns.
3. **Summary**: per model, the share of checks that are `ok` with hint off and with hint on.
4. **Examples**: up to two answers per model that had a mangled, unrestored or dropped value, cut at 200 characters.
5. **Errors**: the distinct error texts per model with the number of runs, for example `HTTP 400: temperature too low`.
   A 400 keeps the provider's `error.message` (first 200 characters), with key-like strings removed.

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
are checked without a real model. Provider behaviour (temperature omitted, header names only, the 400 message with
keys redacted) is checked the same way.
