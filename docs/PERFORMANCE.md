# Large-body performance

How the rule engine, the session store and the live proxy behave with large prompts (tens of KB up to
5 MB, many matches, many placeholders). This is measurement only: no behaviour was changed. All data in the
benchmarks is fictional and generated in code.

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

## Results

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

## Findings

- **Dense PII is superlinear.** `overlaps` in `internal/rules/rules.go` checks each candidate match against every
  match accepted so far, so the cost grows with the square of the match count. Going from 100 KB to 1 MB dense
  makes the run about 19 times slower for 10 times the input. A CPU profile of the 1 MB dense run puts 46% of the
  time in `overlaps`. Sparse text stays linear (10 times the input, 10 times the time from 100 KB to 1 MB,
  5 times from 1 MB to 5 MB).
- **Regex matching dominates when any PII is present.** Clean prose runs at about 208 MB/s because the
  prefilters skip the regexes. Text that passes the prefilters runs at about 4 MB/s, even when the PII is sparse.
  The profile attributes most of the rest of the time to `regexp` matching. I did not profile per rule.
- **Live 1 MB dense is almost all matching.** About 650 of the 700 ms per request is the `FindLarge` 1 MB dense
  cost; the rest is JSON handling and the session work.
- **The live path allocates about 70 times the body size.** A 1 MB request allocates about 70 MB in 80,000 allocations.
  `Find` accounts for about 14 MB of that. The rest comes from the request and reply handling (JSON decoding into
  maps and re-encoding), which I did not profile.
- **`Restore` rebuilds its replacer on every call.** Each call builds a `strings.Replacer` from all session
  placeholders: about 21,000 allocations and 3.4 MB, even when the text holds no placeholder. Text without
  placeholders restores more slowly (83 MB/s) than text full of them (192 MB/s); I did not look into why.
- **Placeholder creation is linear.** 10,000 new placeholders take about 4 ms (about 0.4 µs each, 3 allocations
  each, mostly `fmt.Sprintf`).

Nothing here changes behaviour. The next step is to decide whether the `overlaps` check and the per-call
replacer are worth fixing before the real-model tests, and to profile the live path's allocations.
