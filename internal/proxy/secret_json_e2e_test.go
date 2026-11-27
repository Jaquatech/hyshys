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

// secretUpstream records the request body it gets and answers with reply (a chat reply JSON), or a plain ok.
func secretUpstream(t *testing.T, seen *string, reply func() []byte) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		*seen = string(data)
		w.Header().Set("Content-Type", "application/json")
		if reply == nil {
			_, _ = w.Write([]byte(`{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"}}]}`))
			return
		}
		_, _ = w.Write(reply())
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestLiveHidesSecretInJSONContent(t *testing.T) {
	var seen string
	up := secretUpstream(t, &seen, nil)
	h := proxy.NewLive(options(up.URL, &fakeLog{}))
	content, _ := json.Marshal(`Login with {"password":"Hunter2!x9"} please`)
	body := `{"model":"m","messages":[{"role":"user","content":` + string(content) + `}]}`
	if rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil); rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if strings.Contains(seen, "Hunter2") {
		t.Fatal("upstream received the password")
	}
	if !strings.Contains(seen, "<SECRET_1>") && !strings.Contains(seen, `<SECRET_1>`) {
		t.Fatal("upstream did not get the placeholder")
	}
}

// toolArgsBody builds a request whose assistant message carries a tool call with the given arguments text.
func toolArgsBody(args string) string {
	enc, _ := json.Marshal(args)
	return `{"model":"m","messages":[{"role":"user","content":"go"},{"role":"assistant","content":null,` +
		`"tool_calls":[{"id":"c1","type":"function","function":{"name":"login","arguments":` + string(enc) + `}}]}]}`
}

// upstreamArguments returns the tool call arguments text of the assistant message the upstream received.
func upstreamArguments(t *testing.T, seen string) string {
	t.Helper()
	var req struct {
		Messages []struct {
			ToolCalls []struct {
				Function struct {
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"messages"`
	}
	if err := json.Unmarshal([]byte(seen), &req); err != nil {
		t.Fatal(err)
	}
	for _, m := range req.Messages {
		if len(m.ToolCalls) > 0 {
			return m.ToolCalls[0].Function.Arguments
		}
	}
	t.Fatal("no tool call upstream")
	return ""
}

func TestLiveHidesSecretInToolArguments(t *testing.T) {
	var seen string
	up := secretUpstream(t, &seen, nil)
	h := proxy.NewLive(options(up.URL, &fakeLog{}))
	body := toolArgsBody(`{"user":"bob","password":"Hunter2!x9"}`)
	if rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil); rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if strings.Contains(seen, "Hunter2") {
		t.Fatal("upstream received the password")
	}
	args := upstreamArguments(t, seen)
	var doc map[string]string
	if err := json.Unmarshal([]byte(args), &doc); err != nil {
		t.Fatalf("arguments do not parse upstream: %q", args)
	}
	if doc["password"] != "<SECRET_1>" || doc["user"] != "bob" {
		t.Fatalf("arguments = %q", args)
	}
}

func TestLiveSecretWithQuoteHiddenAndRestoredInToolCall(t *testing.T) {
	const original = `Hun"ter2!x9`
	var seen string
	up := secretUpstream(t, &seen, func() []byte {
		args, _ := json.Marshal(map[string]string{"password": "<SECRET_1>"})
		reply, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"index": 0,
			"message": map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{
				"id": "c2", "type": "function", "function": map[string]any{"name": "login", "arguments": string(args)}}}}}}})
		return reply
	})
	h := proxy.NewLive(options(up.URL, &fakeLog{}))
	body := toolArgsBody(`{"password":"Hun` + bs + `"ter2!x9"}`)
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if strings.Contains(seen, "ter2!x9") {
		t.Fatal("upstream received part of the password")
	}
	args := upstreamArguments(t, seen)
	var sent map[string]string
	if err := json.Unmarshal([]byte(args), &sent); err != nil {
		t.Fatalf("arguments do not parse upstream: %q", args)
	}
	if sent["password"] != "<SECRET_1>" {
		t.Fatalf("upstream arguments = %q", args)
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
	got := out.Choices[0].Message.ToolCalls[0].Function.Arguments
	var restored map[string]string
	if err := json.Unmarshal([]byte(got), &restored); err != nil {
		t.Fatalf("restored arguments do not parse: %q", got)
	}
	if restored["password"] != original {
		t.Fatalf("restored password = %q, want the original", restored["password"])
	}
}
