package validators

import (
	"fmt"
	"strconv"
)

func init() {
	Register("luhn", newLuhn)
	Register("weighted_mod", newWeightedMod)
	Register("check_letter_table", newCheckLetterTable)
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
	if err := p.Unknown("weights", "mod", "check_at", "result", "map"); err != nil {
		return nil, err
	}
	weights, err := p.Ints("weights")
	if err != nil {
		return nil, err
	}
	if len(weights) == 0 {
		return nil, fmt.Errorf("param \"weights\" is required")
	}
	mod, err := p.Int("mod", 0)
	if err != nil {
		return nil, err
	}
	if mod < 2 {
		return nil, fmt.Errorf("param \"mod\" must be at least 2")
	}
	checkAt, err := p.Int("check_at", -1)
	if err != nil {
		return nil, err
	}
	n := len(weights) + 1
	if checkAt < 0 {
		checkAt += n
	}
	if checkAt < 0 || checkAt >= n {
		return nil, fmt.Errorf("param \"check_at\" is outside the %d-character string", n)
	}
	result, err := p.String("result", "mod")
	if err != nil {
		return nil, err
	}
	switch result {
	case "mod", "11-mod", "mod%10":
	default:
		return nil, fmt.Errorf("param \"result\" must be mod, 11-mod or mod%%10")
	}
	mapping, err := p.StringMap("map")
	if err != nil {
		return nil, err
	}
	return func(s string) bool {
		if len(s) != n || repeated(s) {
			return false
		}
		sum, wi := 0, 0
		for i := 0; i < n; i++ {
			if i == checkAt {
				continue
			}
			c := s[i]
			if c < '0' || c > '9' {
				return false
			}
			sum += weights[wi] * int(c-'0')
			wi++
		}
		r := ((sum % mod) + mod) % mod
		switch result {
		case "11-mod":
			r = mod - r
		case "mod%10":
			r %= 10
		}
		want := strconv.Itoa(r)
		if m, ok := mapping[want]; ok {
			want = m
		}
		return len(want) == 1 && want[0] == s[checkAt]
	}, nil
}
