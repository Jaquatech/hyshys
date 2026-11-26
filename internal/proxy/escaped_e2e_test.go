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

const bs = "\x5c" // a backslash

// TestLiveRestoresArgumentsEncodedWithHTMLEscaping: the upstream builds its answer with json.Marshal, which writes
// < > & as < > &, so the arguments text holds the escaped placeholder. The client gets the real value,
// streamed and not.
func TestLiveRestoresArgumentsEncodedWithHTMLEscaping(t *testing.T) {
	for _, stream := range []bool{false, true} {
		name := "plain"
		if stream {
			name = "stream"
		}
		t.Run(name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				data, _ := io.ReadAll(r.Body)
				if strings.Contains(string(data), "alice@example.fi") {
					t.Error("upstream received the email")
				}
				// The arguments document itself is encoded with HTML escaping: <EMAIL_1>, &.
				enc, _ := json.Marshal(map[string]string{"to": "<EMAIL_1>", "text": "a & b"})
				args := string(enc)
				if !strings.Contains(args, bs+"u003cEMAIL_1"+bs+"u003e") {
					t.Error("test setup: the arguments are not HTML escaped")
				}
				if stream {
					w.Header().Set("Content-Type", "text/event-stream")
					cut := strings.Index(args, `u003c`) + 2
					for _, piece := range []string{args[:cut], args[cut : cut+9], args[cut+9:]} {
						ev, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"index": 0, "delta": map[string]any{
							"tool_calls": []any{map[string]any{"index": 0, "function": map[string]any{"arguments": piece}}}}}}})
						_, _ = w.Write([]byte("data: " + string(ev) + "\n\n"))
					}
					_, _ = w.Write([]byte("data: [DONE]\n\n"))
					return
				}
				reply, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"index": 0,
					"message": map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{
						"id": "c1", "type": "function", "function": map[string]any{"name": "send", "arguments": args}}}}}}})
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write(reply)
			}))
			defer upstream.Close()

			h := proxy.NewLive(options(upstream.URL, &fakeLog{}))
			body := `{"model":"m","stream":` + map[bool]string{false: "false", true: "true"}[stream] +
				`,"messages":[{"role":"user","content":"Send a mail to alice@example.fi"}]}`
			rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d", rec.Code)
			}
			got := ""
			if stream {
				for _, line := range strings.Split(rec.Body.String(), "\n") {
					if !strings.HasPrefix(line, "data: {") {
						continue
					}
					var ev struct {
						Choices []struct {
							Delta struct {
								ToolCalls []struct {
									Function struct {
										Arguments string `json:"arguments"`
									} `json:"function"`
								} `json:"tool_calls"`
							} `json:"delta"`
						} `json:"choices"`
					}
					if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &ev); err != nil {
						t.Fatal(err)
					}
					for _, c := range ev.Choices {
						for _, tc := range c.Delta.ToolCalls {
							got += tc.Function.Arguments
						}
					}
				}
			} else {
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
				got = out.Choices[0].Message.ToolCalls[0].Function.Arguments
			}
			var doc map[string]string
			if err := json.Unmarshal([]byte(got), &doc); err != nil {
				t.Fatalf("arguments do not parse: %q", got)
			}
			if doc["to"] != "alice@example.fi" || doc["text"] != "a & b" {
				t.Errorf("arguments = %q", got)
			}
		})
	}
}
