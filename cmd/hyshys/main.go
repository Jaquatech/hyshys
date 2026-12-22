// Command hyshys runs the HysHys proxy. The live listener anonymizes, forwards
// upstream and restores; the debug listener anonymizes and records, never forwarding.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hyshys/internal/config"
	"hyshys/internal/envfile"
	"hyshys/internal/hostguard"
	"hyshys/internal/proxy"
	"hyshys/internal/rules"
	"hyshys/internal/rules/packs"
	"hyshys/internal/ruleset"
	"hyshys/internal/session"
	"hyshys/internal/store"
	"hyshys/internal/testlab"
	"hyshys/internal/version"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"syscall"
	"time"
)

const (
	sessionTTL      = 30 * time.Minute
	purgeInterval   = time.Minute
	rulesInterval   = time.Second
	readHeaderLimit = 10 * time.Second
	shutdownTimeout = 5 * time.Second
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "hyshys:", err)
		os.Exit(1)
	}
}

func run() error {
	// First log line; also fixes the commit for /version for the life of the process.
	log.Print(version.StartupLine())
	file, err := envfile.Load(".env")
	if err != nil {
		return err
	}
	getenv := envfile.Getenv(file, nil)
	cfg, err := config.Load(getenv)
	if err != nil {
		return err
	}
	format, err := placeholderFormat(getenv)
	if err != nil {
		return err
	}
	st, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer st.Close()

	// Rules come from the database. Without them the proxy would pass prompts through unanonymized,
	// so a failure to load them at startup stops the program.
	set := ruleset.New(st)
	set.SetMasterKey(cfg.MasterKey)
	if err := installPacks(cfg.PackDir, st, set); err != nil {
		return err
	}
	if _, err := set.Refresh(); err != nil {
		return fmt.Errorf("load rules: %w", err)
	}
	logRules(set)
	if _, _, errs := set.Status(); cfg.OnRuleError == "block" && len(errs) > 0 {
		log.Printf("rules: %d errors, live requests blocked until fixed", len(errs))
	}

	sessions, err := session.NewStoreWithFormat(sessionTTL, nil, format)
	if err != nil {
		return err
	}
	events := store.NewEventQueue(st)
	defer events.Close() // runs before st.Close; also covers early returns
	live, debug := buildHandlers(cfg, st, events, sessions, set)
	liveSrv := newServer(cfg.LiveAddr, live)
	debugSrv := newServer(cfg.DebugAddr, debug)

	log.Printf("hyshys live on %s, debug on %s", cfg.LiveAddr, cfg.DebugAddr)
	log.Printf("upstream %s", safeURL(cfg.Upstream))
	log.Printf("database %s, debug retention %s, event retention %s", cfg.DBPath, cfg.DebugRetention, cfg.EventRetention)
	if cfg.ShadowAll {
		log.Printf("shadow mode: HYSHYS_SHADOW_ALL is on; requests are evaluated without modification")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	purgeDone := make(chan struct{})
	go func() {
		defer close(purgeDone)
		purgeLoop(ctx, st, sessions, cfg.DebugRetention, cfg.EventRetention)
	}()

	rulesDone := make(chan struct{})
	go func() {
		defer close(rulesDone)
		set.Run(ctx, rulesInterval)
	}()

	failed := make(chan error, 3)
	go serve(liveSrv, failed)
	go serve(debugSrv, failed)
	servers := []*http.Server{liveSrv, debugSrv}
	if cfg.RelayAddr != "" {
		relaySrv := newServer(cfg.RelayAddr, buildRelay(cfg, st, events, sessions, set))
		log.Printf("relay on %s", cfg.RelayAddr)
		go serve(relaySrv, failed)
		servers = append(servers, relaySrv)
	}

	var serveErr error
	select {
	case serveErr = <-failed:
	case <-ctx.Done():
	}
	stop()
	shutdown(servers...)
	events.Close() // write every queued event before the database closes
	<-purgeDone
	<-rulesDone
	return serveErr
}

// placeholderFormat reads HYSHYS_PLACEHOLDER_FORMAT: unset or empty gives session.DefaultFormat. An invalid
// value is an error that names the setting and the rule, never the value.
func placeholderFormat(getenv func(string) string) (string, error) {
	v := getenv("HYSHYS_PLACEHOLDER_FORMAT")
	if v == "" {
		return session.DefaultFormat, nil
	}
	if err := session.ValidFormat(v); err != nil {
		return "", fmt.Errorf("HYSHYS_PLACEHOLDER_FORMAT: %w", err)
	}
	return v, nil
}

// installPacks loads the embedded packs and the packs in dir, writes them into the database (new pack rules
// start switched off) and gives the rule set its pack registry. A pack that does not load stops the start.
func installPacks(dir string, st *store.Store, set *ruleset.Set) error {
	loaded, err := packs.Load(dir)
	if err != nil {
		return fmt.Errorf("rule packs: %w", err)
	}
	// Preserve custom packs previously imported via POST /api/packs/import (stored in rule_packs.pack_json).
	existing, err := st.InstalledPacks()
	if err != nil {
		return fmt.Errorf("rule packs: read installed: %w", err)
	}
	seenPack := make(map[string]bool, len(loaded))
	seenSpec := make(map[string]bool)
	for _, p := range loaded {
		seenPack[p.Pack] = true
		for _, sp := range p.Specs {
			seenSpec[sp.ID] = true
		}
	}
	for _, p := range existing {
		if seenPack[p.Pack] {
			continue
		}
		collides := false
		for _, sp := range p.Specs {
			if seenSpec[sp.ID] {
				collides = true
				break
			}
		}
		if collides {
			log.Printf("rule packs: skipping stored pack %s because a spec id now belongs to a loaded pack", p.Pack)
			continue
		}
		loaded = append(loaded, p)
		seenPack[p.Pack] = true
		for _, sp := range p.Specs {
			seenSpec[sp.ID] = true
		}
	}
	rep, err := st.InstallPacks(loaded)
	if err != nil {
		return fmt.Errorf("rule packs: %w", err)
	}
	for _, id := range rep.InUse {
		log.Printf("rule packs: spec %s is gone from the packs and was switched on or in a rule set; it is now retired", id)
	}
	if err := set.SetPacks(loaded); err != nil {
		return fmt.Errorf("rule packs: %w", err)
	}
	log.Printf("rule packs: %d packs, %d new rules (off), %d retired", rep.Packs, rep.Added, len(rep.Retired))
	return nil
}

// logRules reports how many rules loaded and each build error. Error texts name the rule, never the pattern.
func logRules(set *ruleset.Set) {
	_, loaded, errs := set.Status()
	log.Printf("rules: %d loaded", loaded)
	for _, e := range errs {
		log.Printf("rules: %s", e)
	}
}

// buildHandlers returns the two top-level handlers, one per listener. Both read rules from set on every request.
// events receives the live events (the queued logger in run; tests may pass st to write synchronously).
func buildHandlers(cfg config.Config, st *store.Store, events proxy.EventLogger, sessions *session.Store, set *ruleset.Set) (live, debug http.Handler) {
	opts := proxy.Options{
		Upstream:         cfg.Upstream,
		Rules:            rules.Builtin(),
		RuleSource:       set.Rules,
		RuleSourceFor:    set.RulesFor,
		RuleSetNameFor:   set.RuleSetNameFor,
		ShadowAll:        cfg.ShadowAll,
		ShadowFor:        set.ShadowFor,
		RuleSourceForSet: set.RulesForSet,
		SpecRule:         set.SpecRule,
		SpecRuleAt:       set.SpecRuleAt,
		RuleStatus:       func() proxy.RuleStatus { return ruleStatus(set, cfg.OnRuleError) },
		RulesBroken: func() bool {
			if cfg.OnRuleError != "block" {
				return false
			}
			_, _, errs := set.Status()
			return len(errs) > 0
		},
		Sessions:   sessions,
		Hint:       cfg.PlaceholderHint,
		Log:        events,
		ClientKeys: cfg.ClientKeys,
		KeyFor:     set.KeyFor,
		HasKeys: func(client string) bool {
			for _, c := range cfg.ClientKeys {
				if c == client {
					return true
				}
			}
			return set.HasKeys(client)
		},
		TouchKey:     st.TouchClientKey,
		UpstreamKey:  cfg.UpstreamKey,
		RequireKey:   set.RequireKey,
		ResolveModel: set.ResolveModel,
	}
	guard := hostguard.New(cfg.AllowedHosts, cfg.LiveAddr, cfg.DebugAddr, cfg.RelayAddr)
	live = guard.Wrap(withRoutes("hyshys-live", proxy.NewLive(opts), false))
	// The test lab (tl01) posts to this process's own relay listener; /testlab/ is on the debug listener only.
	lab := testlab.NewRunner(testlab.RelayBase(cfg.RelayAddr))
	debugMux := http.NewServeMux()
	debugMux.Handle("/testlab/", lab.Handler())
	debugMux.Handle("/packs/", proxy.NewPacksHandler(proxy.PackOptions{Store: st, Set: set}))
	debugMux.Handle("/", withRoutes("hyshys-debug", proxy.NewDebug(opts), true))
	debug = guard.Wrap(debugMux)
	return live, debug
}

// buildRelay returns the handler of the relay listener: /r/<route-id>/..., plus /healthz and /version. Routes and
// their rules come from set on every request.
func buildRelay(cfg config.Config, st *store.Store, events proxy.EventLogger, sessions *session.Store, set *ruleset.Set) http.Handler {
	api := proxy.NewRelay(proxy.RelayOptions{
		Route:                set.Route,
		RulesForRoute:        set.RulesForRoute,
		KeyFor:               set.KeyFor,
		TouchKey:             st.TouchClientKey,
		Sessions:             sessions,
		Log:                  events,
		RuleSetNameForRoute:  set.RuleSetNameForRoute,
		RulesForRouteClient:  set.RulesForRouteClient,
		ShadowAll:            cfg.ShadowAll,
		ShadowForRoute:       set.ShadowForRoute,
		ShadowForRouteClient: set.ShadowForRouteClient,
		RulesBroken: func() bool {
			if cfg.OnRuleError != "block" {
				return false
			}
			_, _, errs := set.Status()
			return len(errs) > 0
		},
	})
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", health("hyshys-relay"))
	mux.HandleFunc("GET /version", version.Handler())
	mux.Handle("/r/", api)
	return hostguard.New(cfg.AllowedHosts, cfg.LiveAddr, cfg.DebugAddr, cfg.RelayAddr).Wrap(mux)
}

// ruleStatus describes the current rule snapshot for GET /rules/status. Errors is never nil.
func ruleStatus(set *ruleset.Set, mode string) proxy.RuleStatus {
	ver, loaded, errs := set.Status()
	if errs == nil {
		errs = []string{}
	}
	if mode == "" {
		mode = "warn"
	}
	return proxy.RuleStatus{Version: ver, Loaded: loaded, Errors: errs, Mode: mode}
}

// withRoutes adds the health and version routes and mounts the API under /v1/. With tester set, the
// rule routes (/rules/status, /rules/test) are mounted too; the live listener never serves them.
func withRoutes(name string, api http.Handler, tester bool) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", health(name))
	mux.HandleFunc("GET /version", version.Handler())
	mux.Handle("/v1/", api)
	mux.Handle("/api/", api)
	if tester {
		mux.Handle("/rules/", api)
	}
	return mux
}

func health(name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "ok", "name": name})
	}
}

// purgeOnce deletes debug rows older than retention and expired sessions.
func purgeOnce(st *store.Store, sessions *session.Store, retention time.Duration, now time.Time) {
	if _, err := st.PurgeDebug(now.Add(-retention)); err != nil {
		log.Printf("purge debug rows: %v", err)
	}
	sessions.Purge()
}

// eventPurgeEvery is the least time between two purges of events, orphan sessions and sign-in sessions.
const eventPurgeEvery = time.Hour

// purgeEvents deletes events older than retention (with their rule hits and orphaned sessions) and expired admin
// sign-in sessions. It logs counts only.
func purgeEvents(st *store.Store, retention time.Duration, now time.Time) {
	n, err := st.PurgeEvents(now.Add(-retention))
	if err != nil {
		log.Printf("purge events: %v", err)
	}
	if n > 0 {
		log.Printf("purged %d old events", n)
	}
	if u, err := st.PurgeUserSessions(now); err != nil {
		log.Printf("purge sign-in sessions: %v", err)
	} else if u > 0 {
		log.Printf("purged %d expired sign-in sessions", u)
	}
}

// purgeLoop purges once at start and then every purgeInterval until ctx ends. Events are purged at most once
// an hour.
func purgeLoop(ctx context.Context, st *store.Store, sessions *session.Store, retention, eventRetention time.Duration) {
	start := time.Now()
	purgeOnce(st, sessions, retention, start)
	purgeEvents(st, eventRetention, start)
	lastEvents := start
	ticker := time.NewTicker(purgeInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			purgeOnce(st, sessions, retention, now)
			if now.Sub(lastEvents) >= eventPurgeEvery {
				purgeEvents(st, eventRetention, now)
				lastEvents = now
			}
		}
	}
}

func newServer(addr string, h http.Handler) *http.Server {
	// No write timeout: replies from the LLM can be slow.
	return &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: readHeaderLimit}
}

// serve runs srv until it stops. A listen failure is sent to failed; a normal shutdown is not an error.
func serve(srv *http.Server, failed chan<- error) {
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		failed <- err
	}
}

func shutdown(servers ...*http.Server) {
	ctx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	for _, srv := range servers {
		if err := srv.Shutdown(ctx); err != nil {
			log.Printf("shutdown %s: %v", srv.Addr, err)
		}
	}
}

// safeURL drops user info, query and fragment so a key kept in the URL is never logged.
func safeURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return "(unparseable)"
	}
	return u.Scheme + "://" + u.Host + u.Path
}
