package main

import (
	"encoding/json"
	"hyshys/internal/version"
	"log"
	"net/http"
	"os"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func health(name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "ok", "name": name})
	}
}

func main() {
	liveAddr := env("HYSHYS_ADDR", "127.0.0.1:8787")
	debugAddr := env("HYSHYS_DEBUG_ADDR", "127.0.0.1:8790")

	// Live: anonymize -> forward upstream -> deanonymize.
	live := http.NewServeMux()
	live.HandleFunc("GET /healthz", health("hyshys-live"))
	live.HandleFunc("GET /version", version.Handler())
	// TODO(Phase 1): POST /v1/chat/completions, GET /v1/models

	// Debug: anonymize, record full detail to SQLite (debug_events), NEVER forward upstream.
	// Replies with a minimal {"status":"ok"}; the details are viewed in the admin UI.
	debug := http.NewServeMux()
	debug.HandleFunc("GET /healthz", health("hyshys-debug"))
	debug.HandleFunc("GET /version", version.Handler())
	// TODO(Phase 1): POST /v1/chat/completions -> dry-run, store payload/matches, return ok

	go func() {
		log.Printf("hyshys debug listening on %s", debugAddr)
		log.Fatal(http.ListenAndServe(debugAddr, debug))
	}()
	log.Printf("hyshys live listening on %s", liveAddr)
	log.Fatal(http.ListenAndServe(liveAddr, live))
}
