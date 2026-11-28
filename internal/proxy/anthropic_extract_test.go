package proxy

import (
	"encoding/json"
	"reflect"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/session"
)

// openAnthropic opens a body with the Anthropic extractor. It returns the doc and the request fields.
func openAnthropic(t *testing.T, body string) (Doc, map[string]json.RawMessage) {
	t.Helper()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(body), &fields); err != nil {
		t.Fatal(err)
	}
	var msgs []map[string]json.RawMessage
	if err := json.Unmarshal(fields["messages"], &msgs); err != nil {
		t.Fatal(err)
	}
	doc, err := anthropicMessages{fields: fields}.Open(msgs)
	if err != nil {
		t.Fatal(err)
	}
	return doc, fields
}

func TestAnthropicSegments(t *testing.T) {
	tests := []struct {
		name string
		body string
		want []Segment
	}{
		{"string content", `{"messages":[{"role":"user","content":"hi"}]}`,
			[]Segment{{0, -1, FieldContent, -1, "hi"}}},
		{"system string", `{"system":"be nice","messages":[{"role":"user","content":"x"}]}`,
			[]Segment{{-1, -1, FieldSystem, -1, "be nice"}, {0, -1, FieldContent, -1, "x"}}},
		{"system blocks", `{"system":[{"type":"text","text":"a"},{"type":"other","text":"no"},{"type":"text","text":"b"}],"messages":[]}`,
			[]Segment{{-1, 0, FieldSystem, -1, "a"}, {-1, 2, FieldSystem, -1, "b"}}},
		{"blocks", `{"messages":[{"role":"user","content":[{"type":"text","text":"one"},{"type":"image","source":{"data":"zz"}},{"type":"thinking","thinking":"hmm"}]}]}`,
			[]Segment{{0, 0, FieldContent, -1, "one"}}},
		{"tool_use input", `{"messages":[{"role":"assistant","content":[{"type":"tool_use","id":"t","name":"n","input":{"a":{"b":["x"]}}}]}]}`,
			[]Segment{{0, 0, FieldToolInput, -1, `{"a":{"b":["x"]}}`}}},
		{"tool_result string", `{"messages":[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"res"}]}]}`,
			[]Segment{{0, 0, FieldToolResult, -1, "res"}}},
		{"tool_result blocks", `{"messages":[{"role":"user","content":[{"type":"tool_result","content":[{"type":"text","text":"r1"},{"type":"image"},{"type":"text","text":"r2"}]}]}]}`,
			[]Segment{{0, 0, FieldToolResult, 0, "r1"}, {0, 0, FieldToolResult, 2, "r2"}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			doc, _ := openAnthropic(t, tt.body)
			if got := doc.Segments(); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("segments = %+v, want %+v", got, tt.want)
			}
		})
	}
}

// scrubAnthropic runs the scrubber over a body and returns the encoded body.
func scrubAnthropic(t *testing.T, body string, hint string) (map[string]json.RawMessage, *scrubber) {
	t.Helper()
	doc, fields := openAnthropic(t, body)
	sess := session.NewStore(0, nil).Detached()
	sc := newScrubber(rules.Builtin(), sess)
	if err := sc.scrub(doc); err != nil {
		t.Fatal(err)
	}
	if err := sc.scrubMetadata(fields); err != nil {
		t.Fatal(err)
	}
	if hint != "" {
		doc.Hint(hint)
	}
	msgs, err := doc.Encode()
	if err != nil {
		t.Fatal(err)
	}
	fields["messages"] = msgs
	return fields, sc
}

func compact(t *testing.T, raw json.RawMessage) string {
	t.Helper()
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	b, _ := encodeJSON(v)
	return string(b)
}

func TestAnthropicScrub(t *testing.T) {
	tests := []struct {
		name         string
		body         string
		wantSystem   string // compact JSON, "" -> not checked
		wantMessages string // compact JSON
		wantHits     int
	}{
		{"system string and text", `{"system":"mail bob@example.fi","messages":[{"role":"user","content":"ask alice@example.fi"}]}`,
			`"mail <EMAIL_1>"`, `[{"content":"ask <EMAIL_2>","role":"user"}]`, 2},
		{"system blocks", `{"system":[{"type":"text","text":"x bob@example.fi","cache_control":{"type":"ephemeral"}}],"messages":[]}`,
			`[{"cache_control":{"type":"ephemeral"},"text":"x <EMAIL_1>","type":"text"}]`, `[]`, 1},
		{"tool_use nested and escapes", `{"messages":[{"role":"assistant","content":[{"type":"tool_use","id":"t","name":"n","input":{"to":"a@example.fi","list":[{"cc":"b@example.fi"}],"n":1.50,"alice@example.fi":"k"}}]}]}`,
			``, `[{"content":[{"id":"t","input":{"alice@example.fi":"k","list":[{"cc":"<EMAIL_2>"}],"n":1.5,"to":"<EMAIL_1>"},"name":"n","type":"tool_use"}],"role":"assistant"}]`, 2},
		{"tool_result string", `{"messages":[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"from a@example.fi"}]}]}`,
			``, `[{"content":[{"content":"from <EMAIL_1>","tool_use_id":"t","type":"tool_result"}],"role":"user"}]`, 1},
		{"tool_result blocks", `{"messages":[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":[{"type":"text","text":"a@example.fi"},{"type":"image","source":{"type":"base64","data":"a@example.fi"}}]}]}]}`,
			``, `[{"content":[{"content":[{"text":"<EMAIL_1>","type":"text"},{"source":{"data":"a@example.fi","type":"base64"},"type":"image"}],"tool_use_id":"t","type":"tool_result"}],"role":"user"}]`, 1},
		{"unknown blocks kept", `{"messages":[{"role":"user","content":[{"type":"image","source":{"data":"a@example.fi"}},{"type":"thinking","thinking":"a@example.fi","signature":"s"},{"type":"mystery","text":"a@example.fi"}]}]}`,
			``, `[{"content":[{"source":{"data":"a@example.fi"},"type":"image"},{"signature":"s","thinking":"a@example.fi","type":"thinking"},{"text":"a@example.fi","type":"mystery"}],"role":"user"}]`, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fields, sc := scrubAnthropic(t, tt.body, "")
			if sc.hits != tt.wantHits {
				t.Errorf("hits = %d, want %d", sc.hits, tt.wantHits)
			}
			if got := compact(t, fields["messages"]); got != tt.wantMessages {
				t.Errorf("messages = %s\nwant       %s", got, tt.wantMessages)
			}
			if tt.wantSystem != "" {
				if got := compact(t, fields["system"]); got != tt.wantSystem {
					t.Errorf("system = %s, want %s", got, tt.wantSystem)
				}
			}
		})
	}
}

// A body with nothing to clean comes back byte for byte (same bytes inside the blocks).
func TestAnthropicUntouchedBlocksKeepBytes(t *testing.T) {
	msgs := `[{"role":"user","content":[{"type":"image","source":{"data":"é x"}},{"type":"text","text":"plain"}]}]`
	fields, _ := scrubAnthropic(t, `{"messages":`+msgs+`}`, "")
	var got []map[string]json.RawMessage
	_ = json.Unmarshal(fields["messages"], &got)
	var blocks []json.RawMessage
	_ = json.Unmarshal(got[0]["content"], &blocks)
	if string(blocks[0]) != `{"type":"image","source":{"data":"é x"}}` {
		t.Errorf("image block changed: %s", blocks[0])
	}
}

func TestAnthropicHint(t *testing.T) {
	const hint = "HINT"
	tests := []struct {
		name string
		body string
		want string
	}{
		{"no system", `{"messages":[]}`, `"HINT"`},
		{"string system", `{"system":"s","messages":[]}`, `"s\n\nHINT"`},
		{"block system", `{"system":[{"type":"text","text":"s"}],"messages":[]}`, `[{"text":"s","type":"text"},{"text":"HINT","type":"text"}]`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fields, _ := scrubAnthropic(t, tt.body, hint)
			if got := compact(t, fields["system"]); got != tt.want {
				t.Errorf("system = %s, want %s", got, tt.want)
			}
		})
	}
}

func TestAnthropicMetadataUserID(t *testing.T) {
	fields, sc := scrubAnthropic(t, `{"metadata":{"user_id":"a@example.fi","other":1},"messages":[]}`, "")
	if got := compact(t, fields["metadata"]); got != `{"other":1,"user_id":"<EMAIL_1>"}` {
		t.Errorf("metadata = %s", got)
	}
	if sc.hits != 1 {
		t.Errorf("hits = %d", sc.hits)
	}
}

func TestRestoreAnthropicReply(t *testing.T) {
	sess := session.NewStore(0, nil).Get("s")
	sess.Placeholder("EMAIL", `a"b@example.fi`)
	reply := `{"id":"m","content":[{"type":"thinking","thinking":"<EMAIL_1>","signature":"x"},` +
		`{"type":"text","text":"mail <EMAIL_1>"},` +
		`{"type":"tool_use","id":"t","name":"n","input":{"to":"<EMAIL_1>","k":["<EMAIL_1>"],"n":2}}],"usage":{"input_tokens":3}}`
	out, err := restoreAnthropicReply([]byte(reply), sess)
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Content []map[string]json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(out, &v); err != nil {
		t.Fatal(err)
	}
	if got := string(v.Content[0]["thinking"]); got != `"<EMAIL_1>"` {
		t.Errorf("thinking = %s", got)
	}
	if got := string(v.Content[1]["text"]); got != `"mail a\"b@example.fi"` {
		t.Errorf("text = %s", got)
	}
	if got := string(v.Content[2]["input"]); got != `{"to":"a\"b@example.fi","k":["a\"b@example.fi"],"n":2}` {
		t.Errorf("input = %s", got)
	}
	if _, err := restoreAnthropicReply([]byte(`[1]`), sess); err == nil {
		t.Error("a non-object reply should fail")
	}
}
