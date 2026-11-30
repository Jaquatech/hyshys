package validators

import (
	"math/rand"
	"testing"
)

func TestDEIdNr(t *testing.T) {
	f, err := Get("de_idnr", nil)
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name, in string
		want     bool
	}{
		{"documentation example", "36574261809", true},
		{"wrong check digit", "36574261808", false},
		{"too short", "3657426180", false},
		{"too long", "365742618090", false},
		{"starts with 0", "06574261809", false},
		{"letters", "3657426180A", false},
		{"empty", "", false},
		{"all one digit", "11111111111", false},
		{"no digit repeated (first ten all different)", "12345678901", false},
		{"one digit four times", "11113456789", false},
		{"two digits repeated", "11223456789", false},
	}
	for _, tc := range tests {
		if got := f(tc.in); got != tc.want {
			t.Errorf("%s: de_idnr(%q) = %v, want %v", tc.name, tc.in, got, tc.want)
		}
	}
	if _, err := Get("de_idnr", params2(t, `{"x":1}`)); err == nil {
		t.Error("unknown parameter accepted")
	}
}

func TestFRNIR(t *testing.T) {
	f, err := Get("fr_nir", nil)
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name, in string
		want     bool
	}{
		{"documentation example", "295109912611193", true},
		{"Corsica 2A", "253072A07300443", true},
		{"Corsica 2B", "253072B07300470", true},
		{"wrong key", "295109912611194", false},
		{"Corsica 2A with the key of 2B", "253072A07300470", false},
		{"letters elsewhere", "29510A912611193", false},
		{"2A at the wrong place", "25A072A07300443", false},
		{"too short", "29510991261119", false},
		{"too long", "2951099126111933", false},
		{"starts with 0", "095109912611193", false},
		{"empty", "", false},
		{"all one digit", "111111111111111", false},
	}
	for _, tc := range tests {
		if got := f(tc.in); got != tc.want {
			t.Errorf("%s: fr_nir(%q) = %v, want %v", tc.name, tc.in, got, tc.want)
		}
	}
}

// TestCountryGenerators: every generated number passes its own validator, and the Corsican forms occur.
func TestCountryGenerators(t *testing.T) {
	for _, name := range []string{"de_idnr", "fr_nir"} {
		f, _ := Get(name, nil)
		g, err := Generator(name, nil)
		if err != nil {
			t.Fatal(err)
		}
		rng := rand.New(rand.NewSource(3))
		corsica := 0
		for i := 0; i < 2000; i++ {
			s := g(rng)
			if !f(s) {
				t.Fatalf("%s: generated %q fails its validator", name, s)
			}
			if name == "fr_nir" && (s[5:7] == "2A" || s[5:7] == "2B") {
				corsica++
			}
		}
		if name == "fr_nir" && corsica == 0 {
			t.Error("fr_nir generator never made a Corsican number")
		}
	}
}
