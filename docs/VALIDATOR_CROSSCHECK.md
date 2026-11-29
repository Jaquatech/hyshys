# Cross-checking the validators against python-stdnum

The validators in `internal/rules/validators` are written from the published algorithms
(`research/europe/02-identifier-catalog.md`). To catch slips, a developer script compares them with
[python-stdnum](https://arthurdejong.org/python-stdnum/) on random numbers. The library is only an **oracle**:
none of its code is copied here (it is LGPL), it is not a dependency, and the script is not part of the build or CI.

## Run it

```
pip install python-stdnum
python scripts/cross-check-validators.py            # all validators, 10,000 candidates each
python scripts/cross-check-validators.py iban lei   # some of them
python scripts/cross-check-validators.py -n 2000 --seed 7 --max-shown 50
```

Run it from the repository root (it calls `go run ./cmd/hyshys-packcheck`). Without python-stdnum it prints a
note and exits 0. With it, the exit code is 1 when any candidate disagrees.

For each validator the script makes N normalised candidates: a quarter are valid numbers from the Go generator, half
are mutated copies of them (one character changed, two swapped, one dropped or added), the rest are random strings
over the alphabet of the number. Both sides answer yes or no and every difference is printed:

```
iban                  10000 candidates,  2500 accepted by us, 0 disagreements
bic                   10000 candidates,  ...
    DEUTXKFF                             ours=True  stdnum=False
```

## Reading a disagreement

A disagreement is a question, not a verdict. Known reasons for a difference:

- stdnum is stricter or looser by design: for example its BIC country list, or the IBAN countries it knows (we use the
  50 entries of `research/europe/data/iban-lengths.csv`, copied into `iban_data.go`).
- stdnum checks more than the algorithm (a date inside a national number, a structure per country). Our primitives
  split these (`date_in_id` is separate from `weighted_mod`), so only the checksum-only validators are compared.
- Normalisation: candidates are sent as they are, in capitals, without spaces; stdnum may compact them first.

Decide from the official standard which side is right. If ours is wrong, fix it and add the number to the table test.

## The command it uses

`go run ./cmd/hyshys-packcheck -dump NAME [-params JSON]` reads one candidate per line on stdin and prints
`candidate<TAB>1` (accepted) or `<TAB>0`. With `-gen N [-seed S]` it prints N numbers from the validator's generator
instead. Both flags also work with the double dash (`--dump`).

## Generators

Every validator has a generator (`validators.Generate(name, rng, params)` or `Generator` for many numbers): it picks
digits, computes the check and returns a number the validator accepts. The same seed gives the same numbers. Tests
use them (1,000 per validator must be accepted, and changing one digit must be rejected in at least 85 percent of the
cases), and the evaluation generator (eu10) will.
