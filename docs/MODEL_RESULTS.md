# Model test results (history)

One section per run of `cmd/modeltest`, newest first. Each section records the date, the HysHys commit, the models
and the summarized numbers, so later runs can be compared with earlier ones. Raw per-scenario reports are kept
outside the repo; this file holds the summary only. How to run the tool: `docs/MODELTEST.md`.

How to read the numbers: an "ok" check means the final (restored) answer contains the original value. Each model gets
30 checks per hint setting (6 scenarios, 2 runs, several values per scenario). Temperature 0 and a fixed seed make the two
runs almost identical, so treat the result as one sample: a difference of one or two checks is not significant.
`mangled` means the model changed a placeholder so restore could not handle it (for example `EMAIL_1` without the angle
brackets). `unrestored` means an exact `<LABEL_N>` stayed in the answer. `dropped` means the value is not in the answer.

## 2026-11-24 - second run: scenario fixes (same models)

- HysHys commit: e00f61f (main after PR #36). Same settings and models as the first run: 2 runs per scenario and hint
  setting, temperature 0, seed 7. Local and cloud as before.
- What changed in the test: `reply_email` now requires a `To: <address>` line (the first run counted a missing
  address as `dropped` even when the model had simply written "Dear Customer"). JSON validity now accepts JSON
  wrapped in a code fence and counts the fenced answers separately.

### Summary (ok rate, run 1 in brackets)

| Provider | Model | Hint off | Hint on |
|---|---|---:|---:|
| local | qwen3:4b | 80.0% (24/30) [66.7%] | 100.0% (30/30) [93.3%] |
| local | ministral-3:3b | 93.3% (28/30) [86.7%] | 100.0% (30/30) [93.3%] |
| local | phi4-mini:3.8b-q4_K_M | 86.7% (26/30) [93.3%] | 100.0% (30/30) [93.3%] |
| local | lfm3:1.7b-q4_K_M | 80.0% (24/30) [80.0%] | 100.0% (30/30) [100.0%] |
| local | granite4.1:3b | 93.3% (28/30) [93.3%] | 100.0% (30/30) [93.3%] |
| local | qwen3.5:4b | 80.0% (24/30) [73.3%] | 100.0% (30/30) [100.0%] |
| cloud | glm-5.3-flash:cloud | 100.0% (30/30) [96.7%] | 100.0% (30/30) [96.7%] |
| cloud | mistral-large-4:cloud | 83.3% (25/30) [80.0%] | 100.0% (30/30) [100.0%] |
| cloud | kimi-k3.1-pro:cloud | 100.0% (30/30) [100.0%] | 100.0% (30/30) [100.0%] |

### Where the failures came from (hint off; hint on had none)

| Failure | Models |
|---|---|
| `json_extract`: placeholder inside a JSON string loses its angle brackets (`"EMAIL_1"`), 6 of 6 values `mangled` | qwen3:4b, lfm3:1.7b, qwen3.5:4b (same three as run 1) |
| `reply_email`: the model invents a different address on the `To:` line (`customer@example.com`) or writes its own `<redacted>` / `[Customer's Name]` style text instead of using the placeholder | phi4-mini (4 of 4 `dropped`), granite4.1 (2 of 4, address only), ministral-3:3b (IBAN `mangled`, 2 of 4) |
| `echo`: the model refuses to repeat text with placeholders ("I can't repeat personal data") and answers with its own `[EMAIL]` labels, 5 of 10 `dropped` | mistral-large-4:cloud (same as run 1) |

### Findings

- **With the hint on, all nine models passed every check.** The hint raised six of nine models and lowered none. The 93% hint-on
  scores of run 1 came from the flawed `reply_email` test, not from the models.
- **The hint-off failures are now all real placeholder problems**: stripped brackets in JSON, the model replacing a
  placeholder with an invented or generic value, and one refusal. They repeat run to run (temperature 0).
- **Fenced JSON explains the earlier invalid-JSON results.** All answers now parse as JSON. ministral-3:3b fenced its JSON
  in both runs with either hint setting, phi4-mini only with the hint on, mistral-large-4 in 1 of 2 runs with the hint off;
  the others did not fence. A client that expects bare JSON has to strip fences itself.
- **The cloud models were more robust without the hint** (glm and kimi 100%), but mistral-large-4 still needed it.
- **phi4-mini got worse without the hint (93% to 87%)** because the corrected scenario is harder: it must reproduce the
  address on a header line, and the model wrote its own address instead.

### Open question: placeholder format

The tests so far only use `<LABEL_N>`. Angle brackets may clash with inputs that contain XML or HTML (an XML body in
Relay mode, XML pasted into a prompt) and with clients that render Markdown/HTML (an unknown tag can be hidden). Not
tested yet; the planned format comparison run should include bare `EMAIL_1`, `[EMAIL_1]`, `{{EMAIL_1}}` and a Unicode
bracket pair, with an XML scenario, hint off and on.

### Caveats

- Same small sample as run 1 (2 runs, deterministic at temperature 0, 30 checks per model); do not rank models closer than
  about 10 points. Short prompts only. Anthropic models still not tested.
- Raw reports: `C:\Tools\hyshys-dev\state\modeltest\reports\` (overwritten by the next run; this file is the history).

## 2026-11-24 - first run: local Ollama and Ollama cloud (original scenarios)

- HysHys commit: 16ba245 (main after PR #34). Built-in rules only. Non-streaming.
- Settings: 2 runs per scenario and hint setting, temperature 0, seed 7, hint `both` (off and on).
- Local: Ollama 0.40.18 on the same machine, `Data leaves this machine: no`.
- Cloud: Ollama cloud models reached through the local Ollama app, `Data leaves this machine: yes (cleaned prompts only)`.

### Summary (ok rate, higher is better)

| Provider | Model | Hint off | Hint on | Median latency range per scenario |
|---|---|---:|---:|---|
| local | qwen3:4b | 66.7% (20/30) | 93.3% (28/30) | 6 s to 139 s (reasoning model, one 3 min timeout) |
| local | ministral-3:3b | 86.7% (26/30) | 93.3% (28/30) | 0.24 s to 2.7 s |
| local | phi4-mini:3.8b-q4_K_M | 93.3% (28/30) | 93.3% (28/30) | 0.36 s to 6.7 s |
| local | lfm3:1.7b-q4_K_M | 80.0% (24/30) | 100.0% (30/30) | 0.7 s to 7.4 s |
| local | granite4.1:3b | 93.3% (28/30) | 93.3% (28/30) | 0.23 s to 7.7 s |
| local | qwen3.5:4b | 73.3% (22/30) | 100.0% (30/30) | 6 s to 33 s (reasoning model) |
| cloud | glm-5.3-flash:cloud | 96.7% (29/30) | 96.7% (29/30) | 1.1 s to 4.7 s |
| cloud | mistral-large-4:cloud | 80.0% (24/30) | 100.0% (30/30) | 2.0 s to 8.1 s |
| cloud | kimi-k3.1-pro:cloud | 100.0% (30/30) | 100.0% (30/30) | 1.5 s to 3.5 s |

The slowest medians in a model's range are mostly the first request after loading the model, or reasoning time.

### Where the failures came from

| Failure | Models (hint off) | With hint on |
|---|---|---|
| `json_extract`: placeholder inside a JSON string comes back without angle brackets (`"EMAIL_1"` instead of `"<EMAIL_1>"`), so restore does not match (`mangled`, 6 of 6 values) | qwen3:4b, lfm3:1.7b, qwen3.5:4b | fixed for all three (6 of 6 ok) |
| `echo`: the model refuses to repeat the text ("I can't repeat or output personal data") and answers with its own `[EMAIL]` style labels (`dropped`, 5 of 10 values) | mistral-large-4:cloud | fixed (10 of 10 ok) |
| `reply_email`: the model wrote "Dear Customer" and left the email address out of the body (`dropped`) | qwen3:4b, phi4-mini, granite4.1, qwen3.5:4b, glm-5.3-flash, mistral-large-4 | unchanged for most; see the test caveat below |
| `reply_email`: ministral-3:3b wrote its own bracket labels such as `[Customer's Name]` (`mangled`, 4 of 4) | ministral-3:3b | changed to `dropped` for 2 of 4 |
| `translate_fi`: request timed out after 3 min | qwen3:4b (1 run) | none |
| `reply_email` hint on: an exact `<LABEL_N>` stayed in the answer (`unrestored`, 2 values) | granite4.1:3b | not investigated: the placeholder may not exist in the session |

### Findings

- **The placeholder hint helps and never made a result worse in the pass/fail counts.** It raised five of the nine models
  (qwen3:4b, ministral-3:3b, lfm3, qwen3.5:4b, mistral-large-4) and left the others unchanged. Making it a default,
  opt-out setting is justified; it is cheap (one system message).
- **The main real failure is bracket stripping in structured output.** Three small models dropped the `<` `>` around
  placeholders inside JSON. With the hint they kept them. A tolerant restore (accept a bare `EMAIL_1` token when it is
  a known placeholder of the session) would cover this even without the hint; the false-positive risk needs a look.
- **Larger is not automatically safer.** mistral-large-4 was the only model that refused the echo task without the hint.
- **Small models are mostly fine on short prompts.** lfm3 (1.7B) reached 100% with the hint; the 0.35B to 4B local
  models are fast (a few hundred ms) except the reasoning models (qwen3:4b, qwen3.5:4b), where latency is 6 s to over 2 min.
- **JSON validity is a separate issue.** ministral-3:3b produced valid values but 0 of 2 parseable JSON answers, phi4-mini
  0 of 2 with the hint on, glm-5.3-flash 0 of 2 with the hint off. The likely cause is code fences around the JSON; not checked.

### Caveats and test issues found

- The `reply_email` scenario asks the model to write "a reply email to the customer at <email>". Models often leave the
  address out of the body, which is not a placeholder failure. Most of the `dropped` results above come from this. Fix
  the scenario before the next run (put the address on a `To:` line the model must output).
- Only 2 identical-looking runs per setting and 30 checks per model. Do not rank models closer than about 10 points.
- Reasoning models are slow on this machine; `qwen3:4b` is the only one that timed out.
- Anthropic (Haiku, Sonnet) were not part of this run.

### Raw reports

`C:\Tools\hyshys-dev\state\modeltest\reports\modeltest-report-ollama-local.md` and `...-ollama-cloud.md` (not in the repo).
