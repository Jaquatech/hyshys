package store

import (
	"log"
	"sync"
	"time"
)

const (
	// EventQueueSize is how many events wait for the writer before LogEvent blocks.
	EventQueueSize = 1000
	// EventBatchSize is the most events the writer puts in one transaction.
	EventBatchSize = 100
)

// queued is one queue item: an event, or a flush marker (done set, closed once earlier events are written).
type queued struct {
	ev   Event
	done chan struct{}
}

// EventQueue logs events off the request path. LogEvent puts the event on a bounded queue and returns; one writer
// goroutine writes them, several per transaction when several are waiting, on the Store's single connection.
// Events still queued when the process is killed are lost. LogDebug stays synchronous.
type EventQueue struct {
	s *Store

	mu     sync.RWMutex // read-locked by senders, write-locked by Close
	closed bool
	ch     chan queued
	done   chan struct{} // closed when the writer has stopped
	once   sync.Once
}

// NewEventQueue starts the writer for s. Call Close before closing s.
func NewEventQueue(s *Store) *EventQueue {
	q := &EventQueue{s: s, ch: make(chan queued, EventQueueSize), done: make(chan struct{})}
	go q.run()
	return q
}

// LogEvent queues e with the current time as its ts (unless e.TS is set). It waits only while the queue is full.
// After Close it writes directly and returns that write's error.
func (q *EventQueue) LogEvent(e Event) error {
	if e.TS.IsZero() {
		e.TS = time.Now()
	}
	if !q.send(queued{ev: e}) {
		return q.s.LogEvent(e)
	}
	return nil
}

// LogDebug writes a debug payload synchronously.
func (q *EventQueue) LogDebug(d DebugEvent) error { return q.s.LogDebug(d) }

// Flush returns once every event queued before the call is written (or skipped). It returns at once after Close.
func (q *EventQueue) Flush() {
	m := queued{done: make(chan struct{})}
	if q.send(m) {
		<-m.done
	}
}

// Close stops accepting events, writes everything queued and stops the writer. Safe to call more than once and
// while other goroutines call LogEvent.
func (q *EventQueue) Close() error {
	q.once.Do(func() {
		q.mu.Lock() // waits for senders blocked on a full queue; the writer keeps draining meanwhile
		q.closed = true
		close(q.ch)
		q.mu.Unlock()
	})
	<-q.done
	return nil
}

// send queues m; false when the queue is closed.
func (q *EventQueue) send(m queued) bool {
	q.mu.RLock()
	defer q.mu.RUnlock()
	if q.closed {
		return false
	}
	q.ch <- m
	return true
}

func (q *EventQueue) run() {
	defer close(q.done)
	for first := range q.ch {
		batch := []queued{first}
	fill:
		for len(batch) < EventBatchSize {
			select {
			case m, ok := <-q.ch:
				if !ok {
					break fill
				}
				batch = append(batch, m)
			default:
				break fill
			}
		}
		q.write(batch)
	}
}

// write stores the events of batch in one transaction. If that fails, each event is tried alone; one that still
// fails is skipped with a log line that holds no request content. Flush markers are released at the end.
func (q *EventQueue) write(batch []queued) {
	events := make([]Event, 0, len(batch))
	for _, m := range batch {
		if m.done == nil {
			events = append(events, m.ev)
		}
	}
	if len(events) > 0 {
		if err := q.s.LogEvents(events); err != nil && len(events) > 1 {
			for _, e := range events {
				if err := q.s.LogEvent(e); err != nil {
					log.Printf("store: event skipped: %v", err)
				}
			}
		} else if err != nil {
			log.Printf("store: event skipped: %v", err)
		}
	}
	for _, m := range batch {
		if m.done != nil {
			close(m.done)
		}
	}
}
