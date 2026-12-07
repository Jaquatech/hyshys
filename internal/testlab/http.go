package testlab

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
)

const maxBody = 1 << 20

// Handler serves the test lab routes of the debug listener:
//
//	POST /testlab/start, POST /testlab/stop, GET /testlab/status, GET /testlab/truth,
//	GET /testlab/generators, POST /testlab/preview
func (r *Runner) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /testlab/start", r.handleStart)
	mux.HandleFunc("POST /testlab/stop", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, r.Stop())
	})
	mux.HandleFunc("GET /testlab/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, r.Status())
	})
	mux.HandleFunc("GET /testlab/truth", func(w http.ResponseWriter, _ *http.Request) {
		var buf bytes.Buffer
		if err := r.WriteTruth(&buf); err != nil {
			writeErr(w, http.StatusInternalServerError, "could not write the truth file")
			return
		}
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="testlab-truth.csv"`)
		w.Write(buf.Bytes())
	})
	mux.HandleFunc("GET /testlab/generators", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"generators": Generators()})
	})
	mux.HandleFunc("POST /testlab/preview", r.handlePreview)
	return mux
}

func readJSON(w http.ResponseWriter, req *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, req.Body, maxBody))
	if err := dec.Decode(v); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeErr(w, http.StatusRequestEntityTooLarge, "request body too large")
		} else {
			writeErr(w, http.StatusBadRequest, "request body is not valid JSON for this call")
		}
		return false
	}
	if _, err := dec.Token(); err != io.EOF {
		writeErr(w, http.StatusBadRequest, "request body has data after the JSON value")
		return false
	}
	return true
}

func (r *Runner) handleStart(w http.ResponseWriter, req *http.Request) {
	var sr StartRequest
	if !readJSON(w, req, &sr) {
		return
	}
	st, err := r.Start(sr)
	var inv *InvalidError
	switch {
	case errors.As(err, &inv):
		writeErr(w, http.StatusBadRequest, inv.Msg)
	case errors.Is(err, ErrRelayOff), errors.Is(err, ErrBusy):
		writeErr(w, http.StatusConflict, err.Error())
	case err != nil:
		writeErr(w, http.StatusInternalServerError, "could not start the job")
	default:
		writeJSON(w, http.StatusAccepted, st)
	}
}

// handlePreview builds the first message of a case without sending it. Rate and total are not checked; the
// headers of the start request are ignored.
func (r *Runner) handlePreview(w http.ResponseWriter, req *http.Request) {
	var sr StartRequest
	if !readJSON(w, req, &sr) {
		return
	}
	plan, err := Compile(sr.Case, false, r.Now())
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	const id = "preview-000001"
	body, recs, err := plan.Message(0, id)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if recs == nil {
		recs = []Record{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"msg_id":  id,
		"message": json.RawMessage(body),
		"values":  recs,
	})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}
