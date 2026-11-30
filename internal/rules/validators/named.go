package validators

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"sort"
	"strconv"
	"strings"
)

// Named functions for the cross-border identifiers (eu-core): iban, lei, eori,
// bic, sepa_creditor_id and rf_reference. All take normalised input: capital
// letters and digits, no spaces or dashes.
func init() {
	Register("iban", newIBAN)
	Register("lei", newLEI)
	Register("eori", newEORI)
	Register("bic", newBIC)
	Register("sepa_creditor_id", newSEPACreditor)
	Register("rf_reference", newRFReference)
	RegisterGenerator("iban", genIBAN)
	RegisterGenerator("lei", genLEI)
	RegisterGenerator("eori", genEORI)
	RegisterGenerator("bic", genBIC)
	RegisterGenerator("sepa_creditor_id", genSEPACreditor)
	RegisterGenerator("rf_reference", genRFReference)
}

func isUpperAlnum(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c < '0' || c > '9') && (c < 'A' || c > 'Z') {
			return false
		}
	}
	return true
}

func isDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func isUpper(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 'A' || s[i] > 'Z' {
			return false
		}
	}
	return true
}

// ---- iban ----

// ibanCountries reads the optional "countries" parameter (a list of two-letter
// codes that must be in the IBAN table); empty means all of them.
func ibanCountries(p Params) ([]string, error) {
	if err := p.Unknown("countries"); err != nil {
		return nil, err
	}
	raw, ok := p["countries"]
	if !ok {
		return nil, nil
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, fmt.Errorf("param \"countries\" must be a list of country codes")
	}
	for _, c := range list {
		if _, ok := ibanTable[c]; !ok {
			return nil, fmt.Errorf("param \"countries\": %q has no IBAN", c)
		}
	}
	return list, nil
}

// newIBAN accepts a number whose country is in the IBAN registry table, whose
// length is the registry length for that country (Finland 18, Germany 22, ...),
// whose BBAN has the registry structure (digits, letters, letters or digits in
// the given counts) and whose mod 97 check is 1. Parameter "countries" narrows the accepted
// countries.
func newIBAN(p Params) (Func, error) {
	list, err := ibanCountries(p)
	if err != nil {
		return nil, err
	}
	var only map[string]bool
	if len(list) > 0 {
		only = map[string]bool{}
		for _, c := range list {
			only[c] = true
		}
	}
	return func(s string) bool {
		if len(s) < 15 || len(s) > 34 {
			return false
		}
		spec, ok := ibanTable[s[:2]]
		if !ok || spec.length != len(s) || (only != nil && !only[s[:2]]) {
			return false
		}
		if s[2] < '0' || s[2] > '9' || s[3] < '0' || s[3] > '9' || repeated(s[4:]) || !spec.bbanOK(s[4:]) {
			return false
		}
		return IBANMod97(s)
	}, nil
}

// IBANMod97 reports whether the ISO 7064 mod 97 check of s (at least 4 characters, capitals and
// digits only) equals 1. It checks nothing else: no country, length or structure.
func IBANMod97(s string) bool {
	if len(s) < 4 {
		return false
	}
	r, ok := mod97Fold(0, s[4:], true)
	if !ok {
		return false
	}
	r, ok = mod97Fold(r, s[:4], true)
	return ok && r == 1
}

// bbanRandom writes a random BBAN for a structure such as "4!n4!n12!c".
func bbanRandom(rng *rand.Rand, structure string) string {
	var b strings.Builder
	for i := 0; i < len(structure); {
		j := i
		for structure[j] != '!' {
			j++
		}
		n, _ := strconv.Atoi(structure[i:j])
		switch structure[j+1] {
		case 'n':
			b.WriteString(randFrom(rng, digitSet, n))
		case 'a':
			b.WriteString(randFrom(rng, upperSet, n))
		default:
			b.WriteString(randFrom(rng, alnumSet, n))
		}
		i = j + 2
	}
	return b.String()
}

func ibanCodes() []string {
	out := make([]string, 0, len(ibanTable))
	for c := range ibanTable {
		out = append(out, c)
	}
	sort.Strings(out)
	return out
}

func genIBAN(p Params) (GenFunc, error) {
	list, err := ibanCountries(p)
	if err != nil {
		return nil, err
	}
	if len(list) == 0 {
		list = ibanCodes()
	}
	return func(rng *rand.Rand) string {
		for {
			cc := list[rng.Intn(len(list))]
			bban := bbanRandom(rng, ibanTable[cc].structure)
			r, _ := mod97Fold(0, bban+cc+"00", true)
			c := 98 - r
			if s := fmt.Sprintf("%s%02d%s", cc, c, bban); !repeated(s[4:]) {
				return s
			}
		}
	}, nil
}

// ---- lei ----

// newLEI: ISO 17442, 20 capital letters and digits, the last two are check
// digits, the number (letters A..Z as 10..35) is 1 mod 97.
func newLEI(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	m := mod97Params{alnum: true, lo: 20, hi: 20}
	f := m.validator()
	return func(s string) bool { return len(s) == 20 && isUpperAlnum(s) && f(s) }, nil
}

func genLEI(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return mod97Params{alnum: true, lo: 20, hi: 20}.generator(), nil
}

// ---- rf_reference ----

var rfParams = mod97Params{alnum: true, move: 4, prefix: "RF", lo: 5, hi: 25}

// newRFReference: ISO 11649 creditor reference, "RF", two check digits and 1 to
// 21 capital letters or digits, mod 97 as for the IBAN (first 4 characters moved
// to the end).
func newRFReference(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	f := rfParams.validator()
	return func(s string) bool { return isUpperAlnum(s) && f(s) }, nil
}

func genRFReference(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return rfParams.generator(), nil
}

// ---- eori ----

var eoriCountries = []string{"AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GB", "GR", "HR",
	"HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK", "XI"}

// newEORI checks the format only (the national numbers differ and most have no
// public check): two capital letters of a known country code, then 4 to 15
// capital letters or digits; for GB and XI exactly 12 or 15 digits. The part
// after the country is never one repeated character.
func newEORI(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		if len(s) < 6 || len(s) > 17 || !countrySet[s[:2]] || !isUpperAlnum(s[2:]) || repeated(s[2:]) {
			return false
		}
		if s[:2] == "GB" || s[:2] == "XI" {
			return (len(s) == 14 || len(s) == 17) && isDigits(s[2:])
		}
		return len(s) <= 17
	}, nil
}

func genEORI(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		for {
			cc := eoriCountries[rng.Intn(len(eoriCountries))]
			var body string
			switch {
			case cc == "GB" || cc == "XI":
				body = randFrom(rng, digitSet, []int{12, 15}[rng.Intn(2)])
			case rng.Intn(2) == 0:
				body = randFrom(rng, digitSet, 4+rng.Intn(12))
			default:
				body = randFrom(rng, alnumSet, 4+rng.Intn(12))
			}
			if s := cc + body; !repeated(body) {
				return s
			}
		}
	}, nil
}

// ---- bic ----

var countryList = func() []string {
	out := make([]string, 0, len(countrySet))
	for c := range countrySet {
		out = append(out, c)
	}
	sort.Strings(out)
	return out
}()

// bicCountry: a BIC country is an ISO 3166 code or XK (Kosovo, used by banks);
// XI (Northern Ireland) exists only in EORI and VAT numbers.
func bicCountry(cc string) bool { return countrySet[cc] && cc != "XI" }

// newBIC: ISO 9362, 8 or 11 characters: 4 letters (bank), a country code, 2
// letters or digits (location) and optionally 3 letters or digits (branch).
func newBIC(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		if (len(s) != 8 && len(s) != 11) || !isUpper(s[:4]) || !bicCountry(s[4:6]) {
			return false
		}
		return isUpperAlnum(s[6:])
	}, nil
}

func genBIC(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		cc := countryList[rng.Intn(len(countryList))]
		for !bicCountry(cc) {
			cc = countryList[rng.Intn(len(countryList))]
		}
		s := randFrom(rng, upperSet, 4) + cc + randFrom(rng, alnumSet, 2)
		if rng.Intn(2) == 0 {
			s += randFrom(rng, alnumSet, 3)
		}
		return s
	}, nil
}

// ---- sepa_creditor_id ----

// sepaRem is the mod 97 remainder of a creditor identifier: the business code
// (characters 5 to 7) is left out and the first four characters go to the end.
func sepaRem(s string) (int, bool) {
	r, ok := mod97Fold(0, s[7:], true)
	if !ok {
		return 0, false
	}
	return mod97Fold(r, s[:4], true)
}

// newSEPACreditor: ISO 20022 / EPC creditor identifier: a country code, two
// check digits, a three character business code, then the national identifier
// (1 to 28 capital letters or digits); at most 35 characters. The check is
// mod 97 over the national identifier, the country and the check digits.
func newSEPACreditor(p Params) (Func, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(s string) bool {
		if len(s) < 8 || len(s) > 35 || !countrySet[s[:2]] || !isDigits(s[2:4]) || repeated(s[7:]) {
			return false
		}
		r, ok := sepaRem(s)
		return ok && r == 1
	}, nil
}

func genSEPACreditor(p Params) (GenFunc, error) {
	if err := p.Unknown(); err != nil {
		return nil, err
	}
	return func(rng *rand.Rand) string {
		for {
			cc := countryList[rng.Intn(len(countryList))]
			biz := "ZZZ"
			if rng.Intn(3) == 0 {
				biz = randFrom(rng, alnumSet, 3)
			}
			national := randFrom(rng, alnumSet, 6+rng.Intn(10))
			r, _ := mod97Fold(0, national, true)
			r, _ = mod97Fold(r, cc+"00", true)
			if s := fmt.Sprintf("%s%02d%s%s", cc, 98-r, biz, national); !repeated(national) {
				return s
			}
		}
	}, nil
}
