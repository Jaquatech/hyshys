package validators

import (
	"math/rand"
	"strings"
	"testing"
)

type vcase struct {
	in   string
	want bool
}

func runCases(t *testing.T, name, params string, cases []vcase) {
	t.Helper()
	f, err := Get(name, params2(t, params))
	if err != nil {
		t.Fatalf("%s %s: %v", name, params, err)
	}
	for _, c := range cases {
		if got := f(c.in); got != c.want {
			t.Errorf("%s %s (%q) = %v, want %v", name, params, c.in, got, c.want)
		}
	}
}

// params2 is params for tests that do not have a *testing.T at hand in a helper.
func params2(t *testing.T, js string) Params { return params(t, js) }

func TestISO7064(t *testing.T) {
	runCases(t, "iso7064_mod11_10", `{"length":11}`, []vcase{
		{"69435151530", true}, // OIB
		{"12345678903", true},
		{"69435151531", false},
		{"69435151540", false},
		{"6943515153", false}, // short
		{"6943515153A", false},
		{"00000000000", false},
		{"11111111111", false},
		{"", false},
	})
	runCases(t, "iso7064_mod11_10", ``, []vcase{{"69435151530", true}, {"0", false}})
}

func TestMod97(t *testing.T) {
	// whole number, RF style
	runCases(t, "mod97", `{"base":"iban","move":4,"prefix":"RF","length":[5,25]}`, []vcase{
		{"RF18539007547034", true},
		{"RF19539007547034", false},
		{"RF18539007547035", false},
		{"RF1A539007547034", false}, // letter in the check digits
		{"XX18539007547034", false},
		{"RF18", false},
		{"", false},
	})
	// Belgian national number: complement, born before 2000 / from 2000 (pad 2)
	runCases(t, "mod97", `{"style":"complement","length":11}`, []vcase{
		{"85073003328", true},
		{"00012511119", true},
		{"85073003329", false},
		{"85073003338", false},
		{"8507300332x", false},
	})
	runCases(t, "mod97", `{"style":"complement","length":11,"pad":"2"}`, []vcase{
		{"00012511148", true},
		{"00012511119", false},
		{"85073003328", false},
	})
	for _, bad := range []string{
		`{"base":"hex"}`, `{"style":"x"}`, `{"length":2}`, `{"move":1,"length":10}`, `{"move":4,"prefix":"RFXX"}`,
		`{"style":"complement","move":4,"length":10}`, `{"pad":"2"}`, `{"style":"complement","pad":"a"}`,
		`{"prefix":"RF","length":3}`, `{"nope":1}`, `{"length":[1,2,3]}`,
	} {
		if _, err := Get("mod97", params2(t, bad)); err == nil {
			t.Errorf("params %s accepted", bad)
		}
	}
}

func TestWeightedModMore(t *testing.T) {
	// PESEL: weights 1,3,7,9,1,3,7,9,1,3, check = (10 - sum mod 10) mod 10
	const pesel = `{"weights":[1,3,7,9,1,3,7,9,1,3],"mod":10,"result":"11-mod","map":{"10":"0"}}`
	runCases(t, "weighted_mod", pesel, []vcase{
		{"44051401359", true},
		{"02070803628", true},
		{"44051401358", false},
		{"4405140135", false},
		{"44051401a59", false},
		{"", false},
	})
	// check character at the start, the weights follow
	runCases(t, "weighted_mod", `{"weights":[1,2,3],"mod":10,"check_at":0}`, []vcase{
		{"4123", true}, // 1+4+9 = 14 mod 10 = 4
		{"5123", false},
	})
}

func TestParamErrors(t *testing.T) {
	for name, bads := range map[string][]string{
		"iso7064_mod11_10": {`{"length":1}`, `{"length":[5,3]}`, `{"x":1}`, `{"length":"a"}`},
		"date_in_id": {
			``, `{"layout":""}`, `{"layout":"YYMMD"}`, `{"layout":"YYMMDDX"}`, `{"layout":"YYMMDDCC","century_map":{"-":"1900"}}`,
			`{"layout":"YYMMDDC"}`, `{"layout":"YYMMDD","century":"sep"}`, `{"layout":"YYMMDD","century":"month_offset"}`,
			`{"layout":"YYMMDDC","century_map":{"-":"19"}}`, `{"layout":"YYMMDD","month_offsets":{"x":"1900"}}`,
			`{"layout":"YYMMDD","month_offsets":{"20":"19"}}`, `{"layout":"YYMMDD","day_offsets":[100]}`,
			`{"layout":"YYMMDD","min_year":2000,"max_year":1990}`, `{"layout":"YYMMDD","bogus":1}`,
			`{"layout":"YYMMDD","century":"later"}`, `{"layout":"YYYMMDD"}`,
		},
		"iban":             {`{"countries":["ZZ"]}`, `{"countries":"FI"}`, `{"x":1}`},
		"lei":              {`{"x":1}`},
		"eori":             {`{"x":1}`},
		"bic":              {`{"x":1}`},
		"sepa_creditor_id": {`{"x":1}`},
		"rf_reference":     {`{"x":1}`},
	} {
		for _, bad := range bads {
			if _, err := Get(name, params2(t, bad)); err == nil {
				t.Errorf("%s params %q accepted", name, bad)
			}
			if _, err := Generator(name, params2(t, bad)); err == nil {
				t.Errorf("%s generator params %q accepted", name, bad)
			}
		}
	}
}

func TestDateInID(t *testing.T) {
	const hetu = `{"layout":"DDMMYYC....","century_map":{"+":"1800","-":"1900","A":"2000"}}`
	runCases(t, "date_in_id", hetu, []vcase{
		{"131052-308T", true},
		{"010100A000X", true},
		{"290200A123B", true},  // 2000 is a leap year
		{"290200-123B", false}, // 1900 is not
		{"311152-308T", false}, // November has 30 days
		{"131352-308T", false}, // month 13
		{"130052-308T", false}, // month 0
		{"001052-308T", false}, // day 0
		{"131052X308T", false}, // unknown century character
		{"13105-2308T", false}, // not a digit
		{"131052-308", false},  // short
		{"", false},
	})
	runCases(t, "date_in_id", `{"layout":"YYMMDD....","day_offsets":[0,60]}`, []vcase{
		{"8112289874", true},
		{"8112889874", true}, // coordination number: day 28 + 60
		{"8112609874", false},
		{"8113289874", false},
		{"0002299874", true}, // 29 Feb 2000 (the 2000 reading)
		{"0102299874", false},
	})
	const pesel = `{"layout":"YYMMDD.....","month_offsets":{"0":"1900","20":"2000","40":"2100","60":"2200","80":"1800"}}`
	runCases(t, "date_in_id", pesel, []vcase{
		{"44051401359", true},
		{"02271409862", true}, // month 27 = July 2002
		{"44001401359", false},
		{"44053201359", false},
		{"44023001359", false},
		{"00222901359", true},  // 2000-02-29
		{"01222901359", false}, // 2001 is not a leap year
		{"44131401359", false}, // month 13 in the 1900s, but 33 is not a month either
	})
	runCases(t, "date_in_id", `{"layout":"YYYYMMDD","min_year":1900,"max_year":2030}`, []vcase{
		{"20240229", true}, {"20230229", false}, {"18990101", false}, {"20311231", false}, {"20241301", false},
	})
	// Czech: women have 50 added to the month; the century is unknown
	runCases(t, "date_in_id", `{"layout":"YYMMDD....","month_offsets":{"0":"","50":""}}`, []vcase{
		{"7001011234", true}, {"7051011234", true}, {"7013011234", false}, {"7063011234", false},
	})
}

func TestDateInIDNoAlloc(t *testing.T) {
	f, err := Get("date_in_id", params2(t, `{"layout":"YYMMDD....","month_offsets":{"0":"","50":""}}`))
	if err != nil {
		t.Fatal(err)
	}
	if n := testing.AllocsPerRun(100, func() { f("7013011234") }); n != 0 {
		t.Errorf("date_in_id reject path allocates %v times", n)
	}
}

func TestIBAN(t *testing.T) {
	runCases(t, "iban", ``, []vcase{
		{"FI2112345600000785", true},
		{"DE89370400440532013000", true},
		{"GB82WEST12345698765432", true},
		{"NL91ABNA0417164300", true},
		{"FR1420041010050500013M02606", true},
		{"NO9386011117947", true},
		{"MT84MALT011000012345MTLCAST001S", true},
		{"PL61109010140000071219812874", true},
		{"SE4550000000058398257466", true},
		{"DE89370400440532013001", false}, // check
		{"FI2112345600000786", false},
		{"FI211234560000078", false},      // Finnish length
		{"FI21123456000007850", false},    //
		{"DE8937040044053201300", false},  // wrong length for DE
		{"ZZ82WEST12345698765432", false}, // unknown country
		{"GB82west12345698765432", false}, // lower case
		{"GB8AWEST12345698765432", false}, // letter in check digits
		{"NO938601111794", false},         // short
		{"", false},
	})
	runCases(t, "iban", `{"countries":["FI","SE"]}`, []vcase{
		{"FI2112345600000785", true}, {"DE89370400440532013000", false},
	})
}

func TestLEI(t *testing.T) {
	runCases(t, "lei", ``, []vcase{
		{"5493001KJTIIGC8Y1R12", true},
		{"529900T8BM49AURSDO55", true},
		{"5493001KJTIIGC8Y1R13", false},
		{"5493001KJTIIGC8Y1R1", false},
		{"5493001KJTIIGC8Y1RAB", false},
		{"5493001kjtiigc8y1r12", false},
		{"00000000000000000000", false},
		{"", false},
	})
}

func TestEORI(t *testing.T) {
	runCases(t, "eori", ``, []vcase{
		{"DE123456789012345", true},
		{"NL123456789", true},
		{"FI12345678", true},
		{"GB123456789000", true},
		{"XI123456789000123", true},
		{"GB12345", false},
		{"GB12345678900A", false},
		{"XX1234567", false},
		{"DE111111111", false},
		{"DE12", false},
		{"DE1234567890123456", false},
		{"de123456789", false},
		{"", false},
	})
}

func TestBIC(t *testing.T) {
	runCases(t, "bic", ``, []vcase{
		{"DEUTDEFF", true},
		{"DEUTDEFF500", true},
		{"NDEAFIHH", true},
		{"ABNANL2A", true},
		{"DEUTXXFF", false}, // XX is not a country
		{"DEUT1EFF", false},
		{"DEUTDEF", false},
		{"DEUTDEFF50", false},
		{"deutdeff", false},
		{"DEUTDE-F", false},
		{"", false},
	})
}

func TestSEPACreditor(t *testing.T) {
	runCases(t, "sepa_creditor_id", ``, []vcase{
		{"DE98ZZZ09999999999", true},
		{"ES23ZZZ47690558N", true},
		{"DE99ZZZ09999999999", false},
		{"DE98ZZZ0999999999", false},
		{"DE98ZZZ", false},
		{"XX98ZZZ09999999999", false},
		{"DEAAZZZ09999999999", false},
		{"", false},
	})
}

func TestRFReference(t *testing.T) {
	runCases(t, "rf_reference", ``, []vcase{
		{"RF18539007547034", true},
		{"RF19539007547034", false},
		{"RF1853900754703", false},
		{"RF18539007547034539007547034", false}, // too long
		{"XX18539007547034", false},
		{"RF", false},
		{"", false},
	})
}

func TestIBANLengthAndCountries(t *testing.T) {
	if n, ok := IBANLength("FI"); !ok || n != 18 {
		t.Errorf("IBANLength(FI) = %d, %v", n, ok)
	}
	if _, ok := IBANLength("US"); ok {
		t.Error("US has no IBAN")
	}
	if len(ibanTable) != 50 {
		t.Errorf("IBAN table has %d countries", len(ibanTable))
	}
	// The table is consistent with its own structure strings.
	rng := rand.New(rand.NewSource(1))
	for cc, spec := range ibanTable {
		if got := len(cc) + 2 + len(bbanRandom(rng, spec.structure)); got != spec.length {
			t.Errorf("%s: structure %s gives length %d, table says %d", cc, spec.structure, got, spec.length)
		}
	}
	if len(countrySet) != 251 {
		t.Errorf("country set has %d codes, want 249 ISO + XK + XI", len(countrySet))
	}
	for _, cc := range []string{"FI", "DE", "XK", "XI", "GB", "US"} {
		if !IsCountryCode(cc) {
			t.Errorf("%s not a country code", cc)
		}
	}
	if IsCountryCode("XX") || IsCountryCode("fi") || IsCountryCode("F") {
		t.Error("bad country code accepted")
	}
}

// ---- generators ----

type genCase struct {
	name   string
	params string
	flip   bool // a changed digit must be rejected in at least 85 percent of cases
}

var genCases = []genCase{
	{"luhn", ``, true},
	{"luhn", `{"length":[13,19]}`, true},
	{"luhn", `{"length":9}`, true},
	{"weighted_mod", `{"weights":[1,3,7,9,1,3,7,9,1,3],"mod":10,"result":"11-mod","map":{"10":"0"}}`, true},
	{"weighted_mod", `{"weights":[2,7,6,5,4,3,2],"mod":11,"result":"mod","check_at":-1,"map":{"10":"X"}}`, true},
	{"weighted_mod", `{"weights":[9,8,7,6,5,4,3,2],"mod":11,"check_at":0,"result":"mod","map":{"10":"0"}}`, true},
	{"iso7064_mod11_10", ``, true},
	{"iso7064_mod11_10", `{"length":11}`, true},
	{"mod97", `{"base":"iban","move":4,"prefix":"RF","length":[5,25]}`, true},
	{"mod97", `{"length":[10,16]}`, true},
	{"mod97", `{"style":"complement","length":11}`, true},
	{"mod97", `{"style":"complement","length":11,"pad":"2"}`, true},
	{"check_letter_table", `{"modulus":23,"table":"TRWAGMYFPDXBNJZSQVHLCKE","length":9}`, true},
	{"check_letter_table", `{"modulus":23,"table":"TRWAGMYFPDXBNJZSQVHLCKE"}`, true},
	{"date_in_id", `{"layout":"DDMMYYC....","century_map":{"+":"1800","-":"1900","A":"2000"}}`, false},
	{"date_in_id", `{"layout":"YYMMDD....","day_offsets":[0,60]}`, false},
	{"date_in_id", `{"layout":"YYMMDD.....","month_offsets":{"0":"1900","20":"2000","40":"2100","60":"2200","80":"1800"}}`, false},
	{"date_in_id", `{"layout":"YYYYMMDD","min_year":1900}`, false},
	{"iban", ``, true},
	{"iban", `{"countries":["FI"]}`, true},
	{"lei", ``, true},
	{"rf_reference", ``, true},
	{"sepa_creditor_id", ``, true},
	{"eori", ``, false},
	{"bic", ``, false},
}

// flipDigit changes one digit of s to another digit; false when s has none
// that can be changed without changing the country prefix.
func flipDigit(rng *rand.Rand, s string) (string, bool) {
	var pos []int
	for i := 0; i < len(s); i++ {
		if s[i] >= '0' && s[i] <= '9' {
			pos = append(pos, i)
		}
	}
	if len(pos) == 0 {
		return "", false
	}
	i := pos[rng.Intn(len(pos))]
	d := byte('0' + (int(s[i]-'0')+1+rng.Intn(9))%10)
	return s[:i] + string(d) + s[i+1:], true
}

func TestGeneratorsAcceptedAndFlipRejected(t *testing.T) {
	for _, gc := range genCases {
		gc := gc
		t.Run(gc.name+" "+gc.params, func(t *testing.T) {
			f, err := Get(gc.name, params2(t, gc.params))
			if err != nil {
				t.Fatal(err)
			}
			g, err := Generator(gc.name, params2(t, gc.params))
			if err != nil {
				t.Fatal(err)
			}
			rng := rand.New(rand.NewSource(42))
			flips, rejected := 0, 0
			for i := 0; i < 1000; i++ {
				s := g(rng)
				if !f(s) {
					t.Fatalf("generated %q rejected", s)
				}
				if !gc.flip {
					continue
				}
				bad, ok := flipDigit(rng, s)
				if !ok {
					continue
				}
				flips++
				if !f(bad) {
					rejected++
				}
			}
			if gc.flip && float64(rejected) < 0.85*float64(flips) {
				t.Errorf("flipping a digit was rejected in %d of %d cases", rejected, flips)
			}
		})
	}
}

func TestGeneratorsDeterministic(t *testing.T) {
	for _, gc := range genCases {
		a, err := Generate(gc.name, rand.New(rand.NewSource(7)), params2(t, gc.params))
		if err != nil {
			t.Fatal(err)
		}
		b, _ := Generate(gc.name, rand.New(rand.NewSource(7)), params2(t, gc.params))
		if a != b || a == "" {
			t.Errorf("%s: same seed gave %q and %q", gc.name, a, b)
		}
	}
}

func TestEveryValidatorHasAGenerator(t *testing.T) {
	if a, b := strings.Join(Names(), ","), strings.Join(GeneratorNames(), ","); a != b {
		t.Errorf("validators %s\ngenerators %s", a, b)
	}
	if _, err := Generate("nope", rand.New(rand.NewSource(1)), nil); err == nil {
		t.Error("unknown generator accepted")
	}
	if HasGenerator("nope") || !HasGenerator("luhn") {
		t.Error("HasGenerator wrong")
	}
	defer func() {
		if recover() == nil {
			t.Error("duplicate RegisterGenerator did not panic")
		}
	}()
	RegisterGenerator("luhn", genLuhn)
}

func TestRejectPathDoesNotAllocate(t *testing.T) {
	for _, c := range []struct{ name, params, in string }{
		{"luhn", ``, "79927398710"},
		{"iso7064_mod11_10", ``, "69435151531"},
		{"mod97", `{"base":"iban","move":4,"prefix":"RF","length":[5,25]}`, "RF19539007547034"},
		{"iban", ``, "DE89370400440532013001"},
		{"lei", ``, "5493001KJTIIGC8Y1R13"},
		{"bic", ``, "DEUTXXFF"},
		{"sepa_creditor_id", ``, "DE99ZZZ09999999999"},
		{"weighted_mod", `{"weights":[1,3,7,9,1,3,7,9,1,3],"mod":10,"result":"11-mod","map":{"10":"0"}}`, "44051401358"},
	} {
		f, err := Get(c.name, params2(t, c.params))
		if err != nil {
			t.Fatal(err)
		}
		if f(c.in) {
			t.Fatalf("%s accepted %q", c.name, c.in)
		}
		if n := testing.AllocsPerRun(100, func() { f(c.in) }); n != 0 {
			t.Errorf("%s reject path allocates %v times", c.name, n)
		}
	}
}
