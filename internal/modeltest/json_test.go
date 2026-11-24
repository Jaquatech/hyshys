package modeltest

import "testing"

func TestJSONValidFenced(t *testing.T) {
	tests := []struct {
		name       string
		answer     string
		wantValid  bool
		wantFenced bool
	}{
		{"plain JSON", `{"email": "a@example.fi"}`, true, false},
		{"fenced json", "```json\n{\"email\": \"a@example.fi\"}\n```", true, true},
		{"fenced without language", "```\n{\"ip\": \"10.20.30.40\"}\n```\n", true, true},
		{"fenced broken JSON", "```json\n{\"email\": \n```", false, false},
		{"text before the fence", "Here you go:\n```json\n{\"iban\": \"FI21\"}\n```", false, false},
		{"empty answer", "", false, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			valid, fenced := jsonValid(tc.answer)
			if valid != tc.wantValid || fenced != tc.wantFenced {
				t.Fatalf("jsonValid = (valid %t, fenced %t), want (valid %t, fenced %t)",
					valid, fenced, tc.wantValid, tc.wantFenced)
			}
		})
	}
}
