// Package config reads the proxy settings from environment variables.
package config

import (
	"errors"
	"strconv"
	"strings"
	"time"
)

// Config holds the settings the proxy starts with.
type Config struct {
	LiveAddr       string
	DebugAddr      string
	Upstream       string
	DBPath         string
	DebugRetention time.Duration
	// PlaceholderHint adds the placeholder hint message to live requests that had values replaced.
	PlaceholderHint bool
}

const (
	defaultLiveAddr  = "127.0.0.1:8787"
	defaultDebugAddr = "127.0.0.1:8790"
	defaultUpstream  = "https://api.openai.com"
	defaultDBPath    = "hyshys.db"
	defaultRetention = 24
	defaultHint      = true
)

// Load builds a Config from getenv. An empty value counts as not set.
// Error messages name the variable at fault and never echo any value.
func Load(getenv func(string) string) (Config, error) {
	get := func(key, def string) string {
		if v := getenv(key); v != "" {
			return v
		}
		return def
	}

	upstream := strings.TrimRight(get("HYSHYS_UPSTREAM", defaultUpstream), "/")
	if !strings.HasPrefix(upstream, "http://") && !strings.HasPrefix(upstream, "https://") {
		return Config{}, errors.New("HYSHYS_UPSTREAM must start with http:// or https://")
	}

	hours := defaultRetention
	if v := getenv("HYSHYS_DEBUG_RETENTION_HOURS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			return Config{}, errors.New("HYSHYS_DEBUG_RETENTION_HOURS must be a positive integer")
		}
		hours = n
	}

	hint := defaultHint
	switch strings.ToLower(getenv("HYSHYS_PLACEHOLDER_HINT")) {
	case "":
	case "on", "true", "1":
		hint = true
	case "off", "false", "0":
		hint = false
	default:
		return Config{}, errors.New("HYSHYS_PLACEHOLDER_HINT must be on or off")
	}

	cfg := Config{
		LiveAddr:        get("HYSHYS_ADDR", defaultLiveAddr),
		DebugAddr:       get("HYSHYS_DEBUG_ADDR", defaultDebugAddr),
		Upstream:        upstream,
		DBPath:          get("HYSHYS_DB", defaultDBPath),
		DebugRetention:  time.Duration(hours) * time.Hour,
		PlaceholderHint: hint,
	}
	if cfg.LiveAddr == cfg.DebugAddr {
		return Config{}, errors.New("live and debug addresses must differ")
	}
	return cfg, nil
}
