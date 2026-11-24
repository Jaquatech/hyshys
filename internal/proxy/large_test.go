package proxy_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"hyshys/internal/proxy"
)

// All values below are fictional test data.

const largeProse = "The quick brown fox jumps over the lazy dog while the market opens and the team reviews the plan. "

// piiLine is one fictional line with an email, an IPv4, an IBAN, a phone and a secret.
// n makes the email and the IPv4 distinct, so every line adds five new session mappings.
func piiLine(n int) string {
	return fmt.Sprintf("Contact person%06d@example.com from host 10.%d.%d.%d, IBAN FI21 1234 5600 0007 85, phone +358 40 123 4567, password = \"Hunter2!Secret\".\n",
		n, (n>>16)&255, (n>>8)&255, n&255)
}

// largeText returns size/every blocks of every bytes each. Every block is prose followed by one
// piiLine, so the density is one PII line per every bytes. It also returns the number of PII lines.
// every must be larger than a piiLine.
func largeText(size, every int) (string, int) {
	blocks := size / every
	var b strings.Builder
	b.Grow(blocks * every)
	for i := 1; i <= blocks; i++ {
		line := piiLine(i)
		fill := every - len(line)
		b.WriteString(strings.Repeat(largeProse, fill/len(largeProse)+1)[:fill])
		b.WriteString(line)
	}
	return b.String(), blocks
}

// largeChatBody returns a chat request with one user message holding text.
func largeChatBody(t testing.TB, text string) []byte {
	t.Helper()
	body, err := json.Marshal(map[string]any{
		"model":    "bench-model",
		"messages": []map[string]string{{"role": "user", "content": text}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return body
}

// echoUpstream answers every chat request with the content of its last message as the assistant
// message. It keeps the last request body it received, for the tests to inspect.
type echoUpstream struct {
	mu   sync.Mutex
	last string
}

func (e *echoUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	data, _ := io.ReadAll(r.Body)
	var req struct {
		Messages []struct {
			Content string `json:"content"`
		} `json:"messages"`
	}
	_ = json.Unmarshal(data, &req)
	content := ""
	if n := len(req.Messages); n > 0 {
		content = req.Messages[n-1].Content
	}
	e.mu.Lock()
	e.last = string(data)
	e.mu.Unlock()

	reply := map[string]any{"choices": []map[string]any{{
		"index":   0,
		"message": map[string]string{"role": "assistant", "content": content},
	}}}
	var buf bytes.Buffer
	_ = json.NewEncoder(&buf).Encode(reply)
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(buf.Bytes())
}

func (e *echoUpstream) lastBody() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.last
}

// TestLiveLargeRoundTrip sends 1 MB of dense PII through the live handler. The upstream must not see
// any of the fictional values, and the reply must restore the original text exactly.
func TestLiveLargeRoundTrip(t *testing.T) {
	text, _ := largeText(1<<20, 200)
	echo := &echoUpstream{}
	srv := httptest.NewServer(echo)
	t.Cleanup(srv.Close)

	h := proxy.NewLive(options(srv.URL, nil))
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", string(largeChatBody(t, text)), nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d, want 200", rec.Code)
	}

	sent := echo.lastBody()
	for _, value := range []string{"@example.com", "Hunter2", "FI21 1234", "358 40 123", "10.0.0."} {
		if strings.Contains(sent, value) {
			t.Errorf("upstream saw a fictional value containing %q", value)
		}
	}

	var reply struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil || len(reply.Choices) != 1 {
		t.Fatalf("reply is not a chat completion: %v", err)
	}
	if got := reply.Choices[0].Message.Content; got != text {
		t.Errorf("restored content differs from the original: got %d bytes, want %d", len(got), len(text))
	}
}
