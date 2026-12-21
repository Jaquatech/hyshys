package store

import "fmt"

// UpstreamRow is one row of upstreams (written by the admin API).
type UpstreamRow struct {
	ID            string
	Name          string
	BaseURL       string
	APIKeyEnc     string
	MaxConcurrent int
	MaxQueue      int
	QueueTimeoutS int
	Enabled       bool
}

// ModelRouteRow is one row of model_routes (written by the admin API). RuleSetID nil means follow the caller's set.
type ModelRouteRow struct {
	ID         int64
	Pattern    string
	UpstreamID string
	RuleSetID  *int64
	Enabled    bool
}

// Upstreams returns all upstreams, enabled or not, ordered by id.
func (s *Store) Upstreams() ([]UpstreamRow, error) {
	rows, err := s.db.Query(`SELECT id, name, base_url, api_key_enc, max_concurrent, max_queue, queue_timeout_s, enabled
		FROM upstreams ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: list upstreams: %w", err)
	}
	defer rows.Close()
	out := []UpstreamRow{}
	for rows.Next() {
		var u UpstreamRow
		var enabled int
		if err := rows.Scan(&u.ID, &u.Name, &u.BaseURL, &u.APIKeyEnc, &u.MaxConcurrent, &u.MaxQueue, &u.QueueTimeoutS, &enabled); err != nil {
			return nil, fmt.Errorf("store: scan upstream: %w", err)
		}
		u.Enabled = enabled != 0
		out = append(out, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list upstreams: %w", err)
	}
	return out, nil
}

// ModelRoutes returns all model routes, enabled or not, ordered by id.
func (s *Store) ModelRoutes() ([]ModelRouteRow, error) {
	rows, err := s.db.Query(`SELECT id, pattern, upstream_id, rule_set_id, enabled
		FROM model_routes ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("store: list model routes: %w", err)
	}
	defer rows.Close()
	out := []ModelRouteRow{}
	for rows.Next() {
		var r ModelRouteRow
		var enabled int
		if err := rows.Scan(&r.ID, &r.Pattern, &r.UpstreamID, &r.RuleSetID, &enabled); err != nil {
			return nil, fmt.Errorf("store: scan model route: %w", err)
		}
		r.Enabled = enabled != 0
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list model routes: %w", err)
	}
	return out, nil
}
