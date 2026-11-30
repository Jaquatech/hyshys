package rules

import (
	"strings"
	"testing"

	"hyshys/internal/rules/validators"
)

// ibanWithCheck builds an IBAN of an unlisted country with correct mod 97 check digits.
func ibanWithCheck(cc, bban string) string {
	for c := 2; c < 99; c++ {
		s := cc + string(rune('0'+c/10)) + string(rune('0'+c%10)) + bban
		if validators.IBANMod97(s) {
			return s
		}
	}
	return ""
}

func TestUnlistedIBANLength(t *testing.T) {
	for _, n := range []int{14, 35} {
		s := ibanWithCheck("SA", strings.Repeat("1", n-4))
		if len(s) != n || !validators.IBANMod97(s) {
			t.Fatalf("setup failed for length %d", n)
		}
		if keepIBAN(s) {
			t.Errorf("length %d kept", n)
		}
	}
	if s := ibanWithCheck("SA", strings.Repeat("1", 20)); !keepIBAN(s) {
		t.Error("length 24 not kept")
	}
}

func TestRegistryIBANStillRejectsUnlisted(t *testing.T) {
	f, err := validators.Get("iban", nil)
	if err != nil {
		t.Fatal(err)
	}
	if f("SA0380000000608010167519") {
		t.Error("registry validator accepted SA")
	}
}
