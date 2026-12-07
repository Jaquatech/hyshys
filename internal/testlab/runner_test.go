package testlab

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	secretAuth = "Bearer sk-test-secret-AUTH-value"
	secretKey  = "hh_secret_KEY_value"
)

type seenReq struct {
	path, msgID, auth, key string
	body                   map[string]any
}

// fakeRelay stands in for the relay listener and records what it gets.
func fakeRelay(t *testing.T, status int) (*httptest.Server, func() []seenReq) {
	t.Helper()
	var mu sync.Mutex
	var seen []seenReq
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var body map[string]any
		json.Unmarshal(b, &body)
		mu.Lock()
		seen = append(seen, seenReq{r.URL.Path, r.Header.Get("X-Testlab-Msg-Id"), r.Header.Get("Authorization"),
			r.Header.Get("X-HysHys-Key"), body})
		mu.Unlock()
		w.WriteHeader(status)
	}))
	t.Cleanup(srv.Close)
	return srv, func() []seenReq {
		mu.Lock()
		defer mu.Unlock()
		return append([]seenReq(nil), seen...)
	}
}

func call(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func startBody(route string, perMin, total int) string {
	b, _ := json.Marshal(map[string]any{
		"route": route, "message": json.RawMessage(`{"id":"","mail":"a@b.c","n":1}`), "id_field": "id",
		"fields":     []map[string]any{{"path": "mail", "type": "email"}},
		"per_minute": perMin, "total": total, "seed": 5,
		"authorization": secretAuth, "key": secretKey,
	})
	return string(b)
}

func waitState(t *testing.T, r *Runner, want string) Status {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if st := r.Status(); st.State == want {
			return st
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("state never became %s: %+v", want, r.Status())
	return Status{}
}

func TestJobSendsAndRecordsTruth(t *testing.T) {
	srv, seen := fakeRelay(t, 200)
	r := NewRunner(srv.URL)
	h := r.Handler()

	if rec := call(t, h, "POST", "/testlab/start", startBody("orders", 600, 3)); rec.Code != http.StatusAccepted {
		t.Fatalf("start = %d %s", rec.Code, rec.Body)
	}
	st := waitState(t, r, StateDone)
	if st.Sent != 3 || st.OK != 3 || st.Failed != 0 || st.LastStatus != 200 {
		t.Errorf("status = %+v", st)
	}
	got := seen()
	if len(got) != 3 {
		t.Fatalf("relay got %d requests", len(got))
	}
	for i, g := range got {
		if g.path != "/r/orders" || g.auth != secretAuth || g.key != secretKey {
			t.Errorf("request %d: path %q, headers not passed as given", i, g.path)
		}
		if g.msgID == "" || g.body["id"] != g.msgID {
			t.Errorf("request %d: header id %q, body id %v", i, g.msgID, g.body["id"])
		}
	}

	status := call(t, h, "GET", "/testlab/status", "").Body.String()
	truth := call(t, h, "GET", "/testlab/truth", "")
	if truth.Header().Get("Content-Type") != "text/csv; charset=utf-8" {
		t.Errorf("content type = %q", truth.Header().Get("Content-Type"))
	}
	for name, text := range map[string]string{"status": status, "truth": truth.Body.String()} {
		if strings.Contains(text, "secret") {
			t.Errorf("%s holds a header value", name)
		}
	}
	lines := strings.Split(strings.TrimSpace(truth.Body.String()), "\n")
	if lines[0] != "msg_id,field,generator,value,http_status" || len(lines) != 4 {
		t.Fatalf("truth = %q", truth.Body.String())
	}
	if !strings.HasPrefix(lines[1], got[0].msgID+",mail,email,") || !strings.HasSuffix(lines[1], ",200") {
		t.Errorf("first row = %q", lines[1])
	}
	if !strings.Contains(lines[1], got[0].body["mail"].(string)) {
		t.Errorf("truth value is not the value sent")
	}
}

func TestFailuresAreCounted(t *testing.T) {
	srv, _ := fakeRelay(t, 422)
	r := NewRunner(srv.URL)
	if _, err := r.Start(mustStart(t, startBody("x", 600, 2))); err != nil {
		t.Fatal(err)
	}
	st := waitState(t, r, StateDone)
	if st.OK != 0 || st.Failed != 2 || st.LastStatus != 422 {
		t.Errorf("status = %+v", st)
	}
}

func mustStart(t *testing.T, body string) StartRequest {
	t.Helper()
	var sr StartRequest
	if err := json.Unmarshal([]byte(body), &sr); err != nil {
		t.Fatal(err)
	}
	return sr
}

func TestOneJobAtATimeAndStop(t *testing.T) {
	srv, _ := fakeRelay(t, 200)
	r := NewRunner(srv.URL)
	h := r.Handler()
	// 1 message a minute: the second one would come after 60 s.
	if rec := call(t, h, "POST", "/testlab/start", startBody("slow", 1, 5)); rec.Code != http.StatusAccepted {
		t.Fatalf("start = %d", rec.Code)
	}
	if rec := call(t, h, "POST", "/testlab/start", startBody("slow", 1, 5)); rec.Code != http.StatusConflict {
		t.Errorf("second start = %d, want 409", rec.Code)
	}
	// The first send runs in a goroutine: wait for it so Stop cannot cancel it before it happens.
	deadline := time.Now().Add(5 * time.Second)
	for r.Status().Sent < 1 {
		if time.Now().After(deadline) {
			t.Fatalf("first message never sent: %+v", r.Status())
		}
		time.Sleep(10 * time.Millisecond)
	}
	began := time.Now()
	rec := call(t, h, "POST", "/testlab/stop", "")
	if rec.Code != http.StatusOK || time.Since(began) > 2*time.Second {
		t.Errorf("stop = %d after %v", rec.Code, time.Since(began))
	}
	st := r.Status()
	if st.State != StateStopped || st.Sent < 1 || st.Sent >= 5 {
		t.Errorf("status after stop = %+v", st)
	}
	if rec := call(t, h, "POST", "/testlab/start", startBody("slow", 600, 1)); rec.Code != http.StatusAccepted {
		t.Errorf("start after stop = %d %s", rec.Code, rec.Body)
	}
	waitState(t, r, StateDone)
	// Stop with nothing running is harmless.
	if rec := call(t, h, "POST", "/testlab/stop", ""); rec.Code != http.StatusOK {
		t.Errorf("idle stop = %d", rec.Code)
	}
}

func TestRelayOff(t *testing.T) {
	r := NewRunner(RelayBase(""))
	rec := call(t, r.Handler(), "POST", "/testlab/start", startBody("x", 10, 1))
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "relay") {
		t.Errorf("start = %d %s", rec.Code, rec.Body)
	}
}

func TestStartValidation(t *testing.T) {
	srv, _ := fakeRelay(t, 200)
	h := NewRunner(srv.URL).Handler()
	for name, body := range map[string]string{
		"not json":   `{`,
		"unknown":    `{"route":"x","bogus":1}`,
		"rate":       startBody("x", 601, 1),
		"newline":    strings.Replace(startBody("x", 10, 1), "hh_secret_KEY_value", `a\nb`, 1),
		"empty case": `{}`,
	} {
		rec := call(t, h, "POST", "/testlab/start", body)
		if name == "unknown" {
			// Unknown fields are tolerated; the case is still incomplete.
			if rec.Code != http.StatusBadRequest {
				t.Errorf("%s: %d", name, rec.Code)
			}
			continue
		}
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: start = %d, want 400", name, rec.Code)
		}
		if strings.Contains(rec.Body.String(), "secret") {
			t.Errorf("%s: error echoes a header value", name)
		}
	}
}

func TestPreviewAndGenerators(t *testing.T) {
	h := NewRunner("").Handler() // preview works with the relay off
	rec := call(t, h, "POST", "/testlab/preview", startBody("x", 5000, 99999))
	if rec.Code != http.StatusOK {
		t.Fatalf("preview = %d %s", rec.Code, rec.Body)
	}
	var out struct {
		MsgID   string `json:"msg_id"`
		Message map[string]any
		Values  []Record
	}
	json.Unmarshal(rec.Body.Bytes(), &out)
	if out.Message["id"] != out.MsgID || len(out.Values) != 1 || out.Values[0].Field != "mail" {
		t.Errorf("preview = %s", rec.Body)
	}
	if strings.Contains(rec.Body.String(), "secret") {
		t.Error("preview echoes a header value")
	}

	rec = call(t, h, "GET", "/testlab/generators", "")
	var gens struct{ Generators []Info }
	json.Unmarshal(rec.Body.Bytes(), &gens)
	if rec.Code != 200 || len(gens.Generators) < 25 {
		t.Errorf("generators = %d %d", rec.Code, len(gens.Generators))
	}
	if rec := call(t, h, "GET", "/testlab/status", ""); !strings.Contains(rec.Body.String(), `"idle"`) {
		t.Errorf("fresh status = %s", rec.Body)
	}
	if rec := call(t, h, "GET", "/testlab/truth", ""); rec.Code != 200 || !strings.HasPrefix(rec.Body.String(), "msg_id,") {
		t.Errorf("empty truth = %d %q", rec.Code, rec.Body)
	}
}

func TestRelayBase(t *testing.T) {
	for in, want := range map[string]string{
		"": "", "127.0.0.1:8792": "http://127.0.0.1:8792", ":8792": "http://127.0.0.1:8792",
		"0.0.0.0:9": "http://127.0.0.1:9", "[::]:9": "http://[::1]:9", "[::1]:9": "http://[::1]:9",
	} {
		if got := RelayBase(in); got != want {
			t.Errorf("RelayBase(%q) = %q, want %q", in, got, want)
		}
	}
}
