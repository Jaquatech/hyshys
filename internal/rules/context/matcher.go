// Package context finds keywords near a value (task eu04, 01-concept section 4). A Matcher is built once from
// keyword lists and answers Near for a window of text around a candidate; it never scans the whole text. Keywords
// and text are folded (see Fold), whole words only, and a field name from the structure of the text can stand in
// for a keyword (MatchName).
//
// Implementation: an Aho-Corasick automaton over the folded keywords, written here (no dependency). The
// alternative, one alternation RE2 per matcher on the folded window, was measured against it with 60 keywords on
// windows of about 70 bytes (BenchmarkNear and BenchmarkNearRegexp, i7-14700KF): the automaton needs about
// 1.3 us and no allocation per call, the regexp about 10.5 us and 6 allocations (it needs folded strings to
// run on, and RE2 runs its alternation at every position). The automaton also does not slow down as the
// keyword lists grow.
package context

import (
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Default and largest windows, in bytes before the value. The part after the value is half of it.
const (
	DefaultWindow = 48
	MaxWindow     = 512
)

// maxDistinct is the most distinct keywords NearN counts.
const maxDistinct = 4

// Matcher finds a fixed set of keywords. It is immutable after New and safe for concurrent use.
type Matcher struct {
	nodes   []node
	words   []string       // folded keyword by index
	orig    []string       // keyword as written, by index
	compact map[string]int // folded keyword without spaces -> index (for field names such as "steuerid")
	maxLen  int            // longest folded keyword, in bytes
}

type node struct {
	edges []edge
	fail  int32
	out   int32 // index of the keyword that ends here, -1 for none
	dict  int32 // nearest node on the fail chain with out >= 0, -1 for none
}

type edge struct {
	b  byte
	to int32
}

// New builds a Matcher from keyword lists (for example one per language). Keywords that fold to fewer than 2
// bytes are ignored, so are duplicates after folding.
func New(lists ...[]string) *Matcher {
	m := &Matcher{nodes: []node{{out: -1, dict: -1}}, compact: map[string]int{}}
	seen := map[string]bool{}
	for _, list := range lists {
		for _, k := range list {
			f := Fold(k)
			if len(f) < 2 || seen[f] {
				continue
			}
			seen[f] = true
			if len(f) > m.maxLen {
				m.maxLen = len(f)
			}
			idx := len(m.words)
			m.words = append(m.words, f)
			m.orig = append(m.orig, k)
			if c := strings.ReplaceAll(f, " ", ""); m.compact[c] == 0 {
				m.compact[c] = idx + 1
			}
			m.insert(f, int32(idx))
		}
	}
	m.link()
	return m
}

// Len is the number of distinct keywords.
func (m *Matcher) Len() int { return len(m.words) }

func (m *Matcher) step(n int32, b byte) (int32, bool) {
	for _, e := range m.nodes[n].edges {
		if e.b == b {
			return e.to, true
		}
	}
	return 0, false
}

func (m *Matcher) insert(w string, idx int32) {
	cur := int32(0)
	for i := 0; i < len(w); i++ {
		next, ok := m.step(cur, w[i])
		if !ok {
			m.nodes = append(m.nodes, node{out: -1, dict: -1})
			next = int32(len(m.nodes) - 1)
			m.nodes[cur].edges = append(m.nodes[cur].edges, edge{w[i], next})
		}
		cur = next
	}
	m.nodes[cur].out = idx
}

// link computes the failure and dictionary links breadth first.
func (m *Matcher) link() {
	queue := make([]int32, 0, len(m.nodes))
	for _, e := range m.nodes[0].edges {
		queue = append(queue, e.to) // depth one: fail is the root (0)
	}
	for len(queue) > 0 {
		n := queue[0]
		queue = queue[1:]
		for _, e := range m.nodes[n].edges {
			f := m.nodes[n].fail
			for {
				if to, ok := m.step(f, e.b); ok {
					m.nodes[e.to].fail = to
					break
				}
				if f == 0 {
					m.nodes[e.to].fail = 0
					break
				}
				f = m.nodes[f].fail
			}
			if fl := m.nodes[e.to].fail; m.nodes[fl].out >= 0 {
				m.nodes[e.to].dict = fl
			} else {
				m.nodes[e.to].dict = m.nodes[fl].dict
			}
			queue = append(queue, e.to)
		}
	}
}

// scan runs the automaton over buf and calls visit for every keyword occurrence with its index and the index of
// its last byte in buf. visit returns false to stop.
func (m *Matcher) scan(buf []byte, visit func(idx, last int) bool) {
	s := int32(0)
	for i := 0; i < len(buf); i++ {
		b := buf[i]
		for {
			if to, ok := m.step(s, b); ok {
				s = to
				break
			}
			if s == 0 {
				break
			}
			s = m.nodes[s].fail
		}
		for n := s; n > 0; n = m.nodes[n].dict {
			if m.nodes[n].out >= 0 && !visit(int(m.nodes[n].out), i) {
				return
			}
		}
	}
}

// foldBuf is the room a folded region normally needs (window plus sentinels, with a little for ß and æ).
const foldBuf = 320

// hit is the nearest keyword found so far in the regions of one call.
type hit struct {
	idx      int
	distance int
	have     bool
	distinct [maxDistinct]int
	n        int
}

func (h *hit) add(idx, distance int) {
	if !h.have || distance < h.distance {
		h.have, h.idx, h.distance = true, idx, distance
	}
	for i := 0; i < h.n; i++ {
		if h.distinct[i] == idx {
			return
		}
	}
	if h.n < maxDistinct {
		h.distinct[h.n] = idx
		h.n++
	}
}

// edgeByte is the sentinel for a word byte just outside a region: it is not a space, so a keyword that touches
// it is not a whole word.
const edgeByte = 1

func sentinel(r rune, ok bool) byte {
	if ok && isWord(r) {
		return edgeByte
	}
	return ' '
}

// region folds text[lo:hi] into buf with sentinels that tell whether the neighbours are word characters, and
// reports every whole-word keyword in it. after says which side of the value the region is on, to measure the
// distance: bytes between the keyword and the value edge (start for a region before, end for one after).
func (m *Matcher) region(text string, lo, hi, at int, after bool, limit int, h *hit) {
	if lo >= hi {
		return
	}
	var bufArr [foldBuf]byte
	var posArr [foldBuf]int32
	var left, right rune
	var lok, rok bool
	if lo > 0 {
		left, _ = utf8.DecodeLastRuneInString(text[:lo])
		lok = true
	}
	if hi < len(text) {
		right, _ = utf8.DecodeRuneInString(text[hi:])
		rok = true
	}
	buf := append(bufArr[:0], sentinel(left, lok))
	pos := append(posArr[:0], int32(lo))
	buf, pos = foldAppend(buf, pos, text[lo:hi], lo)
	if buf[len(buf)-1] != ' ' {
		// the region ends in a word: the right neighbour decides whether that is a boundary
		buf = append(buf, sentinel(right, rok))
		pos = append(pos, int32(hi))
	}
	m.scan(buf, func(idx, last int) bool {
		first := last - len(m.words[idx]) + 1
		if first < 1 || last+1 >= len(buf) || buf[first-1] != ' ' || buf[last+1] != ' ' {
			return true
		}
		var d int
		if after {
			d = int(pos[first]) - at
		} else {
			d = at - int(pos[last+1])
		}
		if d < 0 {
			d = 0
		}
		if d <= limit {
			h.add(idx, d)
		}
		return true
	})
}

// bounds returns the byte range around [start, end) that Near reads: window bytes before the value and window/2
// after it, plus room for one keyword on each side (the window limits the gap between keyword and value, so a
// long keyword at the edge still counts). It never passes the line the value is on and is cut to whole
// characters.
func (m *Matcher) bounds(text string, start, end, window int) (lo, hi int) {
	room := 2*m.maxLen + 2 // a keyword in the original text is at most twice as long as its folded form
	lo = start - window - room
	if lo < 0 {
		lo = 0
	}
	if i := strings.LastIndexByte(text[lo:start], '\n'); i >= 0 {
		lo += i + 1
	}
	for lo < start && !utf8.RuneStart(text[lo]) {
		lo++
	}
	hi = end + window/2 + room
	if hi > len(text) {
		hi = len(text)
	}
	if i := strings.IndexByte(text[end:hi], '\n'); i >= 0 {
		hi = end + i
	}
	for hi > end && hi < len(text) && !utf8.RuneStart(text[hi]) {
		hi--
	}
	return lo, hi
}

// Near looks for a keyword in the window around text[start:end]: up to window bytes before the value and half
// of that after it (0 means DefaultWindow), on the value's own line. It returns the nearest keyword as written
// in the list and the number of bytes between it and the value.
func (m *Matcher) Near(text string, start, end, window int) (bool, string, int) {
	return m.NearN(text, start, end, window, 1)
}

// NearN is Near that needs n distinct keywords in the window (n up to 4; the returned keyword is the nearest).
func (m *Matcher) NearN(text string, start, end, window, n int) (bool, string, int) {
	if len(m.words) == 0 || start < 0 || end > len(text) || start > end {
		return false, "", 0
	}
	if n < 1 {
		n = 1
	}
	if window <= 0 {
		window = DefaultWindow
	}
	if window > MaxWindow {
		window = MaxWindow
	}
	lo, hi := m.bounds(text, start, end, window)
	var h hit
	m.region(text, lo, start, start, false, window, &h)
	m.region(text, end, hi, end, true, window/2, &h)
	if !h.have || h.n < n {
		return false, "", 0
	}
	return true, m.orig[h.idx], h.distance
}

// MatchName reports whether a field name (a JSON key, a column header, a tag) is, or contains as whole words, a
// keyword. camelCase is split ("steuerId" is "steuer id"), and a name equal to a keyword without its separators
// ("steuerid" for "steuer-id") matches too. It returns the keyword as written.
func (m *Matcher) MatchName(name string) (string, bool) {
	if len(m.words) == 0 || name == "" || len(name) > 200 {
		return "", false
	}
	var split strings.Builder
	split.Grow(len(name) + 4)
	var prev rune
	for _, r := range name {
		if unicode.IsUpper(r) && unicode.IsLower(prev) {
			split.WriteByte(' ')
		}
		split.WriteRune(r)
		prev = r
	}
	var bufArr [foldBuf]byte
	var posArr [foldBuf]int32
	buf := append(bufArr[:0], ' ')
	pos := append(posArr[:0], 0)
	buf, pos = foldAppend(buf, pos, split.String(), 0)
	if buf[len(buf)-1] != ' ' {
		buf = append(buf, ' ')
	}
	found := -1
	m.scan(buf, func(idx, last int) bool {
		first := last - len(m.words[idx]) + 1
		if buf[first-1] == ' ' && buf[last+1] == ' ' {
			found = idx
			return false
		}
		return true
	})
	if found < 0 {
		folded := strings.TrimSpace(string(buf))
		if i := m.compact[strings.ReplaceAll(folded, " ", "")]; i > 0 {
			found = i - 1
		}
	}
	if found < 0 {
		return "", false
	}
	return m.orig[found], true
}

// Keywords returns the keywords as written, sorted, for display.
func (m *Matcher) Keywords() []string {
	out := append([]string(nil), m.orig...)
	sort.Strings(out)
	return out
}
