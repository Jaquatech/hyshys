package version

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHandler(t *testing.T) {
	tests := []struct {
		name     string
		override *string // nil leaves Version untouched (the build default)
		want     string
	}{
		{name: "default", override: nil, want: "0.0.1"},
		{name: "override", override: strPtr("9.9.9"), want: "9.9.9"},
	}

	orig := Version
	t.Cleanup(func() { Version = orig })

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.override != nil {
				Version = *tt.override
			}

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
		})
	}
}

func strPtr(s string) *string { return &s }
