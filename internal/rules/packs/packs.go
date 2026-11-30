// Package packs embeds the rule packs (JSON, see internal/rules/spec) that ship inside the binary.
// eu-core.json is the cross-border pack (VAT numbers, EORI, LEI, SEPA creditor id, RF reference, BIC);
// country-de/fr/nl/es.json (eu03a) and country-it/pl/se/fi.json (eu03b) are the country packs (all unreviewed).
package packs

import (
	"embed"
	"errors"
	"fmt"
	"sort"

	"hyshys/internal/rules/spec"
)

//go:embed *.json
var files embed.FS

// Embedded loads and validates every embedded pack, sorted by file name. Any load or validation problem is an
// error naming the file.
func Embedded() ([]spec.Pack, error) {
	entries, err := files.ReadDir(".")
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	sort.Strings(names)

	var out []spec.Pack
	var errs []error
	for _, name := range names {
		f, err := files.Open(name)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
			continue
		}
		p, err := spec.LoadPack(f)
		f.Close()
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
			continue
		}
		for _, e := range spec.Validate(p) {
			errs = append(errs, fmt.Errorf("%s: %w", name, e))
		}
		out = append(out, p)
	}
	if len(errs) > 0 {
		return nil, errors.Join(errs...)
	}
	return out, nil
}
