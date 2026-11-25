// Package session keeps, per session, the mapping between original values and
// placeholders such as <EMAIL_1>, so a reply from the LLM can be turned back
// into the original text. Everything lives in memory and expires after a TTL.
package session

import (
	"strings"
	"sync"
	"time"
)

// Store holds sessions by id. Sessions that have not been touched for the TTL
// are treated as gone and removed by Purge.
type Store struct {
	mu       sync.Mutex
	sessions map[string]*Session
	ttl      time.Duration
	now      func() time.Time
	format   string // placeholder template for new sessions; fixed after NewStore
}

// Session maps (label, original) pairs to placeholders and back.
type Session struct {
	mu            sync.Mutex
	expires       time.Time // guarded by the owning Store's mutex
	format        string    // placeholder template, fixed at creation
	prefix        string    // fixed text every placeholder starts with; "" when the format starts with a label
	byValue       map[pair]string
	byPlaceholder map[string]string
	counters      map[string]int
	replacer      *strings.Replacer // built from byPlaceholder by Restore; nil when stale (guarded by mu)
}

type pair struct {
	label    string
	original string
}

// NewStore returns an empty store whose sessions live for ttl after each Get and use DefaultFormat.
// A nil now means time.Now.
func NewStore(ttl time.Duration, now func() time.Time) *Store {
	if now == nil {
		now = time.Now
	}
	return &Store{
		sessions: make(map[string]*Session),
		ttl:      ttl,
		now:      now,
		format:   DefaultFormat,
	}
}

// NewStoreWithFormat is NewStore with a placeholder template (see ValidFormat). It fails for an invalid format.
func NewStoreWithFormat(ttl time.Duration, now func() time.Time, format string) (*Store, error) {
	if err := ValidFormat(format); err != nil {
		return nil, err
	}
	s := NewStore(ttl, now)
	s.format = format
	return s, nil
}

// Format returns the placeholder template of the store's sessions.
func (s *Store) Format() string {
	return s.format
}

// Get returns the session with the given id, creating an empty one if it does
// not exist or has expired. Every Get refreshes the session's expiry.
func (s *Store) Get(id string) *Session {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	x, ok := s.sessions[id]
	if !ok || !now.Before(x.expires) {
		x = newFormatSession(s.format)
		s.sessions[id] = x
	}
	x.expires = now.Add(s.ttl)
	return x
}

// Detached returns an empty session that the store does not keep, with the store's format. Dry runs use it,
// so their placeholders start at 1 and never touch a live session.
func (s *Store) Detached() *Session {
	return newFormatSession(s.format)
}

// Purge removes every expired session and returns how many were removed.
func (s *Store) Purge() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	removed := 0
	for id, x := range s.sessions {
		if !now.Before(x.expires) {
			delete(s.sessions, id)
			removed++
		}
	}
	return removed
}

// Len reports how many sessions are held, expired ones included until Purge.
func (s *Store) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.sessions)
}

// newSession returns an empty session with DefaultFormat.
func newSession() *Session {
	return newFormatSession(DefaultFormat)
}

func newFormatSession(format string) *Session {
	return &Session{
		format:        format,
		prefix:        fixedPrefix(format),
		byValue:       make(map[pair]string),
		byPlaceholder: make(map[string]string),
		counters:      make(map[string]int),
	}
}

// Placeholder returns the placeholder for original under label, such as
// <EMAIL_1>. The same pair always yields the same placeholder; a new pair gets
// the next number for its label.
func (x *Session) Placeholder(label, original string) string {
	x.mu.Lock()
	defer x.mu.Unlock()

	k := pair{label: label, original: original}
	if ph, ok := x.byValue[k]; ok {
		return ph
	}
	x.counters[label]++
	ph := Render(x.format, label, x.counters[label])
	x.byValue[k] = ph
	x.byPlaceholder[ph] = original
	x.replacer = nil
	return ph
}

// Restore replaces every known placeholder in text with its original value.
// The replacement is a single pass, so restored text is never scanned again.
// Unknown placeholders are left as they are.
func (x *Session) Restore(text string) string {
	// Every placeholder starts with the format's fixed prefix, so a text without it has nothing to restore.
	if x.prefix != "" && !strings.Contains(text, x.prefix) {
		return text
	}

	x.mu.Lock()
	if len(x.byPlaceholder) == 0 {
		x.mu.Unlock()
		return text
	}
	if x.replacer == nil {
		args := make([]string, 0, 2*len(x.byPlaceholder))
		for ph, original := range x.byPlaceholder {
			args = append(args, ph, original)
		}
		x.replacer = strings.NewReplacer(args...)
	}
	r := x.replacer
	x.mu.Unlock()

	// A strings.Replacer is safe for concurrent use, so the mutex is not held while replacing.
	return r.Replace(text)
}

// Len reports the number of distinct (label, original) pairs in the session.
func (x *Session) Len() int {
	x.mu.Lock()
	defer x.mu.Unlock()
	return len(x.byValue)
}
