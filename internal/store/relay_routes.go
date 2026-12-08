package store

import (
	"fmt"
	"strings"
)

// RelayRoute is one row of relay_routes (written by the admin API). RuleSetID is nil for the default rule set.
type RelayRoute struct {
	ID         string
	Name       string
	TargetURL  string
	Methods    []string
	RuleSetID  *int64
	RequireKey bool
	DryRun     bool
	Enabled    bool
	MaxBodyKB  int
	TimeoutS   int
	// UseClientSet (rl05): follow the caller's rule set when the HysHys key names a client that has one.
	UseClientSet bool
}

// RelayRoutes returns all routes, enabled or not, ordered by id. The caller filters.
func (s *Store) RelayRoutes() ([]RelayRoute, error) {
	rows, err := s.db.Query(`SELECT id, name, target_url, methods, rule_set_id, require_key, dry_run, enabled,
		max_body_kb, timeout_s, use_client_set FROM relay_routes ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: list relay routes: %w", err)
	}
	defer rows.Close()
	out := []RelayRoute{}
	for rows.Next() {
		var r RelayRoute
		var methods string
		var set *int64
		var req, dry, en, ucs int
		if err := rows.Scan(&r.ID, &r.Name, &r.TargetURL, &methods, &set, &req, &dry, &en, &r.MaxBodyKB, &r.TimeoutS, &ucs); err != nil {
			return nil, fmt.Errorf("store: scan relay route: %w", err)
		}
		r.Methods = []string{}
		for _, m := range strings.Split(methods, ",") {
			if m = strings.TrimSpace(m); m != "" {
				r.Methods = append(r.Methods, m)
			}
		}
		r.RuleSetID, r.RequireKey, r.DryRun, r.Enabled = set, req != 0, dry != 0, en != 0
		r.UseClientSet = ucs != 0
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list relay routes: %w", err)
	}
	return out, nil
}
