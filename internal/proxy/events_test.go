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

func TestLiveStreamingLogsNotImplementedWithoutError(t *testing.T) {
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
	if len(events) != 1 || events[0].Status != http.StatusNotImplemented || events[0].Error != "" || events[0].Upstream == "" {
		t.Errorf("events = %+v, want one 501 event with no error", events)
	}
}

// TestLiveEventStoresNoRequestText writes through the real store and dumps the event tables.
func TestLiveEventStoresNoRequestText(t *testing.T) {
	_, url := startUpstream(t, 500, `{"error":"jan@example.fi sk-secret-456"}`)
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
	if !strings.Contains(dump, "upstream_5xx") || !strings.Contains(dump, "EMAIL") {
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
