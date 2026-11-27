package session

import (
	"fmt"
	"sync"
	"testing"
	"time"
)

func TestAliasRestoresLikeThePlaceholder(t *testing.T) {
	s := NewStore(time.Minute, nil).Get("a")
	ph := s.Placeholder("EMAIL", "alice@example.fi")
	s.Alias(ph, "EMAIL_1")
	s.Alias("<NOPE_1>", "NOPE_1") // unknown placeholder: ignored
	if got := s.Restore("hi EMAIL_1 and " + ph + " and NOPE_1"); got != "hi alice@example.fi and alice@example.fi and NOPE_1" {
		t.Errorf("Restore = %q", got)
	}
	r := s.NewStreamRestorer()
	out := r.Write("to EMA") + r.Write("IL_1 ok") + r.Flush()
	if out != "to alice@example.fi ok" {
		t.Errorf("stream = %q", out)
	}
}

// clock is a test clock the test moves by hand.
type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newClock() *clock {
	return &clock{t: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
}

// fillSample runs the placeholder sequence used by several tests.
func fillSample(x *Session) {
	x.Placeholder("EMAIL", "a@b.com")
	x.Placeholder("EMAIL", "c@d.com")
	x.Placeholder("EMAIL", "a@b.com")
	x.Placeholder("IPV4", "10.0.0.1")
}

func TestPlaceholder(t *testing.T) {
	x := newSession()
	tests := []struct {
		label, original, want string
	}{
		{"EMAIL", "a@b.com", "<EMAIL_1>"},
		{"EMAIL", "c@d.com", "<EMAIL_2>"},
		{"EMAIL", "a@b.com", "<EMAIL_1>"},
		{"IPV4", "10.0.0.1", "<IPV4_1>"},
	}
	for _, tt := range tests {
		t.Run(tt.label+"/"+tt.original, func(t *testing.T) {
			if got := x.Placeholder(tt.label, tt.original); got != tt.want {
				t.Fatalf("Placeholder(%q, %q) = %q, want %q", tt.label, tt.original, got, tt.want)
			}
		})
	}
	if got := x.Len(); got != 3 {
		t.Fatalf("Len() = %d, want 3 distinct pairs", got)
	}
}

func TestRestore(t *testing.T) {
	tests := []struct {
		name  string
		setup func(x *Session)
		in    string
		want  string
	}{
		{
			name:  "known placeholders are substituted",
			setup: fillSample,
			in:    "Write to <EMAIL_1> or <EMAIL_2>; ip <IPV4_1>",
			want:  "Write to a@b.com or c@d.com; ip 10.0.0.1",
		},
		{
			name:  "unknown placeholder is left alone",
			setup: fillSample,
			in:    "<EMAIL_9> and <EMAIL_1>",
			want:  "<EMAIL_9> and a@b.com",
		},
		{
			name:  "text without placeholders is unchanged",
			setup: fillSample,
			in:    "no placeholders here",
			want:  "no placeholders here",
		},
		{
			name: "restore is single pass",
			setup: func(x *Session) {
				x.Placeholder("EMAIL", "<IPV4_1>")
				x.Placeholder("IPV4", "10.0.0.1")
			},
			in:   "<EMAIL_1>",
			want: "<IPV4_1>",
		},
		{
			name:  "empty session returns text unchanged",
			setup: func(x *Session) {},
			in:    "<EMAIL_1>",
			want:  "<EMAIL_1>",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			x := newSession()
			tt.setup(x)
			if got := x.Restore(tt.in); got != tt.want {
				t.Fatalf("Restore(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestGetReturnsSameSession(t *testing.T) {
	c := newClock()
	s := NewStore(10*time.Minute, c.now)

	first := s.Get("a")
	first.Placeholder("EMAIL", "a@b.com")
	c.advance(time.Minute)
	second := s.Get("a")

	if first != second {
		t.Fatal("Get(a) returned a different *Session while not expired")
	}
	if got := second.Restore("<EMAIL_1>"); got != "a@b.com" {
		t.Fatalf("mapping lost: Restore = %q", got)
	}
}

func TestGetNilClockUsesTimeNow(t *testing.T) {
	s := NewStore(time.Hour, nil)
	if x := s.Get("a"); x == nil {
		t.Fatal("Get returned nil")
	}
	if got := s.Len(); got != 1 {
		t.Fatalf("Store.Len() = %d, want 1", got)
	}
}

func TestTTLRefreshThenExpire(t *testing.T) {
	c := newClock()
	s := NewStore(10*time.Minute, c.now)
	s.Get("a").Placeholder("EMAIL", "a@b.com")

	c.advance(9 * time.Minute)
	if got := s.Get("a").Len(); got != 1 {
		t.Fatalf("after +9m Len() = %d, want 1", got)
	}

	c.advance(11 * time.Minute) // no Get in between
	if got := s.Get("a").Len(); got != 0 {
		t.Fatalf("after +11m Len() = %d, want 0", got)
	}
}

func TestPurge(t *testing.T) {
	c := newClock()
	s := NewStore(10*time.Minute, c.now)

	s.Get("old")
	c.advance(6 * time.Minute)
	s.Get("fresh")
	c.advance(5 * time.Minute) // "old" is now 11m idle, "fresh" is 5m idle

	if got := s.Purge(); got != 1 {
		t.Fatalf("Purge() = %d, want 1", got)
	}
	if got := s.Len(); got != 1 {
		t.Fatalf("Store.Len() = %d, want 1", got)
	}
}

func TestMaxSessionsEvictsOldest(t *testing.T) {
	c := newClock()
	s := NewStore(time.Hour, c.now)
	s.SetMaxSessions(3)
	for _, id := range []string{"a", "b", "c"} {
		s.Get(id)
		c.advance(time.Second)
	}
	s.Get("d")
	if got := s.Len(); got != 3 {
		t.Fatalf("Len() = %d, want 3", got)
	}
	s.mu.Lock()
	_, hasA := s.sessions["a"]
	_, hasD := s.sessions["d"]
	s.mu.Unlock()
	if hasA || !hasD {
		t.Fatalf("oldest not evicted: hasA=%v hasD=%v", hasA, hasD)
	}
}

func TestMaxSessionsPurgesExpiredFirst(t *testing.T) {
	c := newClock()
	s, err := NewStoreWithOptions(10*time.Minute, c.now, DefaultFormat, 3)
	if err != nil {
		t.Fatal(err)
	}
	s.Get("old1")
	s.Get("old2")
	c.advance(11 * time.Minute)
	s.Get("fresh")
	s.Get("new") // full: both expired go, fresh stays
	if got := s.Len(); got != 2 {
		t.Fatalf("Len() = %d, want 2", got)
	}
	s.mu.Lock()
	_, hasOld := s.sessions["old1"]
	_, hasFresh := s.sessions["fresh"]
	s.mu.Unlock()
	if hasOld || !hasFresh {
		t.Fatalf("expired not evicted first: hasOld=%v hasFresh=%v", hasOld, hasFresh)
	}
}

func TestDefaultMaxSessions(t *testing.T) {
	if got := NewStore(time.Hour, nil).max; got != 10000 {
		t.Fatalf("default max = %d, want 10000", got)
	}
}

func TestConcurrentPlaceholder(t *testing.T) {
	s := NewStore(time.Hour, nil)
	x := s.Get("a")

	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			x.Placeholder("EMAIL", fmt.Sprintf("u%d@x.com", i%5))
		}(i)
	}
	wg.Wait()

	if got := x.Len(); got != 5 {
		t.Fatalf("Len() = %d, want 5", got)
	}
}
