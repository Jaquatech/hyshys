package rules

import (
	_ "embed"
	"encoding/base64"
	"regexp"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/tiktoken-go/tokenizer"

	"hyshys/internal/rules/context"
)

// Post rules that find secrets in formats no pattern rule knows (st03). A random string needs many tokens for its
// length, so a candidate with fewer than minCharsPerToken characters per o200k_base token is flagged. Both rules are
// built in, stage post and seeded off:
//   - secret_unknown (strict) also needs a key word within cueWindow bytes before the candidate;
//   - secret_unknown_any (loose) does not.
//
// Both flag base64 that decodes to readable text. The match is the candidate span only. A candidate may hold the
// symbols ! # $ % ^ & * @ ~ (st04b): such a run is masked whole, so a password is not left half visible.

//go:embed data/secret_cues.txt
var secretCuesFile string

const (
	minCandidate     = 12  // characters
	minCharsPerToken = 2.0 // below this a candidate is flagged
	cueWindow        = 40  // bytes before the candidate
	minBase64Bytes   = 16
)

var (
	candidateClass = func() (t [256]bool) {
		for c := 'a'; c <= 'z'; c++ {
			t[c], t[c-'a'+'A'] = true, true
		}
		for c := '0'; c <= '9'; c++ {
			t[c] = true
		}
		for _, c := range "+/_-." {
			t[c] = true
		}
		return
	}()

	secretCues = context.New(readCues())

	// The vocabulary is loaded on first use: the proxy pays for it only when one of the rules is switched on.
	codecOnce sync.Once
	tokCodec  tokenizer.Codec

	uuidRe = regexp.MustCompile(`^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$`)
	// candidateRe describes the candidates (shown for the rules; they use the hand-written scan below).
	candidateRe = regexp.MustCompile(`[A-Za-z0-9+/_.\-!#$%^&*@~]{12,}`)
)

func readCues() []string {
	var out []string
	seen := map[string]bool{}
	for _, line := range strings.Split(secretCuesFile, "\n") {
		w := strings.TrimSpace(line)
		if w == "" || strings.HasPrefix(w, "#") || seen[w] {
			continue
		}
		seen[w] = true
		out = append(out, w)
	}
	return out
}

func secretCodec() tokenizer.Codec {
	codecOnce.Do(func() {
		if c, err := tokenizer.Get(tokenizer.O200kBase); err == nil {
			tokCodec = c
		}
	})
	return tokCodec
}

// charsPerToken returns characters per token of s, or 0 when the tokenizer is not available.
func charsPerToken(s string) float64 {
	c := secretCodec()
	if c == nil {
		return 0
	}
	n, err := c.Count(s)
	if err != nil || n == 0 {
		return 0
	}
	return float64(utf8.RuneCountInString(s)) / float64(n)
}

// cueBefore reports whether a key word stands within cueWindow bytes before start, on the same line.
func cueBefore(text string, start int) bool {
	lo := max(0, start-cueWindow)
	for lo < start && !utf8.RuneStart(text[lo]) {
		lo++
	}
	// A cut through a word must not leave a word tail ("monkey" -> "key"): move on to the next separator.
	if lo > 0 && lo < start && isWordByte(text[lo]) && isWordByte(text[lo-1]) {
		for lo < start && isWordByte(text[lo]) {
			lo++
		}
	}
	if lo >= start {
		return false
	}
	sub := text[lo:start]
	ok, _, _ := secretCues.Near(sub, len(sub), len(sub), cueWindow)
	return ok
}

func isWordByte(c byte) bool {
	return c >= 0x80 || c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z'
}

func isHex(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	return true
}

// base64Text reports whether s is valid unpadded base64 of at least minBase64Bytes bytes that are mostly printable.
func base64Text(s string) bool {
	if len(s) < (minBase64Bytes*4+2)/3 || len(s)%4 == 1 {
		return false
	}
	var enc *base64.Encoding
	switch {
	case !strings.ContainsAny(s, "-_"):
		enc = base64.RawStdEncoding
	case !strings.ContainsAny(s, "+/"):
		enc = base64.RawURLEncoding
	default:
		return false
	}
	var buf [96]byte // most candidates fit: no allocation
	dst := buf[:]
	if n := enc.DecodedLen(len(s)); n > len(buf) {
		dst = make([]byte, n)
	}
	n, err := enc.Decode(dst, []byte(s))
	if err != nil || n < minBase64Bytes {
		return false
	}
	b := dst[:n]
	printable := 0
	for _, c := range b {
		if c >= 0x20 && c < 0x7f || c == '\n' || c == '\r' || c == '\t' {
			printable++
		}
	}
	return printable*10 >= len(b)*9
}

// wideClass is candidateClass plus the symbols that can stand inside a password: ! # $ % ^ & * @ ~.
var wideClass = func() (t [256]bool) {
	t = candidateClass
	for _, c := range "!#$%^&*@~" {
		t[c] = true
	}
	return
}()

type span struct{ s, e int }

// secretCandidates walks the wide runs of text (candidate characters plus the password symbols). A run without
// symbols gives one candidate: minCandidate or more characters after the leading and trailing '.' and '-' are cut.
// A run with symbols gives one whole candidate (cut of '.', '-', '*', '~', '#' at both ends) with the plain segments
// inside it as segs; the caller masks the whole when it or a segment is flagged. A run that overlaps an accepted
// match or is a placeholder falls back to its plain segments, one visit each. cueAt is the start of the run: the key
// word is looked for before it. accepted is sorted by Start.
func secretCandidates(text string, accepted []Match, visit func(cueAt int, whole span, segs []span)) {
	next := 0
	overlaps := func(start, end int) bool {
		for next < len(accepted) && accepted[next].End <= start {
			next++
		}
		return next < len(accepted) && accepted[next].Start < end
	}
	// plain calls each for the plain segments inside [lo, hi).
	plain := func(lo, hi int, each func(span)) {
		for i := lo; i < hi; {
			if !candidateClass[text[i]] {
				i++
				continue
			}
			j := i + 1
			for j < hi && candidateClass[text[j]] {
				j++
			}
			start, end := i, j
			i = j
			if end-start < minCandidate {
				continue
			}
			for start < end && (text[start] == '.' || text[start] == '-') {
				start++
			}
			for end > start && (text[end-1] == '.' || text[end-1] == '-') {
				end--
			}
			if end-start < minCandidate || overlaps(start, end) || isPlaceholderLike(text[start:end]) {
				continue
			}
			each(span{start, end})
		}
	}
	var segs []span
	for i := 0; i < len(text); {
		if !wideClass[text[i]] {
			i++
			continue
		}
		j := i + 1
		symbols := !candidateClass[text[i]]
		for j < len(text) && wideClass[text[j]] {
			symbols = symbols || !candidateClass[text[j]]
			j++
		}
		runStart, runEnd := i, j
		i = j
		if runEnd-runStart < minCandidate {
			continue
		}
		if !symbols {
			plain(runStart, runEnd, func(w span) { visit(runStart, w, nil) })
			continue
		}
		start, end := runStart, runEnd
		for start < end && strings.IndexByte(".-*~#", text[start]) >= 0 {
			start++
		}
		for end > start && strings.IndexByte(".-*~#", text[end-1]) >= 0 {
			end--
		}
		if end-start < minCandidate {
			continue
		}
		if overlaps(start, end) || isPlaceholderLike(text[start:end]) {
			plain(runStart, runEnd, func(w span) { visit(runStart, w, nil) })
			continue
		}
		segs = segs[:0]
		plain(start, end, func(w span) { segs = append(segs, w) })
		visit(runStart, span{start, end}, segs)
	}
}

// isPlaceholderLike reports whether s looks like a placeholder body: capitals, digits and _, ending in _ and digits.
func isPlaceholderLike(s string) bool {
	i := len(s)
	for i > 0 && s[i-1] >= '0' && s[i-1] <= '9' {
		i--
	}
	if i == len(s) || i < 2 || s[i-1] != '_' || s[0] < 'A' || s[0] > 'Z' {
		return false
	}
	for j := 0; j < i; j++ {
		if c := s[j]; !(c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_') {
			return false
		}
	}
	return true
}

// secretFinder gives the FinderPost of the strict (needs a key word) or the loose rule.
func secretFinder(strict bool) func(text string, accepted []Match) [][]int {
	return func(text string, accepted []Match) [][]int {
		var out [][]int
		secretCandidates(text, accepted, func(cueAt int, whole span, segs []span) {
			cue := -1 // not looked up yet
			hasCue := func() bool {
				if cue < 0 {
					cue = 0
					if cueBefore(text, cueAt) {
						cue = 1
					}
				}
				return cue == 1
			}
			flagged := func(w span) bool {
				s := text[w.s:w.e]
				if len(s) == 36 && uuidRe.MatchString(s) {
					return false
				}
				if (len(s) == 40 || len(s) == 64) && isHex(s) && !hasCue() {
					return false
				}
				if base64Text(s) {
					return true
				}
				if strict && !hasCue() {
					return false
				}
				r := charsPerToken(s)
				return r > 0 && r < minCharsPerToken
			}
			ok := flagged(whole)
			for _, w := range segs {
				ok = ok || flagged(w)
			}
			if ok {
				out = append(out, []int{whole.s, whole.e})
			}
		})
		return out
	}
}

// prefilterSecretUnknown: a candidate needs a run of minCandidate candidate characters.
func prefilterSecretUnknown(text string) bool {
	run := 0
	for i := 0; i < len(text); i++ {
		if wideClass[text[i]] {
			run++
			if run >= minCandidate {
				return true
			}
		} else {
			run = 0
		}
	}
	return false
}

func secretUnknownRule() Rule {
	return Rule{
		Name: "secret_unknown", Label: "SECRET", Stage: StagePost, Re: candidateRe, FinderPost: secretFinder(true),
		Prefilter: prefilterSecretUnknown,
		Desc:      "A key word (key, secret, token, password ... in many languages) within 40 bytes before a string of 12 or more characters (letters, digits, + / _ - . and the symbols ! # $ % ^ & * @ ~) that tokenizes badly (fewer than 2 characters per token), or base64 that decodes to readable text",
	}
}

func secretUnknownAnyRule() Rule {
	return Rule{
		Name: "secret_unknown_any", Label: "SECRET", Stage: StagePost, Re: candidateRe, FinderPost: secretFinder(false),
		Prefilter: prefilterSecretUnknown,
		Desc:      "Any string of 12 or more characters (letters, digits, + / _ - . and the symbols ! # $ % ^ & * @ ~) that tokenizes badly (fewer than 2 characters per token), with or without a key word, or base64 that decodes to readable text",
	}
}
