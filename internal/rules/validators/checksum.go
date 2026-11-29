package validators

import (
	"fmt"
	"math/rand"
	"strings"
)

func init() {
	Register("iso7064_mod11_10", newISO7064)
	Register("mod97", newMod97)
	RegisterGenerator("iso7064_mod11_10", genISO7064)
	RegisterGenerator("mod97", genMod97)
}

// ---- iso7064_mod11_10 ----

// iso7064Check computes the ISO 7064 MOD 11,10 check digit of a digit string
// (the pure hybrid system used by the Croatian OIB and the German Steuer-IdNr).
func iso7064Check(payload string) (byte, bool) {
	p := 10
	for i := 0; i < len(payload); i++ {
		c := payload[i]
		if c < '0' || c > '9' {
			return 0, false
		}
		s := (int(c-'0') + p) % 10
		if s == 0 {
			s = 10
		}
		p = (2 * s) % 11
	}
	return byte('0' + (11-p)%10), true
}

// newISO7064: digits only, the last digit is the check digit over the digits
// before it. Parameter: length (exact number or [min,max]; default any of at
// least 2). Never one repeated digit.
func newISO7064(p Params) (Func, error) {
	if err := p.Unknown("length"); err != nil {
		return nil, err
	}
	lo, hi, err := lengthRange(p)
	if err != nil {
		return nil, err
	}
	if !p.Has("length") {
		lo, hi = 2, 1<<30
	}
	if lo < 2 || hi < lo {
		return nil, fmt.Errorf("param \"length\" must satisfy 2 <= min <= max")
	}
	return func(s string) bool {
		if len(s) < lo || len(s) > hi || repeated(s) {
			return false
		}
		c, ok := iso7064Check(s[:len(s)-1])
		return ok && c == s[len(s)-1]
	}, nil
}

// genISO7064: random digits plus the check digit; 11 digits when no length is given.
func genISO7064(p Params) (GenFunc, error) {
	if _, err := newISO7064(p); err != nil {
		return nil, err
	}
	lo, hi, _ := lengthRange(p)
	return func(rng *rand.Rand) string {
		for {
			payload := randDigits(rng, pickLength(rng, lo, hi, 11)-1)
			c, _ := iso7064Check(payload)
			if s := payload + string(c); !repeated(s) {
				return s
			}
		}
	}, nil
}

// ---- mod97 ----

// mod97Fold adds the characters of s to the running remainder of the number
// they spell: digits as themselves, letters A..Z as 10..35 (two digits). ok is
// false for any other character, and for letters when alnum is false.
func mod97Fold(rem int, s string, alnum bool) (int, bool) {
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c >= '0' && c <= '9':
			rem = (rem*10 + int(c-'0')) % 97
		case alnum && c >= 'A' && c <= 'Z':
			rem = (rem*100 + int(c-'A') + 10) % 97
		default:
			return 0, false
		}
	}
	return rem, true
}

type mod97Params struct {
	alnum      bool
	complement bool
	move       int
	prefix     string
	pad        string
	lo, hi     int
}

func parseMod97(p Params) (mod97Params, error) {
	var m mod97Params
	if err := p.Unknown("base", "style", "move", "length", "prefix", "pad"); err != nil {
		return m, err
	}
	base, err := p.String("base", "digits")
	if err != nil {
		return m, err
	}
	switch base {
	case "digits":
	case "iban":
		m.alnum = true
	default:
		return m, fmt.Errorf("param \"base\" must be digits or iban")
	}
	style, err := p.String("style", "whole")
	if err != nil {
		return m, err
	}
	switch style {
	case "whole":
	case "complement":
		m.complement = true
	default:
		return m, fmt.Errorf("param \"style\" must be whole or complement")
	}
	if m.move, err = p.Int("move", 0); err != nil {
		return m, err
	}
	if m.prefix, err = p.String("prefix", ""); err != nil {
		return m, err
	}
	if m.pad, err = p.String("pad", ""); err != nil {
		return m, err
	}
	if m.lo, m.hi, err = lengthRange(p); err != nil {
		return m, err
	}
	if !p.Has("length") {
		m.lo, m.hi = 3, 1<<30
	}
	if m.lo < 3 || m.hi < m.lo {
		return m, fmt.Errorf("param \"length\" must satisfy 3 <= min <= max")
	}
	if m.move < 0 || m.move > m.lo {
		return m, fmt.Errorf("param \"move\" must be between 0 and the minimum length")
	}
	if m.complement && (m.move != 0 || m.alnum) {
		return m, fmt.Errorf("style \"complement\" takes digits and no \"move\"")
	}
	if !m.complement && m.pad != "" {
		return m, fmt.Errorf("param \"pad\" belongs to style \"complement\"")
	}
	if _, ok := mod97Fold(0, m.pad, false); !ok {
		return m, fmt.Errorf("param \"pad\" must be digits")
	}
	if m.move > 0 && m.move < 2 {
		return m, fmt.Errorf("param \"move\" must be 0 or at least 2 (the check digits are moved with it)")
	}
	if len(m.prefix) > m.lo-2 {
		return m, fmt.Errorf("param \"prefix\" is too long for the length")
	}
	if m.move > 0 && len(m.prefix) > m.move-2 {
		return m, fmt.Errorf("param \"prefix\" must end before the check digits (position %d)", m.move-2)
	}
	return m, nil
}

// rem computes the remainder of s as the check defines it; ok is false when s
// has a bad character.
func (m mod97Params) rem(s string) (int, bool) {
	if m.complement {
		r, ok := mod97Fold(0, m.pad, false)
		if !ok {
			return 0, false
		}
		return mod97Fold(r, s[:len(s)-2], false)
	}
	r, ok := mod97Fold(0, s[m.move:], m.alnum)
	if !ok {
		return 0, false
	}
	return mod97Fold(r, s[:m.move], m.alnum)
}

// newMod97 is the ISO 7064 MOD 97-10 family. Parameters:
//
//	base    "digits" (default) or "iban" (letters count as 10..35)
//	style   "whole" (default): the whole number, after "move" leading
//	        characters are put at the end, is 1 mod 97 (IBAN: move 4, LEI: 0,
//	        RF reference: move 4); "complement": the last two digits equal
//	        97 - (the digits before them mod 97) (BE national number and VAT
//	        number, FR NIR)
//	move    see above; the two check digits sit at move-2 (end when move is 0)
//	length  exact number or [min,max]
//	prefix  a literal the string must start with ("RF")
//	pad     complement style: digits put before the number for the sum (BE
//	        national numbers of people born from 2000 use "2")
func newMod97(p Params) (Func, error) {
	m, err := parseMod97(p)
	if err != nil {
		return nil, err
	}
	return m.validator(), nil
}

// checkPos is the position of the two check digits.
func (m mod97Params) checkPos(n int) int {
	if m.move > 0 {
		return m.move - 2
	}
	return n - 2
}

func (m mod97Params) validator() Func {
	return func(s string) bool {
		if len(s) < m.lo || len(s) > m.hi || !strings.HasPrefix(s, m.prefix) || repeated(s) {
			return false
		}
		ci := m.checkPos(len(s))
		if a, b := s[ci], s[ci+1]; a < '0' || a > '9' || b < '0' || b > '9' {
			return false
		}
		r, ok := m.rem(s)
		if !ok {
			return false
		}
		if !m.complement {
			return r == 1
		}
		return int(s[ci]-'0')*10+int(s[ci+1]-'0') == 97-r
	}
}

// genMod97: a random body, then the check digits that make the number valid
// (16 characters when no length is given).
func genMod97(p Params) (GenFunc, error) {
	m, err := parseMod97(p)
	if err != nil {
		return nil, err
	}
	return m.generator(), nil
}

func (m mod97Params) generator() GenFunc {
	set := digitSet
	if m.alnum {
		set = alnumSet
	}
	return func(rng *rand.Rand) string {
		for {
			n := pickLength(rng, m.lo, m.hi, 16)
			b := []byte(m.prefix + randFrom(rng, set, n-len(m.prefix)))
			ci := m.checkPos(n)
			b[ci], b[ci+1] = '0', '0'
			r, _ := m.rem(string(b))
			var c int
			if m.complement {
				c = 97 - r
			} else {
				// The check digits are the last two of the rearranged number, so
				// the number is X*100 + c with X*100 = r mod 97 now.
				c = 98 - r
			}
			b[ci], b[ci+1] = byte('0'+c/10), byte('0'+c%10)
			if s := string(b); !repeated(s) {
				return s
			}
		}
	}
}
