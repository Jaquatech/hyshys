package validators

import (
	"encoding/json"
	"sort"
	"strings"
	"testing"
)

func params(t *testing.T, js string) Params {
	t.Helper()
	var p Params
	if js == "" {
		return nil
	}
	if err := json.Unmarshal([]byte(js), &p); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestRegistry(t *testing.T) {
	for _, n := range []string{"luhn", "weighted_mod", "check_letter_table"} {
		if !Has(n) {
			t.Errorf("%s not registered", n)
		}
	}
	if _, err := Get("nope", nil); err == nil {
		t.Error("unknown validator accepted")
	}
	want := []string{"bic", "check_letter_table", "date_in_id", "de_idnr", "eori", "fi_hetu", "fr_nir", "iban", "iso7064_mod11_10",
		"lei", "luhn", "mod97", "pl_pesel", "rf_reference", "se_personnummer", "sepa_creditor_id", "weighted_mod"}
	for _, cc := range VATCountries() {
		want = append(want, "vat_"+cc)
	}
	sort.Strings(want)
	if len(VATCountries()) != 28 {
		t.Errorf("VATCountries = %v, want 27 member states and XI", VATCountries())
	}
	if got := strings.Join(Names(), ","); got != strings.Join(want, ",") {
		t.Errorf("Names = %s, want %s", got, strings.Join(want, ","))
	}
	defer func() {
		if recover() == nil {
			t.Error("duplicate Register did not panic")
		}
	}()
	Register("luhn", newLuhn)
}

func TestLuhn(t *testing.T) {
	tests := []struct {
		name, params, in string
		want             bool
	}{
		{"valid 11", "", "79927398713", true},
		{"valid card", `{"length":[13,19]}`, "4111111111111111", true},
		{"invalid check", "", "79927398710", false},
		{"empty", "", "", false},
		{"all zeros", "", "0000000000", false},
		{"repeated digit", "", "1111111111111", false},
		{"non digit", "", "7992739871x", false},
		{"too short", `{"length":[13,19]}`, "79927398713", false},
		{"too long", `{"length":[9,10]}`, "79927398713", false},
		{"exact length", `{"length":11}`, "79927398713", true},
		{"one char", "", "0", false},
	}
	for _, tc := range tests {
		f, err := Get("luhn", params(t, tc.params))
		if err != nil {
			t.Fatal(tc.name, err)
		}
		if got := f(tc.in); got != tc.want {
			t.Errorf("%s: luhn(%q) = %v, want %v", tc.name, tc.in, got, tc.want)
		}
	}
}

func TestLuhnBadParams(t *testing.T) {
	for _, js := range []string{`{"length":[1,5]}`, `{"length":[9,5]}`, `{"length":[1,2,3]}`, `{"length":"x"}`, `{"len":9}`} {
		if _, err := Get("luhn", params(t, js)); err == nil {
			t.Errorf("params %s accepted", js)
		}
	}
}

const pesel = `{"weights":[1,3,7,9,1,3,7,9,1,3],"mod":10,"result":"11-mod","map":{"10":"0"}}`

func TestWeightedMod(t *testing.T) {
	tests := []struct {
		name, params, in string
		want             bool
	}{
		{"pesel valid", pesel, "44051401359", true},
		{"pesel valid check 0 via map", pesel, "71000000000", true},
		{"pesel wrong check", pesel, "44051401358", false},
		{"pesel empty", pesel, "", false},
		{"pesel all zeros", pesel, "00000000000", false},
		{"pesel too short", pesel, "4405140135", false},
		{"pesel too long", pesel, "440514013599", false},
		{"pesel letter", pesel, "4405140135X", false},
		// mod 11, result "mod": payload 1,2,3 weights 3,2,1 -> 10 mod 11 = 10 is not a digit.
		{"mod plain valid", `{"weights":[3,2,1],"mod":11}`, "1233", false},
		{"mod plain valid 2", `{"weights":[3,2,1],"mod":7}`, "1233", true},
		{"mod%10", `{"weights":[3,2,1],"mod":11,"result":"mod%10"}`, "1230", true},
		{"check_at first", `{"weights":[3,2,1],"mod":7,"check_at":0}`, "3123", true},
		{"check_at first wrong", `{"weights":[3,2,1],"mod":7,"check_at":0}`, "4123", false},
	}
	for _, tc := range tests {
		f, err := Get("weighted_mod", params(t, tc.params))
		if err != nil {
			t.Fatal(tc.name, err)
		}
		if got := f(tc.in); got != tc.want {
			t.Errorf("%s: f(%q) = %v, want %v", tc.name, tc.in, got, tc.want)
		}
	}
}

func TestWeightedModBadParams(t *testing.T) {
	for _, js := range []string{
		``, `{}`, `{"weights":[1,2]}`, `{"weights":[1,2],"mod":1}`,
		`{"weights":[1,2],"mod":10,"check_at":3}`, `{"weights":[1,2],"mod":10,"result":"x"}`,
		`{"weights":[1,2],"mod":10,"map":[1]}`, `{"weights":[1,2],"mod":10,"extra":1}`,
	} {
		if _, err := Get("weighted_mod", params(t, js)); err == nil {
			t.Errorf("params %q accepted", js)
		}
	}
}

func TestExplainFuncIsExplainer(t *testing.T) {
	var e Explainer = ExplainFunc(func(s string) string { return "x" + s })
	if e.Explain("y") != "xy" {
		t.Error("ExplainFunc adapter")
	}
}
