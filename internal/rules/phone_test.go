package rules

import (
	"reflect"
	"strings"
	"testing"
)

func phoneValues(text string) []string {
	var out []string
	for _, m := range Find(text, Builtin()) {
		if m.Rule == "phone" {
			out = append(out, m.Value)
		}
	}
	return out
}

// phoneCases: text and the exact phone values expected (none for nil).
var phoneCases = []struct {
	text string
	want []string
}{
	// still masked, same value as before
	{"+358 40 123 4567", []string{"+358 40 123 4567"}},
	{"+358401234567", []string{"+358401234567"}},
	{"+44 (0) 20 7946 0958", []string{"+44 (0) 20 7946 0958"}},
	{"+1 (555) 010-4477", []string{"+1 (555) 010-4477"}},
	{"040 123 4567", []string{"040 123 4567"}},
	{"040-1234567", []string{"040-1234567"}},
	{"0401234567", []string{"0401234567"}},
	{"(09) 123 4567", []string{"09) 123 4567"}},
	{"00358 40 123 4567", []string{"00358 40 123 4567"}},
	{"01.23.45.67.89", nil}, // the earlier ipv4 rule takes 23.45.67.89 and wins the overlap, as before
	{"12345678", []string{"12345678"}},
	{"Tel:040 123 4567", []string{"040 123 4567"}},
	{"puh.0401234567", []string{"0401234567"}},
	{"phone=0401234567", []string{"0401234567"}},
	{"tel_0401234567", []string{"0401234567"}},
	{"tel0401234567", []string{"0401234567"}},
	{"mobile0401234567", []string{"0401234567"}},
	{"fax0401234567", []string{"0401234567"}},
	{"0401234567ext 12", []string{"0401234567"}},
	{"040 123 4567x12", []string{"040 123 4567"}},
	{"abc0401234567", []string{"0401234567"}},
	{"0401234567a", []string{"0401234567"}},
	{"+358401234567deadbeef", []string{"+358401234567"}},
	// next to a hex word or UUID
	{"a1b2c3d4e5f6a7b8c9 040 123 4567", []string{"040 123 4567"}},
	{"550e8400-e29b-41d4-a716-446655440000 040 123 4567", []string{"040 123 4567"}},
	{"040 123 4567 550e8400-e29b-41d4-a716-446655440000", []string{"040 123 4567"}},
	{"040 123 4567 12345678-1234-1234-1234-123456789012 040 987 6543", []string{"040 123 4567", "040 987 6543"}},
	// no longer masked
	{"md5: 83412315ce284cd2209a76e1f4a0b9c1", nil},
	{"commit 8d79d7d918822153728951d3bba3eed1f854a0b1", nil},
	{`"trace": "59458933625520fb"`, nil},
	{"2780a294-7254-4b61-aacd-530b1a2c9d10", nil},
	{"550e8400-e29b-41d4-a716-446655440000", nil},
	{"05.12.2022", nil},
	{"2024-11-18 22:04:13", nil},
	{"05.12.2022 14:00", nil},
	{"2026-11-23", nil},
	{"request 78728ca6 finished", nil},
	// on purpose
	{"ts=1714315348", []string{"1714315348"}},
	{"request 68747813", []string{"68747813"}},
	{"20241118", []string{"20241118"}},
}

func TestPhoneHexUUIDDate(t *testing.T) {
	for _, tt := range phoneCases {
		if got := phoneValues(tt.text); !reflect.DeepEqual(got, tt.want) {
			t.Errorf("%q: got %q, want %q", tt.text, got, tt.want)
		}
	}
}

func TestPhoneLargeTextSameAsLines(t *testing.T) {
	var want []string
	var b strings.Builder
	for len(b.String()) < 3*largeTextSize {
		for _, tt := range phoneCases {
			want = append(want, tt.want...)
			b.WriteString(tt.text)
			b.WriteString("\n")
		}
	}
	if got := phoneValues(b.String()); !reflect.DeepEqual(got, want) {
		t.Errorf("large text: %d matches, want %d", len(got), len(want))
	}
}

func TestPhoneRuleCountriesUsesFinder(t *testing.T) {
	r, err := PhoneRule([]string{"FI"})
	if err != nil {
		t.Fatal(err)
	}
	got := Find("md5: 83412315ce284cd2209a76e1f4a0b9c1 +358 40 123 4567", []Rule{r})
	if len(got) != 1 || got[0].Value != "+358 40 123 4567" {
		t.Errorf("got %+v", got)
	}
}
