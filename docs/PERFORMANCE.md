# Large-body performance

How the rule engine, the session store and the live proxy behave with large prompts (tens of KB up to
5 MB, many matches, many placeholders). The "Before p6b" results are measurement only. The p6b change
(linear overlap check in the rule engine, cached replacer in `Session.Restore`) is measured in "After p6b".
Behaviour is unchanged. All data in the benchmarks is fictional and generated in code.

Densities: `sparse` is one PII line per 10 KB, `dense` is one PII line per 200 bytes. Each PII line holds
one email, one IPv4, one IBAN, one phone and one secret assignment (five matches).

## How to run

```sh
go test ./internal/rules ./internal/session ./internal/proxy -run '^$' -bench Large -benchmem -timeout 600s
```

The session benchmarks are named `*Many`, so they need their own filter (`-bench 'Large|Many'` runs everything
in one go). Benchmarks never run under plain `go test`.

The correctness tests run in the normal suite and are quick:

- `TestFindLargeDenseMatchCount` (`internal/rules`): 1 MB dense, exactly 5 matches per PII line, no overlaps,
  sorted. About 0.7 s.
- `TestLiveLargeRoundTrip` (`internal/proxy`): 1 MB dense through the live handler and an echoing upstream. The
  upstream sees no fictional value; the reply restores the original text exactly. About 0.8 s.
- `TestFindMatchesReference` (`internal/rules`): 200 random texts built from PII fragments, checked against the
  old quadratic algorithm (kept in the test file as `findReference`). `Find` and `FindDetailed` must return the
  same matches and the same per-rule counts.

## Results

### Before p6b

Measured on this machine: Intel Core i7-14700KF (28 threads), Windows, Go 1.27.4, default `-benchtime`
(one run, `-benchmem`). Expect noise of several percent between runs.

MB/s is the input size (the text for the engine and session benchmarks, the request body for the proxy).

| Benchmark | Size | ns/op | MB/s | B/op | allocs/op |
|---|---|---:|---:|---:|---:|
| `FindLarge` | 100KB/sparse | 25,283,035 | 4.05 | 18,062 | 164 |
| `FindLarge` | 100KB/dense | 33,375,438 | 3.07 | 968,937 | 5,749 |
| `FindLarge` | 1MB/sparse | 258,175,050 | 4.05 | 165,238 | 1,216 |
| `FindLarge` | 1MB/dense | 649,162,850 | 1.62 | 14,068,932 | 57,938 |
| `FindLarge` | 5MB/sparse | 1,295,168,200 | 4.05 | 983,832 | 5,803 |
| `FindLargeClean` | 1MB (no PII) | 5,050,184 | 207.63 | 24 | 1 |
| `FindLargeClean` | 5MB (no PII) | 24,886,459 | 210.67 | 24 | 1 |
| `PlaceholderMany` | 10,000 distinct values | 4,081,878 | n/a | 3,545,834 | 29,918 |
| `RestoreMany` | ~500 KB, all 10,000 placeholders in text | 2,753,730 | 192.06 | 4,218,897 | 21,012 |
| `RestoreMany` | ~500 KB, no placeholders in text (session holds 10,000) | 6,193,208 | 82.67 | 3,432,446 | 21,011 |
| `LiveLarge` | 100KB/dense body | 40,874,567 | 2.54 | 6,196,620 | 8,431 |
| `LiveLarge` | 1MB/dense body | 701,568,150 | 1.52 | 70,464,264 | 80,477 |

The largest single iteration (5 MB sparse, about 1.3 s) is far below the 60 s limit, so no benchmark was
reduced in size.

### After p6b

Same machine, same command, one run with `-benchmem`. The `RestoreMany` rows are now named by their
sub-benchmark (`text_has_all_placeholders`, `text_has_no_placeholders`); the text and size are unchanged.

| Benchmark | Size | ns/op | MB/s | B/op | allocs/op |
|---|---|---:|---:|---:|---:|
| `FindLarge` | 100KB/sparse | 25,323,111 | 4.04 | 30,358 | 181 |
| `FindLarge` | 100KB/dense | 30,088,446 | 3.40 | 1,397,788 | 5,780 |
| `FindLarge` | 1MB/sparse | 257,760,350 | 4.05 | 280,578 | 1,266 |
| `FindLarge` | 1MB/dense | 312,844,825 | 3.35 | 17,046,244 | 57,978 |
| `FindLarge` | 5MB/sparse | 1,296,634,500 | 4.04 | 1,418,584 | 5,872 |
| `FindLargeClean` | 1MB (no PII) | 5,030,422 | 208.45 | 0 | 0 |
| `FindLargeClean` | 5MB (no PII) | 24,926,993 | 210.33 | 0 | 0 |
| `PlaceholderMany` | 10,000 distinct values | 4,200,779 | n/a | 3,545,787 | 29,917 |
| `RestoreMany` | ~500 KB, all 10,000 placeholders in text | 2,026,631 | 260.97 | 1,822,838 | 40 |
| `RestoreMany` | ~500 KB, no `<` in text (session holds 10,000) | 9,477 | 54,023.77 | 0 | 0 |
| `LiveLarge` | 100KB/dense body | 37,339,547 | 2.79 | 6,342,406 | 6,303 |
| `LiveLarge` | 1MB/dense body | 362,524,067 | 2.94 | 72,003,360 | 58,452 |

Only one run per benchmark, and the 1 MB and 5 MB runs take four or fewer iterations, so expect noise of
several percent. `PlaceholderMany` moved by about 3% with no change to its code, which gives a rough idea of the noise.

### After fx09

Concurrent candidate search (texts of 32 KiB and more run each rule's regex in up to `GOMAXPROCS`
goroutines; the priority merge stays sequential) and anchor windows for `email` (`@`) and `ipv4` (`.` with a
digit on each side). Same command, one run with `-benchmem`. Machine: Intel Core i7-14700KF (20 cores,
28 threads, `GOMAXPROCS` 28), Windows 10, Go 1.27.4. Compare with the same rows of "After p6b" (same machine).

| Benchmark | Size | ns/op | MB/s | B/op | allocs/op |
|---|---|---:|---:|---:|---:|
| `FindLarge` | 100KB/sparse | 5,797,953 | 17.66 | 49,346 | 273 |
| `FindLarge` | 100KB/dense | 7,250,529 | 14.12 | 1,632,705 | 8,972 |
| `FindLarge` | 1MB/sparse | 58,766,932 | 17.77 | 371,492 | 1,928 |
| `FindLarge` | 1MB/dense | 69,402,250 | 15.11 | 18,505,315 | 89,544 |
| `FindLarge` | 5MB/sparse | 289,883,250 | 18.09 | 1,600,162 | 8,939 |
| `FindLargeClean` | 1MB (no PII) | 1,153,008 | 909.43 | 1,273 | 16 |
| `FindLargeClean` | 5MB (no PII) | 5,388,078 | 973.05 | 1,285 | 16 |
| `LiveLarge` | 100KB/dense body | 14,344,290 | 7.25 | 6,669,070 | 9,512 |
| `LiveLarge` | 1MB/dense body | 117,452,444 | 9.06 | 77,065,574 | 90,026 |

`FindLarge 1MB/sparse` is about 4.4 times faster (258 ms to 59 ms), `1MB/dense` about 4.5 times (313 ms to 69 ms).
Wall time is now the slowest single rule (`secret_assign`, about 43 ms on 1 MB), so the anchor windows mostly save CPU
(email and ipv4 no longer scan the whole text) rather than wall time on a machine with free cores. The windows are
widened from each anchor over bytes that can be part of a match, so a match never crosses a window edge and the result
equals a full scan (see `windowSpans`). The race detector needs cgo and a C compiler, which this machine does not have;
run `go test -race ./internal/rules` where one is available.

## Unknown-secret post rules (st03)

`go test ./internal/rules -run XXX -bench SecretUnknown` runs `secret_unknown` (strict) and `secret_unknown_any` (loose)
alone on 1 MB of multilingual prose with no secrets (`BenchmarkSecretUnknown1MB`, `BenchmarkSecretUnknownAny1MB`;
the prose is dense in words of 12 or more letters, so it is a hard case). On the i7-14700KF: strict about 20.5 ms
(3 allocations), loose about 53 ms (about 315,000 allocations, almost all inside the tokenizer). The targets, relaxed
by the owner, are at most 25 ms (strict) and 60 ms (loose) per 1 MB of prose; measured, rounded up: 21 ms and 53 ms.
The 2.0 threshold was not tuned to fit. The strict rule checks the key word before it
tokenizes, so its cost is the scan and the key word lookup; the loose rule tokenizes every candidate.

### Password symbols (st04b)

Candidates are now wide runs (the candidate characters plus `! # $ % ^ & * @ ~`); a run with symbols is flagged
whole when it or one of its plain segments is. Same machine, same day, 1 MB of prose, 3 runs each:

| | before | after |
|---|---|---|
| strict | 20.3 ms | 21.8 ms |
| loose | 79.5 ms | 81.8 ms |

Strict stays under the 25 ms limit. **Loose is over the 60 ms limit, but it was already 79.5 ms before this change
on this machine today** (the 53 ms above was measured earlier); the change adds about 3 %. Allocations are
unchanged (279,847 loose), all in the tokenizer.

## Findings

- **Dense PII is linear now.** The quadratic `overlaps` scan is gone. Each rule now merges its accepted
  candidates into the accepted list in one sweep, so a rule costs O(accepted + candidates). From 100 KB to 1 MB
  dense the run takes 10.4 times as long for 10 times the input (it was 19 times before). The 1 MB dense run went
  from 649 ms to 313 ms, and the live 1 MB dense request from 702 ms to 363 ms. Each rule still walks the accepted
  list once, so the total is linear in text size for the fixed set of twelve builtin rules. I did not profile
  again, so I cannot say what share of the 313 ms is still matching.
- **Dense runs allocate more bytes than before.** `FindLarge` 1 MB dense allocates 17.0 MB (was 14.1 MB), and
  sparse 281 KB (was 165 KB). Each rule builds an `added` slice and the accepted list grows by `append`. The
  allocation count is about the same. Reusing one buffer across rules would fix this; I did not do it.
- **Regex matching still dominates when any PII is present.** Clean prose runs at about 210 MB/s because the
  prefilters skip the regexes. Text that passes the prefilters runs at about 4 MB/s, even when the PII is sparse.
  Sparse 5 MB still takes about 1.3 s. I did not profile per rule, so the cost cannot yet be split by detector.
- **The live path still allocates about 70 times the body size.** A 1 MB request allocates about 72 MB in
  58,000 allocations, almost unchanged. The rule engine is now a small part of that (about 17 MB). The rest comes
  from the request and reply handling (JSON decoding into maps and re-encoding), which I did not profile.
- **`Restore` no longer rebuilds its replacer on every call.** The replacer is cached on the session and dropped
  only when a new placeholder is added. With all 10,000 placeholders in the text, a call takes 2.0 ms instead of
  2.8 ms, and allocates 40 times instead of 21,012 times. The remaining 1.8 MB is the output string. Text without
  a `<` returns at once (9 µs for 500 KB instead of 6.2 ms).
- **Placeholder creation is still linear.** 10,000 new placeholders take about 4 ms (about 0.4 µs each, 3 allocations
  each, mostly `fmt.Sprintf`). This was not in scope for p6b.

The p6b change does not change any output: the reference test in `internal/rules` checks the new engine against
the old algorithm on 200 random texts, and the session tests cover the cache invalidation and concurrent use.
The next steps are to profile the live path's allocations and to reuse the per-rule buffer.

## Spec rules (eu01b)

`BenchmarkFindWithSpecs` (`internal/rules/spec/bench_test.go`) runs `Find` with the built-in rules alone (`builtin`) and
with 50 copies of the `es.dni` spec inserted before `name` (`specs50`), on 4 KB and 1 MB of prose, clean and with PII
(4 KB: one PII line per 1 KB; 1 MB: one per 10 KB). The PII line holds a valid DNI, so the spec prefilter passes there.
Run: `go test ./internal/rules/spec -run xxx -bench BenchmarkFindWithSpecs -benchtime 200ms`.

| Text | builtin | specs50 | Allocations (builtin / specs50) |
|---|---|---|---|
| 4 KB clean | 144 µs | 279 µs | 93 / 93 |
| 4 KB with PII | 1.02 ms | 5.3 ms | 213 / 867 |
| 1 MB clean | 37.4 ms | 40.7 ms | 21,480 / 21,499 |
| 1 MB with PII | 44.2 ms | 168 ms | 24,252 / 35,180 |

Single short run on a desktop machine, so read the ratios, not the digits. The prefilter derived from `\b\d{8}[- ]?...`
is "at least 8 digits in the text"; on clean prose it skips all 50 copies, and 1 MB costs about 9% more. When the
text has digits, each copy runs its regex: 50 copies make 1 MB with PII about 3.8 times slower, which is the cost
a pack of that size would have. The 4 KB clean case shows 2x because the whole run is only 144 µs, so the 50 prefilter calls
(each scans the text for digits) are a visible share of it. I did not profile this further.

## Country packs (eu03b)

All 8 country packs (DE, FR, NL, ES, IT, PL, SE, FI: 42 rules) enabled next to the built-in rules on 1 MB, strict
profile. `BenchmarkCountryPacks` (`internal/rules/packs/bench_test.go`). Run:
`go test ./internal/rules/packs -run xxx -bench BenchmarkCountryPacks -benchtime 20x -count 5`.
Medians of 5 runs, same machine:

| Text | Built-in only | With 8 packs | Added |
|---|---|---|---|
| 1 MB clean prose (no digits) | 38.1 ms | 44.5 ms | +6.4 ms |
| 1 MB prose, one PII line per 10 KB | 43.7 ms | 153.9 ms | +110 ms |
| 1 MB prose full of numbers (dates, versions, order numbers), no PII | 83.9 ms | 182.8 ms | +99 ms |

The task limit was 60 ms. Prefilters were added once (`internal/rules/spec/prefilter.go`): besides the literal or
digit-count prefilter of `rules.PrefilterFromPattern`, a spec whose every match holds a run of at least 4 digits gets a
check for such a run (`hasDigitRun`, which looks at every n-th byte only). A first run on a text with digits in every
sentence, before this check, added about 90 ms; the check cannot help there because digit runs are everywhere, and it does
not help when real PII is present either, since the PII line itself is a digit run. So the limit is **not met** for text
with digits: it is met only for text without digit runs (+6.4 ms). The cost is the regex scan itself: each pack rule that
passes its prefilter scans the 1 MB at about 40 MB/s (about 25 ms of CPU per rule, spread over the cores). Cutting it
further needs the anchor windows that `email` and `ipv4` have (`Rule.Anchor`, `internal/rules`), which is outside this
task. Not loaded into the proxy yet, so no request pays this today.

The table above is the "before" of perf01 (windows). Run again before the change on the machine used for the table
below: added time +7.1 ms (clean), +83.7 ms (PII), +80.1 ms (numbers); the machine was faster than the first one.

### Pack rule windows (perf01)

A compiled spec rule now carries `Rule.Windows` (`internal/rules/windows.go`, `WindowsFromPattern`). From the parsed
pattern (`regexp/syntax`) it derives the bytes a match can hold, the minimum match length and the minimum number of
digits. In a text of 32 KiB or more `Find` and `FindDetailed` find the maximal runs of those bytes, skip runs that are
too short or hold too few digits, and run the regex only on the other runs, each with one byte of context on each side
(so `\b` sees the same neighbour as in the full text); touching windows are merged. The spans are identical to
`Re.FindAllStringIndex`. When the analysis is not certain the rule keeps the full scan: a class or literal that can
match a non-ASCII rune (also through case folding: `(?i)[A-Z]` matches U+212A and U+017F), `.`, a negated class, `^`,
`$`, `\A`, `\z`, a pattern that can match nothing or the empty string, or an unknown operator. Of the embedded pack specs
only three have no windows: `de.handelsregister` and `fr.rcs` (`\p{L}` and non-ASCII capitals in the pattern) and
`es.nie` (`(?i)` with `[A-Z]`, which also matches U+212A).

Same machine, medians of 5 runs (`-benchtime 20x -count 5`), strict profile, 1 MB. "Packs" is the built-in rules
plus the 8 country packs; "All" is the built-in rules plus eu-core and all 8 country packs (no target).

| Text | Built-in only | With 8 packs | Added | All packs (eu-core + countries) | Added |
|---|---|---|---|---|---|
| 1 MB clean prose (no digits) | 37.4 ms | 39.2 ms | +1.8 ms | 39.8 ms | +2.4 ms |
| 1 MB prose, one PII line per 10 KB | 43.4 ms | 52.3 ms | +8.9 ms | 53.0 ms | +9.6 ms |
| 1 MB prose full of numbers, no PII | 94.0 ms | 117.0 ms | +23.0 ms | 121.3 ms | +27.3 ms |

The limit of 60 ms is **met** on all three texts (before: +7.1, +83.7, +80.1 ms). The differential tests
(`internal/rules/windows_test.go`, `internal/rules/packs/windows_test.go`) compare the windowed spans with a full scan
for every spec, and also check that a window cut one byte short would be noticed.

## IBAN rule (eu02b)

`keepIBAN` now calls the registry `iban` validator (country in the table, registry length, BBAN structure, mod 97)
instead of its own generic length and mod 97 code. `BenchmarkIBANRule` (`internal/rules/detectors_test.go`) runs `Find`
with the iban rule alone on 1 MB (sparse: one PII line per 10 KB; dense: one per 200 bytes); `BenchmarkKeepIBAN` is one
check on a grouped candidate. Run: `go test ./internal/rules -run xxx -bench 'IBANRule|KeepIBAN'`.
Same machine and settings before and after (the "before" `keepIBAN` was timed from a copy of the old function).

| Benchmark | Before | After | Change |
|---|---|---|---|
| IBAN rule, 1 MB sparse | 23.74 ms | 23.95 ms | +0.9% |
| IBAN rule, 1 MB dense | 29.38 ms | 29.68 ms | +1.0% |
| `keepIBAN`, one candidate | 163 ns | 179 ns | +10% |
| All rules, `FindLarge/1MB/sparse` | 79.6 ms | 79.6 ms | 0% |
| All rules, `FindLarge/1MB/dense` | 93.1 ms | 93.2 ms | +0.1% |

Means of 3 to 5 runs. The one-candidate check is slower by about 16 ns because it now also tests the BBAN structure.

The limit was +10% on the 1 MB benchmark; it is met with a wide margin because the regex scan, not the check, is
the cost, and most candidates are rejected by the structure test before the mod 97 loop. Allocations per run are
unchanged. The new check itself allocates nothing on the reject path (tested with `testing.AllocsPerRun`).

## Context step (eu04)

`BenchmarkContextStep` (`internal/rules/packs`): 1 MB of keyword-free prose with 10,000 digit strings (the valid
vectors of the eight country packs, so they pass the regex and validator and reach the context step), the country packs
in the balanced profile in front of `name`, against the same spec rules with `Rule.Context` removed.

| | no context | with context |
|---|---|---|
| `Find`, 1 MB, 10,000 digit strings | 182 ms | 168 ms (-7%) |

Means of 3 runs of 20 iterations on an i7-14700KF. The context step costs nothing measurable here: the windows are read
only around the candidates that passed the validator, and the rejected ones are never merged into the accepted list,
which is cheaper than accepting them. The limit was +15%. The scan cost of the spec rules themselves (about 170 ms,
see above) is unchanged and out of scope.

`BenchmarkNear` against `BenchmarkNearRegexp` (`internal/rules/context`) chose the matcher: an Aho-Corasick automaton
takes about 1.3 us per call with no allocation, one alternation RE2 on the folded window about 10.5 us with 6
allocations (60 keywords, windows of about 70 bytes).

## Event log (fx18)

`BenchmarkEventLogParallel` (`internal/store/eventqueue_test.go`) writes one event per call with `RunParallel` on a
real SQLite file database in a temporary directory. `direct` calls `Store.LogEvent` (one transaction per event, the
old request path); `queued` calls `EventQueue.LogEvent` (the request only queues the event, one writer stores up to
100 events per transaction). The timer includes the writer: the queued run ends with `Close`, which waits until every
queued event is stored. Run: `go test ./internal/store -run '^$' -bench EventLogParallel -benchmem`.

`SetParallelism(50)` starts 50 goroutines per `GOMAXPROCS`, so this machine ran 1,400 goroutines (28 x 50), not 50.
Machine: Intel Core i7-14700KF (20 cores, 28 threads, `GOMAXPROCS` 28), Windows 10, Go 1.27.4. One run, `-benchmem`.

| Benchmark | ns/op | Events per second (1e9 / ns/op) | B/op | allocs/op |
|---|---:|---:|---:|---:|
| `EventLogParallel/direct` | 3,804,019 | about 263 | 2,685 | 57 |
| `EventLogParallel/queued` | 55,786 | about 17,900 | 2,069 | 41 |

`ns/op` is the wall time divided by the number of events, so it is the cost per event for the whole process, not the
time one request waits. The queued run is about 68 times faster per event. The per-request wait is only the send on the
queue, which is not measured separately here. Each write is one `events` row with its `event_rules` rows, so the queue
saves the per-event commit, not the rows. The queue holds 1,000 events; when it is full `LogEvent` blocks, so a burst
longer than the queue slows requests down to the writer's speed. One run only: expect noise of several percent.
