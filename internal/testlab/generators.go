package testlab

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"sort"
	"strconv"
	"strings"
	"time"

	"hyshys/internal/rules"
	"hyshys/internal/rules/validators"
)

// Gen says how one field gets its value. Type is the generator name; the other fields are its parameters and
// only the ones the type uses are read.
type Gen struct {
	Type     string            `json:"type"`
	Min      *float64          `json:"min,omitempty"`      // int, decimal
	Max      *float64          `json:"max,omitempty"`      // int, decimal
	Decimals *int              `json:"decimals,omitempty"` // decimal (default 2)
	Words    int               `json:"words,omitempty"`    // text (default 6)
	Prefix   string            `json:"prefix,omitempty"`   // sequence
	Start    *int64            `json:"start,omitempty"`    // sequence (default: time based)
	Value    json.RawMessage   `json:"value,omitempty"`    // fixed
	Values   []json.RawMessage `json:"values,omitempty"`   // list
	Template string            `json:"template,omitempty"` // template: free text with {generator} placeholders
	From     string            `json:"from,omitempty"`     // timestamp, RFC 3339 (default 2026-01-01T00:00:00Z)
	To       string            `json:"to,omitempty"`       // timestamp, RFC 3339 (default 2026-12-31T23:59:59Z)
	Offset   string            `json:"offset,omitempty"`   // timestamp, +02:00 style (default +02:00)
	Params   validators.Params `json:"params,omitempty"`   // validator generators (for example luhn: {"length":15})
}

// Part is one value a template inserted.
type Part struct {
	Generator string
	Value     string
}

// Value is what a generator makes: JSON is what goes into the message (string, json.Number, bool or any
// decoded JSON), Text is how the truth file writes it. A template also lists the values it inserted.
type Value struct {
	JSON  any
	Text  string
	Parts []Part
}

type genFn func(rng *rand.Rand) Value

type env struct{ now time.Time }

type builtin struct {
	desc   string
	params string
	build  func(g Gen, e env) (genFn, error)
}

var registry = map[string]builtin{}

func init() {
	reg := func(name, desc, params string, b func(Gen, env) (genFn, error)) {
		registry[name] = builtin{desc, params, b}
	}
	str := func(f func(rng *rand.Rand) string) func(Gen, env) (genFn, error) {
		return func(Gen, env) (genFn, error) {
			return func(rng *rand.Rand) Value { s := f(rng); return Value{JSON: s, Text: s} }, nil
		}
	}
	reg("email", "address at example.com", "", str(genEmail))
	reg("ipv4", "address in a documentation range (192.0.2.x, 198.51.100.x, 203.0.113.x)", "", str(genIPv4))
	reg("phone", "Finnish mobile number, +358 and 9 digits", "", str(genPhone))
	reg("msisdn", "subscriber number, like phone", "", str(genPhone))
	reg("api_key", "sk-proj- key of 40 characters", "", str(genAPIKey))
	reg("fi_business_id", "Finnish business ID (Y-tunnus) with a valid check digit", "", str(genBusinessID))
	reg("name", "first name from the built-in list and a capitalised surname", "", str(genName))
	reg("card", "16 digit payment card number (Luhn)", "", str(func(rng *rand.Rand) string {
		return mustValidator("luhn", validators.Params{"length": json.RawMessage("16")}, rng)
	}))
	reg("imei", "15 digit IMEI (Luhn)", "", str(func(rng *rand.Rand) string {
		return mustValidator("luhn", validators.Params{"length": json.RawMessage("15")}, rng)
	}))
	reg("imsi", "15 digit IMSI with Finnish MCC 244", "", str(func(rng *rand.Rand) string {
		return "244" + strconv.Itoa(10+rng.Intn(90)) + digits(rng, 10)
	}))
	reg("hetu", "Finnish personal ID (henkilötunnus)", "", str(func(rng *rand.Rand) string {
		return mustValidator("fi_hetu", nil, rng)
	}))
	reg("text", "lower case words", "words (default 6)", buildText)
	reg("int", "whole number, a JSON number", "min, max (default 0 to 1000)", buildInt)
	reg("decimal", "number with fixed decimals, a JSON number", "min, max, decimals (default 0 to 1000, 2)", buildDecimal)
	reg("bool", "true or false, a JSON boolean", "", func(Gen, env) (genFn, error) {
		return func(rng *rand.Rand) Value {
			b := rng.Intn(2) == 1
			return Value{JSON: b, Text: strconv.FormatBool(b)}
		}, nil
	})
	reg("uuid", "random UUID (version 4)", "", str(genUUID))
	reg("timestamp", "RFC 3339 time with offset", "from, to, offset (default 2026, +02:00)", buildTimestamp)
	reg("fixed", "the same value every time (any JSON)", "value", buildFixed)
	reg("list", "one of the given values, at random (any JSON)", "values", buildList)
	reg("sequence", "prefix and a running number, unique in a job", "prefix, start (default: time based)", buildSequence)
	reg("template", "free text with {generator} placeholders, for example 'call me on {phone}'", "template", buildTemplate)
	reg("keep", "leave the field as in the example", "", func(Gen, env) (genFn, error) { return nil, nil })

	for _, name := range validators.GeneratorNames() {
		if _, taken := registry[name]; taken {
			continue
		}
		name := name
		reg(name, "validator generator "+name, "params of the validator", func(g Gen, _ env) (genFn, error) {
			gf, err := validators.Generator(name, g.Params)
			if err != nil {
				return nil, err
			}
			return func(rng *rand.Rand) Value { s := gf(rng); return Value{JSON: s, Text: s} }, nil
		})
	}
	// The validator generator for IBAN draws from every country; the lab defaults to Finland.
	reg("iban", "IBAN with a valid check digit (Finland unless params.countries says otherwise)", "params.countries",
		func(g Gen, _ env) (genFn, error) {
			p := g.Params
			if len(p) == 0 {
				p = validators.Params{"countries": json.RawMessage(`["FI"]`)}
			}
			gf, err := validators.Generator("iban", p)
			if err != nil {
				return nil, err
			}
			return func(rng *rand.Rand) Value { s := gf(rng); return Value{JSON: s, Text: s} }, nil
		})
}

// Info describes a generator for GET /testlab/generators.
type Info struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Params      string `json:"params,omitempty"`
}

// Generators lists every generator, sorted by name.
func Generators() []Info {
	out := make([]Info, 0, len(registry))
	for n, b := range registry {
		out = append(out, Info{n, b.desc, b.params})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// buildGen returns the generator function; nil with no error means "keep".
func buildGen(g Gen, e env) (genFn, error) {
	b, ok := registry[g.Type]
	if !ok {
		return nil, fmt.Errorf("unknown generator %q", g.Type)
	}
	return b.build(g, e)
}

func mustValidator(name string, p validators.Params, rng *rand.Rand) string {
	s, err := validators.Generate(name, rng, p)
	if err != nil {
		panic("testlab: " + err.Error()) // fixed parameters: a bug, not input
	}
	return s
}

const (
	lower  = "abcdefghijklmnopqrstuvwxyz"
	alnum  = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	hexSet = "0123456789abcdef"
)

func pick(rng *rand.Rand, set string, n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = set[rng.Intn(len(set))]
	}
	return string(b)
}

func digits(rng *rand.Rand, n int) string { return pick(rng, "0123456789", n) }

func genEmail(rng *rand.Rand) string {
	return pick(rng, lower, 5+rng.Intn(5)) + "." + pick(rng, lower, 4+rng.Intn(4)) + digits(rng, 2) + "@example.com"
}

func genIPv4(rng *rand.Rand) string {
	nets := [...]string{"192.0.2.", "198.51.100.", "203.0.113."}
	return nets[rng.Intn(len(nets))] + strconv.Itoa(1+rng.Intn(254))
}

func genPhone(rng *rand.Rand) string {
	prefix := [...]string{"40", "41", "44", "45", "50"}
	return "+358" + prefix[rng.Intn(len(prefix))] + digits(rng, 7)
}

func genAPIKey(rng *rand.Rand) string { return "sk-proj-" + pick(rng, alnum, 40) }

func genBusinessID(rng *rand.Rand) string {
	weights := [7]int{7, 9, 10, 5, 8, 4, 2}
	for {
		d := make([]byte, 7)
		sum := 0
		for i := range d {
			d[i] = byte('0' + rng.Intn(10))
			sum += weights[i] * int(d[i]-'0')
		}
		if d[0] == '0' {
			continue
		}
		switch r := sum % 11; r {
		case 1:
			continue
		case 0:
			return string(d) + "-0"
		default:
			return string(d) + "-" + strconv.Itoa(11-r)
		}
	}
}

var surnames = []string{"Virtanen", "Korhonen", "Nieminen", "Mäkinen", "Hämäläinen", "Laine", "Heikkinen", "Koskinen",
	"Järvinen", "Lehtonen", "Saarinen", "Salminen", "Heinonen", "Niemi", "Heiskanen", "Kinnunen", "Smith", "Brown",
	"Taylor", "Wilson", "Clarke", "Walker", "Hughes", "Turner"}

var firstNames = func() []string {
	var out []string
	for _, n := range rules.FirstNames() {
		if len(n) >= 3 {
			out = append(out, n)
		}
	}
	return out
}()

func genName(rng *rand.Rand) string {
	return firstNames[rng.Intn(len(firstNames))] + " " + surnames[rng.Intn(len(surnames))]
}

func genUUID(rng *rand.Rand) string {
	b := pick(rng, hexSet, 32)
	v := []byte(b)
	v[12] = '4'
	v[16] = "89ab"[rng.Intn(4)]
	return string(v[0:8]) + "-" + string(v[8:12]) + "-" + string(v[12:16]) + "-" + string(v[16:20]) + "-" + string(v[20:])
}

var words = strings.Fields(`network service order delivery meeting report update ticket system access request
	review invoice payment status batch queue backup router session policy account release module signal channel
	window cable storage latency monitor gateway device region support change record`)

func buildText(g Gen, _ env) (genFn, error) {
	n := g.Words
	if n == 0 {
		n = 6
	}
	if n < 1 || n > 200 {
		return nil, fmt.Errorf("text: words must be 1 to 200")
	}
	return func(rng *rand.Rand) Value {
		w := make([]string, n)
		for i := range w {
			w[i] = words[rng.Intn(len(words))]
		}
		s := strings.Join(w, " ")
		return Value{JSON: s, Text: s}
	}, nil
}

func bounds(g Gen, defMin, defMax float64) (lo, hi float64, err error) {
	lo, hi = defMin, defMax
	if g.Min != nil {
		lo = *g.Min
	}
	if g.Max != nil {
		hi = *g.Max
	}
	if lo > hi {
		return 0, 0, fmt.Errorf("%s: min is larger than max", g.Type)
	}
	return lo, hi, nil
}

func buildInt(g Gen, _ env) (genFn, error) {
	lo, hi, err := bounds(g, 0, 1000)
	if err != nil {
		return nil, err
	}
	l, h := int64(lo), int64(hi)
	return func(rng *rand.Rand) Value {
		n := l + rng.Int63n(h-l+1)
		s := strconv.FormatInt(n, 10)
		return Value{JSON: json.Number(s), Text: s}
	}, nil
}

func buildDecimal(g Gen, _ env) (genFn, error) {
	lo, hi, err := bounds(g, 0, 1000)
	if err != nil {
		return nil, err
	}
	dec := 2
	if g.Decimals != nil {
		dec = *g.Decimals
	}
	if dec < 0 || dec > 9 {
		return nil, fmt.Errorf("decimal: decimals must be 0 to 9")
	}
	return func(rng *rand.Rand) Value {
		s := strconv.FormatFloat(lo+rng.Float64()*(hi-lo), 'f', dec, 64)
		return Value{JSON: json.Number(s), Text: s}
	}, nil
}

func buildTimestamp(g Gen, _ env) (genFn, error) {
	parse := func(s, def string) (time.Time, error) {
		if s == "" {
			s = def
		}
		return time.Parse(time.RFC3339, s)
	}
	from, err := parse(g.From, "2026-01-01T00:00:00Z")
	if err != nil {
		return nil, fmt.Errorf("timestamp: from must be RFC 3339")
	}
	to, err := parse(g.To, "2026-12-31T23:59:59Z")
	if err != nil {
		return nil, fmt.Errorf("timestamp: to must be RFC 3339")
	}
	if to.Before(from) {
		return nil, fmt.Errorf("timestamp: from is after to")
	}
	off := g.Offset
	if off == "" {
		off = "+02:00"
	}
	loc := time.UTC
	if off != "Z" {
		t, err := time.Parse("-07:00", off)
		if err != nil {
			return nil, fmt.Errorf("timestamp: offset must look like +02:00")
		}
		_, secs := t.Zone()
		loc = time.FixedZone("", secs)
	}
	span := to.Unix() - from.Unix()
	return func(rng *rand.Rand) Value {
		s := time.Unix(from.Unix()+rng.Int63n(span+1), 0).In(loc).Format(time.RFC3339)
		return Value{JSON: s, Text: s}
	}, nil
}

func decodeAny(raw json.RawMessage) (any, string, error) {
	var v any
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.UseNumber()
	if err := dec.Decode(&v); err != nil {
		return nil, "", err
	}
	text := string(raw)
	if s, ok := v.(string); ok {
		text = s
	}
	return v, text, nil
}

func buildFixed(g Gen, _ env) (genFn, error) {
	if len(g.Value) == 0 {
		return nil, fmt.Errorf("fixed: value is required")
	}
	if _, _, err := decodeAny(g.Value); err != nil {
		return nil, fmt.Errorf("fixed: value is not JSON")
	}
	raw := g.Value
	return func(*rand.Rand) Value {
		v, text, _ := decodeAny(raw) // a fresh copy each time: containers are changed in place later
		return Value{JSON: v, Text: text}
	}, nil
}

func buildList(g Gen, _ env) (genFn, error) {
	if len(g.Values) == 0 {
		return nil, fmt.Errorf("list: values is required")
	}
	for _, raw := range g.Values {
		if _, _, err := decodeAny(raw); err != nil {
			return nil, fmt.Errorf("list: a value is not JSON")
		}
	}
	vals := g.Values
	return func(rng *rand.Rand) Value {
		v, text, _ := decodeAny(vals[rng.Intn(len(vals))])
		return Value{JSON: v, Text: text}
	}, nil
}

func buildSequence(g Gen, e env) (genFn, error) {
	next := e.now.Unix()
	if g.Start != nil {
		next = *g.Start
	}
	prefix := g.Prefix
	return func(*rand.Rand) Value {
		s := prefix + strconv.FormatInt(next, 10)
		next++
		return Value{JSON: s, Text: s}
	}, nil
}

// buildTemplate: "{name}" inserts a value of that generator, "{{" and "}}" are literal braces.
func buildTemplate(g Gen, e env) (genFn, error) {
	type piece struct {
		lit string
		gen string
		fn  genFn
	}
	var pieces []piece
	var lit strings.Builder
	t := g.Template
	if t == "" {
		return nil, fmt.Errorf("template: template is required")
	}
	for i := 0; i < len(t); {
		switch {
		case strings.HasPrefix(t[i:], "{{"):
			lit.WriteByte('{')
			i += 2
		case strings.HasPrefix(t[i:], "}}"):
			lit.WriteByte('}')
			i += 2
		case t[i] == '{':
			end := strings.IndexByte(t[i:], '}')
			if end < 0 {
				return nil, fmt.Errorf("template: missing } after position %d", i)
			}
			name := t[i+1 : i+end]
			switch name {
			case "template", "keep", "fixed", "list", "sequence":
				return nil, fmt.Errorf("template: {%s} cannot be used inside a template", name)
			}
			fn, err := buildGen(Gen{Type: name}, e)
			if err != nil {
				return nil, fmt.Errorf("template: %w", err)
			}
			pieces = append(pieces, piece{lit: lit.String()})
			lit.Reset()
			pieces = append(pieces, piece{gen: name, fn: fn})
			i += end + 1
		case t[i] == '}':
			return nil, fmt.Errorf("template: single } at position %d (write }} for a brace)", i)
		default:
			lit.WriteByte(t[i])
			i++
		}
	}
	pieces = append(pieces, piece{lit: lit.String()})
	return func(rng *rand.Rand) Value {
		var b strings.Builder
		var parts []Part
		for _, p := range pieces {
			if p.fn == nil {
				b.WriteString(p.lit)
				continue
			}
			v := p.fn(rng)
			b.WriteString(v.Text)
			parts = append(parts, Part{Generator: p.gen, Value: v.Text})
		}
		s := b.String()
		return Value{JSON: s, Text: s, Parts: parts}
	}, nil
}
