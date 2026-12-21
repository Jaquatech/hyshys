// Package profile resolves declarative country/domain/sensitivity profiles into ordinary rule sets
// and applies them inside a single SQLite transaction (eu05a2).
package profile

import (
	"fmt"
	"regexp"
	"sort"
	"strings"

	"hyshys/internal/rules/spec"
	"hyshys/internal/store"
)

const maxExtendsDepth = 8

var (
	nameRE    = regexp.MustCompile(`^[A-Za-z0-9._-](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9._-])?$`)
	countryRE = regexp.MustCompile(`^[A-Z]{2}$`)
)

// KnownDomains lists the supported data-domain names in order.
var KnownDomains = []string{"hr", "insurance", "finance", "health", "legal", "public"}

// Profile is the JSON document stored in the profiles table.
type Profile struct {
	Schema      int                 `json:"schema"`
	Name        string              `json:"name"`
	Title       string              `json:"title,omitempty"`
	Extends     string              `json:"extends,omitempty"`
	Countries   []string            `json:"countries,omitempty"`
	Domains     []string            `json:"domains,omitempty"`
	Sensitivity string              `json:"sensitivity,omitempty"`
	LabelMode   string              `json:"label_mode,omitempty"`
	Include     []string            `json:"include,omitempty"`
	Overrides   map[string]Override `json:"overrides,omitempty"`
	Allowlist   []string            `json:"allowlist,omitempty"`
}

// Override adjusts a single built-in, user rule, or pack spec in a profile.
type Override struct {
	Enabled *bool  `json:"enabled,omitempty"`
	Action  string `json:"action,omitempty"`
}

// Notice is a non-fatal warning or informational note produced while resolving a profile.
type Notice struct {
	Code    string `json:"code"`
	Pack    string `json:"pack,omitempty"`
	Rule    string `json:"rule,omitempty"`
	Message string `json:"message"`
}

// ResolvedRule is one rule selected by Resolve.
type ResolvedRule struct {
	RuleID     int64  `json:"rule_id"`
	Key        string `json:"key"`
	Kind       string `json:"kind"`
	Pack       string `json:"pack,omitempty"`
	Country    string `json:"country,omitempty"`
	Category   string `json:"category,omitempty"`
	Confidence string `json:"confidence,omitempty"`
	Label      string `json:"label,omitempty"`
	Enabled    bool   `json:"enabled"`
}

// Resolution is the output of Resolve.
type Resolution struct {
	Name        string         `json:"name"`
	Countries   []string       `json:"countries"`
	Domains     []string       `json:"domains"`
	Sensitivity string         `json:"sensitivity"`
	LabelMode   string         `json:"label_mode"`
	Allowlist   []string       `json:"allowlist"`
	Packs       []string       `json:"packs"`
	Rules       []ResolvedRule `json:"rules"`
	Notices     []Notice       `json:"notices"`
}

// Validate checks a single Profile document before inheritance merging.
func Validate(p Profile) error {
	if p.Schema != 0 && p.Schema != 1 {
		return fmt.Errorf("profile schema must be 1")
	}
	if !nameRE.MatchString(p.Name) {
		return fmt.Errorf("profile name must be 1 to 64 characters: letters, digits, space, . _ or -")
	}
	if strings.EqualFold(p.Name, store.DefaultRuleSet) {
		return fmt.Errorf("the name default is reserved")
	}
	switch p.Sensitivity {
	case "", spec.SensitivityStrict, spec.SensitivityBalanced, spec.SensitivityQuiet:
	default:
		return fmt.Errorf("sensitivity must be strict, balanced or quiet")
	}
	switch p.LabelMode {
	case "", "category", "specific":
	default:
		return fmt.Errorf("label_mode must be category or specific")
	}
	for _, cc := range p.Countries {
		if !countryRE.MatchString(cc) {
			return fmt.Errorf("invalid country code %q (expected 2 uppercase letters)", cc)
		}
	}
	for _, d := range p.Domains {
		if !contains(KnownDomains, d) {
			return fmt.Errorf("unknown domain %q", d)
		}
	}
	return nil
}

// Resolve is a pure function that merges target's extends chain and resolves packs and dbRules into a rule list.
// It never modifies rules.enabled or writes to the database.
func Resolve(target Profile, parents map[string]Profile, packs []spec.Pack, dbRules []store.RuleRow) (Resolution, error) {
	if err := Validate(target); err != nil {
		return Resolution{}, err
	}
	chain, err := buildChain(target, parents)
	if err != nil {
		return Resolution{}, err
	}

	merged := Profile{
		Schema:    1,
		Name:      target.Name,
		Title:     target.Title,
		Overrides: map[string]Override{},
	}
	for _, layer := range chain {
		merged.Countries = union(merged.Countries, layer.Countries)
		merged.Domains = union(merged.Domains, layer.Domains)
		merged.Include = union(merged.Include, layer.Include)
		merged.Allowlist = union(merged.Allowlist, layer.Allowlist)
		if layer.Sensitivity != "" {
			merged.Sensitivity = layer.Sensitivity
		}
		if layer.LabelMode != "" {
			merged.LabelMode = layer.LabelMode
		}
		for k, v := range layer.Overrides {
			merged.Overrides[k] = v
		}
	}
	if merged.Sensitivity == "" {
		merged.Sensitivity = spec.SensitivityBalanced
	}
	if merged.LabelMode == "" {
		merged.LabelMode = "category"
	}

	res := Resolution{
		Name:        merged.Name,
		Countries:   nonNil(merged.Countries),
		Domains:     nonNil(merged.Domains),
		Sensitivity: merged.Sensitivity,
		LabelMode:   merged.LabelMode,
		Allowlist:   nonNil(merged.Allowlist),
		Packs:       []string{},
		Rules:       []ResolvedRule{},
		Notices:     []Notice{},
	}
	addNotice := func(n Notice) { res.Notices = append(res.Notices, n) }

	if contains(merged.Domains, "health") && merged.Sensitivity != spec.SensitivityStrict {
		addNotice(Notice{
			Code:    "health_strict_recommended",
			Message: "Health data includes special-category data; strict sensitivity is recommended.",
		})
	}

	packByID := make(map[string]spec.Pack, len(packs))
	countryPacks := map[string][]spec.Pack{}
	for _, p := range packs {
		packByID[p.Pack] = p
		if p.Kind == "country" {
			for _, cc := range p.Countries {
				countryPacks[cc] = append(countryPacks[cc], p)
			}
		}
	}

	// Build DB rule indexes.
	dbBySpec := map[string]store.RuleRow{}
	dbByBuiltin := map[string]store.RuleRow{}
	dbByName := map[string]store.RuleRow{}
	for _, r := range dbRules {
		if r.IsPack() {
			dbBySpec[r.SpecID] = r
		} else if r.Kind == "builtin" {
			dbByBuiltin[r.Pattern] = r
			dbByName[r.Name] = r
		} else {
			dbByName[r.Name] = r
		}
	}

	// Spec index across all installed packs.
	type specRef struct {
		pack spec.Pack
		sp   spec.Spec
	}
	specIndex := map[string]specRef{}
	for _, p := range packs {
		for _, sp := range p.Specs {
			specIndex[sp.ID] = specRef{pack: p, sp: sp}
		}
	}

	countrySet := toSet(merged.Countries)
	includeSet := toSet(merged.Include)
	selectedPacks := map[string]bool{}
	unreviewedNoticed := map[string]bool{}
	noticeUnreviewed := func(p spec.Pack) {
		if p.Reviewed || unreviewedNoticed[p.Pack] {
			return
		}
		unreviewedNoticed[p.Pack] = true
		addNotice(Notice{
			Code:    "unreviewed_pack",
			Pack:    p.Pack,
			Message: fmt.Sprintf("Pack %s is unreviewed; verify in shadow mode before enforcing.", p.Pack),
		})
	}

	// Check missing country packs.
	for _, cc := range merged.Countries {
		if len(countryPacks[cc]) == 0 {
			addNotice(Notice{
				Code:    "missing_country_pack",
				Message: fmt.Sprintf("No country pack is installed for %s; only EU core rules for %s apply.", cc, cc),
			})
		}
	}

	// Select country packs, eu-core, domain packs, and explicitly included packs.
	for _, p := range packs {
		switch {
		case p.Kind == "country":
			if includeSet[p.Pack] || anyInSet(p.Countries, countrySet) {
				selectedPacks[p.Pack] = true
			}
		case p.Pack == "eu-core":
			if includeSet["eu-core"] || len(countrySet) > 0 {
				selectedPacks[p.Pack] = true
			}
		case p.Kind == "domain":
			domainName := strings.TrimPrefix(p.Pack, "domain-")
			if includeSet[p.Pack] || contains(merged.Domains, domainName) {
				selectedPacks[p.Pack] = true
			}
		default:
			if includeSet[p.Pack] {
				selectedPacks[p.Pack] = true
			}
		}
	}

	// Notice missing domain packs.
	for _, d := range merged.Domains {
		packID := "domain-" + d
		if _, ok := packByID[packID]; !ok {
			addNotice(Notice{
				Code:    "missing_domain_pack",
				Pack:    packID,
				Message: fmt.Sprintf("Domain pack %s is not installed yet.", packID),
			})
		}
	}

	// Sort selected packs for deterministic output.
	for id := range selectedPacks {
		res.Packs = append(res.Packs, id)
	}
	sort.Strings(res.Packs)

	selectedSpecs := map[string]ResolvedRule{}
	aliasedBuiltins := map[string]bool{}
	euCoreExplicitOnly := includeSet["eu-core"] && len(countrySet) == 0

	for _, packID := range res.Packs {
		p := packByID[packID]
		noticeUnreviewed(p)
		for _, sp := range p.Specs {
			if p.Pack == "eu-core" && !euCoreExplicitOnly && sp.Country != "EU" && !countrySet[sp.Country] {
				continue
			}
			if ov, has := merged.Overrides[sp.ID]; has && ov.Enabled != nil {
				if !*ov.Enabled {
					continue
				}
			} else if sp.DefaultOff {
				continue
			}
			row, ok := dbBySpec[sp.ID]
			if !ok || row.Retired {
				continue
			}
			selectedSpecs[sp.ID] = ResolvedRule{
				RuleID:     row.ID,
				Key:        sp.ID,
				Kind:       "pack",
				Pack:       p.Pack,
				Country:    sp.Country,
				Category:   sp.Category,
				Confidence: sp.Confidence,
				Label:      row.Label,
				Enabled:    true,
			}
			if sp.BuiltinAlias != "" {
				aliasedBuiltins[sp.BuiltinAlias] = true
			}
		}
	}

	// Apply overrides to pack specs outside selected packs, built-in rules, user rules, and report unknowns.
	overrideKeys := make([]string, 0, len(merged.Overrides))
	for k := range merged.Overrides {
		overrideKeys = append(overrideKeys, k)
	}
	sort.Strings(overrideKeys)

	for _, key := range overrideKeys {
		ov := merged.Overrides[key]
		if ref, isSpec := specIndex[key]; isSpec {
			if ov.Enabled != nil && *ov.Enabled {
				if _, already := selectedSpecs[key]; !already {
					if row, ok := dbBySpec[key]; ok && !row.Retired {
						noticeUnreviewed(ref.pack)
						if !contains(res.Packs, ref.pack.Pack) {
							res.Packs = append(res.Packs, ref.pack.Pack)
							sort.Strings(res.Packs)
						}
						selectedSpecs[key] = ResolvedRule{
							RuleID:     row.ID,
							Key:        ref.sp.ID,
							Kind:       "pack",
							Pack:       ref.pack.Pack,
							Country:    ref.sp.Country,
							Category:   ref.sp.Category,
							Confidence: ref.sp.Confidence,
							Label:      row.Label,
							Enabled:    true,
						}
						if ref.sp.BuiltinAlias != "" {
							aliasedBuiltins[ref.sp.BuiltinAlias] = true
						}
					}
				}
			} else if ov.Enabled != nil && !*ov.Enabled {
				delete(selectedSpecs, key)
			}
			continue
		}
		if row, ok := dbByBuiltin[key]; ok {
			if ov.Enabled != nil && *ov.Enabled && !row.Enabled {
				addNotice(Notice{
					Code:    "disabled_builtin",
					Rule:    row.Pattern,
					Message: fmt.Sprintf("Built-in rule %q is switched off globally on the Rules page; switch it on there for it to run.", row.Name),
				})
			}
			continue
		}
		if row, ok := dbByName[key]; ok {
			if row.Kind == "builtin" && ov.Enabled != nil && *ov.Enabled && !row.Enabled {
				addNotice(Notice{
					Code:    "disabled_builtin",
					Rule:    row.Pattern,
					Message: fmt.Sprintf("Built-in rule %q is switched off globally on the Rules page; switch it on there for it to run.", row.Name),
				})
			}
			continue
		}
		addNotice(Notice{
			Code:    "unknown_override",
			Rule:    key,
			Message: fmt.Sprintf("Unknown rule or spec %q in overrides.", key),
		})
	}

	// Add enabled built-in and user rules (unless overridden off or aliased by a selected pack spec).
	for _, r := range dbRules {
		if r.IsPack() || r.Retired {
			continue
		}
		ov, hasOv := merged.Overrides[r.Pattern]
		if !hasOv {
			ov, hasOv = merged.Overrides[r.Name]
		}
		if hasOv && ov.Enabled != nil && !*ov.Enabled {
			continue
		}
		if r.Kind == "builtin" && aliasedBuiltins[r.Pattern] {
			continue
		}
		if !r.Enabled {
			continue
		}
		res.Rules = append(res.Rules, ResolvedRule{
			RuleID:  r.ID,
			Key:     ruleKey(r),
			Kind:    r.Kind,
			Label:   r.Label,
			Enabled: true,
		})
	}

	// Append selected pack specs in deterministic order.
	specIDs := make([]string, 0, len(selectedSpecs))
	for id := range selectedSpecs {
		specIDs = append(specIDs, id)
	}
	sort.Strings(specIDs)
	for _, id := range specIDs {
		res.Rules = append(res.Rules, selectedSpecs[id])
	}

	return res, nil
}

func ruleKey(r store.RuleRow) string {
	if r.Kind == "builtin" {
		return r.Pattern
	}
	return r.Name
}

// buildChain returns layers from root ancestor down to target.
func buildChain(target Profile, parents map[string]Profile) ([]Profile, error) {
	seen := map[string]bool{strings.ToLower(target.Name): true}
	var rev []Profile
	rev = append(rev, target)
	cur := target
	for cur.Extends != "" {
		if len(rev) > maxExtendsDepth {
			return nil, fmt.Errorf("profile extends chain exceeds maximum depth (%d)", maxExtendsDepth)
		}
		key := strings.ToLower(cur.Extends)
		if seen[key] {
			return nil, fmt.Errorf("profile extends cycle detected at %q", cur.Extends)
		}
		parent, ok := lookupProfile(parents, cur.Extends)
		if !ok {
			return nil, fmt.Errorf("parent profile %q not found", cur.Extends)
		}
		seen[key] = true
		rev = append(rev, parent)
		cur = parent
	}
	// Reverse to root-first.
	for i, j := 0, len(rev)-1; i < j; i, j = i+1, j-1 {
		rev[i], rev[j] = rev[j], rev[i]
	}
	return rev, nil
}

func lookupProfile(parents map[string]Profile, name string) (Profile, bool) {
	if p, ok := parents[name]; ok {
		return p, true
	}
	for k, p := range parents {
		if strings.EqualFold(k, name) {
			return p, true
		}
	}
	return Profile{}, false
}

func union(base, add []string) []string {
	if len(add) == 0 {
		return base
	}
	seen := toSet(base)
	out := append([]string(nil), base...)
	for _, s := range add {
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}

func toSet(items []string) map[string]bool {
	m := make(map[string]bool, len(items))
	for _, s := range items {
		m[s] = true
	}
	return m
}

func anyInSet(items []string, set map[string]bool) bool {
	for _, s := range items {
		if set[s] {
			return true
		}
	}
	return false
}

func contains(items []string, target string) bool {
	for _, s := range items {
		if s == target {
			return true
		}
	}
	return false
}

func nonNil(items []string) []string {
	if items == nil {
		return []string{}
	}
	return items
}
