package validators

// ibanSpec is the registry entry of one IBAN country: the total length and the
// BBAN structure in SWIFT notation (4!n = 4 digits, 4!a = 4 letters, 4!c = 4
// letters or digits). Copied from the IBAN registry list (50 entries, XK included).
type ibanSpec struct {
	length    int
	structure string
}

var ibanTable = map[string]ibanSpec{
	"AD": {24, "4!n4!n12!c"},
	"AL": {28, "8!n16!c"},
	"AT": {20, "5!n11!n"},
	"BA": {20, "3!n3!n8!n2!n"},
	"BE": {16, "3!n7!n2!n"},
	"BG": {22, "4!a4!n2!n8!c"},
	"BY": {28, "4!c4!n16!c"},
	"CH": {21, "5!n12!c"},
	"CY": {28, "3!n5!n16!c"},
	"CZ": {24, "4!n16!n"},
	"DE": {22, "8!n10!n"},
	"DK": {18, "4!n9!n1!n"},
	"EE": {20, "2!n14!n"},
	"ES": {24, "4!n4!n1!n1!n10!n"},
	"FI": {18, "3!n11!n"},
	"FO": {18, "4!n9!n1!n"},
	"FR": {27, "5!n5!n11!c2!n"},
	"GB": {22, "4!a6!n8!n"},
	"GE": {22, "2!a16!n"},
	"GI": {23, "4!a15!c"},
	"GL": {18, "4!n9!n1!n"},
	"GR": {27, "3!n4!n16!c"},
	"HR": {21, "7!n10!n"},
	"HU": {28, "3!n4!n1!n15!n1!n"},
	"IE": {22, "4!a6!n8!n"},
	"IS": {26, "4!n2!n6!n10!n"},
	"IT": {27, "1!a5!n5!n12!c"},
	"LI": {21, "5!n12!c"},
	"LT": {20, "5!n11!n"},
	"LU": {20, "3!n13!c"},
	"LV": {21, "4!a13!c"},
	"MC": {27, "5!n5!n11!c2!n"},
	"MD": {24, "2!c18!c"},
	"ME": {22, "3!n13!n2!n"},
	"MK": {19, "3!n10!c2!n"},
	"MT": {31, "4!a5!n18!c"},
	"NL": {18, "4!a10!n"},
	"NO": {15, "4!n6!n1!n"},
	"PL": {28, "8!n16!n"},
	"PT": {25, "4!n4!n11!n2!n"},
	"RO": {24, "4!a16!c"},
	"RS": {22, "3!n13!n2!n"},
	"SE": {24, "3!n16!n1!n"},
	"SI": {19, "5!n8!n2!n"},
	"SK": {24, "4!n6!n10!n"},
	"SM": {27, "1!a5!n5!n12!c"},
	"TR": {26, "5!n1!n16!c"},
	"UA": {29, "6!n19!c"},
	"VA": {22, "3!n15!n"},
	"XK": {20, "4!n10!n2!n"},
}

// bbanOK reports whether bban (the IBAN without country and check digits) has
// the structure of s: every group "N!n" is N digits, "N!a" N capital letters and
// "N!c" N capital letters or digits. It does not allocate.
func (s ibanSpec) bbanOK(bban string) bool {
	pos := 0
	st := s.structure
	for i := 0; i < len(st); {
		n := 0
		for st[i] != '!' {
			n = n*10 + int(st[i]-'0')
			i++
		}
		kind := st[i+1]
		i += 2
		if pos+n > len(bban) {
			return false
		}
		for _, c := range []byte(bban[pos : pos+n]) {
			switch kind {
			case 'n':
				if c < '0' || c > '9' {
					return false
				}
			case 'a':
				if c < 'A' || c > 'Z' {
					return false
				}
			default:
				if (c < '0' || c > '9') && (c < 'A' || c > 'Z') {
					return false
				}
			}
		}
		pos += n
	}
	return pos == len(bban)
}

// IBANLength gives the IBAN length of a country code (two capital letters).
func IBANLength(country string) (int, bool) {
	s, ok := ibanTable[country]
	return s.length, ok
}

// iso3166 lists the ISO 3166-1 alpha-2 codes plus XK (Kosovo, used by banks and
// the EU customs systems though not an ISO code) and XI (Northern Ireland, the
// EU's code in EORI and VAT numbers).
const iso3166 = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ " +
	"BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
	"CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ " +
	"DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
	"GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY " +
	"HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
	"KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY " +
	"MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ " +
	"NA NC NE NF NG NI NL NO NP NR NU NZ OM " +
	"PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
	"SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ " +
	"TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ " +
	"VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK XI"

var countrySet = func() map[string]bool {
	m := map[string]bool{}
	for i := 0; i+2 <= len(iso3166); i += 3 {
		m[iso3166[i:i+2]] = true
	}
	return m
}()

// IsCountryCode reports whether cc is a two-letter country code used in
// identifiers (ISO 3166-1 alpha-2 plus XK and XI).
func IsCountryCode(cc string) bool { return countrySet[cc] }
