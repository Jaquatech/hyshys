package validators

import (
	"fmt"
	"math/big"
	"math/rand"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// All numbers below are documentation examples or built from the registry structures; none is a real account.

func mustGet(t *testing.T, name string) Func {
	t.Helper()
	f, err := Get(name, nil)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// refMod97 is an independent mod 97 (big integers) used to build test IBANs.
func refMod97(s string) int {
	var b strings.Builder
	for _, c := range s {
		if c >= 'A' && c <= 'Z' {
			b.WriteString(strconv.Itoa(int(c-'A') + 10))
		} else {
			b.WriteRune(c)
		}
	}
	n, _ := new(big.Int).SetString(b.String(), 10)
	return int(new(big.Int).Mod(n, big.NewInt(97)).Int64())
}

// withCheck puts the two correct check digits on cc + "00" + bban.
func withCheck(cc, bban string) string {
	return fmt.Sprintf("%s%02d%s", cc, 98-refMod97(bban+cc+"00"), bban)
}

// fillBBAN writes a BBAN of the given structure from fixed characters (digits count up from seed).
func fillBBAN(structure string, seed int) string {
	var b strings.Builder
	k := seed
	for i := 0; i < len(structure); {
		j := i
		for structure[j] != '!' {
			j++
		}
		n, _ := strconv.Atoi(structure[i:j])
		for x := 0; x < n; x++ {
			k++
			switch structure[j+1] {
			case 'n':
				b.WriteByte(byte('0' + k%10))
			case 'a':
				b.WriteByte(byte('A' + k%26))
			default:
				if x%2 == 0 {
					b.WriteByte(byte('0' + k%10))
				} else {
					b.WriteByte(byte('A' + k%26))
				}
			}
		}
		i = j + 2
	}
	return b.String()
}

func TestIBANTableIsConsistent(t *testing.T) {
	if len(ibanTable) != 50 {
		t.Fatalf("table has %d countries, want 50", len(ibanTable))
	}
	for cc, spec := range ibanTable {
		if got := len(fillBBAN(spec.structure, 0)) + 4; got != spec.length {
			t.Errorf("%s: structure %q gives length %d, table says %d", cc, spec.structure, got, spec.length)
		}
	}
}

func TestIBAN50Countries(t *testing.T) {
	f := mustGet(t, "iban")
	for _, cc := range ibanCodes() {
		spec := ibanTable[cc]
		for seed := 0; seed < 3; seed++ {
			iban := withCheck(cc, fillBBAN(spec.structure, seed))
			if repeated(iban[4:]) {
				continue
			}
			if !f(iban) {
				t.Errorf("%s: %s rejected", cc, iban)
			}
			if f(iban[:len(iban)-1]) || f(iban+"0") {
				t.Errorf("%s: wrong length accepted", cc)
			}
			bad := iban[:2] + "00" + iban[4:]
			if iban[2:4] != "00" && f(bad) {
				t.Errorf("%s: wrong check digits accepted", cc)
			}
			if f(strings.ToLower(iban)) {
				t.Errorf("%s: lower case accepted", cc)
			}
			if f(iban[:4] + " " + iban[4:]) {
				t.Errorf("%s: space accepted by the validator (spaces are removed before it)", cc)
			}
		}
	}
}

// TestIBANKnownExamples are the published example IBANs of the registry for 20 countries.
func TestIBANKnownExamples(t *testing.T) {
	f := mustGet(t, "iban")
	for _, iban := range []string{
		"DE89370400440532013000", "GB82WEST12345698765432", "FR1420041010050500013M02606",
		"NL91ABNA0417164300", "ES9121000418450200051332", "IT60X0542811101000000123456",
		"FI2112345600000785", "NO9386011117947", "SE4550000000058398257466",
		"PL61109010140000071219812874", "AT611904300234573201", "BE68539007547034",
		"CH9300762011623852957", "DK5000400440116243", "PT50000201231234567890154",
		"LU280019400644750000", "IE29AIBK93115212345678", "GR1601101250000000012300695",
		"HU42117730161111101800000000", "CZ6508000000192000145399", "MT84MALT011000012345MTLCAST001S",
		"LV80BANK0000435195001", "SI56263300012039086",
	} {
		if !f(iban) {
			t.Errorf("%s rejected", iban)
		}
	}
}

// TestIBANGroupsOfFour: the detector removes spaces; the grouped print form passes through keep rules as one.
func TestIBANGroupsOfFour(t *testing.T) {
	f := mustGet(t, "iban")
	grouped := "DE89 3704 0044 0532 0130 00"
	if f(grouped) {
		t.Error("the validator takes normalised input only")
	}
	if !f(strings.ReplaceAll(grouped, " ", "")) {
		t.Error("normalised grouped form rejected")
	}
}

func TestIBANStructureRejected(t *testing.T) {
	f := mustGet(t, "iban")
	// A digit position holding a letter, or a letter position holding a digit, with correct length and check digits.
	tests := []struct {
		cc  string
		pos int // index in the BBAN
		c   byte
	}{
		{"DE", 0, 'A'}, {"FI", 3, 'X'}, {"NL", 0, '1'}, {"GB", 2, '7'}, {"AT", 4, 'Z'}, {"BE", 9, 'B'},
		{"PL", 0, 'Q'}, {"NO", 5, 'K'}, {"LV", 1, '5'}, {"BG", 5, 'W'},
	}
	for _, tc := range tests {
		bban := fillBBAN(ibanTable[tc.cc].structure, 0)
		good := withCheck(tc.cc, bban)
		if !f(good) {
			t.Fatalf("%s: base number %s rejected", tc.cc, good)
		}
		mut := []byte(bban)
		mut[tc.pos] = tc.c
		bad := withCheck(tc.cc, string(mut))
		if refMod97(bad[4:]+bad[:4]) != 1 || len(bad) != len(good) {
			t.Fatalf("%s: test number is not well formed", tc.cc)
		}
		if f(bad) {
			t.Errorf("%s: %s accepted with a wrong character class", tc.cc, bad)
		}
	}
}

func TestIBANRejectDoesNotAllocate(t *testing.T) {
	f := mustGet(t, "iban")
	inputs := []string{"DE89370400440532013001", "DE8937040044053201300A", "XX89370400440532013000", "DE", "",
		"DEAA370400440532013000", "FI2112345600000785X"}
	if n := testing.AllocsPerRun(100, func() {
		for _, s := range inputs {
			f(s)
		}
	}); n != 0 {
		t.Errorf("allocs = %v, want 0", n)
	}
}

func TestBICCountries(t *testing.T) {
	f := mustGet(t, "bic")
	for in, want := range map[string]bool{
		"DEUTDEFF": true, "DEUTDEFF500": true, "TESTXKPR": true, "BANKXISS": false, "BANKXI22XXX": false,
		"BANKZZ22": false, "DEUTDEF": false, "deutdeff": false,
	} {
		if got := f(in); got != want {
			t.Errorf("bic %q = %v, want %v", in, got, want)
		}
	}
	// the XI exclusion is BIC only
	if !mustGet(t, "eori")("XI123456789012") {
		t.Error("eori with XI rejected")
	}
	if !countrySet["XI"] || !countrySet["XK"] {
		t.Error("shared country set lost XI or XK")
	}
	g, err := Generator("bic", nil)
	if err != nil {
		t.Fatal(err)
	}
	rng := rand.New(rand.NewSource(7))
	for i := 0; i < 2000; i++ {
		if s := g(rng); strings.Contains(s[4:6], "XI") && s[4:6] == "XI" {
			t.Fatalf("generated BIC %s has country XI", s)
		}
	}
}

// vatCase: a documentation example (with prefix), the VIES structure of the country and the index of a
// digit that makes the example invalid when changed.
type vatCase struct {
	cc, valid, vies string
	badAt           int // index in the body
}

var vatCases = []vatCase{
	{"AT", "ATU13585627", `ATU\d{8}`, 8},
	{"BE", "BE0123456749", `BE[01]\d{9}`, 9},
	{"BG", "BG175074752", `BG\d{9,10}`, 8},
	{"CY", "CY10259033P", `CY\d{8}[A-Z]`, 8},
	{"CZ", "CZ25123891", `CZ\d{8,10}`, 7},
	{"DE", "DE136695976", `DE\d{9}`, 8},
	{"DK", "DK13585628", `DK\d{8}`, 7},
	{"EE", "EE100931558", `EE\d{9}`, 8},
	{"EL", "EL094259216", `EL\d{9}`, 8},
	{"ES", "ESA58818501", `ES[A-Z0-9]\d{7}[A-Z0-9]`, 8},
	{"FI", "FI20774740", `FI\d{8}`, 7},
	{"FR", "FR40303265045", `FR[A-Z0-9]{2}\d{9}`, 10},
	{"HR", "HR33392005961", `HR\d{11}`, 10},
	{"HU", "HU12892312", `HU\d{8}`, 7},
	{"IE", "IE6433435F", `IE(\d[A-Z+*]\d{5}[A-Z]|\d{7}[A-W][A-IW]?)`, 7},
	{"IT", "IT00743110157", `IT\d{11}`, 10},
	{"LT", "LT119511515", `LT(\d{9}|\d{12})`, 8},
	{"LU", "LU15027442", `LU\d{8}`, 7},
	{"LV", "LV40003521600", `LV\d{11}`, 9},
	{"MT", "MT11679112", `MT\d{8}`, 7},
	{"NL", "NL004495445B01", `NL\d{9}B\d{2}`, 8},
	{"PL", "PL8567346215", `PL\d{10}`, 9},
	{"PT", "PT501964843", `PT\d{9}`, 8},
	{"RO", "RO18547290", `RO\d{2,10}`, 7},
	{"SE", "SE556188840401", `SE\d{12}`, 9},
	{"SI", "SI50223054", `SI\d{8}`, 7},
	{"SK", "SK2022749619", `SK\d{10}`, 9},
	{"XI", "XI980780684", `XI(\d{9}|\d{12}|GD\d{3}|HA\d{3})`, 8},
}

func TestVATExamples(t *testing.T) {
	if len(vatCases) != 28 || len(VATCountries()) != 28 {
		t.Fatalf("cases %d, validators %d, want 28", len(vatCases), len(VATCountries()))
	}
	for _, tc := range vatCases {
		f := mustGet(t, "vat_"+strings.ToLower(tc.cc))
		if !regexp.MustCompile("^" + tc.vies + "$").MatchString(tc.valid) {
			t.Errorf("%s: %s does not have the VIES structure", tc.cc, tc.valid)
		}
		body := tc.valid[2:]
		if !f(tc.valid) || !f(body) {
			t.Errorf("%s: %s rejected (with or without prefix)", tc.cc, tc.valid)
		}
		bad := []byte(body)
		if c := bad[tc.badAt]; c >= '0' && c <= '9' {
			bad[tc.badAt] = '0' + (c-'0'+1)%10
		} else {
			bad[tc.badAt] = 'A' + (c-'A'+1)%26
		}
		if f(tc.cc+string(bad)) || f(string(bad)) {
			t.Errorf("%s: invalid %s accepted", tc.cc, bad)
		}
		if f(tc.cc+strings.Repeat("1", len(body))) || f(tc.cc+strings.Repeat("0", len(body))) || f("") || f(tc.cc) {
			t.Errorf("%s: repeated or empty input accepted", tc.cc)
		}
	}
}

// TestVATBranches covers the forms that the examples above do not: other lengths and types.
func TestVATBranches(t *testing.T) {
	for _, tc := range []struct {
		fn, in string
		want   bool
	}{
		{"vat_bg", "7523169263", true}, // personal number (EGN), mod 11
		{"vat_es", "54362315K", true},  // DNI
		{"vat_es", "54362315A", false}, // wrong letter
		{"vat_es", "X1234567L", true},  // NIE
		{"vat_ie", "8D79739I", true},   // old form
		{"vat_ie", "8D79739A", false},
		{"vat_xi", "GD001", true},
		{"vat_xi", "GD500", false},
		{"vat_xi", "HA500", true},
		{"vat_xi", "HA499", false},
		{"vat_nl", "004495445B00", false}, // branch 00
		{"vat_lt", "119511515", true},
		{"vat_lt", "119511525", false},
		{"vat_cz", "6" + "12345678", true}, // 9 digits starting with 6: format only
		{"vat_cz", "912345678", false},
		{"vat_sk", "2122749619", false},
	} {
		f := mustGet(t, tc.fn)
		if got := f(tc.in); got != tc.want {
			t.Errorf("%s(%q) = %v, want %v", tc.fn, tc.in, got, tc.want)
		}
	}
}

// TestEUCoreGenerators: every generator output is accepted and the same seed gives the same numbers.
func TestEUCoreGenerators(t *testing.T) {
	names := []string{"iban", "bic", "lei", "eori", "sepa_creditor_id", "rf_reference"}
	for _, cc := range VATCountries() {
		names = append(names, "vat_"+cc)
	}
	for _, name := range names {
		f := mustGet(t, name)
		g1, err := Generator(name, nil)
		if err != nil {
			t.Fatal(err)
		}
		g2, _ := Generator(name, nil)
		r1, r2 := rand.New(rand.NewSource(11)), rand.New(rand.NewSource(11))
		for i := 0; i < 300; i++ {
			a, b := g1(r1), g2(r2)
			if a != b {
				t.Fatalf("%s: same seed, different numbers %q %q", name, a, b)
			}
			if !f(a) {
				t.Fatalf("%s: generated %q rejected", name, a)
			}
		}
	}
}

func TestVATRejectDoesNotAllocate(t *testing.T) {
	inputs := []string{"", "1", "ABCDEFGHI", "123456789", "999999999999", "XX12345678", "IE8D79739A", "ES12345678Z"}
	for _, cc := range VATCountries() {
		f := mustGet(t, "vat_"+cc)
		if n := testing.AllocsPerRun(50, func() {
			for _, s := range inputs {
				f(s)
			}
		}); n != 0 {
			t.Errorf("vat_%s: allocs = %v, want 0", cc, n)
		}
	}
}
