package validators

import (
	"math/rand"
	"strconv"
)

// Named checks of the country packs (eu03a): de_idnr (German Steuer-IdNr) and fr_nir (French NIR). Both take
// normalised input: capitals and digits without separators. The algorithms are the ones described in
// research/europe/02-identifier-catalog.md section 2, re-implemented here.
func init() {
	Register("de_idnr", newDEIdNr)
	Register("fr_nir", newFRNIR)
	RegisterGenerator("de_idnr", genDEIdNr)
	RegisterGenerator("fr_nir", genFRNIR)
}

// ---- de_idnr ----

// idnrShape: 11 digits, the first not 0, and in the first 10 digits exactly one digit appears two or three
// times while every other digit appears at most once.
func idnrShape(s string) bool {
	if len(s) != 11 || !isDigits(s) || s[0] == '0' {
		return false
	}
	var count [10]int
	for i := 0; i < 10; i++ {
		count[s[i]-'0']++
	}
	repeats := 0
	for _, c := range count {
		switch {
		case c == 2 || c == 3:
			repeats++
		case c > 3:
			return false
		}
	}
	return repeats == 1
}

func newDEIdNr(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		if !idnrShape(s) {
			return false
		}
		c, ok := iso7064Check(s[:10])
		return ok && c == s[10]
	}, nil
}

func genDEIdNr(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		for {
			digits := rng.Perm(10)
			distinct := 9 - rng.Intn(2) // 9 digits once plus one twice, or 8 once plus one three times
			pick := digits[:distinct]
			dup := pick[rng.Intn(distinct)]
			for len(pick) < 10 {
				pick = append(pick, dup)
			}
			rng.Shuffle(len(pick), func(i, j int) { pick[i], pick[j] = pick[j], pick[i] })
			b := make([]byte, 10)
			for i, d := range pick {
				b[i] = byte('0' + d)
			}
			c, _ := iso7064Check(string(b))
			if s := string(b) + string(c); idnrShape(s) {
				return s
			}
		}
	}, nil
}

// ---- fr_nir ----

// nirBody turns the 13 character body into the number the key is computed from: Corsican departments 2A and 2B
// (characters 6 and 7) count as 19 and 18. ok is false for anything else that is not a digit.
func nirBody(b string) (n int64, ok bool) {
	if len(b) != 13 || b[0] == '0' {
		return 0, false
	}
	digits := []byte(b)
	if b[5] == '2' && (b[6] == 'A' || b[6] == 'B') {
		digits = []byte(b[:5] + map[byte]string{'A': "19", 'B': "18"}[b[6]] + b[7:])
	}
	if !isDigits(string(digits)) {
		return 0, false
	}
	n, err := strconv.ParseInt(string(digits), 10, 64)
	return n, err == nil
}

// FR NIR: 13 characters (sex, year, month, department or 2A/2B, commune, order) and a 2 digit key,
// key = 97 - (the number of the first 13 mod 97).
func newFRNIR(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		if len(s) != 15 || !isDigits(s[13:]) {
			return false
		}
		n, ok := nirBody(s[:13])
		return ok && atoi(s[13:]) == 97-int(n%97)
	}, nil
}

func genFRNIR(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		for {
			dept := strconv.Itoa(100 + 1 + rng.Intn(95))[1:] // 01 to 95
			switch rng.Intn(12) {
			case 0:
				dept = "2A"
			case 1:
				dept = "2B"
			}
			body := string('1'+byte(rng.Intn(2))) + randFrom(rng, digitSet, 2) +
				strconv.Itoa(100 + 1 + rng.Intn(12))[1:] + dept + randFrom(rng, digitSet, 6)
			if n, ok := nirBody(body); ok {
				key := strconv.Itoa(100 + 97 - int(n%97))[1:]
				return body + key
			}
		}
	}, nil
}
