package proxy_test

import (
	"database/sql"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hyshys/internal/proxy"
	"hyshys/internal/store"
)

const chatBody = `{"model":"m","messages":[{"role":"user","content":"Mail jan@example.fi from 10.0.0.1"}]}`

// onlyEvent sends one live chat request and returns the single event it logged.
func onlyEvent(t *testing.T, h http.Handler, log *fakeLog) store.Event {
	t.Helper()
	do(t, h, http.MethodPost, "/v1/chat/completions", chatBody, map[string]string{"X-HysHys-Session": "s1"})
	events, _ := log.snapshot()
	if len(events) != 1 {
		t.Fatalf("events = %d, want 1", len(events))
	}
	return events[0]
}

func TestLiveEventErrorClasses(t *testing.T) {
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	t.Cleanup(slow.Close)

	tests := []struct {
		name     string
		upstream func(t *testing.T) string
		timeout  time.Duration // client timeout; zero keeps the default
		status   int           // wanted event status
		wantErr  string
	}{
		{"503 is upstream_5xx", func(t *testing.T) string { _, u := startUpstream(t, 503, `{}`); return u }, 0, 503, "upstream_5xx"},
		{"404 is upstream_4xx", func(t *testing.T) string { _, u := startUpstream(t, 404, `{}`); return u }, 0, 404, "upstream_4xx"},
		{"200 is ok", func(t *testing.T) string { _, u := startUpstream(t, 200, `{"choices":[]}`); return u }, 0, 200, ""},
		{"closed upstream is unreachable", closedURL, 0, 502, "upstream_unreachable"},
		{"slow upstream is a timeout", func(t *testing.T) string { return slow.URL }, 100 * time.Millisecond, 502, "upstream_timeout"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			log := &fakeLog{}
			o := options(tt.upstream(t), log)
			if tt.timeout > 0 {
				o.Client = &http.Client{Timeout: tt.timeout}
			}
			got := onlyEvent(t, proxy.NewLive(o), log)
			if got.Error != tt.wantErr {
				t.Errorf("Error = %q, want %q", got.Error, tt.wantErr)
			}
			if got.Status != tt.status {
				t.Errorf("Status = %d, want %d", got.Status, tt.status)
			}
		})
	}
}

// TestLiveEventUpstreamHost uses only local addresses; the upstream is never reached.
func TestLiveEventUpstreamHost(t *testing.T) {
	base := closedURL(t) // http://127.0.0.1:port
	host := strings.TrimPrefix(base, "http://")
	tests := []struct {
		name string
		base string
		want string
	}{
		{"host with port", base, host},
		{"user info is dropped", "http://user:secret@" + host + "/v1/", host},
		{"unparsable base gives empty host", "http://[::1", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			log := &fakeLog{}
			got := onlyEvent(t, proxy.NewLive(options(tt.base, log)), log)
			if got.Upstream != tt.want {
				t.Errorf("Upstream = %q, want %q", got.Upstream, tt.want)
			}
		})
	}
}

func TestLiveStreamingLogsNotImplemented(t *testing.T) {
	up, url := startUpstream(t, 200, `{}`)
	log := &fakeLog{}
	h := proxy.NewLive(options(url, log))

	body := `{"model":"m","stream":true,"messages":[{"role":"user","content":"hi"}]}`
	if rec := do(t, h, http.MethodPost, "/v1/chat/completions", body, nil); rec.Code != http.StatusNotImplemented {
		t.Fatalf("status = %d, want 501", rec.Code)
	}
	if n := len(up.requests()); n != 0 {
		t.Errorf("upstream calls = %d, want 0", n)
	}
	events, _ := log.snapshot()
	want := store.Event{Model: "m", Status: http.StatusNotImplemented, Error: "not_implemented", ErrorDetail: "streaming is not supported yet"}
	if len(events) != 1 || !sameRejectedEvent(events[0], want) {
		t.Errorf("events = %+v, want one 501 not_implemented event with no upstream", events)
	}
}

// sameRejectedEvent compares the fields a rejected request sets; timing is ignored.
func sameRejectedEvent(got, want store.Event) bool {
	return got.Client == want.Client && got.Model == want.Model && got.Status == want.Status &&
		got.Error == want.Error && got.ErrorDetail == want.ErrorDetail &&
		got.Upstream == "" && got.Hits == 0 && got.SessionID == "" && len(got.RuleHits) == 0
}

// TestLiveUpstreamErrorDetail: the event gets the upstream's own message, and the client gets the reply unchanged.
func TestLiveUpstreamErrorDetail(t *testing.T) {
	long := strings.Repeat("é", 300)
	tests := []struct {
		name       string
		status     int    // upstream status
		body       string // upstream body
		wantStatus int    // status the client and the event get
		wantErr    string
		wantDetail string
	}{
		{"OpenAI error.message", 404, `{"error":{"message":"model 'x' not found","type":"invalid_request_error"}}`, 404, "upstream_4xx", "model 'x' not found"},
		{"plain text body", 500, "upstream exploded\nsecond line", 500, "upstream_5xx", "upstream exploded second line"},
		{"Ollama error string", 400, `{"error":"bad"}`, 400, "upstream_4xx", "bad"},
		{"empty body is empty detail", 500, "", 500, "upstream_5xx", ""},
		{"error.message not a string falls back to the body", 400, `{"error":{"message":5}}`, 400, "upstream_4xx", `{"error":{"message":5}}`},
		{"long text is cut to 200 characters", 500, long, 500, "upstream_5xx", strings.Repeat("é", 200)},
		{"200 has no detail", 200, `{"choices":[]}`, 200, "", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, url := startUpstream(t, tt.status, tt.body)
			log := &fakeLog{}
			rec := do(t, proxy.NewLive(options(url, log)), http.MethodPost, "/v1/chat/completions", chatBody, nil)
			if rec.Code != tt.wantStatus || rec.Body.String() != tt.body {
				t.Errorf("client got %d %q, want %d and the upstream body unchanged", rec.Code, rec.Body.String(), tt.wantStatus)
			}
			events, _ := log.snapshot()
			if len(events) != 1 {
				t.Fatalf("events = %d, want 1", len(events))
			}
			if events[0].Status != tt.wantStatus || events[0].Error != tt.wantErr || events[0].ErrorDetail != tt.wantDetail {
				t.Errorf("event = status %d error %q detail %q; want %d %q %q",
					events[0].Status, events[0].Error, events[0].ErrorDetail, tt.wantStatus, tt.wantErr, tt.wantDetail)
			}
		})
	}
}

// TestLiveTransportErrorDetail: a failed forward gets a fixed detail that never contains the address.
func TestLiveTransportErrorDetail(t *testing.T) {
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	t.Cleanup(slow.Close)

	tests := []struct {
		name       string
		upstream   string
		timeout    time.Duration
		wantErr    string
		wantDetail string
	}{
		{"closed upstream", closedURL(t), 0, "upstream_unreachable", "connection to upstream failed"},
		{"slow upstream", slow.URL, 100 * time.Millisecond, "upstream_timeout", "timeout waiting for upstream"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			log := &fakeLog{}
			o := options(tt.upstream, log)
			if tt.timeout > 0 {
				o.Client = &http.Client{Timeout: tt.timeout}
			}
			got := onlyEvent(t, proxy.NewLive(o), log)
			if got.Error != tt.wantErr || got.ErrorDetail != tt.wantDetail || got.Status != http.StatusBadGateway {
				t.Errorf("event = status %d error %q detail %q", got.Status, got.Error, got.ErrorDetail)
			}
			if strings.Contains(got.ErrorDetail, "127.0.0.1") {
				t.Errorf("detail %q contains the address", got.ErrorDetail)
			}
		})
	}
}

// TestLiveRejectedRequestsAreLogged: each refused request is answered, logged once, and never forwarded.
// Every body contains a recognisable email; it must not appear in any field of the event.
func TestLiveRejectedRequestsAreLogged(t *testing.T) {
	const email = "jan@example.fi"
	tooLarge := `{"model":"m","messages":[{"role":"user","content":"` + email + ` ` + strings.Repeat("a", 11<<20) + `"}]}`
	tests := []struct {
		name       string
		body       string
		wantStatus int
		want       store.Event
	}{
		{"invalid JSON", `not json ` + email, 400,
			store.Event{Status: 400, Error: "rejected", ErrorDetail: "body is not valid JSON"}},
		{"empty messages", `{"model":"m","messages":[]}`, 400,
			store.Event{Model: "m", Status: 400, Error: "rejected", ErrorDetail: "messages missing or empty"}},
		{"messages missing", `{"model":"m","note":"` + email + `"}`, 400,
			store.Event{Status: 400, Error: "rejected", ErrorDetail: "messages missing or empty"}},
		{"messages with a null entry", `{"model":"m","messages":[null]}`, 400,
			store.Event{Status: 400, Error: "rejected", ErrorDetail: "messages contain an invalid entry"}},
		{"body too large", tooLarge, 413,
			store.Event{Status: 413, Error: "rejected", ErrorDetail: "body too large"}},
		{"streaming", `{"model":"m","stream":true,"messages":[{"role":"user","content":"` + email + `"}]}`, 501,
			store.Event{Model: "m", Status: 501, Error: "not_implemented", ErrorDetail: "streaming is not supported yet"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			up, url := startUpstream(t, 200, `{"choices":[]}`)
			log := &fakeLog{}
			rec := do(t, proxy.NewLive(options(url, log)), http.MethodPost, "/v1/chat/completions", tt.body, nil)
			if rec.Code != tt.wantStatus {
				t.Errorf("client status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if strings.Contains(rec.Body.String(), email) {
				t.Errorf("answer contains request text")
			}
			if n := len(up.requests()); n != 0 {
				t.Errorf("upstream calls = %d, want 0", n)
			}
			events, _ := log.snapshot()
			if len(events) != 1 || !sameRejectedEvent(events[0], tt.want) {
				t.Fatalf("events = %+v, want one event %+v", events, tt.want)
			}
			if strings.Contains(events[0].ErrorDetail+events[0].Error+events[0].Model+events[0].Client, email) {
				t.Errorf("event contains request text")
			}
		})
	}
}

// TestLiveRejectedRequestsStoreNoRequestText runs the rejected requests through the real store.
func TestLiveRejectedRequestsStoreNoRequestText(t *testing.T) {
	const email = "jan@example.fi"
	_, url := startUpstream(t, 200, `{"choices":[]}`)
	path := filepath.Join(t.TempDir(), "rejected.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { st.Close() })

	h := proxy.NewLive(options(url, st))
	for _, body := range []string{
		`not json ` + email,
		`{"model":"m","messages":[]}`,
		`{"model":"m","stream":true,"messages":[{"role":"user","content":"` + email + `"}]}`,
	} {
		do(t, h, http.MethodPost, "/v1/chat/completions", body, nil)
	}

	dump := dumpTables(t, path, "events", "event_rules")
	if strings.Contains(dump, email) {
		t.Errorf("stored rows contain request text:\n%s", dump)
	}
	if !strings.Contains(dump, "streaming is not supported yet") || !strings.Contains(dump, "body is not valid JSON") {
		t.Errorf("dump lacks the fixed details:\n%s", dump)
	}
}

// TestLiveEventStoresNoRequestText writes through the real store and dumps the event tables.
func TestLiveEventStoresNoRequestText(t *testing.T) {
	// The upstream sees only the cleaned request, so its own message never repeats request text.
	_, url := startUpstream(t, 500, `{"error":{"message":"upstream failed"}}`)
	path := filepath.Join(t.TempDir(), "live.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { st.Close() })

	h := proxy.NewLive(options(url, st))
	rec := do(t, h, http.MethodPost, "/v1/chat/completions", chatBody,
		map[string]string{"Authorization": "Bearer sk-secret-456", "X-HysHys-Client": "agentdesk"})
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500 passed through", rec.Code)
	}

	dump := dumpTables(t, path, "events", "event_rules")
	for _, secret := range []string{"jan@example.fi", "10.0.0.1", "sk-secret-456", "Mail", "Bearer"} {
		if strings.Contains(dump, secret) {
			t.Errorf("stored rows contain %q", secret)
		}
	}
	if !strings.Contains(dump, "upstream_5xx") || !strings.Contains(dump, "EMAIL") || !strings.Contains(dump, "upstream failed") {
		t.Errorf("dump lacks error class or rule label:\n%s", dump)
	}
}

// dumpTables returns every row of the named tables as text, read through a separate handle on path.
func dumpTables(t *testing.T, path string, tables ...string) string {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer db.Close()

	var b strings.Builder
	for _, table := range tables {
		rows, err := db.Query(fmt.Sprintf("SELECT * FROM %s", table))
		if err != nil {
			t.Fatalf("select %s: %v", table, err)
		}
		cols, _ := rows.Columns()
		for rows.Next() {
			vals := make([]sql.NullString, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				rows.Close()
				t.Fatalf("scan %s: %v", table, err)
			}
			for _, v := range vals {
				b.WriteString(v.String)
				b.WriteString("|")
			}
			b.WriteString("\n")
		}
		rows.Close()
	}
	return b.String()
}
