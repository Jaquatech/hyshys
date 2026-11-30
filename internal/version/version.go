// Package version reports the build version of the proxy so a deploy can be
// checked against the running process.
package version

import (
	"encoding/json"
	"net/http"
	"os"
	"runtime/debug"
	"strings"
	"sync"
)

// Version is the build version. Override at link time with
// -ldflags "-X hyshys/internal/version.Version=<v>".
var Version = "0.5.8"

// readBuildInfo is a package variable so tests can stub the build information.
var readBuildInfo = debug.ReadBuildInfo

const unknown = "unknown"

type info struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	Commit  string `json:"commit"`
	Built   string `json:"built"`
}

// Build is what the running process knows about its own code.
type Build struct {
	Commit   string // short hash or "unknown"
	Built    string // commit time, "unknown" when not known
	Modified bool   // the build info says the tree had uncommitted changes
}

var (
	// getwd is a variable so tests can point the checkout search elsewhere.
	getwd = os.Getwd

	once   sync.Once
	cached Build
)

// Current returns the build information, determined on first use (the proxy calls it at startup)
// and cached: a later git pull does not change what the running process reports.
func Current() Build {
	once.Do(func() { cached = resolve() })
	return cached
}

// resetForTest forgets the cached value.
func resetForTest() {
	once = sync.Once{}
	cached = Build{}
}

// resolve takes the commit from the Go build info, else from the source checkout, else "unknown".
func resolve() Build {
	b := Build{Commit: unknown, Built: unknown}
	if bi, ok := readBuildInfo(); ok {
		for _, s := range bi.Settings {
			switch s.Key {
			case "vcs.revision":
				if s.Value != "" {
					b.Commit = s.Value
				}
			case "vcs.time":
				if s.Value != "" {
					b.Built = s.Value
				}
			case "vcs.modified":
				b.Modified = s.Value == "true"
			}
		}
	}
	if b.Commit == unknown {
		b.Built, b.Modified = unknown, false
		if dir, err := getwd(); err == nil {
			if c := checkoutCommit(dir); c != "" {
				b.Commit = c
			}
		}
	}
	if len(b.Commit) > 7 {
		b.Commit = b.Commit[:7]
	}
	return b
}

// StartupLine is the line logged at startup, for example
// "hyshys 0.5.7 (commit 3633b78, 2026-11-30T11:35:13Z, modified)".
func StartupLine() string {
	return startupLine(Version, Current())
}

func startupLine(v string, b Build) string {
	if b.Commit == unknown || b.Commit == "" {
		return "hyshys " + v + " (commit unknown)"
	}
	parts := []string{"commit " + b.Commit}
	if b.Built != "" && b.Built != unknown {
		parts[0] += ", " + b.Built
	}
	if b.Modified {
		parts = append(parts, "modified")
	}
	return "hyshys " + v + " (" + strings.Join(parts, ", ") + ")"
}

// Handler answers with the name, version, commit and build time as JSON. The values are the cached
// ones from Current: the build info (vcs.revision, vcs.time), else the checkout's HEAD, else "unknown".
func Handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b := Current()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(info{Name: "hyshys", Version: Version, Commit: b.Commit, Built: b.Built})
	}
}
