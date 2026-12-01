package store

import (
	"fmt"
	"sync"
	"testing"
	"time"
)

func countRows(t *testing.T, s *Store, query string, args ...any) int {
	t.Helper()
	var n int
	if err := s.db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("count: %v", err)
	}
	return n
}

func TestEventQueueManyGoroutinesStoredOnce(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	const workers, each = 50, 40
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(w int) {
			defer wg.Done()
			for i := 0; i < each; i++ {
				n := w*each + i
				err := q.LogEvent(Event{
					SessionID: fmt.Sprintf("s%d", w), Client: fmt.Sprintf("c%d", n), Model: "m", Hits: n, Status: 200,
					RuleHits: []RuleHit{{Name: "email", Label: "EMAIL", Hits: n}, {Name: "ip", Label: "IP", Hits: n + 1}},
				})
				if err != nil {
					t.Errorf("LogEvent: %v", err)
				}
			}
		}(w)
	}
	wg.Wait()
	q.Flush()

	if got := countRows(t, s, `SELECT COUNT(*) FROM events`); got != workers*each {
		t.Fatalf("events = %d, want %d", got, workers*each)
	}
	if got := countRows(t, s, `SELECT COUNT(DISTINCT client) FROM events`); got != workers*each {
		t.Fatalf("distinct clients = %d, want %d", got, workers*each)
	}
	// Every event's hits belong to it: email hits = events.hits, ip hits = events.hits + 1.
	if got := countRows(t, s, `SELECT COUNT(*) FROM events e
		JOIN event_rules a ON a.event_id = e.id AND a.rule_name = 'email' AND a.hits = e.hits
		JOIN event_rules b ON b.event_id = e.id AND b.rule_name = 'ip' AND b.hits = e.hits + 1`); got != workers*each {
		t.Fatalf("events with their own hits = %d, want %d", got, workers*each)
	}
	if got := countRows(t, s, `SELECT COUNT(*) FROM event_rules`); got != workers*each*2 {
		t.Fatalf("event_rules = %d, want %d", got, workers*each*2)
	}
	q.Close()
}

func TestEventQueueDoesNotWaitForBusyConnection(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	tx, err := s.db.Begin() // holds the only connection
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- q.LogEvent(Event{Client: "c", Model: "m"}) }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("LogEvent: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("LogEvent waited for the busy connection")
	}
	tx.Rollback()
	q.Flush()
	if got := countRows(t, s, `SELECT COUNT(*) FROM events`); got != 1 {
		t.Fatalf("events = %d, want 1", got)
	}
	q.Close()
}

func TestEventQueueCloseWritesQueued(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 250; i++ {
		if err := q.LogEvent(Event{Client: "c", Model: "m", Hits: i}); err != nil {
			t.Fatal(err)
		}
	}
	tx.Rollback()
	q.Close()
	q.Close() // twice is fine
	if got := countRows(t, s, `SELECT COUNT(*) FROM events`); got != 250 {
		t.Fatalf("events after Close = %d, want 250", got)
	}
	// Ids increase in queue order.
	if got := countRows(t, s, `SELECT COUNT(*) FROM events WHERE id = hits + 1`); got != 250 {
		t.Fatalf("events in queue order = %d, want 250", got)
	}
}

func TestEventQueueLogEventRacingWithClose(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	var wg sync.WaitGroup
	for w := 0; w < 20; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 50; i++ {
				_ = q.LogEvent(Event{Client: "c", Model: "m"})
			}
		}()
	}
	time.Sleep(time.Millisecond)
	q.Close()
	wg.Wait()
	// Events logged after Close are written directly, so every call is stored.
	if got := countRows(t, s, `SELECT COUNT(*) FROM events`); got != 20*50 {
		t.Fatalf("events = %d, want %d", got, 20*50)
	}
}

func TestEventQueueLogAfterCloseWritesDirectly(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	q.Close()
	if err := q.LogEvent(Event{Client: "c"}); err != nil {
		t.Fatalf("LogEvent after Close: %v", err)
	}
	if got := countRows(t, s, `SELECT COUNT(*) FROM events`); got != 1 {
		t.Fatalf("events = %d, want 1", got)
	}
	q.Flush() // returns at once
}

func TestEventQueueKeepsQueueTime(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	queued := time.Now().Add(-time.Hour) // would not equal the write time
	if err := q.LogEvent(Event{Client: "c", TS: queued}); err != nil {
		t.Fatal(err)
	}
	tx.Rollback()
	q.Flush()
	var ts string
	if err := s.db.QueryRow(`SELECT ts FROM events`).Scan(&ts); err != nil {
		t.Fatal(err)
	}
	if want := queued.UTC().Format(timeLayout); ts != want {
		t.Fatalf("ts = %q, want %q", ts, want)
	}

	// Without TS the queue stamps the time of the call, not of the write.
	tx, err = s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now().UTC().Truncate(time.Second)
	if err := q.LogEvent(Event{Client: "d"}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(2100 * time.Millisecond)
	tx.Rollback()
	q.Flush()
	if err := s.db.QueryRow(`SELECT ts FROM events WHERE client = 'd'`).Scan(&ts); err != nil {
		t.Fatal(err)
	}
	got, err := time.Parse(timeLayout, ts)
	if err != nil {
		t.Fatal(err)
	}
	if got.After(start.Add(time.Second)) {
		t.Fatalf("ts %v is the write time, want about %v", got, start)
	}
	q.Close()
}

func TestEventQueueDataVersionUnchanged(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	v1, err := s.DataVersion()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		q.LogEvent(Event{Client: "c", RuleHits: []RuleHit{{Name: "email", Label: "EMAIL", Hits: 1}}})
	}
	q.Flush()
	v2, err := s.DataVersion()
	if err != nil {
		t.Fatal(err)
	}
	if v1 != v2 {
		t.Fatalf("DataVersion %d -> %d, want unchanged", v1, v2)
	}
	q.Close()
}

func TestEventQueueFailedBatchRetriedOneByOne(t *testing.T) {
	s, _ := openTemp(t)
	q := NewEventQueue(s)
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	// A rule hit for a missing rule name is fine; a NULL-violating field is not possible via Event, so make the
	// middle event fail through its session: a client value is NOT NULL only, so force failure with a trigger.
	if _, err := tx.Exec(`CREATE TRIGGER bad BEFORE INSERT ON events WHEN NEW.client = 'bad' BEGIN SELECT RAISE(ABORT, 'no'); END`); err != nil {
		t.Fatal(err)
	}
	for _, c := range []string{"a", "bad", "b"} {
		if err := q.LogEvent(Event{Client: c}); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	q.Flush()
	if got := countRows(t, s, `SELECT COUNT(*) FROM events WHERE client IN ('a','b')`); got != 2 {
		t.Fatalf("good events = %d, want 2", got)
	}
	if got := countRows(t, s, `SELECT COUNT(*) FROM events WHERE client = 'bad'`); got != 0 {
		t.Fatalf("bad event stored")
	}
	q.Close()
}

func BenchmarkEventLogParallel(b *testing.B) {
	for _, mode := range []string{"direct", "queued"} {
		b.Run(mode, func(b *testing.B) {
			s, err := Open(b.TempDir() + "/bench.db")
			if err != nil {
				b.Fatal(err)
			}
			defer s.Close()
			var log func(Event) error = s.LogEvent
			var q *EventQueue
			if mode == "queued" {
				q = NewEventQueue(s)
				log = q.LogEvent
			}
			ev := Event{SessionID: "s", Client: "c", Model: "m", Hits: 2, Status: 200, DurationMS: 5,
				RuleHits: []RuleHit{{Name: "email", Label: "EMAIL", Hits: 2}}}
			b.SetParallelism(50) // 50 goroutines per GOMAXPROCS
			b.ResetTimer()
			b.RunParallel(func(pb *testing.PB) {
				for pb.Next() {
					log(ev)
				}
			})
			if q != nil {
				q.Close() // the writing is part of the measurement
			}
		})
	}
}
