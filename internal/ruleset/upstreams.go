package ruleset

import (
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"

	"hyshys/internal/cryptokey"
	"hyshys/internal/rules"
	"hyshys/internal/store"
)

// ResolvedUpstream is the result of matching a model name and client against the snapshot's model routes.
type ResolvedUpstream struct {
	Routed        bool
	UpstreamID    string
	BaseURL       string
	Host          string
	APIKey        string
	Disabled      bool
	KeyErr        bool
	MaxConcurrent int
	MaxQueue      int
	QueueTimeout  time.Duration
	Rules         []rules.Rule
	RuleSetName   string
	Shadow        bool
	HasRuleSet    bool
}

type upstreamEntry struct {
	ID            string
	BaseURL       string
	Host          string
	APIKey        string
	KeyErr        bool
	MaxConcurrent int
	MaxQueue      int
	QueueTimeout  time.Duration
	Enabled       bool
}

// SetMasterKey sets the 32-byte key used to decrypt upstreams.api_key_enc during Refresh.
func (s *Set) SetMasterKey(key []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(key) == 0 {
		s.masterKey = nil
		return
	}
	cp := make([]byte, len(key))
	copy(cp, key)
	s.masterKey = cp
}

func normalizeUpstreamBaseURL(raw string) string {
	base := strings.TrimRight(raw, "/")
	if len(base) >= 3 && strings.EqualFold(base[len(base)-3:], "/v1") {
		base = strings.TrimRight(base[:len(base)-3], "/")
	}
	return base
}

func loadUpstreams(rows []store.UpstreamRow, masterKey []byte) (map[string]upstreamEntry, []string) {
	out := make(map[string]upstreamEntry, len(rows))
	var errs []string
	for _, u := range rows {
		base := normalizeUpstreamBaseURL(u.BaseURL)
		host := ""
		if parsed, err := url.Parse(base); err == nil {
			host = parsed.Host
		}
		timeout := time.Duration(u.QueueTimeoutS) * time.Second
		if timeout <= 0 {
			timeout = 60 * time.Second
		}
		entry := upstreamEntry{
			ID:            u.ID,
			BaseURL:       base,
			Host:          host,
			MaxConcurrent: u.MaxConcurrent,
			MaxQueue:      u.MaxQueue,
			QueueTimeout:  timeout,
			Enabled:       u.Enabled,
		}
		if u.APIKeyEnc != "" {
			plain, err := cryptokey.Decrypt(masterKey, u.ID, u.APIKeyEnc)
			if err != nil {
				entry.KeyErr = true
				errs = append(errs, fmt.Sprintf("upstream %q: %v", u.ID, err))
			} else {
				entry.APIKey = plain
			}
		}
		out[u.ID] = entry
	}
	return out, errs
}

// enabledModelRoutes returns only enabled routes sorted by match precedence:
// 1. exact matches (pattern ascending)
// 2. prefix wildcards ending with '*' (longest prefix first, then pattern ascending)
// 3. catch-all "*" last
func enabledModelRoutes(rows []store.ModelRouteRow) []store.ModelRouteRow {
	out := make([]store.ModelRouteRow, 0, len(rows))
	for _, rt := range rows {
		if rt.Enabled {
			out = append(out, rt)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].Pattern, out[j].Pattern
		ra, rb := routeRank(a), routeRank(b)
		if ra != rb {
			return ra < rb
		}
		if ra == 1 && len(a) != len(b) {
			return len(a) > len(b)
		}
		return a < b
	})
	return out
}

func routeRank(pattern string) int {
	if pattern == "*" {
		return 2
	}
	if strings.HasSuffix(pattern, "*") {
		return 1
	}
	return 0
}

func matchModelPattern(pattern, model string) bool {
	if pattern == "*" {
		return true
	}
	if strings.HasSuffix(pattern, "*") {
		return strings.HasPrefix(model, pattern[:len(pattern)-1])
	}
	return pattern == model
}

// ResolveModel resolves model and client against the current snapshot's enabled model routes.
// The read is lock-free and never touches the database.
func (s *Set) ResolveModel(model, client string) ResolvedUpstream {
	cur := s.cur.Load()
	if cur == nil {
		return ResolvedUpstream{}
	}
	var matched *store.ModelRouteRow
	for i := range cur.modelRoutes {
		if matchModelPattern(cur.modelRoutes[i].Pattern, model) {
			matched = &cur.modelRoutes[i]
			break
		}
	}
	if matched == nil {
		return ResolvedUpstream{}
	}
	res := ResolvedUpstream{
		Routed:     true,
		UpstreamID: matched.UpstreamID,
	}
	u, ok := cur.upstreams[matched.UpstreamID]
	if !ok || !u.Enabled {
		res.Disabled = true
		res.Host = u.Host
	} else {
		res.BaseURL = u.BaseURL
		res.Host = u.Host
		res.APIKey = u.APIKey
		res.KeyErr = u.KeyErr
		res.MaxConcurrent = u.MaxConcurrent
		res.MaxQueue = u.MaxQueue
		res.QueueTimeout = u.QueueTimeout
	}
	if matched.RuleSetID != nil {
		if picked, ok := cur.sets[*matched.RuleSetID]; ok {
			res.HasRuleSet = true
			res.Rules = picked
			res.RuleSetName = cur.names[*matched.RuleSetID]
			res.Shadow = cur.shadow[*matched.RuleSetID]
			return res
		}
	}
	if client != "" {
		if id, ok := cur.clients[client]; ok {
			if picked, ok := cur.sets[id]; ok {
				res.Rules = picked
				res.RuleSetName = cur.names[id]
				res.Shadow = cur.shadow[id]
				return res
			}
		}
	}
	res.Rules = cur.defaults
	res.RuleSetName = store.DefaultRuleSet
	res.Shadow = cur.defaultShadow
	return res
}
