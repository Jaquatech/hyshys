// Package eval is the evaluation harness of research/europe/07-evaluation.md: it generates synthetic corpora from
// the rule packs (gen.go, gen_neg.go, templates.go), runs the rules over them for a profile (run.go), checks the
// targets (targets.go) and writes the report (report.go). Everything here is synthetic: no real personal data.
// The package makes no network calls and reads no clock, so a report is the same for the same corpora and packs.
package eval

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io/fs"
	"sort"
	"strings"
)

// Where a positive's value came from.
const (
	SourceGenerated = "generated" // made by the validator's generator, laid out like a valid vector
	SourceVector    = "vector"    // a valid vector of the spec (format-only specs, or no generator output fits)
)

// Span is an expected match: byte offsets [Start, End) in the text.
type Span struct {
	Start int    `json:"start"`
	End   int    `json:"end"`
	Label string `json:"label"`
	Spec  string `json:"spec,omitempty"`
}

// Doc is one corpus record. Positives and confusions carry Spans; digit negatives carry none, and every match
// in them is a false positive except a match whose label is in Allow.
type Doc struct {
	ID      string   `json:"id"`
	Spec    string   `json:"spec,omitempty"`    // the spec the value belongs to
	Other   string   `json:"other,omitempty"`   // confusions: the spec that also accepts the value
	Country string   `json:"country,omitempty"` // lower-case country of Spec ("eu" for EU)
	Kind    string   `json:"kind,omitempty"`    // template kind or negative kind
	Lang    string   `json:"lang,omitempty"`
	Source  string   `json:"source,omitempty"`
	Text    string   `json:"text"`
	Spans   []Span   `json:"spans,omitempty"`
	Allow   []string `json:"allow,omitempty"`
	File    string   `json:"-"` // confusions: the file the record came from (set by LoadCorpus)
}

// SeedCase is a record of confusions/seed.jsonl: the text is cleaned with only the named packs, in that
// order, and must give Out (placeholders numbered per label, as in the pack text vectors). Sensitivity
// defaults to strict (matching pack text vectors) when empty.
type SeedCase struct {
	Name        string   `json:"name"`
	Packs       []string `json:"packs"`
	Sensitivity string   `json:"sensitivity,omitempty"`
	In          string   `json:"in"`
	Out         string   `json:"out"`
}

// Corpus is everything the harness reads.
type Corpus struct {
	Positives  []Doc
	Digits     []Doc
	Noise      string
	Confusions []Doc
	Seeds      []SeedCase
}

// LoadCorpus reads a corpus directory (positives/*.jsonl, negatives/digits.jsonl, negatives/noise.txt,
// confusions/seed.jsonl as SeedCase records, confusions/generated/*.jsonl). A missing file is an empty corpus. Line endings
// (LF or CRLF) do not matter.
func LoadCorpus(fsys fs.FS) (*Corpus, error) {
	c := &Corpus{}
	var err error
	if c.Positives, err = loadDocs(fsys, "positives/*.jsonl"); err != nil {
		return nil, err
	}
	if c.Digits, err = loadDocs(fsys, "negatives/digits.jsonl"); err != nil {
		return nil, err
	}
	if b, err := fs.ReadFile(fsys, "negatives/noise.txt"); err == nil {
		c.Noise = strings.ReplaceAll(string(b), "\r\n", "\n")
	}
	if _, err := fs.Stat(fsys, "confusions/seed.jsonl"); err == nil {
		if c.Seeds, err = loadSeeds(fsys, "confusions/seed.jsonl"); err != nil {
			return nil, err
		}
	}
	if c.Confusions, err = loadDocs(fsys, "confusions/generated/*.jsonl"); err != nil {
		return nil, err
	}
	return c, nil
}

func jsonLines(fsys fs.FS, name string, each func(line []byte) error) error {
	b, err := fs.ReadFile(fsys, name)
	if err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	sc := bufio.NewScanner(bytes.NewReader(b))
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	n := 0
	for sc.Scan() {
		n++
		line := bytes.TrimSpace(sc.Bytes())
		if len(line) == 0 {
			continue
		}
		if err := each(line); err != nil {
			return fmt.Errorf("%s:%d: %w", name, n, err)
		}
	}
	return sc.Err()
}

func loadDocs(fsys fs.FS, pattern string) ([]Doc, error) {
	files, err := fs.Glob(fsys, pattern)
	if err != nil {
		return nil, err
	}
	sort.Strings(files)
	var out []Doc
	for _, f := range files {
		err := jsonLines(fsys, f, func(line []byte) error {
			var d Doc
			if err := json.Unmarshal(line, &d); err != nil {
				return err
			}
			for _, s := range d.Spans {
				if s.Start < 0 || s.End <= s.Start || s.End > len(d.Text) {
					return fmt.Errorf("record %s: span %d-%d is outside the text", d.ID, s.Start, s.End)
				}
			}
			d.File = strings.TrimSuffix(f[strings.LastIndex(f, "/")+1:], ".jsonl")
			out = append(out, d)
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

func loadSeeds(fsys fs.FS, name string) ([]SeedCase, error) {
	var out []SeedCase
	err := jsonLines(fsys, name, func(line []byte) error {
		var s SeedCase
		if err := json.Unmarshal(line, &s); err != nil {
			return err
		}
		out = append(out, s)
		return nil
	})
	return out, err
}

// words counts the whitespace-separated words of a text.
func words(s string) int { return len(strings.Fields(s)) }
