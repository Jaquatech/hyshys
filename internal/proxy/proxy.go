// Package proxy serves the OpenAI-style HTTP endpoints of HysHys. The live
// handler anonymizes a chat request, forwards it upstream and restores the
// original values in the reply. The debug handler anonymizes the same request
// but never contacts the upstream; it stores the payload for inspection.
package proxy

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"hyshys/internal/rules"
	"hyshys/internal/ruleset"
	"hyshys/internal/session"
	"hyshys/internal/store"
)

const (
	maxRequestBytes  = 10 << 20
	maxResponseBytes = 32 << 20
	maxSessionID     = 128
	chatPath         = "/v1/chat/completions"
	messagesPath     = "/v1/messages"
	modelsPath       = "/v1/models"
	ollamaChatPath   = "/api/chat"
	ollamaTagsPath   = "/api/tags"
	rulesStatusPath  = "/rules/status"
	rulesBuiltinPath = "/rules/builtin"
	rulesTestPath    = "/rules/test"
	hintHeader       = "X-HysHys-Hint"
	modeHeader       = "X-HysHys-Mode"
	// keyTouchInterval is the least time between two last_used_at writes for the same database key.
	keyTouchInterval = time.Minute
)

// PlaceholderHint is the system message the live path adds when it replaced at least one value
// in a request and the hint is on. The wording is fixed; models keep placeholders intact with it.
const PlaceholderHint = "Placeholders such as <EMAIL_1> stand for redacted values. Reuse them exactly as written, including the angle brackets."

// forwardedHeaders are the only client headers copied to the upstream.
var forwardedHeaders = []string{"Authorization", "Content-Type", "Accept", "OpenAI-Organization", "OpenAI-Project"}

// anthropicHeaders are copied in addition on /v1/messages. A proxy key sent as X-Api-Key is never copied.
var anthropicHeaders = []string{"X-Api-Key", "Anthropic-Version", "Anthropic-Beta"}

var (
	errTooLarge  = errors.New("upstream response too large")
	errNotObject = errors.New("reply is not a JSON object")
)

// wire is what differs between the request formats of the live and debug handlers: the path, the extractor, the
// top-level fields that are cleaned, the reply restore, the error shape and the stored debug payload.
type wire struct {
	path    string
	events  func(w http.ResponseWriter, sess *session.Session) streamRelay // the relay of a streamed reply
	open    func(h *handler, req *chatRequest) Extractor
	top     func(sc *scrubber, fields map[string]json.RawMessage) error
	restore func(body []byte, sess *session.Session) (json.RawMessage, error)
	fail    func(w http.ResponseWriter, status int, message, typ string)
	// original and cleaned give the debug payloads. original is called before anything is cleaned.
	original          func(req *chatRequest) string
	cleaned           func(req *chatRequest, messages json.RawMessage) string
	defaultStream     bool
	isStream          func(*http.Response) bool
	streamContentType string
}

var openAIWire = wire{
	path:     chatPath,
	events:   newEventRelay,
	open:     func(h *handler, _ *chatRequest) Extractor { return h.extract },
	top:      func(sc *scrubber, fields map[string]json.RawMessage) error { return sc.scrubUser(fields) },
	restore:  restoreReply,
	fail:     writeError,
	original: func(req *chatRequest) string { return string(req.raw) },
	cleaned:  func(_ *chatRequest, messages json.RawMessage) string { return string(messages) },
}

var anthropicWire = wire{
	path:    messagesPath,
	open:    func(_ *handler, req *chatRequest) Extractor { return anthropicMessages{fields: req.fields} },
	top:     func(sc *scrubber, fields map[string]json.RawMessage) error { return sc.scrubMetadata(fields) },
	restore: restoreAnthropicReply,
	events:  newAnthropicRelay,
	fail:    writeAnthropicError,
	original: func(req *chatRequest) string {
		enc, _ := encodeJSON(debugPayload{System: req.fields["system"], Messages: req.raw})
		return string(enc)
	},
	cleaned: func(req *chatRequest, messages json.RawMessage) string {
		enc, _ := encodeJSON(debugPayload{System: req.fields["system"], Messages: messages})
		return string(enc)
	},
}

// rejectNoKey answers a chat or model list request without a valid proxy key while the "Require API key" switch is on.
// The event carries no client name: an unidentified request has none.
var rejectNoKey = rejection{http.StatusUnauthorized, "authentication_error", "a valid API key is required", "rejected", "api key required"}

// rejectRulesError answers a live chat request while rules are broken and the operator chose to block.
var rejectRulesError = rejection{http.StatusServiceUnavailable, "rules_error", "redaction rules are broken; request blocked", "rejected", "rule build error"}

// EventLogger receives one event per live chat request and one payload per debug request.
// *store.Store implements it.
type EventLogger interface {
	LogEvent(store.Event) error
	LogDebug(store.DebugEvent) error
}

// Options configures both handlers.
type Options struct {
	Upstream   string              // base URL without trailing slash, e.g. http://localhost:11434
	Rules      []rules.Rule        // detectors, in priority order
	RuleSource func() []rules.Rule // nil -> Rules; when set, called on every request instead
	// RuleSourceFor returns the rules for a request from the named client (empty when unnamed). Set, it is
	// used by the chat handlers in place of RuleSource. nil -> RuleSource / Rules as before.
	RuleSourceFor func(client string) []rules.Rule
	// RuleSetNameFor returns the name of the rule set RuleSourceFor picks for the client; it is logged in the
	// event. nil -> `default`.
	RuleSetNameFor func(client string) string
	// ShadowAll forces shadow mode for every live request (HYSHYS_SHADOW_ALL).
	ShadowAll bool
	// ShadowFor reports whether the rule set selected for client is in shadow mode. nil -> false.
	ShadowFor func(client string) bool
	// RuleSourceForSet returns the rules of one rule set by id (false when unknown). Used by POST /rules/test
	// with rule_set_id; nil -> a rule_set_id is answered with 400.
	RuleSourceForSet func(id int64) ([]rules.Rule, bool)
	// SpecRule returns the compiled rule of a pack spec id. Used by POST /rules/test for a draft rule of kind
	// builtin whose pattern is not a built-in name; nil or false -> unknown built-in, as before.
	SpecRule func(id string) (rules.Rule, bool)
	// SpecRuleAt returns the compiled rule of a pack spec id at the requested sensitivity and label mode.
	// Used by POST /rules/test when sensitivity or label_mode is provided; nil -> falls back to SpecRule.
	SpecRuleAt func(id, sensitivity, labelMode string) (rules.Rule, bool)
	RuleStatus func() RuleStatus // debug only; nil -> computed from the current rules
	Sessions   *session.Store    // live only; nil -> a store with a 30 minute TTL
	Hint       bool              // live only: add PlaceholderHint when values were replaced; false when unset
	Log        EventLogger       // nil -> nothing is logged; debug answers 500
	Client     *http.Client      // nil -> 5 minute timeout
	Now        func() time.Time  // nil -> time.Now
	// ClientKeys maps proxy keys to client names. A request whose Bearer token matches one is
	// identified by that name; its own Authorization is never sent upstream.
	ClientKeys map[string]string
	// KeyFor looks up a proxy key issued in the database, by the lowercase hex SHA-256 of its token.
	// *ruleset.Set satisfies it. Database keys are checked before ClientKeys; nil -> none.
	KeyFor func(tokenHash string) (ruleset.KeyRef, bool)
	// HasKeys reports whether a client has proxy keys. A request that names such a client in
	// X-HysHys-Client without a matching key is treated as unnamed. nil -> always false.
	HasKeys func(client string) bool
	// TouchKey sets last_used_at of a database key. nil -> nothing is recorded. It runs in its own goroutine,
	// at most once a minute per key, and its error is ignored.
	TouchKey func(id int64) error
	// UpstreamKey is sent upstream as Bearer for requests identified by a mapped key. Empty -> no Authorization.
	UpstreamKey string
	// RequireKey reports whether requests without a valid proxy key are refused (the "Require API key" switch),
	// checked on every request. *ruleset.Set satisfies it through RequireKey. nil -> off.
	RequireKey func() bool
	// RulesBroken reports whether live chat requests are refused because the rule snapshot has build errors
	// (HYSHYS_ON_RULE_ERROR=block and at least one error), checked on every request. nil -> never.
	RulesBroken func() bool
	// ResolveModel matches a model name and client against DB-backed model routes. nil -> use Upstream / UpstreamKey.
	ResolveModel func(model, client string) ruleset.ResolvedUpstream
}

type forwardTarget struct {
	routed      bool
	upstreamID  string
	baseURL     string
	host        string
	apiKey      string
	disabled    bool
	keyErr      bool
	maxConc     int
	maxQueue    int
	queueWait   time.Duration
	rules       []rules.Rule
	ruleSetName string
	shadow      bool
}

func (h *handler) targetFor(model, client string) forwardTarget {
	if h.o.ResolveModel != nil {
		res := h.o.ResolveModel(model, client)
		if res.Routed {
			rs := res.Rules
			rsName := res.RuleSetName
			shadow := res.Shadow
			if rs == nil {
				rs = h.rulesFor(client)
				rsName = h.ruleSetNameFor(client)
				shadow = h.shadowFor(client)
			}
			return forwardTarget{
				routed:      true,
				upstreamID:  res.UpstreamID,
				baseURL:     res.BaseURL,
				host:        res.Host,
				apiKey:      res.APIKey,
				disabled:    res.Disabled,
				keyErr:      res.KeyErr,
				maxConc:     res.MaxConcurrent,
				maxQueue:    res.MaxQueue,
				queueWait:   res.QueueTimeout,
				rules:       rs,
				ruleSetName: rsName,
				shadow:      shadow,
			}
		}
	}
	return forwardTarget{
		routed:      false,
		baseURL:     h.o.Upstream,
		host:        h.upstream,
		apiKey:      h.o.UpstreamKey,
		rules:       h.rulesFor(client),
		ruleSetName: h.ruleSetNameFor(client),
		shadow:      h.shadowFor(client),
	}
}

// identity is who sent a request. KeyMatched is true when a proxy key (from the database or ClientKeys)
// identified it.
type identity struct {
	Client     string
	KeyMatched bool
}

// rules returns the default detectors. The tester and rule status use them.
func (h *handler) rules() []rules.Rule {
	if h.o.RuleSource != nil {
		return h.o.RuleSource()
	}
	return h.o.Rules
}

// rulesFor returns the detectors for one request from the named client. With RuleSourceFor unset it is rules().
func (h *handler) rulesFor(client string) []rules.Rule {
	if h.o.RuleSourceFor != nil {
		return h.o.RuleSourceFor(client)
	}
	return h.rules()
}

// ruleSetNameFor is the rule set name logged for a request from the named client.
func (h *handler) ruleSetNameFor(client string) string {
	if h.o.RuleSetNameFor != nil {
		return h.o.RuleSetNameFor(client)
	}
	return store.DefaultRuleSet
}

func (h *handler) shadowFor(client string) bool {
	return h.o.ShadowFor != nil && h.o.ShadowFor(client)
}

type handler struct {
	o        Options
	upstream string    // host of o.Upstream, parsed once; empty when it does not parse
	extract  Extractor // the body format of the chat endpoints
	// streamClient forwards streamed requests. It has no total timeout, since a stream can be long; the idle
	// watch in streamChat cuts a silent one instead. It shares the transport of o.Client.
	streamClient *http.Client
	gates        *gatePool

	touchMu sync.Mutex
	touched map[int64]time.Time // database key id -> when last_used_at was last written
}

func newHandler(o Options) *handler {
	o = withDefaults(o)
	return &handler{
		o:            o,
		upstream:     upstreamHost(o.Upstream),
		extract:      openAIChat{},
		streamClient: &http.Client{Transport: o.Client.Transport},
		gates:        newGatePool(),
		touched:      make(map[int64]time.Time),
	}
}

// placeholderHint is the hint for a placeholder format: PlaceholderHint for the default format, else the same
// text with the format's example in place of <EMAIL_1>.
func placeholderHint(format string) string {
	if format == session.DefaultFormat {
		return PlaceholderHint
	}
	example := session.Render(format, "EMAIL", 1)
	return "Placeholders such as " + example + " stand for redacted values. Reuse them exactly as written, including all of their characters."
}

// upstreamHost returns the host (and port, if any) of an upstream base URL, without scheme, path or user info.
func upstreamHost(base string) string {
	u, err := url.Parse(base)
	if err != nil {
		return ""
	}
	return u.Host
}

// NewLive returns the handler for the live listener.
func NewLive(o Options) http.Handler {
	h := newHandler(o)
	mux := http.NewServeMux()
	mux.HandleFunc("POST "+chatPath, h.liveChat)
	mux.HandleFunc("POST "+messagesPath, h.liveMessages)
	mux.HandleFunc("GET "+modelsPath, h.models)
	mux.HandleFunc("POST "+ollamaChatPath, h.liveOllamaChat)
	mux.HandleFunc("GET "+ollamaTagsPath, h.ollamaTags)
	return mux
}

// NewDebug returns the handler for the debug listener. It never contacts the upstream.
func NewDebug(o Options) http.Handler {
	h := newHandler(o)
	mux := http.NewServeMux()
	mux.HandleFunc("POST "+chatPath, h.debugChat)
	mux.HandleFunc("POST "+messagesPath, h.debugMessages)
	mux.HandleFunc("POST "+ollamaChatPath, h.debugOllamaChat)
	mux.HandleFunc("GET "+rulesStatusPath, h.rulesStatus)
	mux.HandleFunc("GET "+rulesBuiltinPath, h.rulesBuiltin)
	mux.HandleFunc("POST "+rulesTestPath, h.rulesTest)
	return mux
}

func withDefaults(o Options) Options {
	if o.Client == nil {
		o.Client = &http.Client{Timeout: 5 * time.Minute}
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.Sessions == nil {
		o.Sessions = session.NewStore(30*time.Minute, o.Now)
	}
	return o
}

// keyRefused reports whether the switch refuses a request from who: it is on and no proxy key identified who.
func (h *handler) keyRefused(who identity) bool {
	return h.o.RequireKey != nil && h.o.RequireKey() && !who.KeyMatched
}

func (h *handler) liveChat(w http.ResponseWriter, r *http.Request) { h.live(w, r, openAIWire) }

func (h *handler) liveMessages(w http.ResponseWriter, r *http.Request) { h.live(w, r, anthropicWire) }

func (h *handler) liveOllamaChat(w http.ResponseWriter, r *http.Request) { h.live(w, r, ollamaWire) }

func (h *handler) live(w http.ResponseWriter, r *http.Request, wr wire) {
	start := h.o.Now()
	who := h.resolve(r)
	if h.keyRefused(who) {
		h.rejectWith(w, wr, start, identity{}, "", rejectNoKey)
		return
	}
	if h.o.RulesBroken != nil && h.o.RulesBroken() {
		h.rejectWith(w, wr, start, who, "", rejectRulesError)
		return
	}
	req, rej := parseChat(w, r, wr.defaultStream)
	model := ""
	if req != nil {
		model = req.model
	}
	if rej == nil && len(req.messages) == 0 {
		rej = &rejectNoMessages
	}
	if rej != nil {
		h.rejectWith(w, wr, start, who, model, *rej)
		return
	}
	target := h.targetFor(req.model, who.Client)
	if target.routed {
		if target.disabled {
			h.rejectUpstream(w, wr, start, who, req.model, target.host, rejection{
				http.StatusServiceUnavailable, "upstream_error", "target upstream is disabled", "rejected", "target upstream is disabled",
			})
			return
		}
		if target.keyErr {
			h.rejectUpstream(w, wr, start, who, req.model, target.host, rejection{
				http.StatusServiceUnavailable, "upstream_error", "upstream API key is unavailable", "rejected", "upstream api key error",
			})
			return
		}
		release, outcome := h.gates.acquire(r.Context(), target.upstreamID, target.maxConc, target.maxQueue, target.queueWait)
		switch outcome {
		case acquireQueueFull:
			h.rejectUpstream(w, wr, start, who, req.model, target.host, rejection{
				http.StatusServiceUnavailable, "upstream_busy", "upstream queue is full", "rejected", "upstream queue full",
			})
			return
		case acquireQueueTimeout:
			h.rejectUpstream(w, wr, start, who, req.model, target.host, rejection{
				http.StatusServiceUnavailable, "upstream_busy", "timed out waiting for upstream capacity", "rejected", "upstream queue timeout",
			})
			return
		case acquireCanceled:
			h.logEvent(store.Event{
				Client:      who.Client,
				Model:       req.model,
				Status:      clientClosedStatus,
				DurationMS:  h.o.Now().Sub(start).Milliseconds(),
				Upstream:    target.host,
				ErrorDetail: clientGoneDetail,
			})
			return
		}
		defer release()
	}
	id := sessionID(r)
	if h.o.ShadowAll || target.shadow {
		sc := newShadowScrubber(target.rules)
		doc, err := wr.open(h, req).Open(req.messages)
		if err == nil {
			err = sc.scrub(doc)
		}
		if err == nil {
			err = wr.top(sc, req.fields)
		}
		if err != nil {
			h.rejectWith(w, wr, start, who, model, rejectProcessing)
			return
		}
		w.Header().Set(modeHeader, "shadow")
		var status int
		var class, detail string
		if req.stream {
			status, class, detail = h.streamChat(w, r, wr, who, target, nil, req.rawBody)
		} else {
			resp, err := h.forwardTo(h.o.Client, r, who, target, http.MethodPost, wr.path, req.rawBody)
			if err != nil {
				status = writeUnreachable(w, wr)
				class, detail = transportFailure(err)
			} else {
				status, class, detail = relay(w, resp, nil, wr)
			}
		}
		h.logEvent(store.Event{
			SessionID:       id,
			Client:          who.Client,
			Model:           req.model,
			Hits:            sc.hits,
			Status:          status,
			DurationMS:      h.o.Now().Sub(start).Milliseconds(),
			Upstream:        target.host,
			Error:           class,
			ErrorDetail:     detail,
			RuleHits:        sc.ruleHits(),
			RuleSet:         target.ruleSetName,
			Shadow:          true,
			ContextRejected: sc.rejected,
		})
		return
	}

	// Without a usable session header the request gets a throw-away map: a chat request carries its whole
	// history, and a shared per-address map would mix conversations.
	var sess *session.Session
	if hasSessionHeader(r) {
		sess = h.o.Sessions.Get(sessionKey(who, r))
	} else {
		sess = h.o.Sessions.Detached()
	}
	sc := newScrubber(target.rules, sess)
	doc, err := wr.open(h, req).Open(req.messages)
	if err == nil {
		err = sc.scrub(doc)
	}
	if err == nil {
		err = wr.top(sc, req.fields)
	}
	if err != nil {
		h.rejectWith(w, wr, start, who, model, rejectProcessing)
		return
	}
	if hintEnabled(r, h.o.Hint) && sc.hits > 0 {
		doc.Hint(placeholderHint(h.o.Sessions.Format()))
	}
	messages, err := doc.Encode()
	if err != nil {
		h.rejectWith(w, wr, start, who, model, rejectProcessing)
		return
	}
	req.fields["messages"] = messages
	body, err := encodeJSON(req.fields)
	if err != nil {
		h.rejectWith(w, wr, start, who, model, rejectProcessing)
		return
	}

	var status int
	var class, detail string
	if req.stream {
		status, class, detail = h.streamChat(w, r, wr, who, target, sess, body)
	} else {
		resp, err := h.forwardTo(h.o.Client, r, who, target, http.MethodPost, wr.path, body)
		if err != nil {
			status = writeUnreachable(w, wr)
			class, detail = transportFailure(err)
		} else {
			status, class, detail = relay(w, resp, sess, wr)
		}
	}
	h.logEvent(store.Event{
		SessionID:   id,
		Client:      who.Client,
		Model:       req.model,
		Hits:        sc.hits,
		Status:      status,
		DurationMS:  h.o.Now().Sub(start).Milliseconds(),
		Upstream:    target.host,
		Error:       class,
		ErrorDetail: detail,
		RuleHits:    sc.ruleHits(),
		RuleSet:     target.ruleSetName,
	})
}

// reject answers a refused live request and logs it as an event. Nothing was forwarded, so there is
// no upstream, no session and no hits.
func (h *handler) reject(w http.ResponseWriter, start time.Time, who identity, model string, rej rejection) {
	h.rejectWith(w, openAIWire, start, who, model, rej)
}

// rejectWith is reject with the error shape of the request format wr.
func (h *handler) rejectWith(w http.ResponseWriter, wr wire, start time.Time, who identity, model string, rej rejection) {
	h.rejectUpstream(w, wr, start, who, model, "", rej)
}

func (h *handler) rejectUpstream(w http.ResponseWriter, wr wire, start time.Time, who identity, model, upstream string, rej rejection) {
	if rej.status == http.StatusUnauthorized {
		w.Header().Set("WWW-Authenticate", "Bearer")
	}
	wr.fail(w, rej.status, rej.message, rej.typ)
	h.logEvent(store.Event{
		Client:      who.Client,
		Model:       model,
		Status:      rej.status,
		DurationMS:  h.o.Now().Sub(start).Milliseconds(),
		Upstream:    upstream,
		Error:       rej.class,
		ErrorDetail: rej.detail,
	})
}

func (h *handler) models(w http.ResponseWriter, r *http.Request) {
	start := h.o.Now()
	who := h.resolve(r)
	if h.keyRefused(who) {
		h.reject(w, start, identity{}, "", rejectNoKey)
		return
	}
	target := h.targetFor("", who.Client)
	if target.routed && target.disabled {
		h.rejectUpstream(w, openAIWire, start, who, "", target.host, rejection{
			http.StatusServiceUnavailable, "upstream_error", "target upstream is disabled", "rejected", "target upstream is disabled",
		})
		return
	}
	if target.routed && target.keyErr {
		h.rejectUpstream(w, openAIWire, start, who, "", target.host, rejection{
			http.StatusServiceUnavailable, "upstream_error", "upstream API key is unavailable", "rejected", "upstream api key error",
		})
		return
	}
	resp, err := h.forwardTo(h.o.Client, r, who, target, http.MethodGet, modelsPath, nil)
	if err != nil {
		writeUnreachable(w, openAIWire)
		return
	}
	relay(w, resp, nil, openAIWire)
}

func (h *handler) ollamaTags(w http.ResponseWriter, r *http.Request) {
	start := h.o.Now()
	who := h.resolve(r)
	if h.keyRefused(who) {
		h.rejectWith(w, ollamaWire, start, identity{}, "", rejectNoKey)
		return
	}
	target := h.targetFor("", who.Client)
	if target.routed && target.disabled {
		h.rejectUpstream(w, ollamaWire, start, who, "", target.host, rejection{
			http.StatusServiceUnavailable, "upstream_error", "target upstream is disabled", "rejected", "target upstream is disabled",
		})
		return
	}
	if target.routed && target.keyErr {
		h.rejectUpstream(w, ollamaWire, start, who, "", target.host, rejection{
			http.StatusServiceUnavailable, "upstream_error", "upstream API key is unavailable", "rejected", "upstream api key error",
		})
		return
	}
	resp, err := h.forwardTo(h.o.Client, r, who, target, http.MethodGet, ollamaTagsPath, nil)
	if err != nil {
		writeUnreachable(w, ollamaWire)
		return
	}
	relay(w, resp, nil, ollamaWire)
}

// transportFailure classifies a failed forward: upstream_timeout for a timeout, else upstream_unreachable.
// Each has a fixed detail. The error text is never used, since it may contain the address.
func transportFailure(err error) (class, detail string) {
	var ne net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &ne) && ne.Timeout()) {
		return "upstream_timeout", "timeout waiting for upstream"
	}
	return "upstream_unreachable", "connection to upstream failed"
}

// upstreamDetail is the event detail for an upstream answer: empty for 2xx and 3xx, else the upstream's own
// message (see upstreamMessage), stored as a short single line.
func upstreamDetail(status int, body []byte) string {
	if statusError(status) == "" {
		return ""
	}
	if msg := jsonErrorMessage(body); msg != "" {
		return store.TruncateDetail(msg)
	}
	// Only the first characters are needed: four bytes per character is the most UTF-8 can take.
	if limit := 4 * store.MaxDetailRunes; len(body) > limit {
		body = body[:limit]
	}
	return store.TruncateDetail(string(body))
}

// jsonErrorMessage returns a string at error.message or at error (OpenAI and Ollama shapes), or "" for any other body.
func jsonErrorMessage(body []byte) string {
	var shape struct {
		Error json.RawMessage `json:"error"`
	}
	if json.Unmarshal(body, &shape) != nil || len(shape.Error) == 0 {
		return ""
	}
	var text string
	if json.Unmarshal(shape.Error, &text) == nil {
		return text
	}
	var obj struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(shape.Error, &obj) == nil {
		return obj.Message
	}
	return ""
}

// statusError classifies an upstream answer: upstream_4xx or upstream_5xx, else empty (ok).
func statusError(status int) string {
	switch {
	case status >= 500 && status <= 599:
		return "upstream_5xx"
	case status >= 400 && status <= 499:
		return "upstream_4xx"
	}
	return ""
}

func (h *handler) debugChat(w http.ResponseWriter, r *http.Request) { h.debug(w, r, openAIWire) }

func (h *handler) debugMessages(w http.ResponseWriter, r *http.Request) { h.debug(w, r, anthropicWire) }

func (h *handler) debugOllamaChat(w http.ResponseWriter, r *http.Request) { h.debug(w, r, ollamaWire) }

func (h *handler) debug(w http.ResponseWriter, r *http.Request, wr wire) {
	start := h.o.Now()
	who := h.resolve(r)
	if h.keyRefused(who) {
		h.rejectWith(w, wr, start, identity{}, "", rejectNoKey)
		return
	}
	req, rej := parseChat(w, r, wr.defaultStream)
	if rej != nil {
		wr.fail(w, rej.status, rej.message, rej.typ)
		return
	}
	original := wr.original(req)
	target := h.targetFor(req.model, who.Client)
	// A throw-away session: placeholders always start at 1 and live sessions are untouched.
	sc := newScrubber(target.rules, h.o.Sessions.Detached())
	doc, err := wr.open(h, req).Open(req.messages)
	if err == nil {
		err = sc.scrub(doc)
	}
	if err == nil {
		err = wr.top(sc, req.fields)
	}
	if err != nil {
		wr.fail(w, http.StatusBadRequest, "invalid request", "invalid_request_error")
		return
	}
	cleaned, err := doc.Encode()
	if err != nil {
		wr.fail(w, http.StatusBadRequest, "invalid request", "invalid_request_error")
		return
	}
	matches, err := encodeJSON(sc.records)
	if err != nil {
		wr.fail(w, http.StatusBadRequest, "invalid request", "invalid_request_error")
		return
	}
	if h.o.Log == nil || h.o.Log.LogDebug(store.DebugEvent{
		Client:   who.Client,
		Model:    req.model,
		Original: original,
		Cleaned:  wr.cleaned(req, cleaned),
		Matches:  string(matches),
	}) != nil {
		wr.fail(w, http.StatusInternalServerError, "could not store debug event", "internal_error")
		return
	}
	writeBody(w, http.StatusOK, "application/json", []byte(`{"status":"ok"}`))
}

// forwardTo sends one request to target with client, copying only the allowed client headers.
// A routed upstream with its own API key always replaces caller Authorization / X-Api-Key.
// A request identified by a mapped proxy key never sends that key upstream.
func (h *handler) forwardTo(client *http.Client, r *http.Request, who identity, target forwardTarget, method, path string, body []byte) (*http.Response, error) {
	var rd io.Reader
	if body != nil {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(r.Context(), method, target.baseURL+path, rd)
	if err != nil {
		return nil, err
	}
	names := forwardedHeaders
	if path == messagesPath {
		names = append(append([]string{}, forwardedHeaders...), anthropicHeaders...)
	}
	useRoutedKey := target.routed && target.apiKey != ""
	for _, name := range names {
		if (name == "Authorization" || name == "X-Api-Key") && (who.KeyMatched || useRoutedKey) {
			continue
		}
		for _, v := range r.Header.Values(name) {
			req.Header.Add(name, v)
		}
	}
	if target.apiKey != "" && (useRoutedKey || who.KeyMatched) {
		if path == messagesPath {
			req.Header.Set("X-Api-Key", target.apiKey)
		} else {
			req.Header.Set("Authorization", "Bearer "+target.apiKey)
		}
	}
	if method == http.MethodPost && req.Header.Get("Content-Type") == "" {
		req.Header.Set("Content-Type", "application/json")
	}
	return client.Do(req)
}

func (h *handler) logEvent(e store.Event) {
	if h.o.Log != nil {
		_ = h.o.Log.LogEvent(e) // logging never fails the request
	}
}

// relay answers with the upstream response. With a session, the message contents of a
// successful chat reply are restored; otherwise, and for anything else, the body is unchanged.
// It returns the status sent to the client, the event error class (see statusError and transportFailure)
// and the event error detail (see upstreamDetail). An oversized upstream reply is answered with 502, so it
// is classed as upstream_5xx.
func relay(w http.ResponseWriter, resp *http.Response, sess *session.Session, wr wire) (int, string, string) {
	defer resp.Body.Close()
	data, err := readUpstream(resp.Body)
	if errors.Is(err, errTooLarge) {
		wr.fail(w, http.StatusBadGateway, "upstream response too large", "upstream_error")
		return http.StatusBadGateway, statusError(http.StatusBadGateway), "upstream response too large"
	}
	if err != nil {
		class, detail := transportFailure(err)
		return writeUnreachable(w, wr), class, detail
	}
	if sess != nil && resp.StatusCode/100 == 2 {
		if out, err := wr.restore(data, sess); err == nil {
			writeBody(w, resp.StatusCode, "application/json", out)
			return resp.StatusCode, statusError(resp.StatusCode), ""
		}
	}
	writeBody(w, resp.StatusCode, resp.Header.Get("Content-Type"), data)
	return resp.StatusCode, statusError(resp.StatusCode), upstreamDetail(resp.StatusCode, data)
}

func readUpstream(body io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(body, maxResponseBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxResponseBytes {
		return nil, errTooLarge
	}
	return data, nil
}

// headerSessionID returns the X-HysHys-Session value when it is usable (not blank, not too long).
func headerSessionID(r *http.Request) (string, bool) {
	id := strings.TrimSpace(r.Header.Get("X-HysHys-Session"))
	if id != "" && utf8.RuneCountInString(id) <= maxSessionID {
		return id, true
	}
	return "", false
}

func hasSessionHeader(r *http.Request) bool {
	_, ok := headerSessionID(r)
	return ok
}

// sessionID is the X-HysHys-Session header when it is usable, else one derived from the client address.
func sessionID(r *http.Request) string {
	if id, ok := headerSessionID(r); ok {
		return id
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	return "anon-" + host
}

// sessionKey is the key of the session store entry: the visible session id scoped by who sent the request, so
// one client never sees another client's placeholder map. The NUL separator cannot appear in a configured
// client name (restricted charset) or in an HTTP header value, so two identities never build the same key.
func sessionKey(who identity, r *http.Request) string {
	id := sessionID(r)
	switch {
	case who.KeyMatched:
		return "k\x00" + who.Client + "\x00" + id
	case who.Client != "":
		return "h\x00" + who.Client + "\x00" + id
	default:
		return "a\x00" + id
	}
}

// resolve identifies the client. A Bearer token that matches a database proxy key wins, then one that matches
// a configured proxy key (compared in constant time); otherwise the X-HysHys-Client header, otherwise the
// client is unnamed. A revoked database key is not in the lookup, so it falls through like an unknown key.
func (h *handler) resolve(r *http.Request) identity {
	token, ok := bearerToken(r.Header.Get("Authorization"))
	if !ok && r.URL.Path == messagesPath {
		// The Anthropic SDKs send the key as X-Api-Key.
		token = strings.TrimSpace(r.Header.Get("X-Api-Key"))
		ok = token != ""
	}
	if ok {
		if id, ok := h.databaseKey(token); ok {
			return id
		}
		matched := false
		name := ""
		for key, client := range h.o.ClientKeys {
			// No early exit: every configured key is compared, so timing does not show which one matched.
			if subtle.ConstantTimeCompare([]byte(key), []byte(token)) == 1 {
				matched = true
				name = client
			}
		}
		if matched {
			return identity{Client: name, KeyMatched: true}
		}
	}
	name := r.Header.Get("X-HysHys-Client")
	if name != "" && h.o.HasKeys != nil && h.o.HasKeys(name) {
		// The name belongs to a client that has proxy keys: without its key the header is not trusted.
		return identity{}
	}
	return identity{Client: name}
}

// databaseKey identifies a request by a key issued in the database and records its use. The token is hashed
// before the lookup and is never stored or logged.
func (h *handler) databaseKey(token string) (identity, bool) {
	if h.o.KeyFor == nil {
		return identity{}, false
	}
	sum := sha256.Sum256([]byte(token))
	ref, ok := h.o.KeyFor(hex.EncodeToString(sum[:]))
	if !ok {
		return identity{}, false
	}
	h.touchKey(ref.ID)
	return identity{Client: ref.Client, KeyMatched: true}, true
}

// touchKey writes last_used_at for a database key in a goroutine, at most once per keyTouchInterval per key.
// The request never waits for the write, and a failed write changes nothing for the request.
func (h *handler) touchKey(id int64) {
	if h.o.TouchKey == nil {
		return
	}
	now := h.o.Now()
	h.touchMu.Lock()
	last, seen := h.touched[id]
	if seen && now.Sub(last) < keyTouchInterval {
		h.touchMu.Unlock()
		return
	}
	h.touched[id] = now
	h.touchMu.Unlock()
	go func() { _ = h.o.TouchKey(id) }()
}

// bearerToken returns the token of a "Bearer <token>" Authorization value (scheme case-insensitive).
func bearerToken(auth string) (string, bool) {
	const scheme = "bearer "
	if len(auth) <= len(scheme) || !strings.EqualFold(auth[:len(scheme)], scheme) {
		return "", false
	}
	token := strings.TrimSpace(auth[len(scheme):])
	return token, token != ""
}

// hintEnabled reports whether the placeholder hint applies to r. The X-HysHys-Hint header
// (on or off, case-insensitive) overrides the setting for this request; any other value is ignored.
func hintEnabled(r *http.Request, setting bool) bool {
	switch strings.ToLower(strings.TrimSpace(r.Header.Get(hintHeader))) {
	case "on":
		return true
	case "off":
		return false
	}
	return setting
}

// encodeJSON encodes v without HTML escaping, so placeholders such as <EMAIL_1> stay readable.
func encodeJSON(v any) (json.RawMessage, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte("\n")), nil
}

// writeError answers with the {"error":{...}} shape. Only fixed messages are passed in, never request content.
func writeError(w http.ResponseWriter, status int, message, typ string) {
	body, _ := json.Marshal(map[string]map[string]string{"error": {"message": message, "type": typ}})
	writeBody(w, status, "application/json", body)
}

func writeInvalid(w http.ResponseWriter) {
	writeError(w, http.StatusBadRequest, "invalid request", "invalid_request_error")
}

func writeUnreachable(w http.ResponseWriter, wr wire) int {
	wr.fail(w, http.StatusBadGateway, "upstream unreachable", "upstream_error")
	return http.StatusBadGateway
}

func writeBody(w http.ResponseWriter, status int, contentType string, body []byte) {
	if contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	w.WriteHeader(status)
	_, _ = w.Write(body)
}
