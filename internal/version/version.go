// Package version reports the build version of the proxy so a deploy can be
// checked against the running process.
package version

import (
	"encoding/json"
	"net/http"
)

// Version is the build version. Override at link time with
// -ldflags "-X hyshys/internal/version.Version=<v>".
var Version = "0.0.1"

type info struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

// Handler answers with the name and version as JSON.
func Handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(info{Name: "hyshys", Version: Version})
	}
}
