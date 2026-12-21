package rules

import (
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"hyshys/internal/rules/validators"
)

// Built-in detectors for secrets, payment cards, bank accounts and Finnish IDs.
// Each regex finds candidates; Keep confirms them (check digits, valid dates).
// Builtin() in rules.go lists them in priority order.

var (
	privateKeyRe = regexp.MustCompile(`(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.+?-----END [A-Z ]*PRIVATE KEY-----`)
	jwtRe        = regexp.MustCompile(`\beyJ[A-Za-z0-9_\-]{8,}\.eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}`)
	apiKeyRe     = regexp.MustCompile(`\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|xox[abprs]-[A-Za-z0-9\-]{10,}|AIza[0-9A-Za-z_\-]{35})`)
	awsKeyRe     = regexp.MustCompile(`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`)
	// secretRe: key (optional prefix joined with _ or -), optional closing quote of the key, separator, then the
	// value in one of four forms, each with its own group: \"..\" (double-encoded), "..", '..' (escapes allowed)
	// and unquoted. The length check (8 characters) is in keepSecret. RE2 has no backreferences, so a quoted
	// value ends at the first unescaped quote of its own kind and the closing quote is not matched.
	secretRe  = regexp.MustCompile(`(?i)(?:\b|_)(?:password|passwd|pwd|secret|token|api[_-]?key)\b(?:\\?["'])?[ \t]*[:=][ \t]*(?:\\"((?:[^\\\n]|\\[^"\n])*)\\"|"((?:[^"\\\n]|\\.)*)|'((?:[^'\\\n]|\\.)*)|([^\s"',;]+))`)
	ibanRe    = regexp.MustCompile(`\b[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b`)
	cardRe    = regexp.MustCompile(`\b(?:\d{13,19}|\d{3,6}(?: \d{3,6}){2,4}|\d{3,6}(?:-\d{3,6}){2,4})\b`)
	hetuRe    = regexp.MustCompile(`\b\d{6}[-+A-FU-Y]\d{3}[0-9A-FHJ-NPR-Y]\b`)
	ytunnusRe = regexp.MustCompile(`\b\d{7}-\d\b`)
)

// hetuChecks maps n mod 31 to the check character of a Finnish personal ID (n = the 9 digits as a number).
const hetuChecks = "0123456789ABCDEFHJKLMNPRSTUVWXY"

// secretSymbols are the characters that make a secret value look like a real secret, not a word.
const secretSymbols = "!@#$%^&*_-+/="

func privateKeyRule() Rule {
	return Rule{Name: "private_key", Label: "PRIVATE_KEY", Re: privateKeyRe, Prefilter: prefilterPrivateKey}
}

func jwtRule() Rule {
	return Rule{Name: "jwt", Label: "JWT", Re: jwtRe, Prefilter: prefilterJWT}
}

func apiKeyRule() Rule {
	return Rule{Name: "api_key", Label: "API_KEY", Re: apiKeyRe, Prefilter: prefilterAPIKey}
}

func awsKeyRule() Rule {
	return Rule{Name: "aws_key", Label: "AWS_KEY", Re: awsKeyRe, Prefilter: prefilterAWSKey}
}

func secretAssignRule() Rule {
	return Rule{Name: "secret_assign", Label: "SECRET", Re: secretRe, Prefilter: prefilterSecretAssign, Keep: keepSecret, Group: 1, GroupTo: 4}
}

func ibanRule() Rule {
	return Rule{Name: "iban", Label: "IBAN", Re: ibanRe, Prefilter: prefilterIBAN, Keep: keepIBAN}
}

func cardRule() Rule {
	return Rule{Name: "card", Label: "CARD", Re: cardRe, Prefilter: prefilterCard, Keep: keepCard}
}

func hetuRule() Rule {
	return Rule{Name: "hetu", Label: "HETU", Re: hetuRe, Prefilter: prefilterHetu, Keep: keepHetu}
}

func ytunnusRule() Rule {
	return Rule{Name: "ytunnus", Label: "BUSINESS_ID", Re: ytunnusRe, Prefilter: prefilterYTunnus, Keep: keepBusinessID}
}

// PhoneRule returns the built-in phone rule. With no countries it is exactly Builtin()'s rule (8 to 15 digits).
// With ISO country codes (those of validators.PhoneCountries) its Keep also requires that the number fits the
// calling code and national length range of one of them (E.164 data in the validators package); an unknown
// country is an error.
func PhoneRule(countries []string) (Rule, error) {
	var r Rule
	for _, b := range Builtin() {
		if b.Name == "phone" {
			r = b
		}
	}
	if len(countries) == 0 {
		return r, nil
	}
	plans, err := validators.PhonePlansFor(countries)
	if err != nil {
		return Rule{}, err
	}
	base := r.Keep
	r.Keep = func(match string) bool {
		if !base(match) {
			return false
		}
		digits := digitsOnly(match)
		return validators.PhoneFits(plans, digits, match[0] == '+')
	}
	return r, nil
}

// keepSecret keeps a secret value (the password=... value, without the key) of at least 8 characters
// that has a digit or a symbol, so "token: required" is not a secret.
func keepSecret(value string) bool {
	return utf8.RuneCountInString(value) >= 8 && strings.ContainsAny(value, "0123456789"+secretSymbols)
}

// ibanCheck is the registry validator: the country is in the IBAN table, the length and the BBAN structure are
// the registry's for that country, and the ISO 7064 mod-97 result is 1.
var ibanCheck = func() validators.Func {
	f, err := validators.Get("iban", nil)
	if err != nil {
		panic("rules: iban validator: " + err.Error())
	}
	return f
}()

// keepIBAN removes the spaces of a match. A country in the registry table goes through the iban
// validator (length, BBAN structure, mod 97). Any other country keeps the 0.5.7 check, so a valid
// IBAN is still masked: length 15 to 34 and mod 97 equal to 1.
func keepIBAN(match string) bool {
	s := strings.ReplaceAll(match, " ", "")
	if len(s) < 15 || len(s) > 34 {
		return false
	}
	if _, listed := validators.IBANLength(s[:2]); listed {
		return ibanCheck(s)
	}
	return validators.IBANMod97(s)
}

// keepCard keeps 13 to 19 digit numbers that pass the Luhn check.
func keepCard(match string) bool {
	digits := digitsOnly(match)
	if len(digits) < 13 || len(digits) > 19 {
		return false
	}
	sum := 0
	double := false
	for i := len(digits) - 1; i >= 0; i-- {
		d := int(digits[i] - '0')
		if double {
			d *= 2
			if d > 9 {
				d -= 9
			}
		}
		sum += d
		double = !double
	}
	return sum%10 == 0
}

// keepHetu checks the date (century from the separator), that the date exists, and the check character.
func keepHetu(match string) bool {
	var century int
	switch sep := match[6]; {
	case sep == '+':
		century = 1800
	case sep >= 'A' && sep <= 'F':
		century = 2000
	default: // '-' and U to Y
		century = 1900
	}
	day, _ := strconv.Atoi(match[0:2])
	month, _ := strconv.Atoi(match[2:4])
	yy, _ := strconv.Atoi(match[4:6])
	year := century + yy
	t := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	if t.Year() != year || int(t.Month()) != month || t.Day() != day {
		return false
	}
	// n is the six date digits followed by the three individual digits.
	n, _ := strconv.Atoi(match[0:6] + match[7:10])
	return hetuChecks[n%31] == match[10]
}

// keepBusinessID checks the Finnish business ID check digit (weights 7,9,10,5,8,4,2).
func keepBusinessID(match string) bool {
	weights := [7]int{7, 9, 10, 5, 8, 4, 2}
	sum := 0
	for i, w := range weights {
		sum += w * int(match[i]-'0')
	}
	r := sum % 11
	check := int(match[8] - '0')
	switch {
	case r == 0:
		return check == 0
	case r == 1:
		return false
	default:
		return check == 11-r
	}
}

// digitsOnly returns the digit characters of s, in order.
func digitsOnly(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] >= '0' && s[i] <= '9' {
			b.WriteByte(s[i])
		}
	}
	return b.String()
}
