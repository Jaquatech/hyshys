package config

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

func envFrom(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoad(t *testing.T) {
	defaults := Config{
		LiveAddr:        "127.0.0.1:8787",
		DebugAddr:       "127.0.0.1:8790",
		RelayAddr:       "127.0.0.1:8792",
		Upstream:        "https://api.openai.com",
		DBPath:          "hyshys.db",
		DebugRetention:  24 * time.Hour,
		EventRetention:  90 * 24 * time.Hour,
		PlaceholderHint: true,
		ClientKeys:      map[string]string{},
		OnRuleError:     "warn",
	}

	tests := []struct {
		name       string
		env        map[string]string
		want       Config
		wantErr    bool
		wantErrHas string // substring the error must contain
	}{
		{
			name: "empty env uses defaults",
			env:  map[string]string{},
			want: defaults,
		},
		{
			name: "empty values count as not set",
			env:  map[string]string{"HYSHYS_ADDR": "", "HYSHYS_DB": "", "HYSHYS_DEBUG_RETENTION_HOURS": ""},
			want: defaults,
		},
		{
			name: "upstream trailing slashes trimmed",
			env:  map[string]string{"HYSHYS_UPSTREAM": "http://localhost:11434///"},
			want: func() Config { c := defaults; c.Upstream = "http://localhost:11434"; return c }(),
		},
		{
			name:       "upstream without scheme is an error",
			env:        map[string]string{"HYSHYS_UPSTREAM": "localhost:11434"},
			wantErr:    true,
			wantErrHas: "HYSHYS_UPSTREAM",
		},
		{
			name: "retention 6 hours",
			env:  map[string]string{"HYSHYS_DEBUG_RETENTION_HOURS": "6"},
			want: func() Config { c := defaults; c.DebugRetention = 6 * time.Hour; return c }(),
		},
		{
			name:       "retention zero is an error",
			env:        map[string]string{"HYSHYS_DEBUG_RETENTION_HOURS": "0"},
			wantErr:    true,
			wantErrHas: "HYSHYS_DEBUG_RETENTION_HOURS",
		},
		{
			name:       "retention negative is an error",
			env:        map[string]string{"HYSHYS_DEBUG_RETENTION_HOURS": "-1"},
			wantErr:    true,
			wantErrHas: "HYSHYS_DEBUG_RETENTION_HOURS",
		},
		{
			name:       "retention non-numeric is an error",
			env:        map[string]string{"HYSHYS_DEBUG_RETENTION_HOURS": "abc"},
			wantErr:    true,
			wantErrHas: "HYSHYS_DEBUG_RETENTION_HOURS",
		},
		{
			name: "event retention 7 days",
			env:  map[string]string{"HYSHYS_EVENT_RETENTION_DAYS": "7"},
			want: func() Config { c := defaults; c.EventRetention = 7 * 24 * time.Hour; return c }(),
		},
		{
			name:       "event retention zero is an error",
			env:        map[string]string{"HYSHYS_EVENT_RETENTION_DAYS": "0"},
			wantErr:    true,
			wantErrHas: "HYSHYS_EVENT_RETENTION_DAYS",
		},
		{
			name:       "event retention negative is an error",
			env:        map[string]string{"HYSHYS_EVENT_RETENTION_DAYS": "-1"},
			wantErr:    true,
			wantErrHas: "HYSHYS_EVENT_RETENTION_DAYS",
		},
		{
			name:       "event retention non-numeric is an error",
			env:        map[string]string{"HYSHYS_EVENT_RETENTION_DAYS": "x"},
			wantErr:    true,
			wantErrHas: "HYSHYS_EVENT_RETENTION_DAYS",
		},
		{
			name:       "same live and debug address is an error",
			env:        map[string]string{"HYSHYS_ADDR": "127.0.0.1:9000", "HYSHYS_DEBUG_ADDR": "127.0.0.1:9000"},
			wantErr:    true,
			wantErrHas: "must differ",
		},
		{
			name: "db path from env",
			env:  map[string]string{"HYSHYS_DB": "test.db"},
			want: func() Config { c := defaults; c.DBPath = "test.db"; return c }(),
		},
		{
			name: "placeholder hint on",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "on"},
			want: defaults,
		},
		{
			name: "placeholder hint ON in upper case",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "ON"},
			want: defaults,
		},
		{
			name: "placeholder hint true",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "true"},
			want: defaults,
		},
		{
			name: "placeholder hint 1",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "1"},
			want: defaults,
		},
		{
			name: "placeholder hint off",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "off"},
			want: func() Config { c := defaults; c.PlaceholderHint = false; return c }(),
		},
		{
			name: "placeholder hint Off in mixed case",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "Off"},
			want: func() Config { c := defaults; c.PlaceholderHint = false; return c }(),
		},
		{
			name: "placeholder hint false",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "false"},
			want: func() Config { c := defaults; c.PlaceholderHint = false; return c }(),
		},
		{
			name: "placeholder hint 0",
			env:  map[string]string{"HYSHYS_PLACEHOLDER_HINT": "0"},
			want: func() Config { c := defaults; c.PlaceholderHint = false; return c }(),
		},
		{
			name:       "placeholder hint unknown value is an error",
			env:        map[string]string{"HYSHYS_PLACEHOLDER_HINT": "maybe"},
			wantErr:    true,
			wantErrHas: "HYSHYS_PLACEHOLDER_HINT must be on or off",
		},
		{
			name: "on rule error block",
			env:  map[string]string{"HYSHYS_ON_RULE_ERROR": "block"},
			want: func() Config { c := defaults; c.OnRuleError = "block"; return c }(),
		},
		{
			name: "on rule error warn",
			env:  map[string]string{"HYSHYS_ON_RULE_ERROR": "warn"},
			want: defaults,
		},
		{
			name:       "on rule error unknown value is an error",
			env:        map[string]string{"HYSHYS_ON_RULE_ERROR": "maybe"},
			wantErr:    true,
			wantErrHas: "HYSHYS_ON_RULE_ERROR",
		},
		{
			name: "client keys: spaces trimmed, two keys for one client",
			env:  map[string]string{"HYSHYS_CLIENT_KEYS": " key-a = agentdesk , key-b=agentdesk"},
			want: func() Config {
				c := defaults
				c.ClientKeys = map[string]string{"key-a": "agentdesk", "key-b": "agentdesk"}
				return c
			}(),
		},
		{
			name: "upstream key from env",
			env:  map[string]string{"HYSHYS_UPSTREAM_KEY": " sk-upstream "},
			want: func() Config { c := defaults; c.UpstreamKey = "sk-upstream"; return c }(),
		},
		{
			name:       "client key without separator is an error",
			env:        map[string]string{"HYSHYS_CLIENT_KEYS": "key-a"},
			wantErr:    true,
			wantErrHas: "HYSHYS_CLIENT_KEYS is invalid",
		},
		{
			name:       "client key with empty key is an error",
			env:        map[string]string{"HYSHYS_CLIENT_KEYS": "=agentdesk"},
			wantErr:    true,
			wantErrHas: "HYSHYS_CLIENT_KEYS is invalid",
		},
		{
			name:       "client key with invalid client name is an error",
			env:        map[string]string{"HYSHYS_CLIENT_KEYS": "key-a=agent desk"},
			wantErr:    true,
			wantErrHas: "HYSHYS_CLIENT_KEYS is invalid",
		},
		{
			name:       "client key repeated is an error",
			env:        map[string]string{"HYSHYS_CLIENT_KEYS": "key-a=one,key-a=two"},
			wantErr:    true,
			wantErrHas: "HYSHYS_CLIENT_KEYS is invalid",
		},
		{
			name: "allowed hosts are trimmed and lower-cased",
			env:  map[string]string{"HYSHYS_ALLOWED_HOSTS": " Hyshys.LAN , box-1.local"},
			want: func() Config { c := defaults; c.AllowedHosts = []string{"hyshys.lan", "box-1.local"}; return c }(),
		},
		{
			name:       "allowed host with a wildcard is an error without the value",
			env:        map[string]string{"HYSHYS_ALLOWED_HOSTS": "*.secret-example.lan"},
			wantErr:    true,
			wantErrHas: "HYSHYS_ALLOWED_HOSTS is invalid",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Load(envFrom(tt.env))
			if tt.wantErr {
				if err == nil {
					t.Fatalf("Load() error = nil, want error")
				}
				if !strings.Contains(err.Error(), tt.wantErrHas) {
					t.Fatalf("Load() error = %q, want it to contain %q", err, tt.wantErrHas)
				}
				return
			}
			if err != nil {
				t.Fatalf("Load() unexpected error: %v", err)
			}
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("Load() = %+v, want %+v", got, tt.want)
			}
		})
	}
}

// TestLoadClientKeysErrorHidesValue checks that a bad HYSHYS_CLIENT_KEYS error never echoes the secret.
func TestLoadRelayAddr(t *testing.T) {
	tests := []struct {
		name, value, want string
		wantErr           bool
	}{
		{"default", "", "127.0.0.1:8792", false},
		{"custom", "0.0.0.0:9000", "0.0.0.0:9000", false},
		{"off", "off", "", false},
		{"off any case", "OFF", "", false},
		{"same as live", "127.0.0.1:8787", "", true},
		{"same as debug", "127.0.0.1:8790", "", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg, err := Load(envFrom(map[string]string{"HYSHYS_RELAY_ADDR": tt.value}))
			if (err != nil) != tt.wantErr {
				t.Fatalf("err = %v", err)
			}
			if err == nil && cfg.RelayAddr != tt.want {
				t.Errorf("RelayAddr = %q, want %q", cfg.RelayAddr, tt.want)
			}
		})
	}
}

func TestLoadClientKeysErrorHidesValue(t *testing.T) {
	secret := "sk-secret-value"
	bad := []string{
		secret,
		secret + "=bad name",
		"=" + secret,
		secret + "=one," + secret + "=two",
	}
	for _, v := range bad {
		_, err := Load(envFrom(map[string]string{"HYSHYS_CLIENT_KEYS": v}))
		if err == nil {
			t.Fatalf("Load(%q) error = nil, want error", v)
		}
		if strings.Contains(err.Error(), secret) {
			t.Errorf("error %q echoes the key", err)
		}
	}
}

func TestValidClientName(t *testing.T) {
	tests := []struct {
		name string
		want bool
	}{
		{"agentdesk", true},
		{"Agent.Desk_2-x", true},
		{"", false},
		{strings.Repeat("a", 64), true},
		{strings.Repeat("a", 65), false},
		{"agent desk", false},
		{"agent/desk", false},
		{"ünïcode", false},
	}
	for _, tt := range tests {
		if got := validClientName(tt.name); got != tt.want {
			t.Errorf("validClientName(%q) = %v, want %v", tt.name, got, tt.want)
		}
	}
}

func TestLoadMasterKey(t *testing.T) {
	hexKey := "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
	b64Key := "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="

	cfg, err := Load(envFrom(map[string]string{}))
	if err != nil || cfg.MasterKey != nil {
		t.Fatalf("unset: got len=%d err=%v", len(cfg.MasterKey), err)
	}
	cfg, err = Load(envFrom(map[string]string{"HYSHYS_MASTER_KEY": hexKey}))
	if err != nil || len(cfg.MasterKey) != 32 {
		t.Fatalf("hex: got len=%d err=%v", len(cfg.MasterKey), err)
	}
	cfg, err = Load(envFrom(map[string]string{"HYSHYS_MASTER_KEY": b64Key}))
	if err != nil || len(cfg.MasterKey) != 32 {
		t.Fatalf("b64: got len=%d err=%v", len(cfg.MasterKey), err)
	}
	bad := "not-a-valid-master-key-secret"
	_, err = Load(envFrom(map[string]string{"HYSHYS_MASTER_KEY": bad}))
	if err == nil {
		t.Fatal("expected error for invalid HYSHYS_MASTER_KEY")
	}
	if strings.Contains(err.Error(), bad) {
		t.Fatalf("error echoed HYSHYS_MASTER_KEY value: %v", err)
	}
}

func TestLoadShadowAll(t *testing.T) {
	for _, v := range []string{"", "0", "off", "false", "OFF"} {
		cfg, err := Load(envFrom(map[string]string{"HYSHYS_SHADOW_ALL": v}))
		if err != nil || cfg.ShadowAll {
			t.Fatalf("HYSHYS_SHADOW_ALL=%q: got ShadowAll=%v err=%v, want false", v, cfg.ShadowAll, err)
		}
	}
	for _, v := range []string{"1", "on", "true", "TRUE"} {
		cfg, err := Load(envFrom(map[string]string{"HYSHYS_SHADOW_ALL": v}))
		if err != nil || !cfg.ShadowAll {
			t.Fatalf("HYSHYS_SHADOW_ALL=%q: got ShadowAll=%v err=%v, want true", v, cfg.ShadowAll, err)
		}
	}
	if _, err := Load(envFrom(map[string]string{"HYSHYS_SHADOW_ALL": "maybe"})); err == nil {
		t.Fatal("expected error for invalid HYSHYS_SHADOW_ALL")
	}
}
