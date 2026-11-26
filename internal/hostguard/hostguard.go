// Package hostguard refuses requests whose Host header is not a known local name. It stops DNS rebinding:
// a page on another domain that resolves to 127.0.0.1 still sends its own domain as Host.
package hostguard

import (
	"net"
	"net/http"
	"strings"
)

const refusal = `{"error":{"message":"host not allowed","type":"invalid_request_error"}}`

// Guard holds the allowed host names (lower case, no port).
type Guard struct {
	allowed map[string]bool
}

// New allows localhost, 127.0.0.1, ::1, every name in extra and every specific
// (not unspecified) IP that one of listenAddrs binds to.
func New(extra []string, listenAddrs ...string) *Guard {
	g := &Guard{allowed: map[string]bool{"localhost": true, "127.0.0.1": true, "::1": true}}
	for _, h := range extra {
		if h = normalize(h); h != "" {
			g.allowed[h] = true
		}
	}
	for _, a := range listenAddrs {
		host, _, err := net.SplitHostPort(a)
		if err != nil {
			continue
		}
		if ip := net.ParseIP(host); ip != nil && !ip.IsUnspecified() {
			g.allowed[ip.String()] = true
		}
	}
	return g
}

// Wrap answers 421 for a missing or unknown Host; otherwise it calls h.
func (g *Guard) Wrap(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !g.allowed[hostName(r.Host)] {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusMisdirectedRequest)
			_, _ = w.Write([]byte(refusal))
			return
		}
		h.ServeHTTP(w, r)
	})
}

// hostName returns the lower-case host of a Host header value without port and brackets ("" when missing).
func hostName(hostport string) string {
	h := hostport
	if strings.HasPrefix(h, "[") {
		if i := strings.Index(h, "]"); i > 0 {
			h = h[1:i]
		}
	} else if strings.Count(h, ":") == 1 {
		h, _, _ = strings.Cut(h, ":")
	}
	return normalize(h)
}

func normalize(h string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(h)), ".")
}
