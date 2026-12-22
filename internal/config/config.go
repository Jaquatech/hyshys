// Package config reads the proxy settings from environment variables.
package config

import (
	"errors"
	"strconv"
	"strings"
	"time"

	"hyshys/internal/cryptokey"
)

// Config holds the settings the proxy starts with.
type Config struct {
	LiveAddr       string
	DebugAddr      string
	Upstream       string
	DBPath         string
	DebugRetention time.Duration
	// EventRetention (HYSHYS_EVENT_RETENTION_DAYS, default 90 days) is how long events and their rule hits are kept.
	EventRetention time.Duration
	// PlaceholderHint adds the placeholder hint message to live requests that had values replaced.
	PlaceholderHint bool
	// ClientKeys maps each proxy key (HYSHYS_CLIENT_KEYS) to the client name it identifies.
	ClientKeys map[string]string
	// UpstreamKey (HYSHYS_UPSTREAM_KEY) replaces the proxy key upstream for requests identified by a mapped key.
	UpstreamKey string
	// AllowedHosts (HYSHYS_ALLOWED_HOSTS) are extra Host names the listeners accept, lower case.
	AllowedHosts []string
	// OnRuleError (HYSHYS_ON_RULE_ERROR): "warn" (default) forwards despite rule build errors, "block" refuses
	// live chat requests while the rule snapshot has build errors.
	OnRuleError string
	// PackDir (HYSHYS_PACK_DIR) is an optional folder of rule pack files (*.json). A pack there replaces the
	// embedded pack with the same pack id; other packs are added. Empty: the embedded packs only.
	PackDir string
	// RelayAddr (HYSHYS_RELAY_ADDR, default 127.0.0.1:8792) is the relay listener; empty means it is off ("off").
	RelayAddr string
	// MasterKey (HYSHYS_MASTER_KEY) is the 32-byte AES-256-GCM key used to decrypt upstream API keys stored in SQLite.
	MasterKey []byte
	// ShadowAll (HYSHYS_SHADOW_ALL) forces shadow mode for every client and rule set (emergency switch).
	ShadowAll bool
}

// errAllowedHosts never echoes the variable's value.
var errAllowedHosts = errors.New("HYSHYS_ALLOWED_HOSTS is invalid")

// errClientKeys never echoes the variable's value, which holds secrets.
var errClientKeys = errors.New("HYSHYS_CLIENT_KEYS is invalid")

const (
	defaultLiveAddr  = "127.0.0.1:8787"
	defaultDebugAddr = "127.0.0.1:8790"
	defaultRelayAddr = "127.0.0.1:8792"
	defaultUpstream  = "https://api.openai.com"
	defaultDBPath    = "hyshys.db"
	defaultRetention = 24
	defaultHint      = true

	defaultEventRetentionDays = 90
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

	days := defaultEventRetentionDays
	if v := getenv("HYSHYS_EVENT_RETENTION_DAYS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			return Config{}, errors.New("HYSHYS_EVENT_RETENTION_DAYS must be a positive integer")
		}
		days = n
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

	onRuleError := "warn"
	switch v := strings.ToLower(strings.TrimSpace(getenv("HYSHYS_ON_RULE_ERROR"))); v {
	case "":
	case "warn", "block":
		onRuleError = v
	default:
		return Config{}, errors.New("HYSHYS_ON_RULE_ERROR must be warn or block")
	}

	shadowAll := false
	switch strings.ToLower(strings.TrimSpace(getenv("HYSHYS_SHADOW_ALL"))) {
	case "", "off", "false", "0":
	case "on", "true", "1":
		shadowAll = true
	default:
		return Config{}, errors.New("HYSHYS_SHADOW_ALL must be on or off")
	}

	clientKeys, err := parseClientKeys(getenv("HYSHYS_CLIENT_KEYS"))
	if err != nil {
		return Config{}, err
	}

	allowedHosts, err := parseAllowedHosts(getenv("HYSHYS_ALLOWED_HOSTS"))
	if err != nil {
		return Config{}, err
	}

	masterKey, err := cryptokey.ParseMasterKey(getenv("HYSHYS_MASTER_KEY"))
	if err != nil {
		return Config{}, err
	}

	relayAddr := strings.TrimSpace(get("HYSHYS_RELAY_ADDR", defaultRelayAddr))
	if strings.EqualFold(relayAddr, "off") {
		relayAddr = ""
	}

	cfg := Config{
		AllowedHosts:    allowedHosts,
		LiveAddr:        get("HYSHYS_ADDR", defaultLiveAddr),
		DebugAddr:       get("HYSHYS_DEBUG_ADDR", defaultDebugAddr),
		Upstream:        upstream,
		DBPath:          get("HYSHYS_DB", defaultDBPath),
		DebugRetention:  time.Duration(hours) * time.Hour,
		EventRetention:  time.Duration(days) * 24 * time.Hour,
		PlaceholderHint: hint,
		OnRuleError:     onRuleError,
		ShadowAll:       shadowAll,
		PackDir:         strings.TrimSpace(getenv("HYSHYS_PACK_DIR")),
		RelayAddr:       relayAddr,
		ClientKeys:      clientKeys,
		UpstreamKey:     strings.TrimSpace(getenv("HYSHYS_UPSTREAM_KEY")),
		MasterKey:       masterKey,
	}
	if cfg.LiveAddr == cfg.DebugAddr {
		return Config{}, errors.New("live and debug addresses must differ")
	}
	if cfg.RelayAddr != "" && (cfg.RelayAddr == cfg.LiveAddr || cfg.RelayAddr == cfg.DebugAddr) {
		return Config{}, errors.New("relay address must differ from the live and debug addresses")
	}
	return cfg, nil
}

// parseAllowedHosts reads a comma-separated list of host names: trimmed, lower-cased, each 1-253 characters of
// a-z, 0-9, '.' and '-'. An empty value gives no names.
func parseAllowedHosts(v string) ([]string, error) {
	if strings.TrimSpace(v) == "" {
		return nil, nil
	}
	var hosts []string
	for _, item := range strings.Split(v, ",") {
		h := strings.ToLower(strings.TrimSpace(item))
		if len(h) < 1 || len(h) > 253 {
			return nil, errAllowedHosts
		}
		for i := 0; i < len(h); i++ {
			c := h[i]
			if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '.' || c == '-') {
				return nil, errAllowedHosts
			}
		}
		hosts = append(hosts, h)
	}
	return hosts, nil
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
