package config

import (
	"strings"
	"testing"
	"time"
)

func envFrom(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoad(t *testing.T) {
	defaults := Config{
		LiveAddr:       "127.0.0.1:8787",
		DebugAddr:      "127.0.0.1:8790",
		Upstream:       "https://api.openai.com",
		DBPath:         "hyshys.db",
		DebugRetention: 24 * time.Hour,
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
			if got != tt.want {
				t.Fatalf("Load() = %+v, want %+v", got, tt.want)
			}
		})
	}
}
