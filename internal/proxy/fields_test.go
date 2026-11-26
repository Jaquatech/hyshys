package proxy_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"hyshys/internal/proxy"
)

const okReply = `{"id":"x","choices":[{"index":0,"message":{"role":"assistant","content":"ok"}}]}`

// liveFields returns a live handler (hint off) and the upstream it forwards to.
func liveFields(t *testing.T, reply string) (http.Handler, *fakeUpstream) {
	t.Helper()
	up, url := startUpstream(t, 200, reply)
	o := options(url, &fakeLog{})
	o.Hint = false
	return proxy.NewLive(o), up
}

func TestLiveScrubsOtherTextFields(t *testing.T) {
	tests := []struct {
		name string
		body string
		want string // substring the upstream body must contain
	}{
		{"user", `{"model":"m","user":"alice@example.fi","messages":[{"role":"user","content":"hi"}]}`, `"user":"<EMAIL_1>"`},
		{"name", `{"model":"m","messages":[{"role":"user","name":"alice@example.fi","content":"hi"}]}`, `"name":"EMAIL_1"`},
		{"tool arguments", `{"model":"m","messages":[{"role":"assistant","tool_calls":[{"id":"c1","type":"function","function":{"name":"send","arguments":"{\"to\":\"alice@example.fi\",\"n\":2}"}}]}]}`,
			`"arguments":"{\"to\":\"<EMAIL_1>\",\"n\":2}"`},
		{"function_call arguments", `{"model":"m","messages":[{"role":"assistant","function_call":{"name":"send","arguments":"{\"to\":\"alice@example.fi\"}"}}]}`,
			`"arguments":"{\"to\":\"<EMAIL_1>\"}"`},
		{"number user unchanged", `{"model":"m","user":12345,"messages":[{"role":"user","content":"hi"}]}`, `"user":12345`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h, up := liveFields(t, okReply)
			rec := do(t, h, http.MethodPost, "/v1/chat/completions", tt.body, nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			sent := up.requests()[0].body
			if !strings.Contains(sent, tt.want) {
				t.Errorf("upstream body lacks %s", tt.want)
			}
			if strings.Contains(sent, "alice@example.fi") {
				t.Errorf("upstream body still holds the email")
			}
		})
	}
}

func TestLiveToolArgumentsStayValidJSONAndShareThePlaceholder(t *testing.T) {
	h, up := liveFields(t, okReply)
	body := `{"model":"m","messages":[{"role":"user","content":"mail alice@example.fi"},{"role":"assistant","tool_calls":[{"id":"c1","type":"function","function":{"name":"send","arguments":"{\"to\":\"alice@example.fi\",\"n\":2}"}}]}]}`
	do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	var req struct {
		Messages []struct {
			Content   string `json:"content"`
			ToolCalls []struct {
				Function struct {
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"messages"`
	}
	if err := json.Unmarshal([]byte(up.requests()[0].body), &req); err != nil {
		t.Fatal(err)
	}
	if req.Messages[0].Content != "mail <EMAIL_1>" {
		t.Errorf("content = %q", req.Messages[0].Content)
	}
	args := req.Messages[1].ToolCalls[0].Function.Arguments
	if args != `{"to":"<EMAIL_1>","n":2}` || !json.Valid([]byte(args)) {
		t.Errorf("arguments = %q", args)
	}
}

func TestLiveNameAliasIsRestored(t *testing.T) {
	h, _ := liveFields(t, `{"choices":[{"index":0,"message":{"role":"assistant","content":"Hello EMAIL_1"}}]}`)
	body := `{"model":"m","messages":[{"role":"user","name":"alice@example.fi","content":"hi"}]}`
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	if got := replyContent(t, rec.Body.String()); got != "Hello alice@example.fi" {
		t.Errorf("reply = %q, want the alias restored", got)
	}
}

func TestLiveWithoutExtraFieldsBodyIsUnchanged(t *testing.T) {
	h, up := liveFields(t, okReply)
	body := `{"model":"m","messages":[{"role":"user","content":"Mail jan@example.fi"}]}`
	do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	want := `{"messages":[{"content":"Mail <EMAIL_1>","role":"user"}],"model":"m"}`
	if got := up.requests()[0].body; got != want {
		t.Errorf("upstream body = %s, want %s", got, want)
	}
}

func TestDebugRecordsFieldAndCall(t *testing.T) {
	log := &fakeLog{}
	up, url := startUpstream(t, 200, okReply)
	_ = up
	h := proxy.NewDebug(options(url, log))
	body := `{"model":"m","user":"bob@example.fi","messages":[{"role":"assistant","tool_calls":[{"id":"c1","function":{"name":"send","arguments":"{\"to\":\"alice@example.fi\"}"}}]}]}`
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	_, dbg := log.snapshot()
	if len(dbg) != 1 {
		t.Fatalf("debug events = %d", len(dbg))
	}
	if !strings.Contains(dbg[0].Cleaned, `<EMAIL_1>`) || strings.Contains(dbg[0].Cleaned, "alice@example.fi") {
		t.Errorf("cleaned does not hold the cleaned arguments")
	}
	var recs []struct {
		Message int    `json:"message"`
		Field   string `json:"field"`
		Call    *int   `json:"call"`
	}
	if err := json.Unmarshal([]byte(dbg[0].Matches), &recs); err != nil {
		t.Fatal(err)
	}
	if len(recs) != 2 {
		t.Fatalf("records = %d, want 2", len(recs))
	}
	if recs[0].Field != "tool_arguments" || recs[0].Call == nil || *recs[0].Call != 0 || recs[0].Message != 0 {
		t.Errorf("first record = %+v", recs[0])
	}
	if recs[1].Field != "user" || recs[1].Message != -1 || recs[1].Call != nil {
		t.Errorf("second record = %+v", recs[1])
	}
}
