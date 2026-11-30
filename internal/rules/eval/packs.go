package eval

import (
	"fmt"
	"os"

	"hyshys/internal/rules/packs"
	"hyshys/internal/rules/spec"
)

// LoadPacks reads pack files; with no paths it returns the embedded packs (sorted by file name). Every pack is
// validated.
func LoadPacks(paths []string) ([]spec.Pack, error) {
	if len(paths) == 0 {
		return packs.Embedded()
	}
	var out []spec.Pack
	for _, path := range paths {
		f, err := os.Open(path)
		if err != nil {
			return nil, err
		}
		p, err := spec.LoadPack(f)
		f.Close()
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		if errs := spec.Validate(p); len(errs) > 0 {
			return nil, fmt.Errorf("%s: %w", path, errs[0])
		}
		out = append(out, p)
	}
	return out, nil
}
