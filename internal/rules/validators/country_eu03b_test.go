package validators

import (
	"math/rand"
	"testing"
)

func TestEU03bValidators(t *testing.T) {
	tests := []struct {
		name, in string
		want     bool
	}{
		{"pl_pesel", "44051401359", true}, // catalog example
		{"pl_pesel", "44051401358", false},
		{"pl_pesel", "44131401359", false}, // month 13
		{"pl_pesel", "44023001359", false}, // 30 February
		{"pl_pesel", "4405140135", false},
		{"pl_pesel", "11111111111", false},
		{"pl_pesel", "", false},
		{"se_personnummer", "8803200016", true}, // catalog example 880320-0016
		{"se_personnummer", "198803200016", true},
		{"se_personnummer", "8803200017", false},
		{"se_personnummer", "8813200012", false}, // month 13
		{"se_personnummer", "880380001", false},
		{"se_personnummer", "", false},
		{"fi_hetu", "131052-308T", true}, // catalog example
		{"fi_hetu", "131052-308U", false},
		{"fi_hetu", "310452-308T", false}, // 31 April
		{"fi_hetu", "131052Z308T", false},
		{"fi_hetu", "131052308T", false},
	}
	for _, tc := range tests {
		f, err := Get(tc.name, nil)
		if err != nil {
			t.Fatal(err)
		}
		if got := f(tc.in); got != tc.want {
			t.Errorf("%s(%q) = %v, want %v", tc.name, tc.in, got, tc.want)
		}
		if _, err := Get(tc.name, params2(t, `{"x":1}`)); err == nil {
			t.Errorf("%s: unknown parameter accepted", tc.name)
		}
	}
}

func TestEU03bGeneratorsPassTheirValidator(t *testing.T) {
	for _, name := range []string{"pl_pesel", "se_personnummer", "fi_hetu"} {
		f, _ := Get(name, nil)
		g, err := Generator(name, nil)
		if err != nil {
			t.Fatal(err)
		}
		rng := rand.New(rand.NewSource(7))
		for i := 0; i < 2000; i++ {
			if s := g(rng); !f(s) {
				t.Fatalf("%s generated %q, the validator rejects it", name, s)
			}
		}
	}
}
