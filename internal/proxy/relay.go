package proxy

import (
	"bytes"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"time"

	"hyshys/internal/rules"
	"hyshys/internal/ruleset"
	"hyshys/internal/session"
	"hyshys/internal/store"
)

const (
	relayMode      = "relay"
	relayKeyHeader = "X-HysHys-Key"
)

// RelayOptions configures the relay handler (NewRelay).
type RelayOptions struct {
	// Route returns the enabled route with this id. *ruleset.Set satisfies it.
	Route func(id string) (store.RelayRoute, bool)
	// RulesForRoute returns the rules of the route's rule set. *ruleset.Set satisfies it.
	RulesForRoute func(store.RelayRoute) []rules.Rule
	// RuleSetNameForRoute returns the name of that rule set, logged in the event. nil -> `default`.
	RuleSetNameForRoute func(store.RelayRoute) string
	// RulesForRouteClient (rl05) returns the rules and the rule set name for a route with use_client_set and a
	// keyed client: the client's set when it has one that exists, else the route's own. nil -> the route's set.
	RulesForRouteClient func(rt store.RelayRoute, client string) ([]rules.Rule, string)
	// ShadowAll forces shadow mode for every relay request (HYSHYS_SHADOW_ALL).
	ShadowAll bool
	// ShadowForRoute reports whether the route's rule set is in shadow mode. nil -> false.
	ShadowForRoute func(store.RelayRoute) bool
	// ShadowForRouteClient reports whether the rule set picked for a keyed client on a use_client_set route is in shadow mode.
	ShadowForRouteClient func(rt store.RelayRoute, client string) bool
	// KeyFor looks up a database proxy key by the lowercase hex SHA-256 of its token. nil -> no key is valid.
	KeyFor func(tokenHash string) (ruleset.KeyRef, bool)
	// TouchKey sets last_used_at of a database key (see Options.TouchKey).
	TouchKey func(id int64) error
	// Sessions gives the placeholder format; its sessions are not used (each request is detached). nil -> default.
	Sessions *session.Store
	Log      EventLogger      // nil -> nothing is logged; dry runs answer 500
	Client   *http.Client     // its Transport is used; the timeout is the route's. nil -> a new transport
	Now      func() time.Time // nil -> time.Now
	// MaxBodyCap is the most bytes of body any route may allow, whatever its max_body_kb. 0 -> 10 MiB.
	MaxBodyCap int64
	// RulesBroken refuses requests with a body while the rule snapshot has build errors (see Options.RulesBroken).
	RulesBroken func() bool
}

type relayHandler struct {
	o RelayOptions
	h *handler // key lookup, key touch and event logging are shared with the chat handlers
}

// hopHeaders are never copied between the client, HysHys and the target.
var hopHeaders = []string{"Connection", "Keep-Alive", "Proxy-Authenticate", "Proxy-Authorization", "Te", "Trailer", "Transfer-Encoding", "Upgrade"}

// NewRelay returns the handler of the relay listener: /r/<route-id>/<rest> with any method.
func NewRelay(o RelayOptions) http.Handler {
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.MaxBodyCap <= 0 {
		o.MaxBodyCap = maxRequestBytes
	}
	if o.Client == nil {
		o.Client = &http.Client{}
	}
	if o.Sessions == nil {
		o.Sessions = session.NewStore(30*time.Minute, o.Now)
	}
	rh := &relayHandler{o: o, h: newHandler(Options{
		KeyFor: o.KeyFor, TouchKey: o.TouchKey, Log: o.Log, Now: o.Now, Sessions: o.Sessions, Client: o.Client,
	})}
	mux := http.NewServeMux()
	mux.HandleFunc("/r/{id}/{rest...}", rh.serve)
	mux.HandleFunc("/r/{id}", rh.serve)
	return mux
}

// relayReject is a refusal: nothing was forwarded.
type relayReject struct {
	status  int
	typ     string
	message string
	detail  string
}

var (
	relayNotFound    = relayReject{http.StatusNotFound, "not_found", "route not found", "unknown or disabled route"}
	relayNeedKey     = relayReject{http.StatusUnauthorized, "authentication_error", "HysHys key required", "key required"}
	relayNotJSON     = relayReject{http.StatusUnsupportedMediaType, "unsupported_media_type", "body must be application/json", "content type is not JSON"}
	relayTooLarge    = relayReject{http.StatusRequestEntityTooLarge, "payload_too_large", "request body too large", "body too large"}
	relayUnreadable  = relayReject{http.StatusBadRequest, "invalid_request_error", "request body could not be read", "body could not be read"}
	relayInvalidJSON = relayReject{http.StatusUnprocessableEntity, "invalid_json", "body is not valid JSON", "body is not valid JSON"}
	relayRulesBroken = relayReject{http.StatusServiceUnavailable, "rules_error", "redaction rules are broken; request blocked", "rule build error"}
)

// pickRules gives the rules for a request and the name of their rule set. A route with use_client_set and a
// valid key follows the client's set (RulesForRouteClient); everything else uses the route's own set.
func (rh *relayHandler) pickRules(rt store.RelayRoute, client string, keyed bool) ([]rules.Rule, string) {
	if rt.UseClientSet && keyed && rh.o.RulesForRouteClient != nil {
		return rh.o.RulesForRouteClient(rt, client)
	}
	name := store.DefaultRuleSet
	if rh.o.RuleSetNameForRoute != nil {
		name = rh.o.RuleSetNameForRoute(rt)
	}
	return rh.o.RulesForRoute(rt), name
}

func (rh *relayHandler) pickShadow(rt store.RelayRoute, client string, keyed bool) bool {
	if rh.o.ShadowAll {
		return true
	}
	if rt.UseClientSet && keyed && rh.o.ShadowForRouteClient != nil {
		return rh.o.ShadowForRouteClient(rt, client)
	}
	return rh.o.ShadowForRoute != nil && rh.o.ShadowForRoute(rt)
}

func (rh *relayHandler) refuse(w http.ResponseWriter, start time.Time, rt store.RelayRoute, client string, rej relayReject) {
	writeError(w, rej.status, rej.message, rej.typ)
	rh.h.logEvent(store.Event{
		Mode: relayMode, RouteID: rt.ID, Client: client, Model: rt.ID, Status: rej.status,
		DurationMS: rh.o.Now().Sub(start).Milliseconds(), Error: "rejected", ErrorDetail: rej.detail,
	})
}

func (rh *relayHandler) serve(w http.ResponseWriter, r *http.Request) {
	start := rh.o.Now()
	id := r.PathValue("id")
	rt, ok := rh.o.Route(id)
	if !ok {
		rh.refuse(w, start, store.RelayRoute{}, "", relayNotFound)
		return
	}
	if !methodAllowed(rt, r.Method) {
		w.Header().Set("Allow", strings.Join(rt.Methods, ", "))
		rh.refuse(w, start, rt, "", relayReject{http.StatusMethodNotAllowed, "method_not_allowed", "method not allowed on this route", "method not allowed"})
		return
	}

	// The HysHys key has its own header: Authorization belongs to the target.
	client, keyed := "", false
	if key := strings.TrimSpace(r.Header.Get(relayKeyHeader)); key != "" {
		if who, ok := rh.h.databaseKey(key); ok {
			client, keyed = who.Client, true
		}
	}
	if rt.RequireKey && !keyed {
		rh.refuse(w, start, rt, "", relayNeedKey)
		return
	}

	var body []byte
	hasBody := carriesBody(r.Method) && r.ContentLength != 0
	if hasBody {
		if !isJSONType(r.Header.Get("Content-Type")) {
			rh.refuse(w, start, rt, client, relayNotJSON)
			return
		}
		limit := int64(rt.MaxBodyKB) << 10
		if limit <= 0 || limit > rh.o.MaxBodyCap {
			limit = rh.o.MaxBodyCap
		}
		if r.ContentLength > limit {
			rh.refuse(w, start, rt, client, relayTooLarge)
			return
		}
		var err error
		body, err = io.ReadAll(io.LimitReader(r.Body, limit+1))
		if err != nil {
			rh.refuse(w, start, rt, client, relayUnreadable)
			return
		}
		if int64(len(body)) > limit {
			rh.refuse(w, start, rt, client, relayTooLarge)
			return
		}
	}

	var sc *scrubber
	var setName string
	shadow := !rt.DryRun && rh.pickShadow(rt, client, keyed)
	if hasBody {
		if rh.o.RulesBroken != nil && rh.o.RulesBroken() {
			rh.refuse(w, start, rt, client, relayRulesBroken)
			return
		}
		var picked []rules.Rule
		picked, setName = rh.pickRules(rt, client, keyed)
		if shadow {
			sc = newShadowScrubber(picked)
		} else {
			sc = newScrubber(picked, rh.o.Sessions.Detached())
		}
		cleaned, err := cleanJSONBody(body, sc)
		if err != nil {
			rh.refuse(w, start, rt, client, relayInvalidJSON)
			return
		}
		if rt.DryRun {
			rh.dryRun(w, start, rt, client, body, cleaned, sc, setName)
			return
		}
		if !shadow {
			body = cleaned
		}
	} else if rt.DryRun {
		_, setName = rh.pickRules(rt, client, keyed)
		rh.dryRun(w, start, rt, client, nil, nil, newScrubber(nil, rh.o.Sessions.Detached()), setName)
		return
	} else {
		_, setName = rh.pickRules(rt, client, keyed)
		sc = newScrubber(nil, nil)
	}

	target, err := targetURL(rt.TargetURL, r)
	if err != nil {
		rh.refuse(w, start, rt, client, relayNotFound)
		return
	}
	if shadow {
		w.Header().Set(modeHeader, "shadow")
	}
	status, class, detail := rh.forward(w, r, rt, target, body, hasBody)
	rh.h.logEvent(store.Event{
		Mode: relayMode, RouteID: rt.ID, Client: client, Model: rt.ID, Hits: sc.hits, Status: status,
		DurationMS: rh.o.Now().Sub(start).Milliseconds(), Upstream: target.Host, Error: class, ErrorDetail: detail,
		RuleHits: sc.ruleHits(), RuleSet: setName, Shadow: shadow, ContextRejected: sc.rejected,
	})
}

// dryRun stores the original and the cleaned body in debug_events and forwards nothing.
func (rh *relayHandler) dryRun(w http.ResponseWriter, start time.Time, rt store.RelayRoute, client string, original, cleaned []byte, sc *scrubber, setName string) {
	matches, err := encodeJSON(sc.records)
	if err != nil || rh.o.Log == nil || rh.o.Log.LogDebug(store.DebugEvent{
		Client: client, Model: rt.ID, Original: string(original), Cleaned: string(cleaned), Matches: string(matches),
	}) != nil {
		writeError(w, http.StatusInternalServerError, "could not store debug event", "internal_error")
		rh.h.logEvent(store.Event{
			Mode: relayMode, RouteID: rt.ID, Client: client, Model: rt.ID, Status: http.StatusInternalServerError,
			DurationMS: rh.o.Now().Sub(start).Milliseconds(), Error: "rejected", ErrorDetail: "could not store debug event",
			RuleSet: setName,
		})
		return
	}
	writeBody(w, http.StatusOK, "application/json", []byte(fmt.Sprintf(`{"status":"dry_run","hits":%d}`, sc.hits)))
	rh.h.logEvent(store.Event{
		Mode: relayMode, RouteID: rt.ID, Client: client, Model: rt.ID, Hits: sc.hits, Status: http.StatusOK,
		DurationMS: rh.o.Now().Sub(start).Milliseconds(), RuleHits: sc.ruleHits(), RuleSet: setName,
	})
}

// forward sends the request to the target and streams the answer back unchanged. It returns the status sent,
// the event error class and the event detail.
func (rh *relayHandler) forward(w http.ResponseWriter, r *http.Request, rt store.RelayRoute, target *url.URL, body []byte, hasBody bool) (int, string, string) {
	var rd io.Reader
	if hasBody {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, target.String(), rd)
	if err != nil {
		writeError(w, http.StatusBadGateway, "upstream unreachable", "upstream_unreachable")
		return http.StatusBadGateway, "upstream_unreachable", "connection to upstream failed"
	}
	copyRequestHeaders(req.Header, r.Header)
	if _, ok := req.Header["User-Agent"]; !ok {
		req.Header["User-Agent"] = []string{""} // do not invent one
	}
	timeout := time.Duration(rt.TimeoutS) * time.Second
	client := &http.Client{
		Transport:     rh.o.Client.Transport,
		Timeout:       timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Do(req)
	if err != nil {
		class, detail := transportFailure(err)
		if class == "upstream_timeout" {
			writeError(w, http.StatusGatewayTimeout, "upstream timed out", "upstream_timeout")
			return http.StatusGatewayTimeout, class, detail
		}
		writeError(w, http.StatusBadGateway, "upstream unreachable", "upstream_unreachable")
		return http.StatusBadGateway, class, detail
	}
	defer resp.Body.Close()
	copyResponseHeaders(w.Header(), resp.Header)
	w.WriteHeader(resp.StatusCode)
	streamBody(w, resp.Body)
	detail := ""
	if class := statusError(resp.StatusCode); class != "" {
		detail = fmt.Sprintf("target answered %d", resp.StatusCode)
	}
	return resp.StatusCode, statusError(resp.StatusCode), detail
}

// streamBody copies src to w, flushing after every write.
func streamBody(w http.ResponseWriter, src io.Reader) {
	fl, _ := w.(http.Flusher)
	buf := make([]byte, 32<<10)
	for {
		n, err := src.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return
			}
			if fl != nil {
				fl.Flush()
			}
		}
		if err != nil {
			return
		}
	}
}

func methodAllowed(rt store.RelayRoute, method string) bool {
	for _, m := range rt.Methods {
		if m == method {
			return true
		}
	}
	return false
}

func carriesBody(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	}
	return false
}

// isJSONType reports whether a Content-Type value is application/json or a +json type, parameters allowed.
func isJSONType(v string) bool {
	mt, _, err := mime.ParseMediaType(v)
	if err != nil {
		return false
	}
	return mt == "application/json" || strings.HasSuffix(mt, "+json")
}

// targetURL is the route's target base + "/" + rest + "?" + the raw query. An empty rest adds no slash.
func targetURL(base string, r *http.Request) (*url.URL, error) {
	rest := r.URL.EscapedPath()
	rest = strings.TrimPrefix(rest, "/r/")
	if i := strings.IndexByte(rest, '/'); i >= 0 {
		rest = rest[i+1:]
	} else {
		rest = ""
	}
	full := base
	if rest != "" {
		full += "/" + rest
	}
	if r.URL.RawQuery != "" {
		full += "?" + r.URL.RawQuery
	}
	return url.Parse(full)
}

// connectionTokens are the header names a Connection header lists.
func connectionTokens(h http.Header) map[string]bool {
	out := map[string]bool{}
	for _, v := range h.Values("Connection") {
		for _, t := range strings.Split(v, ",") {
			if t = strings.TrimSpace(t); t != "" {
				out[http.CanonicalHeaderKey(t)] = true
			}
		}
	}
	return out
}

func isHop(name string, listed map[string]bool) bool {
	name = http.CanonicalHeaderKey(name)
	if listed[name] {
		return true
	}
	for _, h := range hopHeaders {
		if h == name {
			return true
		}
	}
	return false
}

// copyRequestHeaders copies the client's headers to the target request, except hop-by-hop headers, Host,
// Content-Length, Accept-Encoding and the X-HysHys-* headers, which are for HysHys only.
func copyRequestHeaders(dst, src http.Header) {
	listed := connectionTokens(src)
	for name, vals := range src {
		switch http.CanonicalHeaderKey(name) {
		case "Host", "Content-Length", "Accept-Encoding":
			continue
		}
		if isHop(name, listed) || strings.HasPrefix(strings.ToLower(name), "x-hyshys-") {
			continue
		}
		dst[name] = append([]string(nil), vals...)
	}
}

func copyResponseHeaders(dst, src http.Header) {
	listed := connectionTokens(src)
	for name, vals := range src {
		if isHop(name, listed) {
			continue
		}
		dst[name] = append([]string(nil), vals...)
	}
}
