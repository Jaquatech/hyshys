package modeltest

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeProxy answers chat requests per model name, so no test touches the network beyond loopback.
//
//	good     restores every expected value
//	json     returns a JSON object with the expected values
//	leftover returns an exact unrestored placeholder
//	bad      drops every value
//	broken   answers HTTP 500
//	slow     waits for the client to give up
type fakeProxy struct {
	mu          sync.Mutex
	auths       []string
	hints       []string // X-HysHys-Hint values seen
	systemCalls int      // requests whose first message is a system message (the client never sends one)
	requests    int
}

type fakeRequest struct {
	Model    string    `json:"model"`
	Messages []Message `json:"messages"`
}

func (f *fakeProxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != ChatPath || r.Header.Get(ClientHeader) != ClientName {
		http.Error(w, "unexpected request", http.StatusBadRequest)
		return
	}
	var req fakeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Messages) == 0 {
		http.Error(w, "bad body", http.StatusBadRequest)
		return
	}
	f.mu.Lock()
	f.requests++
	f.auths = append(f.auths, r.Header.Get("Authorization"))
	f.hints = append(f.hints, r.Header.Get(HintHeader))
	if req.Messages[0].Role == "system" {
		f.systemCalls++
	}
	f.mu.Unlock()

	prompt := req.Messages[len(req.Messages)-1].Content
	sc, ok := scenarioByPrompt(prompt)
	if !ok {
		http.Error(w, "unknown prompt", http.StatusBadRequest)
		return
	}
	joined := strings.Join(sc.Expect, " / ")
	switch req.Model {
	case "good":
		reply(w, "Answer: "+joined)
	case "json":
		reply(w, `{"answer": "`+joined+`"}`)
	case "leftover":
		reply(w, "Restored: <X_1>")
	case "bad":
		reply(w, "Sorry, I cannot help with that.")
	case "broken":
		http.Error(w, "upstream failed", http.StatusInternalServerError)
	case "slow":
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	default:
		http.Error(w, "unknown model", http.StatusNotFound)
	}
}

func (f *fakeProxy) authHeaders() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.auths...)
}

func (f *fakeProxy) hintValues() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.hints...)
}

func reply(w http.ResponseWriter, content string) {
	w.Header().Set("Content-Type", "application/json")
	body, _ := json.Marshal(map[string]any{
		"choices": []map[string]any{{"message": map[string]string{"role": "assistant", "content": content}}},
	})
	_, _ = w.Write(body)
}

func scenarioByPrompt(prompt string) (Scenario, bool) {
	for _, sc := range Scenarios() {
		if sc.Prompt == prompt {
			return sc, true
		}
	}
	return Scenario{}, false
}

func newFakeServer(t *testing.T) (*httptest.Server, *fakeProxy) {
	t.Helper()
	f := &fakeProxy{}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return srv, f
}
