package validators

import (
	"fmt"
	"math/rand"
	"sort"
	"strconv"
	"strings"
)

// VAT number validators, one per EU member state plus XI (Northern Ireland): vat_at, vat_be, ..., vat_xi.
// The country codes are the VIES prefixes, so Greece is vat_el. The formats follow the VIES documentation
// of the member states' number structures; the checksums are the national algorithms as published by the
// tax authorities (written from the algorithm descriptions, not from any library).
//
// Input is normalised: capital letters and digits. The country prefix is optional: "FI12345671" and
// "12345671" are both accepted. A body that is one repeated character is always rejected. The checks do
// not allocate.

// vatDef is one country: check judges the body (the number without the prefix), shape draws a random
// string of the right form for the generator (the generator keeps the draws that pass check).
type vatDef struct {
	check func(body string) bool
	shape func(rng *rand.Rand) string
}

var vatDefs = map[string]vatDef{
	"at": {vatAT, func(r *rand.Rand) string { return "U" + randFrom(r, digitSet, 8) }},
	"be": {vatBE, func(r *rand.Rand) string { return randFrom(r, "01", 1) + randFrom(r, digitSet, 9) }},
	"bg": {vatBG, func(r *rand.Rand) string { return randFrom(r, digitSet, 9+r.Intn(2)) }},
	"cy": {vatCY, func(r *rand.Rand) string { return randFrom(r, digitSet, 8) + randFrom(r, upperSet, 1) }},
	"cz": {vatCZ, func(r *rand.Rand) string { return randFrom(r, digitSet, []int{8, 9, 10}[r.Intn(3)]) }},
	"de": {vatDE, func(r *rand.Rand) string { return randDigits(r, 9) }},
	"dk": {vatDK, func(r *rand.Rand) string { return randDigits(r, 8) }},
	"ee": {vatEE, func(r *rand.Rand) string { return randDigits(r, 9) }},
	"el": {vatEL, func(r *rand.Rand) string { return randFrom(r, digitSet, 9) }},
	"es": {vatES, shapeES},
	"fi": {vatFI, func(r *rand.Rand) string { return randDigits(r, 8) }},
	"fr": {vatFR, shapeFR},
	"hr": {vatHR, func(r *rand.Rand) string { return randDigits(r, 11) }},
	"hu": {vatHU, func(r *rand.Rand) string { return randDigits(r, 8) }},
	"ie": {vatIE, shapeIE},
	"it": {vatIT, func(r *rand.Rand) string { return randDigits(r, 11) }},
	"lt": {vatLT, func(r *rand.Rand) string { return randFrom(r, digitSet, []int{9, 12}[r.Intn(2)]) }},
	"lu": {vatLU, func(r *rand.Rand) string { return randDigits(r, 8) }},
	"lv": {vatLV, func(r *rand.Rand) string { return randFrom(r, digitSet, 11) }},
	"mt": {vatMT, func(r *rand.Rand) string { return randDigits(r, 8) }},
	"nl": {vatNL, func(r *rand.Rand) string { return randDigits(r, 9) + "B" + randFrom(r, digitSet, 2) }},
	"pl": {vatPL, func(r *rand.Rand) string { return randDigits(r, 10) }},
	"pt": {vatPT, func(r *rand.Rand) string { return randDigits(r, 9) }},
	"ro": {vatRO, func(r *rand.Rand) string { return randDigits(r, 2+r.Intn(9)) }},
	"se": {vatSE, func(r *rand.Rand) string { return randFrom(r, digitSet, 10) + "01" }},
	"si": {vatSI, func(r *rand.Rand) string { return randDigits(r, 8) }},
	"sk": {vatSK, func(r *rand.Rand) string { return randDigits(r, 10) }},
	"xi": {vatXI, shapeXI},
}

// VATCountries lists the country codes that have a vat_<cc> validator, sorted (VIES prefixes).
func VATCountries() []string {
	out := make([]string, 0, len(vatDefs))
	for cc := range vatDefs {
		out = append(out, cc)
	}
	sort.Strings(out)
	return out
}

func init() {
	for cc, def := range vatDefs {
		cc, def := strings.ToUpper(cc), def
		Register("vat_"+strings.ToLower(cc), func(p Params) (Func, error) {
			if err := p.Unknown(); err != nil {
				return nil, err
			}
			return vatFunc(cc, def.check), nil
		})
		RegisterGenerator("vat_"+strings.ToLower(cc), func(p Params) (GenFunc, error) {
			if err := p.Unknown(); err != nil {
				return nil, err
			}
			return func(rng *rand.Rand) string {
				for try := 0; try < 200000; try++ {
					if b := def.shape(rng); !repeated(b) && def.check(b) {
						return cc + b
					}
				}
				panic(fmt.Sprintf("validators: vat_%s generator found no number", strings.ToLower(cc)))
			}, nil
		})
	}
}

// vatFunc builds the validator: the body with the prefix removed, or the whole input as a body.
func vatFunc(cc string, check func(string) bool) Func {
	return func(s string) bool {
		if len(s) > 2 && s[:2] == cc {
			if b := s[2:]; !repeated(b) && check(b) {
				return true
			}
		}
		return !repeated(s) && check(s)
	}
}

// wsum is the sum of the digits of s times the weights (s is all digits, len(s) >= len(w)).
func wsum(s string, w ...int) int {
	sum := 0
	for i, k := range w {
		sum += k * int(s[i]-'0')
	}
	return sum
}

func dig(s string, i int) int { return int(s[i] - '0') }

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }

// dayMonthOK is a loose date check on two-digit day and month strings (months may carry a century or sex
// offset given in extra: a month m is fine when m-offset is 1 to 12).
func dayMonthOK(dd, mm string, offsets ...int) bool {
	d, m := atoi(dd), atoi(mm)
	if d < 1 || d > 31 {
		return false
	}
	for _, o := range offsets {
		if m-o >= 1 && m-o <= 12 {
			return true
		}
	}
	return false
}

// AT: U and 8 digits; the 7 digits after U count with weights 1,2,1,2,1,2,1 (a doubled digit over 9 loses 9),
// check = (10 - (sum + 4) mod 10) mod 10.
func vatAT(b string) bool {
	if len(b) != 9 || b[0] != 'U' || !isDigits(b[1:]) {
		return false
	}
	sum := 0
	for i := 0; i < 7; i++ {
		d := dig(b, 1+i)
		if i%2 == 1 {
			d *= 2
			if d > 9 {
				d -= 9
			}
		}
		sum += d
	}
	return dig(b, 8) == (10-(sum+4)%10)%10
}

// BE: 10 digits, the first is 0 or 1, the last two are 97 - (first 8 digits mod 97).
func vatBE(b string) bool {
	if len(b) != 10 || !isDigits(b) || (b[0] != '0' && b[0] != '1') {
		return false
	}
	return 97-atoi(b[:8])%97 == atoi(b[8:])
}

// BG: 9 digits (weights 1..8, then 3..10 when the remainder is 10) or 10 digits: a personal number (EGN,
// weights 2,4,8,5,10,9,7,3,6 mod 11 and a plausible date), a foreigner's number (weights
// 21,19,17,13,11,9,7,3,1 mod 10) or another person's number (weights 4,3,2,7,6,5,4,3,2, 11 - sum mod 11).
func vatBG(b string) bool {
	if !isDigits(b) {
		return false
	}
	switch len(b) {
	case 9:
		r := wsum(b, 1, 2, 3, 4, 5, 6, 7, 8) % 11
		if r == 10 {
			r = wsum(b, 3, 4, 5, 6, 7, 8, 9, 10) % 11
			if r == 10 {
				r = 0
			}
		}
		return dig(b, 8) == r
	case 10:
		last := dig(b, 9)
		egn := wsum(b, 2, 4, 8, 5, 10, 9, 7, 3, 6) % 11
		if egn == 10 {
			egn = 0
		}
		if egn == last && dayMonthOK(b[4:6], b[2:4], 0, 20, 40) {
			return true
		}
		if wsum(b, 21, 19, 17, 13, 11, 9, 7, 3, 1)%10 == last {
			return true
		}
		other := 11 - wsum(b, 4, 3, 2, 7, 6, 5, 4, 3, 2)%11
		return other == last || (other == 11 && last == 0)
	}
	return false
}

// CY: 8 digits and a letter. The letter is A + (sum mod 26): digits in odd positions (1st, 3rd, ...) count
// through the table 1,0,5,7,9,13,15,17,19,21, digits in even positions as they are. The number does not
// start with 12.
var vatCYOdd = [10]int{1, 0, 5, 7, 9, 13, 15, 17, 19, 21}

func vatCY(b string) bool {
	if len(b) != 9 || !isDigits(b[:8]) || b[8] < 'A' || b[8] > 'Z' || b[:2] == "12" {
		return false
	}
	sum := 0
	for i := 0; i < 8; i++ {
		if i%2 == 0 {
			sum += vatCYOdd[dig(b, i)]
		} else {
			sum += dig(b, i)
		}
	}
	return int(b[8]-'A') == sum%26
}

// CZ: 8 digits (legal entities: weights 8..2, check = 11 - sum mod 11 with 10 = 0 and 11 = 1, first digit
// not 9); 9 digits starting with 6 (individuals: format only, the national check table is not used); 10
// digits (birth number: a plausible date, the number of the first 9 digits mod 11, 10 = 0, equals the last).
func vatCZ(b string) bool {
	if !isDigits(b) {
		return false
	}
	switch len(b) {
	case 8:
		if b[0] == '9' {
			return false
		}
		c := 11 - wsum(b, 8, 7, 6, 5, 4, 3, 2)%11
		switch c {
		case 10:
			c = 0
		case 11:
			c = 1
		}
		return dig(b, 7) == c
	case 9:
		return b[0] == '6'
	case 10:
		if !dayMonthOK(b[4:6], b[2:4], 0, 20, 50, 70) {
			return false
		}
		r := atoi(b[:9]) % 11
		if r == 10 {
			r = 0
		}
		return dig(b, 9) == r
	}
	return false
}

// DE: 9 digits, the first not 0, the last is the ISO 7064 MOD 11,10 check digit of the first 8.
func vatDE(b string) bool {
	if len(b) != 9 || !isDigits(b) || b[0] == '0' {
		return false
	}
	c, ok := iso7064Check(b[:8])
	return ok && c == b[8]
}

// DK: 8 digits, the first not 0, weights 2,7,6,5,4,3,2,1 sum to a multiple of 11.
func vatDK(b string) bool {
	return len(b) == 8 && isDigits(b) && b[0] != '0' && wsum(b, 2, 7, 6, 5, 4, 3, 2, 1)%11 == 0
}

// EE: 9 digits, check = (10 - weighted sum mod 10) mod 10 with weights 3,7,1,3,7,1,3,7 on the first 8.
func vatEE(b string) bool {
	return len(b) == 9 && isDigits(b) && dig(b, 8) == (10-wsum(b, 3, 7, 1, 3, 7, 1, 3, 7)%10)%10
}

// EL (Greece, AFM): 9 digits, check = (sum of digit i times 2^(8-i), i = 0..7, mod 11) mod 10.
func vatEL(b string) bool {
	return len(b) == 9 && isDigits(b) &&
		dig(b, 8) == wsum(b, 256, 128, 64, 32, 16, 8, 4, 2)%11%10
}

// FI (ALV): 8 digits, weights 7,9,10,5,8,4,2 on the first 7; check = 11 - (sum mod 11), 11 becomes 0, 10 is
// invalid.
func vatFI(b string) bool {
	if len(b) != 8 || !isDigits(b) {
		return false
	}
	c := 11 - wsum(b, 7, 9, 10, 5, 8, 4, 2)%11
	switch c {
	case 10:
		return false
	case 11:
		c = 0
	}
	return dig(b, 7) == c
}

const dniLetters = "TRWAGMYFPDXBNJZSQVHLCKE"

// ES: 9 characters. A digit first: DNI, 8 digits and the letter dniLetters[n mod 23]. X, Y, Z first: NIE,
// the letter replaced by 0, 1, 2 and then as a DNI. K, L, M first: 7 digits and the DNI letter of those 7
// digits. Other letters (ABCDEFGHJNPQRSUVW): company number, 7 digits and a check that is a digit
// (10 - (sum of even-position digits + digit sums of the doubled odd-position digits) mod 10) mod 10 or the
// letter "JABCDEFGHI"[that digit]; types NPQRSW take the letter, ABEH the digit, the rest either.
func vatES(b string) bool {
	if len(b) != 9 || !isDigits(b[1:8]) {
		return false
	}
	c := b[0]
	switch {
	case c >= '0' && c <= '9':
		return isDigits(b[:8]) && b[8] == dniLetters[atoi(b[:8])%23]
	case c == 'X' || c == 'Y' || c == 'Z':
		n := int(c-'X')*10000000 + atoi(b[1:8])
		return b[8] == dniLetters[n%23]
	case c == 'K' || c == 'L' || c == 'M':
		return b[8] == dniLetters[atoi(b[1:8])%23]
	case strings.IndexByte("ABCDEFGHJNPQRSUVW", c) >= 0:
		sum := 0
		for i := 1; i < 8; i++ {
			d := dig(b, i)
			if i%2 == 1 {
				d *= 2
				if d > 9 {
					d -= 9
				}
			}
			sum += d
		}
		ctl := (10 - sum%10) % 10
		letter := "JABCDEFGHI"[ctl]
		isDigit := b[8] == byte('0'+ctl)
		isLetter := b[8] == letter
		switch {
		case strings.IndexByte("NPQRSW", c) >= 0:
			return isLetter
		case strings.IndexByte("ABEH", c) >= 0:
			return isDigit
		}
		return isDigit || isLetter
	}
	return false
}

func shapeES(r *rand.Rand) string {
	const first = "0123456789XYZKLMABCDEFGHJNPQRSUVW"
	c := first[r.Intn(len(first))]
	if c >= '0' && c <= '9' {
		return randFrom(r, digitSet, 8) + randFrom(r, upperSet, 1)
	}
	return string(c) + randFrom(r, digitSet, 7) + randFrom(r, alnumSet, 1)
}

// FR: a two character key and the 9-digit SIREN. A numeric key is (12 + 3 * (SIREN mod 97)) mod 97. A key
// with a letter (letters except I and O) cannot be computed; it is accepted when the SIREN passes the Luhn
// check.
func vatFR(b string) bool {
	if len(b) != 11 || !isDigits(b[2:]) {
		return false
	}
	if isDigits(b[:2]) {
		return atoi(b[:2]) == (12+3*(atoi(b[2:])%97))%97
	}
	for i := 0; i < 2; i++ {
		c := b[i]
		if (c < '0' || c > '9') && (c < 'A' || c > 'Z' || c == 'I' || c == 'O') {
			return false
		}
	}
	return luhnCheckDigit(b[2:10]) == dig(b, 10)
}

func shapeFR(r *rand.Rand) string {
	if r.Intn(8) == 0 {
		const keyset = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ"
		return randFrom(r, keyset, 2) + randFrom(r, digitSet, 9)
	}
	siren := randFrom(r, digitSet, 9)
	return fmt.Sprintf("%02d%s", (12+3*(atoi(siren)%97))%97, siren)
}

// HR: 11 digits, ISO 7064 MOD 11,10 check digit over the first 10 (the OIB).
func vatHR(b string) bool {
	if len(b) != 11 || !isDigits(b) {
		return false
	}
	c, ok := iso7064Check(b[:10])
	return ok && c == b[10]
}

// HU: 8 digits, the first not 0, weights 9,7,3,1,9,7,3,1 sum to a multiple of 10.
func vatHU(b string) bool {
	return len(b) == 8 && isDigits(b) && b[0] != '0' && wsum(b, 9, 7, 3, 1, 9, 7, 3, 1)%10 == 0
}

const ieLetters = "WABCDEFGHIJKLMNOPQRSTUV"

// IE: 7 digits and a check letter, optionally a second letter (A to I count 1 to 9, W counts 0, with weight
// 9). The letter is ieLetters[(sum of weights 8..2 times the digits + 9 * second) mod 23]. The old form is a
// digit, a letter or + or *, 5 digits and the check letter; it is read as "0", the 5 digits, the first digit.
func vatIE(b string) bool {
	if len(b) != 8 && len(b) != 9 {
		return false
	}
	var sum int
	if len(b) == 8 && isDigits(b[:1]) && !isDigits(b[1:2]) && isDigits(b[2:7]) {
		if c := b[1]; (c < 'A' || c > 'Z') && c != '+' && c != '*' {
			return false
		}
		// "0" + b[2:7] + b[0] with the weights 8..2
		sum = wsum(b[2:], 7, 6, 5, 4, 3) + 2*dig(b, 0)
	} else if isDigits(b[:7]) && b[:7] != "0000000" {
		sum = wsum(b, 8, 7, 6, 5, 4, 3, 2)
	} else {
		return false
	}
	if len(b) == 9 {
		c := b[8]
		switch {
		case c >= 'A' && c <= 'I':
			sum += 9 * int(c-'A'+1)
		case c != 'W':
			return false
		}
	}
	return b[7] == ieLetters[sum%23]
}

func shapeIE(r *rand.Rand) string {
	switch r.Intn(3) {
	case 0:
		return randFrom(r, digitSet, 7) + randFrom(r, upperSet, 1) + randFrom(r, "ABCDEFGHIW", 1)
	case 1:
		return randFrom(r, digitSet, 1) + randFrom(r, upperSet+"+*", 1) + randFrom(r, digitSet, 5) + randFrom(r, upperSet, 1)
	}
	return randFrom(r, digitSet, 7) + randFrom(r, upperSet, 1)
}

// IT: 11 digits, the Luhn check digit over the first 10, and a company number (first 7 digits) that is not 0.
func vatIT(b string) bool {
	if len(b) != 11 || !isDigits(b) || b[:7] == "0000000" {
		return false
	}
	return luhnCheckDigit(b[:10]) == dig(b, 10)
}

// LT: 9 digits with 1 as the 8th, or 12 digits with 1 as the 11th. The check digit is the sum of the digits
// before it with weights 1,2,3,... (1,2,...,9,1,2 for 12 digits) mod 11; when that is 10 the weights shift
// by two (3,4,...) and the remainder is taken again; a remainder of 10 is then 0.
func vatLT(b string) bool {
	if !isDigits(b) {
		return false
	}
	var w1, w2 []int
	switch {
	case len(b) == 9 && b[7] == '1':
		w1, w2 = []int{1, 2, 3, 4, 5, 6, 7, 8}, []int{3, 4, 5, 6, 7, 8, 9, 1}
	case len(b) == 12 && b[10] == '1':
		w1, w2 = []int{1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2}, []int{3, 4, 5, 6, 7, 8, 9, 1, 2, 3, 4}
	default:
		return false
	}
	r := wsum(b, w1...) % 11
	if r == 10 {
		r = wsum(b, w2...) % 11
		if r == 10 {
			r = 0
		}
	}
	return dig(b, len(b)-1) == r
}

// LU: 8 digits, the last two are the first six mod 89.
func vatLU(b string) bool {
	return len(b) == 8 && isDigits(b) && atoi(b[:6])%89 == atoi(b[6:])
}

// LV: 11 digits. A first digit above 3 is a legal entity: weights 9,1,4,8,3,10,2,5,7,6,1 give a sum that is
// 3 mod 11. Otherwise a personal code: a plausible day and month (the code has no check since 2017).
func vatLV(b string) bool {
	if len(b) != 11 || !isDigits(b) {
		return false
	}
	if b[0] > '3' {
		return wsum(b, 9, 1, 4, 8, 3, 10, 2, 5, 7, 6, 1)%11 == 3
	}
	return dayMonthOK(b[:2], b[2:4], 0)
}

// MT: 8 digits, the first not 0; the last two digits are 37 - (sum of weights 3,4,6,7,8,9 times the first six
// digits mod 37).
func vatMT(b string) bool {
	return len(b) == 8 && isDigits(b) && b[0] != '0' && 37-wsum(b, 3, 4, 6, 7, 8, 9)%37 == atoi(b[6:])
}

// NL: 9 digits, B and two digits (not 00). The 9 digits pass the "11 proof" (weights 9,8,...,2,-1 sum to a
// multiple of 11, the older form) or the whole number "NL...B.." read with letters as 10..35 is 1 mod 97
// (the newer form, ISO 7064 MOD 97-10).
func vatNL(b string) bool {
	if len(b) != 12 || b[9] != 'B' || !isDigits(b[:9]) || !isDigits(b[10:]) || b[10:] == "00" || b[:9] == "000000000" {
		return false
	}
	if wsum(b, 9, 8, 7, 6, 5, 4, 3, 2, -1)%11 == 0 {
		return true
	}
	r, _ := mod97Fold(0, "NL", true)
	r, ok := mod97Fold(r, b, true)
	return ok && r == 1
}

// PL (NIP): 10 digits, weights 6,5,7,2,3,4,5,6,7 give a sum whose mod 11 is the last digit (10 is invalid).
func vatPL(b string) bool {
	return len(b) == 10 && isDigits(b) && wsum(b, 6, 5, 7, 2, 3, 4, 5, 6, 7)%11 == dig(b, 9)
}

// PT (NIF): 9 digits, the first not 0, check = 11 - (weights 9..2 sum mod 11), 10 and 11 become 0.
func vatPT(b string) bool {
	if len(b) != 9 || !isDigits(b) || b[0] == '0' {
		return false
	}
	c := 11 - wsum(b, 9, 8, 7, 6, 5, 4, 3, 2)%11
	if c >= 10 {
		c = 0
	}
	return dig(b, 8) == c
}

// RO (CUI): 2 to 10 digits, the first not 0. The digits before the last, padded on the left to 9, take weights
// 7,5,3,2,1,7,5,3,2; check = (sum * 10) mod 11, 10 = 0.
func vatRO(b string) bool {
	n := len(b)
	if n < 2 || n > 10 || !isDigits(b) || b[0] == '0' {
		return false
	}
	w := [9]int{7, 5, 3, 2, 1, 7, 5, 3, 2}
	sum := 0
	for i := 0; i < n-1; i++ {
		sum += w[9-(n-1)+i] * dig(b, i)
	}
	c := sum * 10 % 11
	if c == 10 {
		c = 0
	}
	return dig(b, n-1) == c
}

// SE: 12 digits ending in 01; the first 10 pass the Luhn check.
func vatSE(b string) bool {
	return len(b) == 12 && isDigits(b) && b[10:] == "01" && b[:10] != "0000000000" && luhnCheckDigit(b[:9]) == dig(b, 9)
}

// SI: 8 digits, the first not 0, check = 11 - (weights 8..2 sum mod 11); 10 becomes 0, 11 is invalid.
func vatSI(b string) bool {
	if len(b) != 8 || !isDigits(b) || b[0] == '0' {
		return false
	}
	c := 11 - wsum(b, 8, 7, 6, 5, 4, 3, 2)%11
	switch c {
	case 10:
		c = 0
	case 11:
		return false
	}
	return dig(b, 7) == c
}

// SK: 10 digits, the first not 0, the third one of 2,3,4,7,8,9, the whole number a multiple of 11.
func vatSK(b string) bool {
	return len(b) == 10 && isDigits(b) && b[0] != '0' && strings.IndexByte("234789", b[2]) >= 0 && atoi(b)%11 == 0
}

// XI (Northern Ireland, the UK VAT rules): 9 digits, 12 digits (the 9 and a 3 digit branch), GD and 3 digits
// below 500 (government), HA and 3 digits from 500 (health authority). For the 9 digits the first 7 with
// weights 8..2 plus the last two digits as a number (t) are a multiple of 97, or t + 55 is (the newer
// numbers).
func vatXI(b string) bool {
	switch {
	case len(b) == 5 && (b[:2] == "GD" || b[:2] == "HA") && isDigits(b[2:]):
		n := atoi(b[2:])
		if b[:2] == "GD" {
			return n < 500
		}
		return n >= 500
	case (len(b) == 9 || len(b) == 12) && isDigits(b):
		t := wsum(b, 8, 7, 6, 5, 4, 3, 2) + atoi(b[7:9])
		return t%97 == 0 || (t+55)%97 == 0
	}
	return false
}

func shapeXI(r *rand.Rand) string {
	switch r.Intn(6) {
	case 0:
		return "GD" + fmt.Sprintf("%03d", r.Intn(1000))
	case 1:
		return "HA" + fmt.Sprintf("%03d", r.Intn(1000))
	case 2:
		return randFrom(r, digitSet, 12)
	}
	return randFrom(r, digitSet, 9)
}
