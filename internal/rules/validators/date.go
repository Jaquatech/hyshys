package validators

import (
	"fmt"
	"math/rand"
	"sort"
	"strconv"
)

func init() {
	Register("date_in_id", newDateInID)
	RegisterGenerator("date_in_id", genDateInID)
}

// dateParams are the parsed parameters of date_in_id.
type dateParams struct {
	layout     string
	y, m, d    []int // string positions of the year, month and day digits
	c          int   // position of the century character, -1 when none
	centuryMap map[byte]int
	monthOff   map[int]int // month offset -> century base, 0 = century unknown
	dayOff     []int
	offs       []int // the keys of monthOff, sorted
	minYear    int
	maxYear    int
}

// newDateInID: checks that the birth date written in an identifier is a real
// date. Parameters:
//
//	layout        one character per position: Y, M, D (digits), C (the
//	              century character), anything else (. or a letter) is not
//	              looked at. The string must have exactly this length. Y comes
//	              twice (YY) or four times (YYYY).
//	century       "sep" or "digit": the character at C is looked up in
//	              century_map; "month_offset": the month has an offset per
//	              century (month_offsets); "none": no century information, a
//	              two-digit year may belong to 1900+ or 2000+. Left out, it is
//	              guessed from the other parameters.
//	century_map   character -> century base ("1900"): {"+":"1800","-":"1900","A":"2000"}
//	month_offsets offset -> century base, "" when the offset says nothing about
//	              the century: {"0":"1900","20":"2000"} (PESEL), {"0":"","50":""} (CZ)
//	day_offsets   offsets added to the day: [0,60] (SE coordination numbers)
//	min_year, max_year  the accepted years (default 1800 and 2099)
func newDateInID(p Params) (Func, error) {
	d, err := parseDate(p)
	if err != nil {
		return nil, err
	}
	return d.valid, nil
}

func parseDate(p Params) (*dateParams, error) {
	if err := p.Unknown("layout", "century", "century_map", "month_offsets", "day_offsets", "min_year", "max_year"); err != nil {
		return nil, err
	}
	d := &dateParams{c: -1, centuryMap: map[byte]int{}, monthOff: map[int]int{}}
	var err error
	if d.layout, err = p.String("layout", ""); err != nil {
		return nil, err
	}
	if d.layout == "" {
		return nil, fmt.Errorf("param \"layout\" is required")
	}
	for i := 0; i < len(d.layout); i++ {
		switch ch := d.layout[i]; ch {
		case 'Y':
			d.y = append(d.y, i)
		case 'M':
			d.m = append(d.m, i)
		case 'D':
			d.d = append(d.d, i)
		case 'C':
			if d.c >= 0 {
				return nil, fmt.Errorf("param \"layout\" has more than one C")
			}
			d.c = i
		case '.':
		default:
			return nil, fmt.Errorf("param \"layout\" may hold only Y, M, D, C and '.'")
		}
	}
	if len(d.y) != 2 && len(d.y) != 4 {
		return nil, fmt.Errorf("param \"layout\" needs YY or YYYY")
	}
	if len(d.m) != 2 || len(d.d) != 2 {
		return nil, fmt.Errorf("param \"layout\" needs exactly MM and DD")
	}
	if d.minYear, err = p.Int("min_year", 1800); err != nil {
		return nil, err
	}
	if d.maxYear, err = p.Int("max_year", 2099); err != nil {
		return nil, err
	}
	if d.minYear < 1 || d.maxYear < d.minYear || d.maxYear > 9999 {
		return nil, fmt.Errorf("params \"min_year\" and \"max_year\" are not a year range")
	}
	if d.dayOff, err = p.Ints("day_offsets"); err != nil {
		return nil, err
	}
	if len(d.dayOff) == 0 {
		d.dayOff = []int{0}
	}
	for _, o := range d.dayOff {
		if o < 0 || o > 90 {
			return nil, fmt.Errorf("param \"day_offsets\" must be between 0 and 90")
		}
	}
	cm, err := p.StringMap("century_map")
	if err != nil {
		return nil, err
	}
	for k, v := range cm {
		base, err := strconv.Atoi(v)
		if len(k) != 1 || err != nil || base < 100 || base%100 != 0 || base > 9900 {
			return nil, fmt.Errorf("param \"century_map\" maps one character to a century such as \"1900\"")
		}
		d.centuryMap[k[0]] = base
	}
	mo, err := p.StringMap("month_offsets")
	if err != nil {
		return nil, err
	}
	for k, v := range mo {
		off, err := strconv.Atoi(k)
		if err != nil || off < 0 || off > 90 {
			return nil, fmt.Errorf("param \"month_offsets\" keys are numbers from 0 to 90")
		}
		base := 0
		if v != "" {
			if base, err = strconv.Atoi(v); err != nil || base < 100 || base%100 != 0 || base > 9900 {
				return nil, fmt.Errorf("param \"month_offsets\" values are \"\" or a century such as \"1900\"")
			}
		}
		d.monthOff[off] = base
	}
	mode, err := p.String("century", "")
	if err != nil {
		return nil, err
	}
	if mode == "" {
		switch {
		case d.c >= 0:
			mode = "sep"
		case len(d.monthOff) > 0:
			mode = "month_offset"
		default:
			mode = "none"
		}
	}
	switch mode {
	case "sep", "digit":
		if d.c < 0 || len(d.centuryMap) == 0 {
			return nil, fmt.Errorf("century %q needs a C in the layout and \"century_map\"", mode)
		}
	case "month_offset":
		if len(d.monthOff) == 0 {
			return nil, fmt.Errorf("century \"month_offset\" needs \"month_offsets\"")
		}
	case "none":
		if d.c >= 0 {
			return nil, fmt.Errorf("century \"none\" does not take a C in the layout")
		}
	default:
		return nil, fmt.Errorf("param \"century\" must be sep, digit, month_offset or none")
	}
	if mode != "sep" && mode != "digit" {
		d.centuryMap = nil
		if d.c >= 0 {
			return nil, fmt.Errorf("a C in the layout needs century sep or digit")
		}
	}
	if mode != "month_offset" {
		d.monthOff = map[int]int{0: 0}
	}
	for o := range d.monthOff {
		d.offs = append(d.offs, o)
	}
	sort.Ints(d.offs)
	return d, nil
}

func digitsAt(s string, pos []int) (int, bool) {
	n := 0
	for _, i := range pos {
		c := s[i]
		if c < '0' || c > '9' {
			return 0, false
		}
		n = n*10 + int(c-'0')
	}
	return n, true
}

func daysIn(year, month int) int {
	switch month {
	case 2:
		if year%4 == 0 && (year%100 != 0 || year%400 == 0) {
			return 29
		}
		return 28
	case 4, 6, 9, 11:
		return 30
	}
	return 31
}

func (d *dateParams) valid(s string) bool {
	if len(s) != len(d.layout) {
		return false
	}
	yy, ok1 := digitsAt(s, d.y)
	mm, ok2 := digitsAt(s, d.m)
	dd, ok3 := digitsAt(s, d.d)
	if !ok1 || !ok2 || !ok3 {
		return false
	}
	// Candidate years: from the century character, from the month offset, or
	// both centuries of a two-digit year. No allocation.
	cBase := 0
	if d.c >= 0 {
		b, ok := d.centuryMap[s[d.c]]
		if !ok {
			return false
		}
		cBase = b
	}
	for _, mo := range d.offs {
		month := mm - mo
		if month < 1 || month > 12 {
			continue
		}
		buf := [2]int{}
		cands := buf[:1]
		switch b := d.monthOff[mo]; {
		case len(d.y) == 4:
		case b != 0:
			cands[0] = b
		case cBase != 0:
			cands[0] = cBase
		default:
			buf = [2]int{1900, 2000}
			cands = buf[:]
		}
		for _, base := range cands {
			year := base + yy
			if len(d.y) == 4 {
				year = yy
			}
			if year < d.minYear || year > d.maxYear {
				continue
			}
			for _, do := range d.dayOff {
				if day := dd - do; day >= 1 && day <= daysIn(year, month) {
					return true
				}
			}
		}
	}
	return false
}

// genDateInID writes a random real date (years from min_year to 2020 at most)
// into the layout; positions marked '.' get random digits.
func genDateInID(p Params) (GenFunc, error) {
	d, err := parseDate(p)
	if err != nil {
		return nil, err
	}
	hi := d.maxYear
	if hi > 2020 {
		hi = 2020
	}
	if hi < d.minYear {
		hi = d.minYear
	}
	var chars []byte // century characters in a fixed order
	for c := range d.centuryMap {
		chars = append(chars, c)
	}
	sort.Slice(chars, func(i, j int) bool { return chars[i] < chars[j] })
	var offs []int
	for o := range d.monthOff {
		offs = append(offs, o)
	}
	sort.Ints(offs)

	return func(rng *rand.Rand) string {
		for try := 0; try < 1000; try++ {
			year := d.minYear + rng.Intn(hi-d.minYear+1)
			base := year / 100 * 100
			b := []byte(d.layout)
			if d.c >= 0 {
				var opts []byte
				for _, c := range chars {
					if d.centuryMap[c] == base {
						opts = append(opts, c)
					}
				}
				if len(opts) == 0 {
					continue
				}
				b[d.c] = opts[rng.Intn(len(opts))]
			}
			var mopts []int
			for _, o := range offs {
				if cb := d.monthOff[o]; cb == 0 || cb == base || len(d.y) == 4 {
					mopts = append(mopts, o)
				}
			}
			if len(mopts) == 0 {
				continue
			}
			mo := mopts[rng.Intn(len(mopts))]
			month := 1 + rng.Intn(12)
			do := d.dayOff[rng.Intn(len(d.dayOff))]
			day := 1 + rng.Intn(daysIn(year, month))
			if month+mo > 99 || day+do > 99 {
				continue
			}
			put := func(pos []int, v int) {
				for i := len(pos) - 1; i >= 0; i-- {
					b[pos[i]] = byte('0' + v%10)
					v /= 10
				}
			}
			if len(d.y) == 4 {
				put(d.y, year)
			} else {
				put(d.y, year%100)
			}
			put(d.m, month+mo)
			put(d.d, day+do)
			for i, ch := range b {
				if ch == '.' {
					b[i] = digitSet[rng.Intn(10)]
				}
			}
			if s := string(b); d.valid(s) {
				return s
			}
		}
		panic("validators: date_in_id generator found no date (the parameters admit none)")
	}, nil
}
