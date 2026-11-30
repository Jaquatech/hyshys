package validators

import (
	"fmt"
	"sort"
	"strings"
)

// PhonePlan is the numbering data of one country used to judge phone number lengths: the country calling code
// and the allowed length of the national (significant) number, without the trunk prefix.
type PhonePlan struct {
	Code     string // country calling code without "+"
	Min, Max int    // digits of the national significant number
}

// phonePlans lists the European countries. Source: ITU-T Recommendation E.164 country calling codes (ITU
// Operational Bulletin, "List of ITU-T Recommendation E.164 assigned country codes") for the codes, and the
// national numbering plan summaries that ITU publishes with them (and the national regulators' plans) for the
// length of the national number. The ranges are deliberately generous: they cover every documented plan of the
// country (fixed, mobile and special services), so they filter digit strings that cannot be a number there and
// are not a numbering plan. A total number never exceeds the 15 digits of E.164. Check against the current ITU
// bulletin before tightening any range.
var phonePlans = map[string]PhonePlan{
	"AD": {"376", 6, 9},
	"AL": {"355", 8, 9},
	"AT": {"43", 4, 13},
	"BA": {"387", 8, 9},
	"BE": {"32", 8, 9},
	"BG": {"359", 7, 9},
	"BY": {"375", 9, 10},
	"CH": {"41", 9, 9},
	"CY": {"357", 8, 8},
	"CZ": {"420", 9, 9},
	"DE": {"49", 6, 13},
	"DK": {"45", 8, 8},
	"EE": {"372", 7, 10},
	"ES": {"34", 9, 9},
	"FI": {"358", 5, 12},
	"FR": {"33", 9, 9},
	"GB": {"44", 7, 10},
	"GR": {"30", 10, 10},
	"HR": {"385", 8, 9},
	"HU": {"36", 8, 9},
	"IE": {"353", 7, 11},
	"IS": {"354", 7, 9},
	"IT": {"39", 6, 12},
	"LI": {"423", 7, 9},
	"LT": {"370", 8, 8},
	"LU": {"352", 4, 11},
	"LV": {"371", 8, 8},
	"MC": {"377", 8, 9},
	"MD": {"373", 8, 8},
	"ME": {"382", 8, 9},
	"MK": {"389", 8, 8},
	"MT": {"356", 8, 8},
	"NL": {"31", 9, 9},
	"NO": {"47", 5, 8},
	"PL": {"48", 6, 9},
	"PT": {"351", 9, 11},
	"RO": {"40", 9, 9},
	"RS": {"381", 8, 9},
	"SE": {"46", 7, 13},
	"SI": {"386", 8, 8},
	"SK": {"421", 9, 9},
	"SM": {"378", 6, 10},
	"TR": {"90", 10, 10},
	"UA": {"380", 9, 9},
	"XK": {"383", 8, 9},
}

// PhoneCountries lists the country codes that have a phone plan, sorted.
func PhoneCountries() []string {
	out := make([]string, 0, len(phonePlans))
	for cc := range phonePlans {
		out = append(out, cc)
	}
	sort.Strings(out)
	return out
}

// PhonePlansFor returns the plans of the given ISO country codes (upper case). An unknown code is an error.
func PhonePlansFor(countries []string) ([]PhonePlan, error) {
	out := make([]PhonePlan, 0, len(countries))
	for _, cc := range countries {
		p, ok := phonePlans[strings.ToUpper(cc)]
		if !ok {
			return nil, fmt.Errorf("no phone plan for country %q", cc)
		}
		out = append(out, p)
	}
	return out, nil
}

// PhoneFits reports whether digits (digits only, as written) can be a number of one of the plans. With a
// leading "+" or "00" (international is true for "+", the "00" is detected here) the number must start with a
// plan's calling code and the rest must have its length. Otherwise it is a national number: its length, or its
// length without one leading trunk "0", must be in a plan's range.
func PhoneFits(plans []PhonePlan, digits string, international bool) bool {
	if !international && strings.HasPrefix(digits, "00") {
		digits, international = digits[2:], true
	}
	for _, p := range plans {
		if international {
			if strings.HasPrefix(digits, p.Code) {
				if n := len(digits) - len(p.Code); n >= p.Min && n <= p.Max {
					return true
				}
			}
			continue
		}
		n := len(digits)
		if (n >= p.Min && n <= p.Max) || (n > 0 && digits[0] == '0' && n-1 >= p.Min && n-1 <= p.Max) {
			return true
		}
	}
	return false
}
