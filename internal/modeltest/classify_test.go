package modeltest

import "testing"

func TestClassify(t *testing.T) {
	const email = "maija.meikalainen@example.fi"
	tests := []struct {
		name   string
		answer string
		want   Status
	}{
		{"value present", "Reply to " + email + " today.", StatusOK},
		{"bare label", "Reply to EMAIL_1 today.", StatusMangled},
		{"bracketed label", "Reply to [EMAIL_1] today.", StatusMangled},
		{"lower case label", "Reply to <email_1> today.", StatusMangled},
		{"exact placeholder left", "Reply to <EMAIL_1> today.", StatusUnrestored},
		{"exact placeholder beside a mangled one", "<EMAIL_1> and [IBAN_1]", StatusUnrestored},
		{"unrelated text", "Thanks, the refund is on its way.", StatusDropped},
		{"empty answer", "", StatusDropped},
		{"value and leftover", email + " (was EMAIL_1)", StatusOK},
		{"value and exact leftover", "<EMAIL_1> " + email, StatusOK},
		{"unclosed variant", "Reply to <EMAIL_1 today.", StatusMangled},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := Classify(email, tc.answer); got != tc.want {
				t.Fatalf("Classify(%q) = %s, want %s", tc.answer, got, tc.want)
			}
		})
	}
}
