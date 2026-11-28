package rules

import (
	"reflect"
	"testing"
)

// All values below are fictional test data.

func TestBuiltinNamesAndOrder(t *testing.T) {
	var names []string
	for _, r := range Builtin() {
		names = append(names, r.Name)
	}
	want := []string{
		"email", "ipv4", "private_key", "jwt", "api_key", "aws_key",
		"secret_assign", "iban", "card", "hetu", "ytunnus", "name", "org", "phone",
	}
	if !reflect.DeepEqual(names, want) {
		t.Fatalf("Builtin() names = %v, want %v", names, want)
	}
}

func TestDetectors(t *testing.T) {
	const pemBlock = "-----BEGIN RSA PRIVATE KEY-----\nMIIBFAKEFAKEFAKEFAKEFAKEFAKEFAKE=\n-----END RSA PRIVATE KEY-----"
	const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk"

	tests := []struct {
		name string
		text string
		want []string // "Rule:Value"
	}{
		// hetu: a phone match on the same digits is expected where the Keep check fails.
		{name: "hetu valid dash", text: "ID 131052-308T ok", want: []string{"hetu:131052-308T"}},
		{name: "hetu valid 1900s", text: "ID 010170-123F ok", want: []string{"hetu:010170-123F"}},
		{name: "hetu valid plus", text: "ID 311299+9008 ok", want: []string{"hetu:311299+9008"}},
		{name: "hetu valid 2000s", text: "ID 150605A777V ok", want: []string{"hetu:150605A777V"}},
		{name: "hetu wrong check", text: "ID 131052-308U ok", want: []string{"phone:131052-308"}},
		{name: "hetu 31 february", text: "ID 310252-1230 ok", want: []string{"phone:310252-1230"}},

		{name: "iban valid with spaces", text: "Account FI21 1234 5600 0007 85 ok", want: []string{"iban:FI21 1234 5600 0007 85"}},
		{name: "iban valid no spaces", text: "Account FI2112345600000785 ok", want: []string{"iban:FI2112345600000785"}},
		{name: "iban valid GB", text: "Account GB82 WEST 1234 5698 7654 32 ok", want: []string{"iban:GB82 WEST 1234 5698 7654 32"}},
		{name: "iban valid DE", text: "Account DE89 3704 0044 0532 0130 00 ok", want: []string{"iban:DE89 3704 0044 0532 0130 00"}},
		{name: "iban bad check", text: "Account FI21 1234 5600 0007 86 ok", want: nil},

		{name: "card valid spaces", text: "Card 4111 1111 1111 1111 ok", want: []string{"card:4111 1111 1111 1111"}},
		{name: "card valid dashes", text: "Card 5555-5555-5555-4444 ok", want: []string{"card:5555-5555-5555-4444"}},
		{name: "card valid 15 digits", text: "Card 3782 822463 10005 ok", want: []string{"card:3782 822463 10005"}},
		{name: "card bad luhn", text: "Card 4111 1111 1111 1112 ok", want: nil},
		{name: "card 12 digits is phone", text: "Card 1234 5678 9012 ok", want: []string{"phone:1234 5678 9012"}},

		{name: "ytunnus valid", text: "Company 1234567-1 ok", want: []string{"ytunnus:1234567-1"}},
		{name: "ytunnus valid zero check", text: "Company 2345678-0 ok", want: []string{"ytunnus:2345678-0"}},
		{name: "ytunnus bad check", text: "Company 1234567-2 ok", want: []string{"phone:1234567-2"}},

		{name: "aws access key", text: "key AKIAIOSFODNN7EXAMPLE end", want: []string{"aws_key:AKIAIOSFODNN7EXAMPLE"}},
		{name: "api key anthropic", text: "key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX end", want: []string{"api_key:sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX"}},
		{name: "api key github", text: "key ghp_abcdefghijklmnopqrstuvwxyz0123456789 end", want: []string{"api_key:ghp_abcdefghijklmnopqrstuvwxyz0123456789"}},
		{name: "jwt", text: "JWT " + jwt + " ok", want: []string{"jwt:" + jwt}},
		{name: "private key block", text: pemBlock, want: []string{"private_key:" + pemBlock}},

		{name: "secret password equals", text: "password=hunter2abc", want: []string{"secret_assign:hunter2abc"}},
		{name: "secret api_key quoted", text: `api_key = "ab12cd34ef"`, want: []string{"secret_assign:ab12cd34ef"}},
		{name: "secret word value", text: "token: required", want: nil},
		{name: "secret empty value", text: "secret=", want: nil},
		{name: "secret password colon", text: "Password: Correct-Horse-9", want: []string{"secret_assign:Correct-Horse-9"}},
		{name: "secret json", text: `{"password":"Hunter2!x9"}`, want: []string{"secret_assign:Hunter2!x9"}},
		{name: "secret json spaced", text: `{"password": "Hunter2!x9", "user": "bob"}`, want: []string{"secret_assign:Hunter2!x9"}},
		{name: "secret python dict", text: `{'password': 'Hunter2!x9'}`, want: []string{"secret_assign:Hunter2!x9"}},
		{name: "secret double encoded", text: `{\"password\":\"Hunter2!x9\"}`, want: []string{"secret_assign:Hunter2!x9"}},
		{name: "secret json api_key", text: `{"api_key": "ab12cd34ef"}`, want: []string{"secret_assign:ab12cd34ef"}},
		{name: "secret client_secret", text: `{"client_secret":"s3cr3t-value"}`, want: []string{"secret_assign:s3cr3t-value"}},
		{name: "secret db_password", text: `{"db_password":"Pa55word!"}`, want: []string{"secret_assign:Pa55word!"}},
		{name: "secret x-api-key header", text: "x-api-key: ab12cd34ef99", want: []string{"secret_assign:ab12cd34ef99"}},
		{name: "secret access_token", text: `{"access_token":"eyJ0eXAi.abc123"}`, want: []string{"secret_assign:eyJ0eXAi.abc123"}},
		{name: "secret json escaped quote", text: `{"password":"Hun\"ter2!x9"}`, want: []string{`secret_assign:Hun\"ter2!x9`}},
		{name: "secret json word", text: `{"password":"required"}`, want: nil},
		{name: "secret json empty", text: `{"password":""}`, want: nil},
		{name: "secret json hint key", text: `{"password_hint":"Hunter2!x9"}`, want: nil},
		{name: "secret json token_count", text: `{"token_count": 1234567890}`, want: []string{"phone:1234567890"}}, // not a secret; only the phone rule sees it
		{name: "secret json tokens key", text: `{"tokens":"abc12345"}`, want: nil},

		// Behaviour from before the new detectors must still hold.
		{name: "email with plus", text: "Mail jan.virtanen+x@example.fi, thanks", want: []string{"email:jan.virtanen+x@example.fi"}},
		{name: "ipv4", text: "Host 192.168.1.1 is up", want: []string{"ipv4:192.168.1.1"}},
		{name: "international phone", text: "Call +358 40 123 4567 now", want: []string{"phone:+358 40 123 4567"}},
		{name: "iso date", text: "On 2026-11-23 we met", want: nil},

		{
			name: "card and email sorted",
			text: "Card 4111 1111 1111 1111 mail jan@example.fi",
			want: []string{"card:4111 1111 1111 1111", "email:jan@example.fi"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Find(tt.text, Builtin())
			var names []string
			for _, m := range got {
				names = append(names, m.Rule+":"+m.Value)
			}
			if !reflect.DeepEqual(names, tt.want) {
				t.Fatalf("Find(%q) = %v, want %v", tt.text, names, tt.want)
			}
		})
	}
}

// TestSecretAssignReplacesValueOnly checks that only the secret value is replaced: the key name
// and the quotes around the value stay in the anonymized text.
func TestSecretAssignReplacesValueOnly(t *testing.T) {
	const text = `password = "Hunter2!Secret"`
	const wantText = `password = "<SECRET_1>"`

	got := Find(text, Builtin())
	if len(got) != 1 {
		t.Fatalf("Find(%q) = %+v, want one match", text, got)
	}
	m := got[0]
	if m.Rule != "secret_assign" || m.Value != "Hunter2!Secret" {
		t.Fatalf("match = %+v, want secret_assign with value Hunter2!Secret", m)
	}
	if text[m.Start:m.End] != m.Value {
		t.Fatalf("span [%d,%d) of %q is %q, want the value", m.Start, m.End, text, text[m.Start:m.End])
	}
	anonymized := text[:m.Start] + "<" + m.Label + "_1>" + text[m.End:]
	if anonymized != wantText {
		t.Fatalf("anonymized = %q, want %q", anonymized, wantText)
	}
}

func TestSecretAssignJSONFormReplacesValueOnly(t *testing.T) {
	for _, tt := range []struct{ text, want string }{
		{`{"password":"Hunter2!x9"}`, `{"password":"<SECRET_1>"}`},
		{`{\"password\":\"Hunter2!x9\"}`, `{\"password\":\"<SECRET_1>\"}`},
	} {
		got := Find(tt.text, Builtin())
		if len(got) != 1 {
			t.Fatalf("Find(%q) = %+v, want one match", tt.text, got)
		}
		m := got[0]
		if out := tt.text[:m.Start] + "<SECRET_1>" + tt.text[m.End:]; out != tt.want {
			t.Fatalf("anonymized = %q, want %q", out, tt.want)
		}
	}
}

func TestDetectorLabels(t *testing.T) {
	got := Find("Card 4111 1111 1111 1111 mail jan@example.fi", Builtin())
	want := []Match{
		{Rule: "card", Label: "CARD", Start: 5, End: 24, Value: "4111 1111 1111 1111"},
		{Rule: "email", Label: "EMAIL", Start: 30, End: 44, Value: "jan@example.fi"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Find() = %+v, want %+v", got, want)
	}
}
