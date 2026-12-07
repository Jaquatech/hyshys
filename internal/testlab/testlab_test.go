package testlab

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/rules/spec"
)

var fixedNow = time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)

const (
	orderMsg  = `{"order_id":"SO-10001","order_date":"2026-12-07T10:15:00+02:00","office":"Helsinki","product":"Gateway","quantity":3,"amount":1249.50,"channel":"web","customer_name":"Matti Esimerkki","customer_email":"matti@example.com","customer_phone":"+358401234567","iban":"FI2112345600000785"}`
	ticketMsg = `{"ticket_id":"INC-20001","created_at":"2026-12-07T09:02:00+02:00","priority":"P2","status":"Resolved","category":"Network","team":"Service Desk","resolution_minutes":95,"sla_met":true,"requester_name":"Liisa Testaaja","requester_email":"liisa@example.com","description":"VPN fails from 192.0.2.10, call me on +358501234567"}`
	cdrMsg    = `{"event_id":"CDR-30001","start_time":"2026-12-07T08:45:12+02:00","connection_type":"data","network":"5G","region":"Uusimaa","duration_seconds":340,"data_mb":18.254,"dropped":false,"msisdn":"+358441234567","imsi":"244120000000001","imei":"490154203237518","ip_address":"198.51.100.23"}`
)

func f(path, typ string) Field { return Field{Path: path, Gen: Gen{Type: typ}} }

func orderCase() Case {
	start := int64(10001)
	lo, hi := 1.0, 20.0
	dlo, dhi := 10.0, 5000.0
	dec := 2
	return Case{
		Route: "orders", Message: json.RawMessage(orderMsg), PerMinute: 60, Total: 5, Seed: 7, IDField: "trace_id",
		Fields: []Field{
			{Path: "order_id", Gen: Gen{Type: "sequence", Prefix: "SO-", Start: &start}},
			f("order_date", "timestamp"),
			{Path: "quantity", Gen: Gen{Type: "int", Min: &lo, Max: &hi}},
			{Path: "amount", Gen: Gen{Type: "decimal", Min: &dlo, Max: &dhi, Decimals: &dec}},
			f("customer_name", "name"), f("customer_email", "email"), f("customer_phone", "phone"), f("iban", "iban"),
		},
	}
}

func TestOrderFixture(t *testing.T) {
	p, err := Compile(orderCase(), true, fixedNow)
	if err != nil {
		t.Fatal(err)
	}
	var seen []string
	for i := 0; i < 3; i++ {
		body, recs, err := p.Message(i, fmt.Sprintf("m%d", i))
		if err != nil {
			t.Fatal(err)
		}
		var m map[string]any
		d := json.NewDecoder(strings.NewReader(string(body)))
		d.UseNumber()
		if err := d.Decode(&m); err != nil {
			t.Fatalf("not JSON: %v", err)
		}
		if _, ok := m["quantity"].(json.Number); !ok {
			t.Errorf("quantity is %T, want a number", m["quantity"])
		}
		if _, ok := m["amount"].(json.Number); !ok {
			t.Errorf("amount is %T, want a number", m["amount"])
		}
		if m["trace_id"] != fmt.Sprintf("m%d", i) {
			t.Errorf("trace_id = %v", m["trace_id"])
		}
		if m["office"] != "Helsinki" {
			t.Errorf("untouched field changed: %v", m["office"])
		}
		ts, _ := m["order_date"].(string)
		if _, err := time.Parse(time.RFC3339, ts); err != nil || !strings.Contains(ts, "+02:00") {
			t.Errorf("order_date %q is not RFC 3339 with offset", ts)
		}
		seen = append(seen, m["order_id"].(string))
		if len(recs) != 8 {
			t.Errorf("got %d records, want 8", len(recs))
		}
	}
	if fmt.Sprint(seen) != "[SO-10001 SO-10002 SO-10003]" {
		t.Errorf("sequence = %v", seen)
	}
}

func TestSameSeedSameValues(t *testing.T) {
	gen := func(seed int64) string {
		c := orderCase()
		c.Seed = seed
		p, err := Compile(c, true, fixedNow)
		if err != nil {
			t.Fatal(err)
		}
		var all []string
		for i := 0; i < 4; i++ {
			b, _, _ := p.Message(i, "x")
			all = append(all, string(b))
		}
		return strings.Join(all, "\n")
	}
	if gen(1) != gen(1) {
		t.Error("same seed gave different messages")
	}
	if gen(1) == gen(2) {
		t.Error("different seeds gave the same messages")
	}
}

func TestTicketTemplateAndNested(t *testing.T) {
	c := Case{Route: "tickets", Message: json.RawMessage(ticketMsg), PerMinute: 10, Total: 1, Seed: 3, Fields: []Field{
		{Path: "description", Gen: Gen{Type: "template", Template: "VPN fails from {ipv4}, call me on {phone}"}},
		f("requester_name", "name"),
		{Path: "sla_met", Gen: Gen{Type: "bool"}},
	}}
	p, err := Compile(c, true, fixedNow)
	if err != nil {
		t.Fatal(err)
	}
	body, recs, _ := p.Message(0, "x")
	var m map[string]any
	json.Unmarshal(body, &m)
	if _, ok := m["sla_met"].(bool); !ok {
		t.Errorf("sla_met is %T", m["sla_met"])
	}
	desc := m["description"].(string)
	var got []string
	for _, r := range recs {
		if r.Field == "description" {
			got = append(got, r.Generator)
			if !strings.Contains(desc, r.Value) {
				t.Errorf("%q not in %q", r.Value, desc)
			}
		}
	}
	if fmt.Sprint(got) != "[ipv4 phone]" {
		t.Errorf("template records = %v", got)
	}
}

func TestPaths(t *testing.T) {
	msg := `{"a":{"b":[{"mail":"x"},{"mail":"y"}]},"list":["p","q"]}`
	c := Case{Message: json.RawMessage(msg), Seed: 1, Fields: []Field{f("a.b[*].mail", "email"), f("$.list[1]", "ipv4")}}
	p, err := Compile(c, false, fixedNow)
	if err != nil {
		t.Fatal(err)
	}
	body, recs, _ := p.Message(0, "")
	var m struct {
		A    struct{ B []map[string]string }
		List []string
	}
	json.Unmarshal(body, &m)
	if !strings.HasSuffix(m.A.B[0]["mail"], "@example.com") || !strings.HasSuffix(m.A.B[1]["mail"], "@example.com") {
		t.Errorf("wildcard not applied: %s", body)
	}
	if m.List[0] != "p" || !strings.HasPrefix(m.List[1], "192.") && !strings.HasPrefix(m.List[1], "198.") && !strings.HasPrefix(m.List[1], "203.") {
		t.Errorf("index path wrong: %s", body)
	}
	if len(recs) != 3 || recs[0].Field != "a.b[0].mail" || recs[1].Field != "a.b[1].mail" || recs[2].Field != "list[1]" {
		t.Errorf("records = %+v", recs)
	}
	for _, path := range []string{"a.c", "list[5]", "a.b[*].nope", "a[0]", "", "list[x]", "a.b[*"} {
		bad := Case{Message: json.RawMessage(msg), Fields: []Field{f(path, "email")}}
		if _, err := Compile(bad, false, fixedNow); err == nil {
			t.Errorf("path %q: want an error", path)
		}
	}
}

func TestCompileErrors(t *testing.T) {
	base := func() Case { return Case{Route: "r", Message: json.RawMessage(`{"a":"x"}`), PerMinute: 10, Total: 5} }
	tests := map[string]func(*Case){
		"no route":      func(c *Case) { c.Route = "" },
		"rate low":      func(c *Case) { c.PerMinute = 0 },
		"rate high":     func(c *Case) { c.PerMinute = 601 },
		"total zero":    func(c *Case) { c.Total = 0 },
		"total high":    func(c *Case) { c.Total = 10001 },
		"bad json":      func(c *Case) { c.Message = json.RawMessage(`{`) },
		"no message":    func(c *Case) { c.Message = nil },
		"unknown gen":   func(c *Case) { c.Fields = []Field{f("a", "nope")} },
		"fixed no val":  func(c *Case) { c.Fields = []Field{f("a", "fixed")} },
		"bad template":  func(c *Case) { c.Fields = []Field{{Path: "a", Gen: Gen{Type: "template", Template: "{nope}"}}} },
		"open template": func(c *Case) { c.Fields = []Field{{Path: "a", Gen: Gen{Type: "template", Template: "x {email"}}} },
	}
	for name, mut := range tests {
		c := base()
		mut(&c)
		if _, err := Compile(c, true, fixedNow); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
	if _, err := Compile(base(), true, fixedNow); err != nil {
		t.Errorf("base case: %v", err)
	}
}

func TestFixedListKeepInt(t *testing.T) {
	lo, hi := 5.0, 5.0
	c := Case{Message: json.RawMessage(`{"a":"x","b":"y","c":"z","d":0,"e":"w"}`), Seed: 2, Fields: []Field{
		{Path: "a", Gen: Gen{Type: "fixed", Value: json.RawMessage(`{"k":[1,2]}`)}},
		{Path: "b", Gen: Gen{Type: "list", Values: []json.RawMessage{json.RawMessage(`"one"`), json.RawMessage(`"two"`)}}},
		f("c", "keep"),
		{Path: "d", Gen: Gen{Type: "int", Min: &lo, Max: &hi}},
	}}
	p, err := Compile(c, false, fixedNow)
	if err != nil {
		t.Fatal(err)
	}
	body, recs, _ := p.Message(0, "")
	var m map[string]any
	json.Unmarshal(body, &m)
	if fmt.Sprint(m["a"]) != "map[k:[1 2]]" || m["c"] != "z" || m["e"] != "w" || m["d"] != float64(5) {
		t.Errorf("body = %s", body)
	}
	if b := m["b"]; b != "one" && b != "two" {
		t.Errorf("b = %v", b)
	}
	for _, r := range recs {
		if r.Generator == "keep" {
			t.Error("keep must not be recorded")
		}
	}
}

// Every generated value is found by the rule it is meant for.
func TestGeneratedValuesAreDetected(t *testing.T) {
	loaded, err := packs.Embedded()
	if err != nil {
		t.Fatal(err)
	}
	var telecom []rules.Rule
	for _, pk := range loaded {
		if pk.Pack == "eu-telecom" {
			telecom, _ = spec.CompilePack(pk, spec.CompileOptions{Sensitivity: "balanced"})
		}
	}
	if len(telecom) == 0 {
		t.Fatal("no telecom rules")
	}
	builtin := rules.Builtin()
	tests := []struct {
		gen   string
		label string
		rs    []rules.Rule
		field string // key written before the value, for rules that need context
	}{
		{"email", "EMAIL", builtin, "email"},
		{"ipv4", "IPV4", builtin, "ip"},
		{"phone", "PHONE", builtin, "phone"},
		{"api_key", "API_KEY", builtin, "key"},
		{"fi_business_id", "BUSINESS_ID", builtin, "id"},
		{"name", "NAME", builtin, "customer_name"},
		{"card", "CARD", builtin, "card"},
		{"iban", "IBAN", builtin, "iban"},
		{"hetu", "HETU", builtin, "hetu"},
		{"imei", "IMEI", telecom, "imei"},
		{"imsi", "IMSI", telecom, "imsi"},
		{"msisdn", "MSISDN", telecom, "msisdn"},
	}
	for _, tc := range tests {
		t.Run(tc.gen, func(t *testing.T) {
			c := Case{Message: json.RawMessage(`{"v":"x"}`), Seed: 11, Fields: []Field{f("v", tc.gen)}}
			p, err := Compile(c, false, fixedNow)
			if err != nil {
				t.Fatal(err)
			}
			for i := 0; i < 200; i++ {
				_, recs, _ := p.Message(i, "")
				value := recs[0].Value
				text := fmt.Sprintf("%q: %q", tc.field, value)
				var hit bool
				for _, m := range rules.Find(text, tc.rs) {
					// The MSISDN rule's pattern starts at the digits, so a leading + stays outside the match.
					want := value
					if tc.gen == "msisdn" {
						want = strings.TrimPrefix(value, "+")
					}
					if m.Label == tc.label && text[m.Start:m.End] == want {
						hit = true
					}
				}
				if !hit {
					t.Fatalf("value %d of %s is not found as %s: %q", i, tc.gen, tc.label, recs[0].Value)
				}
			}
		})
	}
}

// Every validator generator is offered by name and makes values.
func TestValidatorGeneratorsAvailable(t *testing.T) {
	names := map[string]bool{}
	for _, g := range Generators() {
		names[g.Name] = true
	}
	for _, n := range []string{"iban", "luhn", "lei", "fi_hetu", "mod97", "vat_fi", "email", "ipv4", "phone", "api_key",
		"fi_business_id", "text", "int", "decimal", "bool", "uuid", "timestamp", "fixed", "list", "keep", "sequence",
		"name", "template", "card", "imei", "imsi", "msisdn"} {
		if !names[n] {
			t.Errorf("generator %q is missing", n)
		}
	}
	c := Case{Message: json.RawMessage(`{"v":"x"}`), Seed: 1, Fields: []Field{f("v", "uuid")}}
	p, _ := Compile(c, false, fixedNow)
	_, recs, _ := p.Message(0, "")
	if len(recs[0].Value) != 36 || recs[0].Value[14] != '4' {
		t.Errorf("uuid = %q", recs[0].Value)
	}
}

func TestOtherFixturesCompile(t *testing.T) {
	cdr := Case{Route: "cdr", Message: json.RawMessage(cdrMsg), PerMinute: 600, Total: 10, Seed: 1, Fields: []Field{
		{Path: "event_id", Gen: Gen{Type: "sequence", Prefix: "CDR-"}},
		f("start_time", "timestamp"), f("dropped", "bool"), f("data_mb", "decimal"), f("msisdn", "msisdn"),
		f("imsi", "imsi"), f("imei", "imei"), f("ip_address", "ipv4"),
	}}
	p, err := Compile(cdr, true, fixedNow)
	if err != nil {
		t.Fatal(err)
	}
	body, _, _ := p.Message(0, "")
	if !strings.Contains(string(body), `"event_id":"CDR-`+fmt.Sprint(fixedNow.Unix())+`"`) {
		t.Errorf("default sequence start is not time based: %s", body)
	}
}
