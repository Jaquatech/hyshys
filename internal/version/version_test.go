package version

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"runtime/debug"
	"testing"
)

func TestHandler(t *testing.T) {
	tests := []struct {
		name      string
		override  *string // nil leaves Version untouched (the build default)
		buildInfo func() (*debug.BuildInfo, bool)
		want      string
		wantSHA   string
		wantBuilt string
	}{
		{
			name:      "default",
			override:  nil,
			buildInfo: func() (*debug.BuildInfo, bool) { return nil, false },
			want:      "0.5.8",
			wantSHA:   "unknown",
			wantBuilt: "unknown",
		},
		{
			name:     "override",
			override: strPtr("9.9.9"),
			buildInfo: func() (*debug.BuildInfo, bool) {
				return &debug.BuildInfo{Settings: []debug.BuildSetting{
					{Key: "vcs.revision", Value: "0123456789abcdef"},
					{Key: "vcs.time", Value: "2026-11-24T10:00:00Z"},
				}}, true
			},
			want:      "9.9.9",
			wantSHA:   "0123456",
			wantBuilt: "2026-11-24T10:00:00Z",
		},
		{
			name:     "build info without vcs settings",
			override: nil,
			buildInfo: func() (*debug.BuildInfo, bool) {
				return &debug.BuildInfo{Settings: []debug.BuildSetting{{Key: "GOOS", Value: "windows"}}}, true
			},
			want:      "0.5.8",
			wantSHA:   "unknown",
			wantBuilt: "unknown",
		},
		{
			name:     "empty vcs values",
			override: nil,
			buildInfo: func() (*debug.BuildInfo, bool) {
				return &debug.BuildInfo{Settings: []debug.BuildSetting{
					{Key: "vcs.revision", Value: ""},
					{Key: "vcs.time", Value: ""},
				}}, true
			},
			want:      "0.5.8",
			wantSHA:   "unknown",
			wantBuilt: "unknown",
		},
	}

	origVersion := Version
	origBuildInfo := readBuildInfo
	origGetwd := getwd
	empty := t.TempDir()
	getwd = func() (string, error) { return empty, nil }
	t.Cleanup(func() {
		Version = origVersion
		readBuildInfo = origBuildInfo
		getwd = origGetwd
		resetForTest()
	})

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			Version = origVersion
			if tt.override != nil {
				Version = *tt.override
			}
			readBuildInfo = tt.buildInfo
			resetForTest()

			req := httptest.NewRequest(http.MethodGet, "/version", nil)
			rec := httptest.NewRecorder()
			Handler()(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
			}
			if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
				t.Fatalf("Content-Type = %q, want application/json", ct)
			}
			var got struct {
				Name    string `json:"name"`
				Version string `json:"version"`
				Commit  string `json:"commit"`
				Built   string `json:"built"`
			}
			if err := json.NewDecoder(rec.Body).Decode(&got); err != nil {
				t.Fatalf("decode body: %v", err)
			}
			if got.Name != "hyshys" {
				t.Errorf("name = %q, want hyshys", got.Name)
			}
			if got.Version != tt.want {
				t.Errorf("version = %q, want %q", got.Version, tt.want)
			}
			if got.Commit != tt.wantSHA {
				t.Errorf("commit = %q, want %q", got.Commit, tt.wantSHA)
			}
			if got.Built != tt.wantBuilt {
				t.Errorf("built = %q, want %q", got.Built, tt.wantBuilt)
			}
		})
	}
}

func strPtr(s string) *string { return &s }
