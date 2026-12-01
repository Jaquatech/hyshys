// Package packs embeds the rule packs (JSON, see internal/rules/spec) that ship inside the binary.
// eu-core.json is the cross-border pack (VAT numbers, EORI, LEI, SEPA creditor id, RF reference, BIC);
// country-de/fr/nl/es.json (eu03a) and country-it/pl/se/fi.json (eu03b) are the country packs (all unreviewed).
package packs

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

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

	return loadAll(names, files.Open)
}

// loadAll reads and validates the named files in order. Every problem is reported, naming the file.
func loadAll(names []string, open func(string) (fs.File, error)) ([]spec.Pack, error) {
	var out []spec.Pack
	var errs []error
	for _, name := range names {
		f, err := open(name)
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

// Load returns the embedded packs plus the packs in dir (every *.json file, sorted by file name; dir "" adds
// none). A pack in dir replaces the embedded pack with the same pack id and keeps its position; other packs
// follow the embedded ones. A file that does not load or validate, two packs with one id in dir, or a spec id
// that two packs define is an error naming the file or ids.
func Load(dir string) ([]spec.Pack, error) {
	out, err := Embedded()
	if err != nil {
		return nil, err
	}
	if dir != "" {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return nil, fmt.Errorf("HYSHYS_PACK_DIR: %w", err)
		}
		var names []string
		for _, e := range entries {
			if !e.IsDir() && strings.EqualFold(filepath.Ext(e.Name()), ".json") {
				names = append(names, e.Name())
			}
		}
		sort.Strings(names)
		extra, err := loadAll(names, func(n string) (fs.File, error) { return os.Open(filepath.Join(dir, n)) })
		if err != nil {
			return nil, fmt.Errorf("HYSHYS_PACK_DIR %s: %w", dir, err)
		}
		seen := map[string]string{}
		for i, p := range extra {
			if prev, ok := seen[p.Pack]; ok {
				return nil, fmt.Errorf("HYSHYS_PACK_DIR: pack %q is in both %s and %s", p.Pack, prev, names[i])
			}
			seen[p.Pack] = names[i]
			replaced := false
			for j := range out {
				if out[j].Pack == p.Pack {
					out[j] = p
					replaced = true
					break
				}
			}
			if !replaced {
				out = append(out, p)
			}
		}
	}
	owner := map[string]string{}
	for _, p := range out {
		for _, s := range p.Specs {
			if prev, ok := owner[s.ID]; ok && prev != p.Pack {
				return nil, fmt.Errorf("spec %s is defined in packs %s and %s", s.ID, prev, p.Pack)
			}
			owner[s.ID] = p.Pack
		}
	}
	return out, nil
}
