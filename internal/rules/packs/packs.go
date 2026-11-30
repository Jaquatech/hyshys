// Package packs embeds the rule packs (JSON, see internal/rules/spec) that ship inside the binary.
// example-core.json only exercises the pipeline (fi.alv, until eu03b); eu-core.json is the cross-border pack
// (VAT numbers, EORI, LEI, SEPA creditor id, RF reference, BIC); country-de/fr/nl/es.json are the country
// packs of eu03a (all unreviewed).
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

// examplePack is the pipeline test pack; eu-core.json is the first real pack (eu02b).
const examplePack = "example-core.json"

// Embedded loads and validates every embedded pack: example-core.json first, then the others sorted by
// file name. Any load or validation problem is an error naming the file.
func Embedded() ([]spec.Pack, error) {
	entries, err := files.ReadDir(".")
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	// The pipeline test pack comes first; the rest by name. eu03b removes example-core.json and with it this rule.
	sort.SliceStable(names, func(i, j int) bool {
		ei, ej := names[i] == examplePack, names[j] == examplePack
		if ei != ej {
			return ei
		}
		return names[i] < names[j]
	})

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
