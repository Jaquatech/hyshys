package proxy

import (
	"encoding/json"
	"reflect"
	"testing"

	"hyshys/internal/session"
)

// openMessages parses a messages array and opens it with the OpenAI extractor; it fails the test on error.
func openMessages(t *testing.T, messages string) Doc {
	t.Helper()
	var msgs []map[string]json.RawMessage
	if err := json.Unmarshal([]byte(messages), &msgs); err != nil {
		t.Fatalf("bad test input: %v", err)
	}
	doc, err := openAIChat{}.Open(msgs)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	return doc
}

func TestOpenAIChatSegments(t *testing.T) {
	tests := []struct {
		name     string
		messages string
		want     []Segment
	}{
		{
			name:     "string content",
			messages: `[{"role":"user","content":"mail jan@example.fi"}]`,
			want:     []Segment{{Message: 0, Part: -1, Field: "content", Call: -1, Text: "mail jan@example.fi"}},
		},
		{
			name:     "array with text and non-text parts",
			messages: `[{"role":"user","content":[{"type":"text","text":"a"},{"type":"image_url","image_url":{"url":"data:x"}},{"type":"text","text":"b"}]}]`,
			want:     []Segment{{Message: 0, Part: 0, Field: "content", Call: -1, Text: "a"}, {Message: 0, Part: 2, Field: "content", Call: -1, Text: "b"}},
		},
		{
			name:     "system and user",
			messages: `[{"role":"system","content":"s"},{"role":"user","content":"u"}]`,
			want:     []Segment{{Message: 0, Part: -1, Field: "content", Call: -1, Text: "s"}, {Message: 1, Part: -1, Field: "content", Call: -1, Text: "u"}},
		},
		{
			name:     "name and arguments follow the content in document order",
			messages: `[{"role":"assistant","name":"n","content":"c","tool_calls":[{"id":"1","function":{"name":"f","arguments":"a0"}},{"id":"2","function":{"name":"f","arguments":"a1"}}],"function_call":{"name":"f","arguments":"fa"}}]`,
			want: []Segment{
				{Message: 0, Part: -1, Field: "content", Call: -1, Text: "c"},
				{Message: 0, Part: -1, Field: "name", Call: -1, Text: "n"},
				{Message: 0, Part: -1, Field: "tool_arguments", Call: 0, Text: "a0"},
				{Message: 0, Part: -1, Field: "tool_arguments", Call: 1, Text: "a1"},
				{Message: 0, Part: -1, Field: "function_arguments", Call: -1, Text: "fa"},
			},
		},
		{
			name:     "non-string name and arguments have no segments",
			messages: `[{"role":"assistant","name":5,"tool_calls":[{"function":{"arguments":{"a":1}}},"x",null],"function_call":null}]`,
			want:     nil,
		},
		{
			name:     "empty string content is a segment",
			messages: `[{"role":"user","content":""}]`,
			want:     []Segment{{Message: 0, Part: -1, Field: "content", Call: -1, Text: ""}},
		},
		{
			name:     "missing, null, number and object content have no segments",
			messages: `[{"role":"user"},{"role":"assistant","content":null},{"role":"tool","content":42},{"role":"x","content":{"a":1}}]`,
			want:     nil,
		},
		{
			name:     "empty array content has no segments",
			messages: `[{"role":"user","content":[]}]`,
			want:     nil,
		},
		{
			name:     "parts that are not text parts have no segments",
			messages: `[{"role":"user","content":["plain",{"type":"text"},{"type":"text","text":7},{"text":"no type"},null]}]`,
			want:     nil,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := openMessages(t, tt.messages).Segments()
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("Segments = %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestOpenAIChatReplaceAndEncodeKeepUntouchedParts(t *testing.T) {
	doc := openMessages(t, `[{"role":"user","content":[{"type":"text","text":"mail jan@example.fi"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAAA"}},"plain",{"type":"text","text":"ip 10.0.0.9"}]}]`)
	for i, text := range []string{"mail <EMAIL_1>", "ip <IPV4_1>"} {
		if err := doc.Replace(i, text); err != nil {
			t.Fatalf("Replace(%d): %v", i, err)
		}
	}
	got, err := doc.Encode()
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	want := `[{"content":[{"text":"mail <EMAIL_1>","type":"text"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAAA"}},"plain",{"text":"ip <IPV4_1>","type":"text"}],"role":"user"}]`
	if string(got) != want {
		t.Fatalf("Encode =\n%s\nwant\n%s", got, want)
	}
}

func TestOpenAIChatEncodeWithoutChangesRoundTrips(t *testing.T) {
	// Compact input: with nothing replaced, the encoding gives the same bytes back.
	in := `[{"content":[{"image_url":{"url":"data:x"},"type":"image_url"}],"role":"user"},{"content":"no pii","role":"assistant"}]`
	got, err := openMessages(t, in).Encode()
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	if string(got) != in {
		t.Fatalf("Encode = %s, want %s", got, in)
	}
}

func TestOpenAIChatEmptyAndMissingContentAreUntouched(t *testing.T) {
	doc := openMessages(t, `[{"role":"user"},{"role":"user","content":""}]`)
	for i, seg := range doc.Segments() {
		if err := doc.Replace(i, seg.Text); err != nil {
			t.Fatalf("Replace(%d): %v", i, err)
		}
	}
	got, err := doc.Encode()
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	if want := `[{"role":"user"},{"content":"","role":"user"}]`; string(got) != want {
		t.Fatalf("Encode = %s, want %s", got, want)
	}
}

func TestOpenAIChatHintAddsSystemMessage(t *testing.T) {
	tests := []struct {
		name     string
		messages string
		want     string
	}{
		{
			name:     "first system message with string content gets it appended",
			messages: `[{"role":"system","content":"You are helpful."},{"role":"user","content":"hi"}]`,
			want:     `[{"content":"You are helpful.\n\nHINT","role":"system"},{"content":"hi","role":"user"}]`,
		},
		{
			name:     "otherwise a new system message comes first",
			messages: `[{"role":"user","content":[{"type":"text","text":"hi"}]}]`,
			want:     `[{"content":"HINT","role":"system"},{"content":[{"text":"hi","type":"text"}],"role":"user"}]`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			doc := openMessages(t, tt.messages)
			// As in the scrubber: every segment is replaced (here with its own text) before the hint.
			for i, seg := range doc.Segments() {
				if err := doc.Replace(i, seg.Text); err != nil {
					t.Fatalf("Replace(%d): %v", i, err)
				}
			}
			doc.Hint("HINT")
			got, err := doc.Encode()
			if err != nil {
				t.Fatalf("Encode: %v", err)
			}
			if string(got) != tt.want {
				t.Fatalf("Encode = %s, want %s", got, tt.want)
			}
		})
	}
}

func TestPlaceholderHintText(t *testing.T) {
	if got := placeholderHint(session.DefaultFormat); got != PlaceholderHint {
		t.Fatalf("default hint changed: %q", got)
	}
	want := "Placeholders such as [[EMAIL_1]] stand for redacted values. Reuse them exactly as written, including all of their characters."
	if got := placeholderHint("[[{LABEL}_{N}]]"); got != want {
		t.Fatalf("custom hint = %q, want %q", got, want)
	}
}
