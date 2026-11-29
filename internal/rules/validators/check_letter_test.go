package validators

import "testing"

func TestCheckLetterTable(t *testing.T) {
	const dni = `{"modulus":23,"table":"TRWAGMYFPDXBNJZSQVHLCKE","length":9}`
	f, err := Get("check_letter_table", params(t, dni))
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		in   string
		want bool
	}{
		{"54362315K", true},
		{"12345678Z", true},
		{"54362315A", false}, // wrong letter
		{"5436231K", false},  // too short
		{"00000000T", false}, // all zero
		{"1234567AZ", false}, // letter inside the number
		{"", false},
		{"K", false},
	}
	for _, c := range cases {
		if got := f(c.in); got != c.want {
			t.Errorf("check_letter_table(%q) = %v, want %v", c.in, got, c.want)
		}
	}
	for _, bad := range []string{
		`{}`, `{"modulus":23,"table":"ABC"}`, `{"modulus":3,"table":"ABC","x":1}`,
		`{"modulus":2,"table":"Aé"}`, `{"modulus":2,"table":"AB","length":1}`,
	} {
		if _, err := Get("check_letter_table", params(t, bad)); err == nil {
			t.Errorf("params %s accepted", bad)
		}
	}
}
