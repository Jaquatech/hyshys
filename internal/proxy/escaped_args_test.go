package proxy

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"

	"hyshys/internal/rules"
	"hyshys/internal/session"
)

// bsl turns the marker ^ into a backslash, so a \uXXXX escape can be written as ^uXXXX in the test source.
func bsl(s string) string { return strings.ReplaceAll(s, "^", "\x5c") }

func TestRestoreEscapedPlaceholderInToolArguments(t *testing.T) {
	tests := []struct {
		name string
		args string // the decoded arguments text, as the agent receives it from the model
		want string
	}{
		{"literal", `{"to":"<EMAIL_1>"}`, `{"to":"alice@example.fi"}`},
		{"lower case hex", bsl(`{"to":"^u003cEMAIL_1^u003e"}`), `{"to":"alice@example.fi"}`},
		{"upper case hex", bsl(`{"to":"^u003CEMAIL_1^u003E"}`), `{"to":"alice@example.fi"}`},
		{"escaped backslash is literal text", `{"to":"\\u003cEMAIL_1\\u003e"}`, `{"to":"\\u003cEMAIL_1\\u003e"}`},
		{"no placeholder", `{"to":"x\ny"}`, `{"to":"x\ny"}`},
		{"escaped letter", bsl(`{"to":"<^u0045MAIL_1>"}`), `{"to":"alice@example.fi"}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sess := testSession(t, "EMAIL", "alice@example.fi")
			arguments, _ := json.Marshal(tt.args)
			out, err := restoreReply([]byte(replyWithMessage(
				`{"role":"assistant","tool_calls":[{"id":"c","type":"function","function":{"name":"send","arguments":`+string(arguments)+`}}]}`)), sess)
			if err != nil {
				t.Fatal(err)
			}
			if got := argsOf(t, out, 0); got != tt.want {
				t.Errorf("arguments = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestRestoreEscapedArgumentsKeepJSONValid(t *testing.T) {
	sess := testSession(t, "SECRET", `a"b\c`)
	args, _ := json.Marshal(bsl(`{"k":"^u003cSECRET_1^u003e"}`))
	out, err := restoreReply([]byte(replyWithMessage(
		`{"role":"assistant","tool_calls":[{"id":"c","type":"function","function":{"name":"f","arguments":`+string(args)+`}}]}`)), sess)
	if err != nil {
		t.Fatal(err)
	}
	var v struct{ K string }
	got := argsOf(t, out, 0)
	if err := json.Unmarshal([]byte(got), &v); err != nil || v.K != `a"b\c` {
		t.Errorf("arguments = %q (%v)", got, err)
	}
}

func TestRestoreContentDoesNotTreatEscapesAsPlaceholder(t *testing.T) {
	sess := testSession(t, "EMAIL", "alice@example.fi")
	// content after decoding holds the characters ^u003cEMAIL_1^u003e (backslashes are real characters)
	content, _ := json.Marshal(bsl(`^u003cEMAIL_1^u003e <EMAIL_1>`))
	out, err := restoreReply([]byte(replyWithMessage(`{"role":"assistant","content":`+string(content)+`}`)), sess)
	if err != nil {
		t.Fatal(err)
	}
	var r struct {
		Choices []struct {
			Message struct{ Content string } `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(out, &r); err != nil {
		t.Fatal(err)
	}
	if got := r.Choices[0].Message.Content; got != bsl(`^u003cEMAIL_1^u003e alice@example.fi`) {
		t.Errorf("content = %q", got)
	}
}

func TestStreamEscapedPlaceholderSplitAtEveryPosition(t *testing.T) {
	full := bsl(`{"to":"^u003cEMAIL_1^u003e","text":"hello"}`)
	want := `{"to":"alice@example.fi","text":"hello"}`
	for cut := 0; cut <= len(full); cut++ {
		e, rec := newTestRelay(t, "EMAIL", "alice@example.fi")
		feed(t, e,
			toolEvent(0, full[:cut], ""),
			toolEvent(0, full[cut:], ""),
			toolEvent(0, ``, "tool_calls"),
			"data: [DONE]")
		got := streamedArguments(t, rec.Body.String())[0]
		if got != want || !json.Valid([]byte(got)) {
			t.Fatalf("cut %d: arguments = %q", cut, got)
		}
	}
}

func TestStreamEscapedPlaceholderOneByteAtATimeAndUnfinished(t *testing.T) {
	e, rec := newTestRelay(t, "EMAIL", "alice@example.fi")
	full := bsl(`{"to":"^u003cEMAIL_1^u003e"}`)
	for i := 0; i < len(full); i++ {
		feed(t, e, toolEvent(0, full[i:i+1], ""))
	}
	feed(t, e, toolEvent(0, ``, "tool_calls"), "data: [DONE]")
	if got := streamedArguments(t, rec.Body.String())[0]; got != `{"to":"alice@example.fi"}` {
		t.Errorf("arguments = %q", got)
	}

	// A tail that never completes comes out unchanged.
	e, rec = newTestRelay(t, "EMAIL", "alice@example.fi")
	unfinished := bsl(`{"to":"^u003cEMA`)
	feed(t, e, toolEvent(0, unfinished, ""), toolEvent(0, ``, "tool_calls"), "data: [DONE]")
	if got := streamedArguments(t, rec.Body.String())[0]; got != unfinished {
		t.Errorf("unfinished = %q", got)
	}
}

func TestSessionJSONScanHandlesAlias(t *testing.T) {
	sess := session.NewStore(0, nil).Get("s")
	ph := sess.Placeholder("EMAIL", "alice@example.fi")
	sess.Alias(ph, "EMAIL_1")
	if got := sess.RestoreJSON(bsl(`"EMAIL_1" "^u0045MAIL_1"`)); got != `"alice@example.fi" "alice@example.fi"` {
		t.Errorf("alias = %q", got)
	}
}

// argScrub cleans one arguments text and returns the result and the scrubber (with its session).
func argScrub(t *testing.T, args string) (string, *scrubber) {
	t.Helper()
	custom := []rules.Rule{
		{Name: "kw", Label: "WORD", Re: regexp.MustCompile(bsl(`K^x{e4}rki`))},
		{Name: "kwq", Label: "WORD", Re: regexp.MustCompile(`ab"cd`)},
	}
	rs := append(rules.Builtin(), custom...)
	s := newScrubber(rs, testSession(t))
	out := s.field(args, Segment{Message: 0, Part: -1, Field: FieldToolArguments, Call: 0})
	return out, s
}

func TestCleanEscapedArguments(t *testing.T) {
	tests := []struct {
		name string
		args string
		leak string // must not remain in the cleaned arguments
		orig string // decoded document the restore must give back
	}{
		{"email unicode escape", bsl(`{"to":"jan.virtanen^u0040example.fi"}`), "virtanen", `{"to":"jan.virtanen@example.fi"}`},
		{"email slash", bsl(`{"to":"jan.virtanen^u0040example.fi","u":"a^/b"}`), "virtanen", `{"to":"jan.virtanen@example.fi","u":"a/b"}`},
		{"keyword escaped letter", bsl(`{"w":"K^u00e4rki"}`), "rki", `{"w":"K` + "ä" + `rki"}`},
		{"keyword upper hex digit", bsl(`{"w":"K^u00E4rki"}`), "rki", `{"w":"K` + "ä" + `rki"}`},
		{"password with ampersand", bsl(`{"cmd":"password=abc^u0026def1ghi"}`), "def1ghi", `{"cmd":"password=abc&def1ghi"}`},
		{"password with backslashes", `{"cmd":"password=abc\\def1ghi"}`, "def1ghi", `{"cmd":"password=abc\\def1ghi"}`},
		{"keyword with quote", `{"w":"x ab\"cd y"}`, "cd", `{"w":"x ab\"cd y"}`},
		{"keyword with escaped quote", bsl(`{"w":"x ab^u0022cd y"}`), "cd", `{"w":"x ab\"cd y"}`},
		{"surrogate pair email", bsl(`{"to":"^ud83d^ude00 jan.virtanen^u0040example.fi"}`), "virtanen", `{"to":"` + "\U0001F600" + ` jan.virtanen@example.fi"}`},
		{"encoded quote around email", bsl(`{"to":"^u0022jan.virtanen^u0040example.fi^u0022"}`), "virtanen", `{"to":"\"jan.virtanen@example.fi\""}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			out, s := argScrub(t, tt.args)
			if strings.Contains(out, tt.leak) {
				t.Fatalf("cleaned arguments still hold %q: %s", tt.leak, out)
			}
			if !json.Valid([]byte(out)) {
				t.Fatalf("cleaned arguments are not valid JSON: %s", out)
			}
			if strings.Contains(out, "<<") {
				t.Errorf("placeholder inside a placeholder: %s", out)
			}
			var want, got any
			_ = json.Unmarshal([]byte(tt.orig), &want)
			restored := s.sess.RestoreJSON(out)
			if err := json.Unmarshal([]byte(restored), &got); err != nil {
				t.Fatalf("restored arguments do not parse: %v: %s", err, restored)
			}
			wb, _ := json.Marshal(want)
			gb, _ := json.Marshal(got)
			if string(wb) != string(gb) {
				t.Errorf("round trip = %s, want %s", gb, wb)
			}
			if s.hits != 1 {
				t.Errorf("hits = %d, want 1", s.hits)
			}
		})
	}
}

func TestCleanEscapedArgumentsWithoutMatchIsByteEqual(t *testing.T) {
	for _, args := range []string{
		bsl(`{"a":"caf^u00e9 \"x\" a^/b\n"}`),
		bsl(`{"a":"\\u0040 and ^ud83d^ude00"}`),
		`{"a":"\\u003cEMAIL_1\\u003e"}`,
	} {
		out, s := argScrub(t, args)
		if out != args || s.hits != 0 {
			t.Errorf("args %s became %s (hits %d)", args, out, s.hits)
		}
	}
}

func TestCleanArgumentsNotJSONStillCleaned(t *testing.T) {
	out, _ := argScrub(t, bsl(`to=jan.virtanen@example.fi ^u0040`))
	if strings.Contains(out, "virtanen") {
		t.Errorf("cleaned = %s", out)
	}
}

func TestCleanEscapedArgumentsKeepsOtherMatches(t *testing.T) {
	out, _ := argScrub(t, bsl(`{"a":"x^u0026y","b":"jan.virtanen@example.fi"}`))
	if strings.Contains(out, "virtanen") || !strings.Contains(out, `"x&y"`) {
		t.Errorf("cleaned = %s", out)
	}
}
