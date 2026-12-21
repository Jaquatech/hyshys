package profile

import (
	"fmt"
	"sort"
	"strings"

	"hyshys/internal/rules/spec"
)

// Templates returns built-in starter profiles: company-base plus office-<cc> for each installed country pack.
func Templates(packs []spec.Pack) []Profile {
	out := []Profile{
		{
			Schema:      1,
			Name:        "company-base",
			Title:       "Company base (EU core)",
			Include:     []string{"eu-core"},
			Sensitivity: spec.SensitivityBalanced,
			LabelMode:   "category",
		},
	}
	seen := map[string]bool{}
	var countries []string
	for _, p := range packs {
		if p.Kind != "country" {
			continue
		}
		for _, cc := range p.Countries {
			if !seen[cc] {
				seen[cc] = true
				countries = append(countries, cc)
			}
		}
	}
	sort.Strings(countries)
	for _, cc := range countries {
		out = append(out, Profile{
			Schema:      1,
			Name:        "office-" + strings.ToLower(cc),
			Title:       fmt.Sprintf("Office (%s)", cc),
			Extends:     "company-base",
			Countries:   []string{cc},
			Sensitivity: spec.SensitivityBalanced,
			LabelMode:   "category",
		})
	}
	return out
}
