// Package version reports the build version of the proxy so a deploy can be
// checked against the running process.
package version

import (
	"encoding/json"
	"net/http"
	"runtime/debug"
)

// Version is the build version. Override at link time with
// -ldflags "-X hyshys/internal/version.Version=<v>".
var Version = "0.5.1"

// readBuildInfo is a package variable so tests can stub the build information.
var readBuildInfo = debug.ReadBuildInfo

const unknown = "unknown"

type info struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	Commit  string `json:"commit"`
	Built   string `json:"built"`
}

// Handler answers with the name, version, commit and build time as JSON.
// Commit and build time come from the Go build info (vcs.revision, vcs.time)
// and read "unknown" when the binary was built without them.
func Handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		commit, built := buildVCS()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(info{Name: "hyshys", Version: Version, Commit: commit, Built: built})
	}
}

// buildVCS returns the short commit hash and the commit time from the build info.
func buildVCS() (commit, built string) {
	commit, built = unknown, unknown
	bi, ok := readBuildInfo()
	if !ok {
		return commit, built
	}
	for _, s := range bi.Settings {
		switch s.Key {
		case "vcs.revision":
			if s.Value != "" {
				commit = s.Value
				if len(commit) > 7 {
					commit = commit[:7]
				}
			}
		case "vcs.time":
			if s.Value != "" {
				built = s.Value
			}
		}
	}
	return commit, built
}
