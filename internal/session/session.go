// Package session keeps, per session, the mapping between original values and
// placeholders such as <EMAIL_1>, so a reply from the LLM can be turned back
// into the original text. Everything lives in memory and expires after a TTL.
package session

import (
	"bytes"
	"encoding/json"
	"sort"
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
	max      int    // most sessions kept; 0 or less = unlimited
}

// DefaultMaxSessions is the session cap of stores made by NewStore.
const DefaultMaxSessions = 10000

// Session maps (label, original) pairs to placeholders and back.
type Session struct {
	mu            sync.Mutex
	expires       time.Time // guarded by the owning Store's mutex
	format        string    // placeholder template, fixed at creation
	prefix        string    // fixed text every placeholder starts with; "" when the format starts with a label
	byValue       map[pair]string
	byPlaceholder map[string]string
	counters      map[string]int
	index         *restoreIndex // built from byPlaceholder by Restore; nil when stale (guarded by mu)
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
		max:      DefaultMaxSessions,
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
		if !ok && s.max > 0 && len(s.sessions) >= s.max {
			s.makeRoom(now)
		}
		x = newFormatSession(s.format)
		s.sessions[id] = x
	}
	x.expires = now.Add(s.ttl)
	return x
}

// makeRoom frees one slot: it drops the expired sessions and, if the store is still full, the session with the
// oldest expiry. One pass over the map each, on the rare full path only. The caller holds s.mu.
func (s *Store) makeRoom(now time.Time) {
	for id, x := range s.sessions {
		if !now.Before(x.expires) {
			delete(s.sessions, id)
		}
	}
	if len(s.sessions) < s.max {
		return
	}
	oldestID := ""
	var oldest time.Time
	first := true
	for id, x := range s.sessions {
		if first || x.expires.Before(oldest) {
			oldestID, oldest, first = id, x.expires, false
		}
	}
	delete(s.sessions, oldestID)
}

// SetMaxSessions sets the most sessions the store keeps; 0 or less means no limit. Call it before use.
func (s *Store) SetMaxSessions(n int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.max = n
}

// NewStoreWithOptions is NewStoreWithFormat with a session cap (see DefaultMaxSessions; 0 or less means no limit).
func NewStoreWithOptions(ttl time.Duration, now func() time.Time, format string, maxSessions int) (*Store, error) {
	s, err := NewStoreWithFormat(ttl, now, format)
	if err != nil {
		return nil, err
	}
	s.max = maxSessions
	return s, nil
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
	x.index = nil
	return ph
}

// Alias makes alias restore to the same original as placeholder (for fields that cannot hold the placeholder's
// characters, such as a message name). It does nothing when placeholder is unknown or alias is empty or the same.
// An alias need not start with the format's prefix, so the prefix shortcut of Restore is switched off.
func (x *Session) Alias(placeholder, alias string) {
	x.mu.Lock()
	defer x.mu.Unlock()
	original, ok := x.byPlaceholder[placeholder]
	if !ok || alias == "" || alias == placeholder {
		return
	}
	if _, exists := x.byPlaceholder[alias]; exists {
		return
	}
	x.byPlaceholder[alias] = original
	x.prefix = ""
	x.index = nil
}

// Restore replaces every known placeholder in text with its original value.
// The replacement is a single pass, so restored text is never scanned again.
// Unknown placeholders are left as they are.
func (x *Session) Restore(text string) string {
	// Every placeholder starts with the format's fixed prefix, so a text without it has nothing to restore.
	if x.prefix != "" && !strings.Contains(text, x.prefix) {
		return text
	}
	return x.restoreWith(x.restoreIndex(), text)
}

// restoreIndex returns the current index, building it when a placeholder was added since the last build.
func (x *Session) restoreIndex() *restoreIndex {
	x.mu.Lock()
	defer x.mu.Unlock()
	if x.index == nil {
		x.index = buildIndex(x.byPlaceholder)
	}
	return x.index
}

// restoreWith replaces the placeholders in text using ix. An index is never changed once built, so it is
// safe to use without the mutex.
func (x *Session) restoreWith(ix *restoreIndex, text string) string {
	if ix.replacer == nil {
		return text
	}
	return ix.replacer.Replace(text)
}

// RestoreJSON is Restore for text that sits inside a JSON string, such as the arguments of a tool call: every
// original is escaped as JSON string content, so a value with a quote or backslash keeps the text valid JSON.
func (x *Session) RestoreJSON(text string) string {
	// A text without a backslash has no escapes, so the prefix decides; otherwise a placeholder may be written
	// with \uXXXX escapes and the prefix does not appear literally.
	if x.prefix != "" && !strings.Contains(text, x.prefix) && !strings.Contains(text, `\`) {
		return text
	}
	out, _ := x.restoreIndex().scanJSON(text, true)
	return out
}

// jsonEscape returns s escaped as the content of a JSON string (no quotes, no HTML escaping).
func jsonEscape(s string) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(s); err != nil {
		return s
	}
	out := bytes.TrimSuffix(buf.Bytes(), []byte("\n"))
	return string(out[1 : len(out)-1])
}

// restoreIndex is what Restore and the stream restorer need for one set of placeholders.
type restoreIndex struct {
	replacer *strings.Replacer // nil when the session has no placeholders
	// jsonEntries lists the placeholders longest first with their originals escaped for a JSON string; first holds
	// the bytes a placeholder can start with in JSON text (see scanJSON).
	jsonEntries []jsonEntry
	first       [256]bool
	// prefixes holds every proper prefix of every placeholder: the only text a stream may still have to hold back.
	prefixes map[string]struct{}
	maxLen   int // length in bytes of the longest placeholder
}

func buildIndex(byPlaceholder map[string]string) *restoreIndex {
	ix := &restoreIndex{prefixes: make(map[string]struct{})}
	if len(byPlaceholder) == 0 {
		return ix
	}
	// The generic replacer prefers the earlier argument when two keys match at one position, so the arguments
	// go in longest placeholder first (ties by string) and EMAIL_10 is never read as EMAIL_1 plus "0".
	phs := make([]string, 0, len(byPlaceholder))
	for ph := range byPlaceholder {
		phs = append(phs, ph)
	}
	sort.Slice(phs, func(i, j int) bool {
		if len(phs[i]) != len(phs[j]) {
			return len(phs[i]) > len(phs[j])
		}
		return phs[i] < phs[j]
	})
	args := make([]string, 0, 2*len(byPlaceholder))
	for _, ph := range phs {
		original := byPlaceholder[ph]
		args = append(args, ph, original)
		ix.jsonEntries = append(ix.jsonEntries, jsonEntry{ph: ph, escaped: jsonEscape(original)})
		if ph != "" {
			ix.first[ph[0]] = true
		}
		for i := 1; i < len(ph); i++ {
			ix.prefixes[ph[:i]] = struct{}{}
		}
		if len(ph) > ix.maxLen {
			ix.maxLen = len(ph)
		}
	}
	ix.replacer = strings.NewReplacer(args...)
	return ix
}

// holdLen returns the length in bytes of the longest suffix of text that is a proper prefix of a placeholder,
// 0 when there is none.
func (ix *restoreIndex) holdLen(text string) int {
	longest := min(len(text), ix.maxLen-1)
	for k := longest; k >= 1; k-- {
		if _, ok := ix.prefixes[text[len(text)-k:]]; ok {
			return k
		}
	}
	return 0
}

// Len reports the number of distinct (label, original) pairs in the session.
func (x *Session) Len() int {
	x.mu.Lock()
	defer x.mu.Unlock()
	return len(x.byValue)
}
