package proxy

import (
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func newTestRelay(t *testing.T, pairs ...string) (*eventRelay, *httptest.ResponseRecorder) {
	t.Helper()
	rec := httptest.NewRecorder()
	return &eventRelay{w: rec, sess: testSession(t, pairs...), choices: make(map[int]*choiceStream), meta: make(map[string]json.RawMessage)}, rec
}

func toolEvent(index int, args string, finish string) string {
	b, _ := json.Marshal(args)
	fr := "null"
	if finish != "" {
		fr = strconv.Quote(finish)
	}
	return `data: {"id":"c1","model":"m","choices":[{"index":0,"delta":{"tool_calls":[{"index":` + strconv.Itoa(index) +
		`,"function":{"arguments":` + string(b) + `}}]},"finish_reason":` + fr + `}]}`
}

// streamedArguments joins the tool call arguments per tool index from the data lines of a reply.
func streamedArguments(t *testing.T, body string) map[int]string {
	t.Helper()
	out := map[int]string{}
	for _, line := range strings.Split(body, "\n") {
		if !strings.HasPrefix(line, "data: {") {
			continue
		}
		var ev struct {
			Choices []struct {
				Delta struct {
					ToolCalls []struct {
						Index    int `json:"index"`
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
				out[tc.Index] += tc.Function.Arguments
			}
		}
	}
	return out
}

func feed(t *testing.T, e *eventRelay, lines ...string) {
	t.Helper()
	for _, l := range lines {
		if err := e.handle(l); err != nil {
			t.Fatal(err)
		}
	}
}

func TestStreamToolArgumentsSplitPlaceholder(t *testing.T) {
	e, rec := newTestRelay(t, "EMAIL", "alice@example.fi")
	feed(t, e,
		toolEvent(0, `{"to":"<EM`, ""),
		toolEvent(0, `AIL_1>"}`, ""),
		toolEvent(0, ``, "tool_calls"),
		"data: [DONE]")
	got := streamedArguments(t, rec.Body.String())[0]
	if got != `{"to":"alice@example.fi"}` {
		t.Errorf("joined arguments = %q", got)
	}
}

func TestStreamTwoToolCallsInterleaved(t *testing.T) {
	e, rec := newTestRelay(t, "EMAIL", "alice@example.fi", "EMAIL", "bob@example.fi")
	feed(t, e,
		toolEvent(0, `{"to":"<EMA`, ""),
		toolEvent(1, `{"to":"<EMA`, ""),
		toolEvent(0, `IL_1>"}`, ""),
		toolEvent(1, `IL_2>"}`, ""),
		toolEvent(0, ``, "tool_calls"),
		"data: [DONE]")
	got := streamedArguments(t, rec.Body.String())
	if got[0] != `{"to":"alice@example.fi"}` || got[1] != `{"to":"bob@example.fi"}` {
		t.Errorf("arguments = %v", got)
	}
}

func TestStreamToolArgumentsEscapeQuote(t *testing.T) {
	original := `a"b@example.fi`
	e, rec := newTestRelay(t, "EMAIL", original)
	feed(t, e, toolEvent(0, `{"to":"<EMAIL_1>"}`, ""), "data: [DONE]")
	joined := streamedArguments(t, rec.Body.String())[0]
	var args struct {
		To string `json:"to"`
	}
	if err := json.Unmarshal([]byte(joined), &args); err != nil {
		t.Fatalf("joined arguments are not valid JSON: %v", err)
	}
	if args.To != original {
		t.Errorf("to = %q, want %q", args.To, original)
	}
}

// TestStreamFlushesHeldArgumentsBeforeFinishReason: text held at the end of the arguments is written before the
// event that carries finish_reason.
func TestStreamFlushesHeldArgumentsBeforeFinishReason(t *testing.T) {
	e, rec := newTestRelay(t, "EMAIL", "alice@example.fi")
	feed(t, e, toolEvent(0, `{"to":"x"}<EMA`, ""), toolEvent(0, ``, "tool_calls"), "data: [DONE]")
	lines := strings.Split(rec.Body.String(), "\n")
	var data []string
	for _, l := range lines {
		if strings.HasPrefix(l, "data: ") {
			data = append(data, l)
		}
	}
	if len(data) != 4 {
		t.Fatalf("data lines = %d, want 4: %q", len(data), data)
	}
	if !strings.Contains(data[1], `"<EMA"`) || strings.Contains(data[1], "finish_reason") {
		t.Errorf("held text event = %s", data[1])
	}
	if !strings.Contains(data[2], `"finish_reason":"tool_calls"`) || data[3] != "data: [DONE]" {
		t.Errorf("finish event = %s, last = %s", data[2], data[3])
	}
}

func TestStreamRefusalAndFunctionCallDeltas(t *testing.T) {
	e, rec := newTestRelay(t, "EMAIL", "alice@example.fi")
	feed(t, e,
		`data: {"id":"c1","choices":[{"index":0,"delta":{"refusal":"no <EMAIL_1>"}}]}`,
		`data: {"id":"c1","choices":[{"index":0,"delta":{"function_call":{"arguments":"{\"to\":\"<EMAIL_1>\"}"}}}]}`,
		"data: [DONE]")
	body := rec.Body.String()
	if !strings.Contains(body, `"refusal":"no alice@example.fi"`) {
		t.Errorf("refusal not restored: %s", body)
	}
	if !strings.Contains(body, `\"to\":\"alice@example.fi\"`) {
		t.Errorf("function_call arguments not restored: %s", body)
	}
}

func TestStreamEventsWithoutTextPassUnchanged(t *testing.T) {
	e, rec := newTestRelay(t, "EMAIL", "alice@example.fi")
	first := `data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c","type":"function","function":{"name":"send","arguments":""}}]}}]}`
	feed(t, e, first)
	if got := strings.TrimSpace(rec.Body.String()); got != first {
		t.Errorf("event = %s, want unchanged", got)
	}
}
