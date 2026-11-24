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
	// ClientKeys maps each proxy key (HYSHYS_CLIENT_KEYS) to the client name it identifies.
	ClientKeys map[string]string
	// UpstreamKey (HYSHYS_UPSTREAM_KEY) replaces the proxy key upstream for requests identified by a mapped key.
	UpstreamKey string
}

// errClientKeys never echoes the variable's value, which holds secrets.
var errClientKeys = errors.New("HYSHYS_CLIENT_KEYS is invalid")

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

	clientKeys, err := parseClientKeys(getenv("HYSHYS_CLIENT_KEYS"))
	if err != nil {
		return Config{}, err
	}

	cfg := Config{
		LiveAddr:        get("HYSHYS_ADDR", defaultLiveAddr),
		DebugAddr:       get("HYSHYS_DEBUG_ADDR", defaultDebugAddr),
		Upstream:        upstream,
		DBPath:          get("HYSHYS_DB", defaultDBPath),
		DebugRetention:  time.Duration(hours) * time.Hour,
		PlaceholderHint: hint,
		ClientKeys:      clientKeys,
		UpstreamKey:     strings.TrimSpace(getenv("HYSHYS_UPSTREAM_KEY")),
	}
	if cfg.LiveAddr == cfg.DebugAddr {
		return Config{}, errors.New("live and debug addresses must differ")
	}
	return cfg, nil
}

// parseClientKeys reads a comma-separated list of key=client pairs. Spaces around items are trimmed.
// An empty value gives an empty map. Each key may appear once; a client may have several keys.
func parseClientKeys(v string) (map[string]string, error) {
	keys := map[string]string{}
	if v == "" {
		return keys, nil
	}
	for _, item := range strings.Split(v, ",") {
		key, client, ok := strings.Cut(item, "=")
		key = strings.TrimSpace(key)
		client = strings.TrimSpace(client)
		if !ok || key == "" || !validClientName(client) {
			return nil, errClientKeys
		}
		if _, dup := keys[key]; dup {
			return nil, errClientKeys
		}
		keys[key] = client
	}
	return keys, nil
}

// validClientName reports whether s is 1-64 characters of a-z, A-Z, 0-9, '.', '_' or '-'.
func validClientName(s string) bool {
	if len(s) < 1 || len(s) > 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '.', c == '_', c == '-':
		default:
			return false
		}
	}
	return true
}
