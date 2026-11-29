#!/usr/bin/env python3
"""Cross-check the HysHys validators against python-stdnum (developer tool).

Not part of the build or CI. python-stdnum is only an oracle here: nothing of it
is copied into the repository. Without the library the script says so and exits 0.

    pip install python-stdnum
    python scripts/cross-check-validators.py [-n 10000] [--seed 1] [name ...]

For each validator below it makes N candidates (valid numbers from the Go
generator, mutated copies of them, and random strings over the alphabet of the
number), asks `go run ./cmd/hyshys-packcheck -dump NAME` for the Go verdict and
python-stdnum for the other, and prints every disagreement. Exit code 1 when
there is any. A disagreement is a question, not a verdict: stdnum may be
stricter or looser by design (see docs/VALIDATOR_CROSSCHECK.md).
"""
import argparse
import importlib
import json
import random
import subprocess
import sys

DIGITS = "0123456789"
ALNUM = DIGITS + "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

# name -> (our validator, its params, python-stdnum module, function, alphabet)
CASES = {
    "luhn": ("luhn", {"length": [8, 19]}, "stdnum.luhn", "is_valid", DIGITS),
    "iso7064_mod11_10": ("iso7064_mod11_10", {"length": 11}, "stdnum.hr.oib", "is_valid", DIGITS),
    "mod97_digits": ("mod97", {"length": [6, 20]}, "stdnum.iso7064.mod_97_10", "is_valid", DIGITS),
    "check_letter_table": (
        "check_letter_table",
        {"modulus": 23, "table": "TRWAGMYFPDXBNJZSQVHLCKE", "length": 9},
        "stdnum.es.dni", "is_valid", DIGITS + "TRWAGMYFPDXBNJZSQVHLCKE",
    ),
    "iban": ("iban", {}, "stdnum.iban", "is_valid", ALNUM),
    "lei": ("lei", {}, "stdnum.lei", "is_valid", ALNUM),
    "bic": ("bic", {}, "stdnum.bic", "is_valid", ALNUM),
    "rf_reference": ("rf_reference", {}, "stdnum.iso11649", "is_valid", ALNUM),
}


def go(args, stdin=None):
    r = subprocess.run(
        ["go", "run", "./cmd/hyshys-packcheck"] + args,
        input=stdin, capture_output=True, text=True,
    )
    if r.returncode != 0:
        sys.exit("go run failed: " + r.stderr.strip())
    return r.stdout


def mutate(rng, s, alphabet):
    if not s:
        return s
    i = rng.randrange(len(s))
    kind = rng.randrange(5)
    if kind == 0:  # change one character
        return s[:i] + rng.choice(alphabet) + s[i + 1:]
    if kind == 1 and len(s) > 1:  # swap two neighbours
        j = min(i, len(s) - 2)
        return s[:j] + s[j + 1] + s[j] + s[j + 2:]
    if kind == 2:  # drop one
        return s[:i] + s[i + 1:]
    if kind == 3:  # insert one
        return s[:i] + rng.choice(alphabet) + s[i:]
    return s.lower() if kind == 4 and rng.random() < 0.2 else s[:i] + rng.choice(alphabet) + s[i + 1:]


def candidates(rng, name, ours, params, alphabet, n):
    pj = json.dumps(params)
    base = go(["-dump", ours, "-params", pj, "-gen", str(n // 4), "-seed", str(rng.randrange(1 << 30))]).split()
    out = list(base)
    out += [mutate(rng, rng.choice(base), alphabet) for _ in range(n // 2)]
    while len(out) < n:
        out.append("".join(rng.choice(alphabet) for _ in range(rng.randrange(5, 30))))
    return out[:n]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("names", nargs="*", help="validators to check (default: all of %s)" % ", ".join(CASES))
    ap.add_argument("-n", type=int, default=10000, help="candidates per validator")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--max-shown", type=int, default=20, help="disagreements printed per validator")
    a = ap.parse_args()

    try:
        importlib.import_module("stdnum")
    except ImportError:
        print("python-stdnum is not installed (pip install python-stdnum): nothing to compare.")
        return 0

    rng = random.Random(a.seed)
    bad = 0
    for name in a.names or CASES:
        if name not in CASES:
            sys.exit("unknown validator %r; known: %s" % (name, ", ".join(CASES)))
        ours, params, mod, fn, alphabet = CASES[name]
        try:
            oracle = getattr(importlib.import_module(mod), fn)
        except (ImportError, AttributeError) as e:
            print("%-20s skipped (%s)" % (name, e))
            continue
        cands = candidates(rng, name, ours, params, alphabet, a.n)
        verdicts = {}
        for line in go(["-dump", ours, "-params", json.dumps(params)], "\n".join(cands) + "\n").splitlines():
            c, _, v = line.rpartition("\t")
            verdicts[c] = v == "1"
        diffs = []
        for c in cands:
            try:
                theirs = bool(oracle(c))
            except Exception:  # stdnum raises for some inputs; that is a "no"
                theirs = False
            if verdicts.get(c) != theirs:
                diffs.append((c, verdicts.get(c), theirs))
        accepted = sum(1 for c in cands if verdicts.get(c))
        print("%-20s %6d candidates, %5d accepted by us, %d disagreements" % (name, len(cands), accepted, len(diffs)))
        for c, ours_v, theirs_v in diffs[: a.max_shown]:
            print("    %-36s ours=%-5s stdnum=%s" % (c, ours_v, theirs_v))
        bad += len(diffs)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
