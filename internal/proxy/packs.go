package proxy

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sync"

	"hyshys/internal/rules/spec"
	"hyshys/internal/ruleset"
	"hyshys/internal/store"
)

const (
	packsImportPath = "/packs/import"
	maxPackBytes    = 2 << 20 // 2 MiB
)

var validPackIDRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// PackOptions configures the debug-only pack import handler.
type PackOptions struct {
	Store *store.Store
	Set   *ruleset.Set
}

type packsHandler struct {
	o  PackOptions
	mu sync.Mutex
}

// NewPacksHandler serves POST /packs/import on the debug listener only.
// It validates the pack JSON, runs all test vectors (strict sensitivity), checks spec ID uniqueness
// against installed packs, installs the pack with enabled = 0, and refreshes the ruleset registry.
func NewPacksHandler(o PackOptions) http.Handler {
	h := &packsHandler{o: o}
	mux := http.NewServeMux()
	mux.HandleFunc("POST "+packsImportPath, h.importPack)
	return mux
}

func writePackError(w http.ResponseWriter, status int, msg string, failures []string) {
	if failures == nil {
		failures = []string{}
	}
	body, err := encodeJSON(map[string]any{
		"error":    msg,
		"failures": failures,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error", "internal_error")
		return
	}
	writeBody(w, status, "application/json", body)
}

func (h *packsHandler) importPack(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxPackBytes))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		writePackError(w, http.StatusRequestEntityTooLarge, "pack JSON exceeds 2 MB limit", []string{"pack JSON exceeds 2 MB limit"})
		return
	}
	if err != nil {
		writePackError(w, http.StatusBadRequest, "could not read request body", []string{"could not read request body"})
		return
	}

	p, err := spec.LoadPack(bytes.NewReader(raw))
	if err != nil {
		msg := err.Error()
		writePackError(w, http.StatusBadRequest, msg, []string{msg})
		return
	}

	var failures []string
	if !validPackIDRE.MatchString(p.Pack) {
		failures = append(failures, fmt.Sprintf("invalid pack id %q (expected 1-64 of a-z, 0-9, -)", p.Pack))
	}
	for _, e := range spec.Validate(p) {
		failures = append(failures, e.Error())
	}
	for _, fl := range spec.RunVectors(p, spec.CompileOptions{Sensitivity: spec.SensitivityStrict}) {
		failures = append(failures, fl.String())
	}
	if len(failures) > 0 {
		writePackError(w, http.StatusBadRequest, fmt.Sprintf("pack validation failed (%d problem(s))", len(failures)), failures)
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	if h.o.Store == nil || h.o.Set == nil {
		writePackError(w, http.StatusInternalServerError, "pack store is not configured", nil)
		return
	}

	existing, err := h.o.Store.InstalledPacks()
	if err != nil {
		writePackError(w, http.StatusInternalServerError, "could not load installed packs", nil)
		return
	}

	owner := make(map[string]string)
	for _, other := range existing {
		if other.Pack == p.Pack {
			continue
		}
		for _, sp := range other.Specs {
			owner[sp.ID] = other.Pack
		}
	}
	for _, sp := range p.Specs {
		if otherPack, dup := owner[sp.ID]; dup {
			msg := fmt.Sprintf("spec %q already exists in pack %q", sp.ID, otherPack)
			writePackError(w, http.StatusBadRequest, msg, []string{msg})
			return
		}
	}

	merged := make([]spec.Pack, 0, len(existing)+1)
	replaced := false
	for _, other := range existing {
		if other.Pack == p.Pack {
			merged = append(merged, p)
			replaced = true
		} else {
			merged = append(merged, other)
		}
	}
	if !replaced {
		merged = append(merged, p)
	}

	rep, err := h.o.Store.InstallPacks(merged)
	if err != nil {
		writePackError(w, http.StatusInternalServerError, "could not install pack", nil)
		return
	}
	if err := h.o.Set.SetPacks(merged); err != nil {
		writePackError(w, http.StatusInternalServerError, "could not reload rule packs", nil)
		return
	}

	body, err := json.Marshal(map[string]any{
		"pack":    p.Pack,
		"version": p.Version,
		"specs":   len(p.Specs),
		"added":   rep.Added,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error", "internal_error")
		return
	}
	writeBody(w, http.StatusOK, "application/json", body)
}
