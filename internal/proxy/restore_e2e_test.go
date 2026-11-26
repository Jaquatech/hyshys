package proxy_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"hyshys/internal/proxy"
)

// TestLiveAgentRoundTripRestoresToolCallArguments: the model answers with a tool call that uses the placeholder
// it received; the client gets the real address inside the arguments.
func TestLiveAgentRoundTripRestoresToolCallArguments(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		var req struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.Unmarshal(data, &req)
		ph := ""
		if strings.Contains(req.Messages[0].Content, "<EMAIL_1>") {
			ph = "<EMAIL_1>"
		}
		args := `{"to":"` + ph + `"}`
		reply, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"index": 0, "finish_reason": "tool_calls",
			"message": map[string]any{"role": "assistant", "content": nil, "tool_calls": []any{map[string]any{
				"id": "c1", "type": "function", "function": map[string]any{"name": "send_mail", "arguments": args}}}}}}})
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(reply)
	}))
	defer upstream.Close()

	h := proxy.NewLive(options(upstream.URL, &fakeLog{}))
	rec := do(t, h, http.MethodPost, "/v1/chat/completions",
		`{"model":"m","messages":[{"role":"user","content":"Send a mail to alice@example.fi"}]}`, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var out struct {
		Choices []struct {
			Message struct {
				ToolCalls []struct {
					Function struct {
						Arguments string `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if got := out.Choices[0].Message.ToolCalls[0].Function.Arguments; got != `{"to":"alice@example.fi"}` {
		t.Errorf("arguments = %q", got)
	}
}
