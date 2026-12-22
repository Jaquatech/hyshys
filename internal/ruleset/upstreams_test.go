package ruleset

import (
	"strings"
	"testing"
	"time"

	"hyshys/internal/cryptokey"
	"hyshys/internal/store"
)

type modelFakeSource struct {
	fakeSource
	upstreams   []store.UpstreamRow
	modelRoutes []store.ModelRouteRow
	sets        []store.RuleSetRow
	clients     map[string]int64
}

func (m *modelFakeSource) ListRuleSets() ([]store.RuleSetRow, error) {
	if m.sets != nil {
		return m.sets, nil
	}
	return m.fakeSource.ListRuleSets()
}

func (m *modelFakeSource) ListClientRuleSets() (map[string]int64, error) {
	if m.clients != nil {
		return m.clients, nil
	}
	return nil, nil
}

func (m *modelFakeSource) Upstreams() ([]store.UpstreamRow, error)     { return m.upstreams, nil }
func (m *modelFakeSource) ModelRoutes() ([]store.ModelRouteRow, error) { return m.modelRoutes, nil }

func TestResolveModelPrecedenceAndSecurity(t *testing.T) {
	masterKey, err := cryptokey.ParseMasterKey("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
	if err != nil {
		t.Fatal(err)
	}
	encKey, err := cryptokey.Encrypt(masterKey, "cloud-a", "fictional-cloud-key-01")
	if err != nil {
		t.Fatal(err)
	}
	routeSetID := int64(2)
	src := &modelFakeSource{
		fakeSource: fakeSource{
			version: 1,
			rows: []store.RuleRow{
				{ID: 1, Name: "email", Kind: "builtin", Pattern: "email", Label: "EMAIL", Enabled: true},
				{ID: 2, Name: "phone", Kind: "builtin", Pattern: "phone", Label: "PHONE", Enabled: true},
			},
		},
		sets: []store.RuleSetRow{
			{ID: 1, Name: "default", AllRules: true},
			{ID: 2, Name: "strict-local", AllRules: false, RuleIDs: []int64{1}},
			{ID: 3, Name: "client-set", AllRules: false, RuleIDs: []int64{2}},
		},
		clients: map[string]int64{"agent-1": 3},
		upstreams: []store.UpstreamRow{
			{ID: "ollama", Name: "Ollama", BaseURL: "http://127.0.0.1:11434/v1/", MaxConcurrent: 1, MaxQueue: 2, QueueTimeoutS: 10, Enabled: true},
			{ID: "cloud-a", Name: "Cloud A", BaseURL: "https://api.example.com/v1", APIKeyEnc: encKey, Enabled: true},
			{ID: "off-up", Name: "Disabled Up", BaseURL: "https://off.example.com", Enabled: false},
		},
		modelRoutes: []store.ModelRouteRow{
			{ID: 1, Pattern: "*", UpstreamID: "cloud-a", Enabled: true},
			{ID: 2, Pattern: "llama*", UpstreamID: "ollama", Enabled: true},
			{ID: 3, Pattern: "llama3.2", UpstreamID: "ollama", RuleSetID: &routeSetID, Enabled: true},
			{ID: 4, Pattern: "llama3.2-disabled", UpstreamID: "off-up", Enabled: true},
			{ID: 5, Pattern: "disabled-route", UpstreamID: "ollama", Enabled: false},
		},
	}

	s := New(src)
	s.SetMasterKey(masterKey)
	if _, err := s.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}

	// Exact beats prefix beats wildcard, and route rule_set_id overrides client rule set.
	r := s.ResolveModel("llama3.2", "agent-1")
	if !r.Routed || r.UpstreamID != "ollama" || r.BaseURL != "http://127.0.0.1:11434" || r.Host != "127.0.0.1:11434" {
		t.Fatalf("exact match: %+v", r)
	}
	if !r.HasRuleSet || r.RuleSetName != "strict-local" || len(r.Rules) != 1 || r.Rules[0].Name != "email" {
		t.Fatalf("route rule set override: %+v", r)
	}
	if r.MaxConcurrent != 1 || r.MaxQueue != 2 || r.QueueTimeout != 10*time.Second {
		t.Fatalf("limits: %+v", r)
	}

	// Prefix match with NULL rule_set_id follows client's rule set.
	r = s.ResolveModel("llama3.1:8b", "agent-1")
	if !r.Routed || r.UpstreamID != "ollama" || r.HasRuleSet || r.RuleSetName != "client-set" || len(r.Rules) != 1 || r.Rules[0].Name != "phone" {
		t.Fatalf("prefix match: %+v", r)
	}

	// Catch-all matches unknown model and decrypts API key.
	r = s.ResolveModel("gpt-4o", "")
	if !r.Routed || r.UpstreamID != "cloud-a" || r.APIKey != "fictional-cloud-key-01" || r.KeyErr || r.RuleSetName != "default" {
		t.Fatalf("catch-all match: %+v", r)
	}

	// Route pointing to disabled upstream fails closed (Disabled=true).
	r = s.ResolveModel("llama3.2-disabled", "")
	if !r.Routed || !r.Disabled || r.Host != "off.example.com" {
		t.Fatalf("disabled upstream: %+v", r)
	}

	// Disabled route is skipped (falls through to prefix llama* or *).
	r = s.ResolveModel("disabled-route", "")
	if !r.Routed || r.UpstreamID != "cloud-a" {
		t.Fatalf("disabled route should be skipped: %+v", r)
	}

	// Without master key, encrypted key sets KeyErr and Status() reports error without echoing ciphertext.
	sNoKey := New(src)
	if _, err := sNoKey.Refresh(); err != nil {
		t.Fatalf("Refresh no key: %v", err)
	}
	r = sNoKey.ResolveModel("gpt-4o", "")
	if !r.Routed || !r.KeyErr || r.APIKey != "" {
		t.Fatalf("missing master key: %+v", r)
	}
	_, _, errs := sNoKey.Status()
	if len(errs) == 0 {
		t.Fatal("expected status error for undecryptable key")
	}
	for _, e := range errs {
		if strings.Contains(e, encKey) {
			t.Fatalf("status error leaked ciphertext: %s", e)
		}
	}

	// No catch-all route -> Routed=false.
	src.modelRoutes = src.modelRoutes[1:]
	src.version = 2
	if _, err := s.Refresh(); err != nil {
		t.Fatalf("Refresh 2: %v", err)
	}
	if r := s.ResolveModel("unmatched-model", ""); r.Routed {
		t.Fatalf("expected Routed=false, got %+v", r)
	}
}
