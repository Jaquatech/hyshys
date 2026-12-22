package profile

import (
	"encoding/json"
	"fmt"

	"hyshys/internal/store"
)

// Apply resolves prof against the database's installed packs, saved profiles, and rules,
// then writes the resulting rule set, memberships, allowlist, profile row, and audit_log entry
// in one transaction.
func Apply(st *store.Store, prof Profile, actor string, force bool) (store.ProfileRow, Resolution, error) {
	if prof.Schema == 0 {
		prof.Schema = 1
	}
	packs, err := st.InstalledPacks()
	if err != nil {
		return store.ProfileRow{}, Resolution{}, err
	}
	dbRules, err := st.ListRules()
	if err != nil {
		return store.ProfileRow{}, Resolution{}, err
	}
	saved, err := st.ListProfiles()
	if err != nil {
		return store.ProfileRow{}, Resolution{}, err
	}
	parents := make(map[string]Profile, len(saved)+len(packs))
	for _, tpl := range Templates(packs) {
		parents[tpl.Name] = tpl
	}
	for _, row := range saved {
		var p Profile
		if err := json.Unmarshal([]byte(row.JSON), &p); err == nil {
			parents[row.Name] = p
		}
	}
	res, err := Resolve(prof, parents, packs, dbRules)
	if err != nil {
		return store.ProfileRow{}, Resolution{}, err
	}
	ruleIDs := make([]int64, 0, len(res.Rules))
	for _, r := range res.Rules {
		ruleIDs = append(ruleIDs, r.RuleID)
	}
	rawJSON, err := json.Marshal(prof)
	if err != nil {
		return store.ProfileRow{}, Resolution{}, fmt.Errorf("profile: marshal: %w", err)
	}
	row, _, err := st.ApplyResolvedProfile(
		prof.Name,
		string(rawJSON),
		res.Sensitivity,
		res.LabelMode,
		ruleIDs,
		res.Allowlist,
		actor,
		force,
	)
	if err != nil {
		return store.ProfileRow{}, Resolution{}, err
	}
	return row, res, nil
}
