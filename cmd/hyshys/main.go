package main

import (
	"encoding/json"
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

func main() {
	addr := env("HYSHYS_ADDR", "127.0.0.1:8787")

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "ok", "name": "hyshys"})
	})
	// TODO(Phase 1): POST /v1/chat/completions, GET /v1/models (see docs/PHASE1_BRIEF.md)

	log.Printf("hyshys proxy listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}
