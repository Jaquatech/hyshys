package validators

import (
	"fmt"
	"math/rand"
	"strconv"
	"strings"
)

func init() {
	Register("luhn", newLuhn)
	Register("weighted_mod", newWeightedMod)
	Register("check_letter_table", newCheckLetterTable)
	RegisterGenerator("luhn", genLuhn)
	RegisterGenerator("weighted_mod", genWeightedMod)
	RegisterGenerator("check_letter_table", genCheckLetterTable)
}

// newCheckLetterTable: the digits before the last character are read as a
// number n and the last character must be table[n mod modulus] (ES DNI:
// modulus 23, table "TRWAGMYFPDXBNJZSQVHLCKE"). Parameters: modulus, table (one
// ASCII character per remainder), length (optional total length including the
// letter). An all-zero number is rejected, as is a single repeated character.
func newCheckLetterTable(p Params) (Func, error) {
	if err := p.Unknown("modulus", "table", "length"); err != nil {
		return nil, err
	}
	mod, err := p.Int("modulus", 0)
	if err != nil {
		return nil, err
	}
	table, err := p.String("table", "")
	if err != nil {
		return nil, err
	}
	length, err := p.Int("length", 0)
	if err != nil {
		return nil, err
	}
	if mod < 2 {
		return nil, fmt.Errorf("param \"modulus\" must be at least 2")
	}
	if len(table) != mod {
		return nil, fmt.Errorf("param \"table\" must have exactly %d characters", mod)
	}
	for i := 0; i < len(table); i++ {
		if table[i] >= 0x80 {
			return nil, fmt.Errorf("param \"table\" must be ASCII")
		}
	}
	if p.Has("length") && length < 2 {
		return nil, fmt.Errorf("param \"length\" must be at least 2")
	}
	return func(s string) bool {
		n := len(s)
		if n < 2 || (length > 0 && n != length) || repeated(s) {
			return false
		}
		r, zero := 0, true
		for i := 0; i < n-1; i++ {
			c := s[i]
			if c < '0' || c > '9' {
				return false
			}
			if c != '0' {
				zero = false
			}
			r = (r*10 + int(c-'0')) % mod
		}
		return !zero && s[n-1] == table[r]
	}, nil
}

// genCheckLetterTable: random digits (not all zero) plus the table letter.
// Without "length" the number is 9 characters long, like the DNI.
func genCheckLetterTable(p Params) (GenFunc, error) {
	if _, err := newCheckLetterTable(p); err != nil {
		return nil, err
	}
	mod, _ := p.Int("modulus", 0)
	table, _ := p.String("table", "")
	length, _ := p.Int("length", 9)
	return func(rng *rand.Rand) string {
		for {
			digits := randDigits(rng, length-1)
			r := 0
			for i := 0; i < len(digits); i++ {
				r = (r*10 + int(digits[i]-'0')) % mod
			}
			s := digits + string(table[r])
			if strings.Trim(digits, "0") != "" && !repeated(s) {
				return s
			}
		}
	}, nil
}

// newLuhn: {"length":[min,max]} (or one number for an exact length; omitted =
// any length of at least 2). Digits only, never one repeated digit.
func newLuhn(p Params) (Func, error) {
	if err := p.Unknown("length"); err != nil {
		return nil, err
	}
	lo, hi := 2, 1<<30
	l, err := p.Ints("length")
	if err != nil {
		return nil, err
	}
	switch len(l) {
	case 0:
	case 1:
		lo, hi = l[0], l[0]
	case 2:
		lo, hi = l[0], l[1]
	default:
		return nil, fmt.Errorf("param \"length\" takes one or two numbers")
	}
	if lo < 2 || hi < lo {
		return nil, fmt.Errorf("param \"length\" must satisfy 2 <= min <= max")
	}
	return func(s string) bool {
		if len(s) < lo || len(s) > hi || repeated(s) {
			return false
		}
		sum, double := 0, false
		for i := len(s) - 1; i >= 0; i-- {
			c := s[i]
			if c < '0' || c > '9' {
				return false
			}
			d := int(c - '0')
			if double {
				d *= 2
				if d > 9 {
					d -= 9
				}
			}
			sum += d
			double = !double
		}
		return sum%10 == 0
	}, nil
}

// genLuhn: random digits plus the Luhn check digit; the length is drawn from
// the range (16 when none is given).
func genLuhn(p Params) (GenFunc, error) {
	if _, err := newLuhn(p); err != nil {
		return nil, err
	}
	lo, hi, _ := lengthRange(p)
	return func(rng *rand.Rand) string {
		for {
			n := pickLength(rng, lo, hi, 16)
			s := randDigits(rng, n-1)
			s += string(rune('0' + luhnCheckDigit(s)))
			if !repeated(s) {
				return s
			}
		}
	}, nil
}

// luhnCheckDigit is the digit that makes payload+digit pass the Luhn check.
func luhnCheckDigit(payload string) int {
	sum, double := 0, true
	for i := len(payload) - 1; i >= 0; i-- {
		d := int(payload[i] - '0')
		if double {
			d *= 2
			if d > 9 {
				d -= 9
			}
		}
		sum += d
		double = !double
	}
	return (10 - sum%10) % 10
}

// wmParams are the parsed parameters of weighted_mod.
type wmParams struct {
	weights []int
	mod     int
	checkAt int // index of the check character
	n       int // total string length
	result  string
	mapping map[string]string
}

func parseWeightedMod(p Params) (wmParams, error) {
	var w wmParams
	if err := p.Unknown("weights", "mod", "check_at", "result", "map"); err != nil {
		return w, err
	}
	var err error
	if w.weights, err = p.Ints("weights"); err != nil {
		return w, err
	}
	if len(w.weights) == 0 {
		return w, fmt.Errorf("param \"weights\" is required")
	}
	if w.mod, err = p.Int("mod", 0); err != nil {
		return w, err
	}
	if w.mod < 2 {
		return w, fmt.Errorf("param \"mod\" must be at least 2")
	}
	if w.checkAt, err = p.Int("check_at", -1); err != nil {
		return w, err
	}
	w.n = len(w.weights) + 1
	if w.checkAt < 0 {
		w.checkAt += w.n
	}
	if w.checkAt < 0 || w.checkAt >= w.n {
		return w, fmt.Errorf("param \"check_at\" is outside the %d-character string", w.n)
	}
	if w.result, err = p.String("result", "mod"); err != nil {
		return w, err
	}
	switch w.result {
	case "mod", "11-mod", "mod%10":
	default:
		return w, fmt.Errorf("param \"result\" must be mod, 11-mod or mod%%10")
	}
	w.mapping, err = p.StringMap("map")
	return w, err
}

// expect computes the check character from the payload of s (the character at
// checkAt is ignored). ok is false when the payload holds a non-digit or the
// result is not a single character.
func (w wmParams) expect(s string) (byte, bool) {
	sum, wi := 0, 0
	for i := 0; i < w.n; i++ {
		if i == w.checkAt {
			continue
		}
		c := s[i]
		if c < '0' || c > '9' {
			return 0, false
		}
		sum += w.weights[wi] * int(c-'0')
		wi++
	}
	r := ((sum % w.mod) + w.mod) % w.mod
	switch w.result {
	case "11-mod":
		r = w.mod - r
	case "mod%10":
		r %= 10
	}
	want := strconv.Itoa(r)
	if m, ok := w.mapping[want]; ok {
		want = m
	}
	if len(want) != 1 {
		return 0, false
	}
	return want[0], true
}

// newWeightedMod: the digits except the check character are multiplied by the
// weights and summed; r = sum mod M; the expected check is
//
//	"mod"      r
//	"11-mod"   M - r
//	"mod%10"   r % 10
//
// written in decimal, then passed through "map" (for example {"10":"0"}) and
// compared with the check character. Parameters: weights (one per payload
// digit, so the string is len(weights)+1 long), mod, check_at (index of the
// check character, negative counts from the end, default -1), result (default
// "mod"), map (optional).
func newWeightedMod(p Params) (Func, error) {
	w, err := parseWeightedMod(p)
	if err != nil {
		return nil, err
	}
	return func(s string) bool {
		if len(s) != w.n || repeated(s) {
			return false
		}
		want, ok := w.expect(s)
		return ok && want == s[w.checkAt]
	}, nil
}

// genWeightedMod draws random payload digits until the computed check is one
// character (a result of 10 with no map has none).
func genWeightedMod(p Params) (GenFunc, error) {
	w, err := parseWeightedMod(p)
	if err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		b := make([]byte, w.n)
		for try := 0; try < genAttempts*5; try++ {
			for i := range b {
				b[i] = digitSet[rng.Intn(10)]
			}
			if c, ok := w.expect(string(b)); ok {
				b[w.checkAt] = c
				if s := string(b); !repeated(s) {
					return s
				}
			}
		}
		panic("validators: weighted_mod generator found no number (the parameters admit none)")
	}, nil
}
