// Package testlab sends randomized JSON messages to a relay route at a given rate, so the relay's cleaning can
// be checked against known values. A Case describes the message and how each field is generated; a Runner runs
// one job at a time and keeps the truth (which value went into which field) for the last job.
package testlab

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math/rand"
	"strings"
	"time"
)

// Limits of a case that is run (a preview ignores the rate and the total).
const (
	MinPerMinute = 1
	MaxPerMinute = 600
	MinTotal     = 1
	MaxTotal     = 10000
)

// Field gives one JSON path its generator.
type Field struct {
	Path string `json:"path"`
	Gen
}

// Case is one test: the route, an example message, a generator per field, the rate, the number of messages and
// the seed. The same seed gives the same values. IDField, when set, is the path where the message id is also
// written into the body.
type Case struct {
	Route     string          `json:"route"`
	Message   json.RawMessage `json:"message"`
	Fields    []Field         `json:"fields"`
	IDField   string          `json:"id_field,omitempty"`
	PerMinute int             `json:"per_minute,omitempty"`
	Total     int             `json:"total,omitempty"`
	Seed      int64           `json:"seed"`
}

// Record is one generated value, as the truth file lists it.
type Record struct {
	Field     string `json:"field"`
	Generator string `json:"generator"`
	Value     string `json:"value"`
}

type planField struct {
	segs []seg
	typ  string
	fn   genFn // never nil: keep fields are dropped
}

// Plan is a compiled Case. Message must be called for i = 0, 1, 2, ... in order (a sequence counts calls).
type Plan struct {
	c      Case
	fields []planField
	idSegs []seg
}

// Compile checks a case and builds its generators. With run, the route, rate and total are checked too. now sets
// the default start of a sequence.
func Compile(c Case, run bool, now time.Time) (*Plan, error) {
	if run {
		if strings.TrimSpace(c.Route) == "" {
			return nil, fmt.Errorf("route is required")
		}
		if c.PerMinute < MinPerMinute || c.PerMinute > MaxPerMinute {
			return nil, fmt.Errorf("per_minute must be %d to %d", MinPerMinute, MaxPerMinute)
		}
		if c.Total < MinTotal || c.Total > MaxTotal {
			return nil, fmt.Errorf("total must be %d to %d", MinTotal, MaxTotal)
		}
	}
	example, err := parseMessage(c.Message)
	if err != nil {
		return nil, err
	}
	p := &Plan{c: c}
	for i, f := range c.Fields {
		segs, err := parsePath(f.Path)
		if err != nil {
			return nil, fmt.Errorf("field %d: %w", i+1, err)
		}
		fn, err := buildGen(f.Gen, env{now: now})
		if err != nil {
			return nil, fmt.Errorf("field %q: %w", f.Path, err)
		}
		// The path must address something in the example (also for keep, so a typo is caught).
		if _, n, err := walk(example, segs, "", false, func(_ string, old any) any { return old }); err != nil {
			return nil, fmt.Errorf("field %q: %w", f.Path, err)
		} else if n == 0 {
			return nil, fmt.Errorf("field %q: the path matches nothing", f.Path)
		}
		if fn == nil {
			continue
		}
		p.fields = append(p.fields, planField{segs: segs, typ: f.Type, fn: fn})
	}
	if c.IDField != "" {
		if p.idSegs, err = parsePath(c.IDField); err != nil {
			return nil, fmt.Errorf("id_field: %w", err)
		}
		if _, _, err := walk(example, p.idSegs, "", true, func(_ string, old any) any { return old }); err != nil {
			return nil, fmt.Errorf("id_field: %w", err)
		}
	}
	return p, nil
}

func parseMessage(raw json.RawMessage) (any, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, fmt.Errorf("message is required")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, fmt.Errorf("message is not valid JSON")
	}
	if dec.More() {
		return nil, fmt.Errorf("message has data after the JSON value")
	}
	return v, nil
}

// Route returns the route id of the case.
func (p *Plan) Route() string { return p.c.Route }

// Message builds the i-th message (counting from 0): the body, and the values generated into it. msgID is
// written into the id field when the case has one.
func (p *Plan) Message(i int, msgID string) ([]byte, []Record, error) {
	node, err := parseMessage(p.c.Message)
	if err != nil {
		return nil, nil, err
	}
	rng := rand.New(rand.NewSource(p.c.Seed*1_000_003 + int64(i)*7_919 + 17))
	var recs []Record
	for _, f := range p.fields {
		node, _, err = walk(node, f.segs, "", false, func(path string, _ any) any {
			v := f.fn(rng)
			if len(v.Parts) > 0 {
				for _, part := range v.Parts {
					recs = append(recs, Record{Field: path, Generator: part.Generator, Value: part.Value})
				}
			} else {
				recs = append(recs, Record{Field: path, Generator: f.typ, Value: v.Text})
			}
			return v.JSON
		})
		if err != nil {
			return nil, nil, err
		}
	}
	if p.idSegs != nil {
		node, _, err = walk(node, p.idSegs, "", true, func(string, any) any { return msgID })
		if err != nil {
			return nil, nil, err
		}
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(node); err != nil {
		return nil, nil, err
	}
	return bytes.TrimRight(buf.Bytes(), "\n"), recs, nil
}
