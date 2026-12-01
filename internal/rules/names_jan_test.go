package rules

import (
	"reflect"
	"testing"
)

// A first name from the list is a name only together with a surname (fx19).
// All values below are fictional test data.
func TestNameFirstNameJan(t *testing.T) {
	r := ruleByName(t, "name")
	tests := []struct {
		text string
		want []string
	}{
		{"Hei, I am Jan Virtanen.", []string{"Jan Virtanen"}},
		{"Jan said so.", nil},
		{"Due Jan 5.", nil},
		{"Jan 2026 report", nil},
	}
	for _, tt := range tests {
		got := values(Find(tt.text, []Rule{r}))
		if len(tt.want) == 0 && len(got) == 0 {
			continue
		}
		if !reflect.DeepEqual(got, tt.want) {
			t.Errorf("name %q: got %q, want %q", tt.text, got, tt.want)
		}
	}
}
