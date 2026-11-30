package validators

import (
	"math/rand"
	"strconv"
)

// Named checks of the country packs of eu03b: pl_pesel, se_personnummer and fi_hetu. The algorithms are the
// ones described in research/europe/02-identifier-catalog.md section 2 (PESEL, Swedish personnummer, HETU).
func init() {
	Register("pl_pesel", newPLPesel)
	Register("se_personnummer", newSEPersonnummer)
	Register("fi_hetu", newFIHetu)
	RegisterGenerator("pl_pesel", genPLPesel)
	RegisterGenerator("se_personnummer", genSEPersonnummer)
	RegisterGenerator("fi_hetu", genFIHetu)
}

func pad2(n int) string { return strconv.Itoa(100 + n)[1:] }

// randDate draws a real calendar date with a year in [lo, hi].
func randDate(rng *rand.Rand, lo, hi int) (y, m, d int) {
	y = lo + rng.Intn(hi-lo+1)
	m = 1 + rng.Intn(12)
	d = 1 + rng.Intn(daysIn(y, m))
	return
}

// ---- pl_pesel ----

// peselCentury maps the month offset of a PESEL (month + 0, 20, 40, 60 or 80) to the century.
var peselCentury = map[int]int{0: 1900, 20: 2000, 40: 2100, 60: 2200, 80: 1800}

// PL PESEL: 11 digits YYMMDD + 4 serial digits + check digit. The month carries the century (+20 for the 2000s,
// +40 2100s, +60 2200s, +80 1800s) and the date must exist. Check = (10 - (sum of the digits with weights
// 1,3,7,9,1,3,7,9,1,3) mod 10) mod 10.
func newPLPesel(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		if len(s) != 11 || !isDigits(s) || repeated(s) {
			return false
		}
		if (10-wsum(s, 1, 3, 7, 9, 1, 3, 7, 9, 1, 3)%10)%10 != dig(s, 10) {
			return false
		}
		mm := atoi(s[2:4])
		for off := 0; off <= 80; off += 20 {
			if m := mm - off; m >= 1 && m <= 12 {
				y := peselCentury[off] + atoi(s[:2])
				if d := atoi(s[4:6]); d >= 1 && d <= daysIn(y, m) {
					return true
				}
			}
		}
		return false
	}, nil
}

func genPLPesel(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	offs := []int{0, 20}
	return func(rng *rand.Rand) string {
		for {
			off := offs[rng.Intn(2)]
			y, m, d := randDate(rng, peselCentury[off], peselCentury[off]+99)
			body := pad2(y%100) + pad2(m+off) + pad2(d) + randDigits(rng, 4)
			s := body + strconv.Itoa((10-wsum(body, 1, 3, 7, 9, 1, 3, 7, 9, 1, 3)%10)%10)
			if !repeated(s) {
				return s
			}
		}
	}, nil
}

// ---- se_personnummer ----

// seDateOK: the birth date of a personnummer, 4 digit year or a two digit year that may be in 1800s, 1900s or
// 2000s. A coordination number (samordningsnummer) adds 60 to the day.
func seDateOK(year string, mm, dd int) bool {
	if mm < 1 || mm > 12 {
		return false
	}
	days := func(y int) bool {
		d := dd
		if d > 60 {
			d -= 60
		}
		return d >= 1 && d <= daysIn(y, mm)
	}
	if len(year) == 4 {
		y := atoi(year)
		return y >= 1800 && y <= 2099 && days(y)
	}
	yy := atoi(year)
	return days(1800+yy) || days(1900+yy) || days(2000+yy)
}

// SE personnummer: YYMMDD-NNNC or YYYYMMDD-NNNC without separators (10 or 12 digits). Luhn over the last 10
// digits; the day may carry +60 (coordination number); the date must exist.
func newSEPersonnummer(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		n := len(s)
		if (n != 10 && n != 12) || !isDigits(s) || repeated(s) {
			return false
		}
		core := s[n-10:]
		if luhnCheckDigit(core[:9]) != dig(core, 9) {
			return false
		}
		return seDateOK(s[:n-8], atoi(core[2:4]), atoi(core[4:6]))
	}, nil
}

func genSEPersonnummer(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		for {
			y, m, d := randDate(rng, 1900, 2020)
			if rng.Intn(10) == 0 {
				d += 60
			}
			body := pad2(y%100) + pad2(m) + pad2(d) + randDigits(rng, 3)
			s := body + strconv.Itoa(luhnCheckDigit(body))
			if rng.Intn(2) == 0 {
				s = strconv.Itoa(y/100) + s
			}
			if !repeated(s) {
				return s
			}
		}
	}, nil
}

// ---- fi_hetu ----

// FI HETU in its written form DDMMYYCZZZQ (no spaces): C the century sign (+ 1800s, - and U to Y 1900s, A to F
// 2000s), ZZZ the individual number, Q = "0123456789ABCDEFHJKLMNPRSTUVWXY"[DDMMYYZZZ mod 31]. The date must
// exist. This is the check of the built-in hetu rule, so both accept the same numbers.
func newFIHetu(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		if len(s) != 11 || !isDigits(s[:6]) || !isDigits(s[7:10]) {
			return false
		}
		var century int
		switch sep := s[6]; {
		case sep == '+':
			century = 1800
		case sep >= 'A' && sep <= 'F':
			century = 2000
		case sep == '-' || (sep >= 'U' && sep <= 'Y'):
			century = 1900
		default:
			return false
		}
		d, m := atoi(s[0:2]), atoi(s[2:4])
		if m < 1 || m > 12 || d < 1 || d > daysIn(century+atoi(s[4:6]), m) {
			return false
		}
		return "0123456789ABCDEFHJKLMNPRSTUVWXY"[atoi(s[0:6]+s[7:10])%31] == s[10]
	}, nil
}

func genFIHetu(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		y, m, d := randDate(rng, 1900, 2020)
		sep := "-"
		if y >= 2000 {
			sep = "A"
		}
		n := pad2(d) + pad2(m) + pad2(y%100)
		z := randDigits(rng, 3)
		return n + sep + z + string("0123456789ABCDEFHJKLMNPRSTUVWXY"[atoi(n+z)%31])
	}, nil
}
