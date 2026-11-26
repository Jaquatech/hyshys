package proxy

import (
	"encoding/json"
	"testing"
	"time"

	"hyshys/internal/session"
)

func testSession(t *testing.T, pairs ...string) *session.Session {
	t.Helper()
	sess := session.NewStore(time.Minute, nil).Get("s")
	for i := 0; i+1 < len(pairs); i += 2 {
		sess.Placeholder(pairs[i], pairs[i+1])
	}
	return sess
}

func replyWithMessage(msg string) string {
	return `{"id":"x","choices":[{"index":0,"message":` + msg + `,"finish_reason":"stop"}]}`
}

// argsOf returns choices[0].message.tool_calls[j].function.arguments of a reply.
func argsOf(t *testing.T, reply json.RawMessage, j int) string {
	t.Helper()
	var r struct {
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
	if err := json.Unmarshal(reply, &r); err != nil {
		t.Fatal(err)
	}
	return r.Choices[0].Message.ToolCalls[j].Function.Arguments
}

func TestRestoreToolCallArguments(t *testing.T) {
	sess := testSession(t, "EMAIL", "alice@example.fi")
	out, err := restoreReply([]byte(replyWithMessage(
		`{"role":"assistant","content":null,"tool_calls":[{"id":"c","type":"function","function":{"name":"send","arguments":"{\"to\":\"<EMAIL_1>\"}"}}]}`)), sess)
	if err != nil {
		t.Fatal(err)
	}
	if got := argsOf(t, out, 0); got != `{"to":"alice@example.fi"}` {
		t.Errorf("arguments = %q", got)
	}
	var r struct {
		Choices []struct {
			Message map[string]json.RawMessage `json:"message"`
		} `json:"choices"`
	}
	_ = json.Unmarshal(out, &r)
	if string(r.Choices[0].Message["content"]) != "null" {
		t.Errorf("content = %s, want null", r.Choices[0].Message["content"])
	}
}

func TestRestoreTwoToolCalls(t *testing.T) {
	sess := testSession(t, "EMAIL", "alice@example.fi", "EMAIL", "bob@example.fi")
	out, err := restoreReply([]byte(replyWithMessage(
		`{"role":"assistant","tool_calls":[{"function":{"name":"a","arguments":"{\"to\":\"<EMAIL_1>\"}"}},{"function":{"name":"b","arguments":"{\"to\":\"<EMAIL_2>\"}"}}]}`)), sess)
	if err != nil {
		t.Fatal(err)
	}
	if got := argsOf(t, out, 0); got != `{"to":"alice@example.fi"}` {
		t.Errorf("first = %q", got)
	}
	if got := argsOf(t, out, 1); got != `{"to":"bob@example.fi"}` {
		t.Errorf("second = %q", got)
	}
}

func TestRestoreEscapesValueInsideArguments(t *testing.T) {
	original := `a"b@example.fi`
	sess := testSession(t, "EMAIL", original)
	out, err := restoreReply([]byte(replyWithMessage(
		`{"role":"assistant","tool_calls":[{"function":{"name":"a","arguments":"{\"to\":\"<EMAIL_1>\"}"}}]}`)), sess)
	if err != nil {
		t.Fatal(err)
	}
	var args struct {
		To string `json:"to"`
	}
	if err := json.Unmarshal([]byte(argsOf(t, out, 0)), &args); err != nil {
		t.Fatalf("restored arguments are not valid JSON: %v", err)
	}
	if args.To != original {
		t.Errorf("to = %q, want %q", args.To, original)
	}
}

func TestRestoreLegacyFunctionCallAndRefusal(t *testing.T) {
	sess := testSession(t, "EMAIL", "alice@example.fi")
	out, err := restoreReply([]byte(replyWithMessage(
		`{"role":"assistant","function_call":{"name":"send","arguments":"{\"to\":\"<EMAIL_1>\"}"},"refusal":"no <EMAIL_1>"}`)), sess)
	if err != nil {
		t.Fatal(err)
	}
	var r struct {
		Choices []struct {
			Message struct {
				FunctionCall struct {
					Arguments string `json:"arguments"`
				} `json:"function_call"`
				Refusal string `json:"refusal"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(out, &r); err != nil {
		t.Fatal(err)
	}
	if got := r.Choices[0].Message.FunctionCall.Arguments; got != `{"to":"alice@example.fi"}` {
		t.Errorf("function_call arguments = %q", got)
	}
	if got := r.Choices[0].Message.Refusal; got != "no alice@example.fi" {
		t.Errorf("refusal = %q", got)
	}
}

func TestRestoreArrayContent(t *testing.T) {
	sess := testSession(t, "EMAIL", "alice@example.fi")
	image := `{"type":"image_url","image_url":{"url":"http://x/<EMAIL_1>.png"}}`
	out, err := restoreReply([]byte(replyWithMessage(
		`{"role":"assistant","content":[{"type":"text","text":"hi <EMAIL_1>"},`+image+`]}`)), sess)
	if err != nil {
		t.Fatal(err)
	}
	var r struct {
		Choices []struct {
			Message struct {
				Content []json.RawMessage `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(out, &r); err != nil {
		t.Fatal(err)
	}
	parts := r.Choices[0].Message.Content
	if string(parts[0]) != `{"text":"hi alice@example.fi","type":"text"}` {
		t.Errorf("text part = %s", parts[0])
	}
	if string(parts[1]) != image {
		t.Errorf("image part = %s, want unchanged", parts[1])
	}
}

func TestRestoreNoPlaceholdersKeepsBytes(t *testing.T) {
	sess := testSession(t, "EMAIL", "alice@example.fi")
	in := `{"choices":[{"finish_reason":"stop","index":0,"message":{"content":"hello","role":"assistant"}}],"id":"x"}`
	out, err := restoreReply([]byte(in), sess)
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != in {
		t.Errorf("output = %s, want input", out)
	}
	in = `{"choices":[{"index":0,"message":{"content":null,"role":"assistant","tool_calls":[{"function":{"arguments":"{\"a\":1}","name":"f"},"id":"c","type":"function"}]}}]}`
	out, err = restoreReply([]byte(in), sess)
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != in {
		t.Errorf("tool call output = %s, want input", out)
	}
}
