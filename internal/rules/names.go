package rules

import (
	_ "embed"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Word-list detectors for person names (NAME) and organization names (ORG). Both are built-in but seeded
// disabled (see internal/store). They have no Anchor, so Find always runs them over the whole text.

//go:embed data/first_names_fi_en.txt
var firstNamesFile string

// legalSuffixes end an organization name. The match is case-sensitive and includes the suffix.
var legalSuffixes = []string{
	"Oy", "Oyj", "Ky", "Tmi", "Osk", "Ab", "Abp", "Ltd", "Limited", "Inc", "LLC", "LLP", "Corp",
	"Corporation", "GmbH", "AG", "PLC", "Co", "BV", "ASA",
}

// titles start a name when a capitalised word follows.
var titles = []string{"Mr", "Mrs", "Ms", "Dr", "Prof", "Herra", "Rouva", "Tohtori"}

const (
	// nameWord is a capitalised word: an upper case letter, a lower case letter (or ' and a capital, as in O'Brien), then letters, - or '.
	nameWord = `\p{Lu}(?:\p{Ll}|'\p{Lu})[\p{L}'\-]*`
	// orgWord is a capitalised word that may hold digits, & and - (ASCII or not).
	orgWord = `\p{Lu}[\p{L}\d&\-]*`
)

var (
	nameRe = regexp.MustCompile(nameRegex(firstNames()))
	orgRe  = regexp.MustCompile(orgRegex())
)

// firstNames reads the embedded list: one name per line, # comments and empty lines skipped. Names that do not
// start with an ASCII letter are skipped too, because Go's \b only knows ASCII word characters.
func firstNames() []string {
	var out []string
	seen := map[string]bool{}
	for _, line := range strings.Split(firstNamesFile, "\n") {
		n := strings.TrimSpace(line)
		if n == "" || strings.HasPrefix(n, "#") || n[0] >= 0x80 || seen[n] {
			continue
		}
		seen[n] = true
		out = append(out, n)
	}
	return out
}

// FirstNames returns the embedded first names the name rule knows (ASCII only), in file order. The test lab uses
// them to make names that the rule finds. The slice is a copy.
func FirstNames() []string { return firstNames() }

func quoteAll(words []string) string {
	q := make([]string, 0, len(words))
	for _, w := range words {
		q = append(q, regexp.QuoteMeta(w))
	}
	return strings.Join(q, "|")
}

// nameRegex: a listed first name (optionally joined with another capitalised part by -, as in Anna-Liisa)
// followed by one or two capitalised words, or a title (with an optional full stop) and one capitalised word.
// Words are separated by spaces or tabs only, so a name never spans lines.
func nameRegex(names []string) string {
	return `\b(?:(?:` + quoteAll(names) + `)(?:-\p{Lu}\p{Ll}+)*(?:[ \t]+` + nameWord + `){1,2}` +
		`|(?:` + quoteAll(titles) + `)\.?[ \t]+` + nameWord + `)`
}

// orgRegex: one to four capitalised words and a legal-form suffix.
func orgRegex() string {
	return `\b` + orgWord + `(?:[ \t]+` + orgWord + `){0,3}[ \t]+(?:` + quoteAll(legalSuffixes) + `)\b`
}

func nameRule() Rule {
	return Rule{Name: "name", Label: "NAME", Re: nameRe, Finder: findNames, Prefilter: prefilterName,
		Desc: "A first name from the built-in Finnish and English list followed by one or two capitalised words, or a title (Mr, Mrs, Ms, Dr, Prof, Herra, Rouva, Tohtori) and one capitalised word"}
}

// Matching nameRe directly is slow (a regex of 500 alternatives, about 300 ms per MB), so findNames gives the
// same spans another way: a cheap regex finds runs of capitalised words, and each run is checked against the
// list word by word. nameRe stays as the reference (names_test.go compares them). They differ only where a
// name starts in the middle of a word, such as after a hyphen (Foo-Matti Smith) or an upper case non-ASCII letter.
var (
	nameSet = func() map[string]bool {
		m := map[string]bool{}
		for _, n := range firstNames() {
			m[n] = true
		}
		return m
	}()
	nameTitleSet = func() map[string]bool {
		m := map[string]bool{}
		for _, n := range titles {
			m[n] = true
		}
		return m
	}()
	// runRe: capitalised-looking words, each optionally followed by a full stop, separated by spaces or tabs.
	runRe = regexp.MustCompile(`\p{Lu}[\p{L}'\-]*(?:\.?[ \t]+\p{Lu}[\p{L}'\-]*)*`)
)

func isNameChar(r rune) bool { return r == '\'' || r == '-' || unicode.IsLetter(r) }

// isNameWord reports whether w matches nameWord: Lu, then Ll (or ' and Lu), then name characters.
func isNameWord(w string) bool {
	r, n := utf8.DecodeRuneInString(w)
	if !unicode.IsUpper(r) {
		return false
	}
	r2, n2 := utf8.DecodeRuneInString(w[n:])
	if unicode.IsLower(r2) {
		return true
	}
	if r2 == '\'' {
		r3, _ := utf8.DecodeRuneInString(w[n+n2:])
		return unicode.IsUpper(r3)
	}
	return false
}

// isFirstName reports whether w is a listed first name, optionally joined with capitalised parts by hyphens.
func isFirstName(w string) bool {
	first, rest, _ := strings.Cut(w, "-")
	if !nameSet[first] {
		return false
	}
	for rest != "" {
		var part string
		part, rest, _ = strings.Cut(rest, "-")
		runes := []rune(part)
		if len(runes) < 2 || !unicode.IsUpper(runes[0]) {
			return false
		}
		for _, r := range runes[1:] {
			if !unicode.IsLower(r) {
				return false
			}
		}
	}
	return true
}

type word struct{ start, end int }

// findNames returns the spans nameRe would find (see the note above).
func findNames(text string) [][]int {
	var spans [][]int
	for _, run := range runRe.FindAllStringIndex(text, -1) {
		// Split the run into words.
		var words []word
		for i := run[0]; i < run[1]; {
			r, n := utf8.DecodeRuneInString(text[i:])
			if !isNameChar(r) {
				i += n
				continue
			}
			j := i + n
			for j < run[1] {
				r, n = utf8.DecodeRuneInString(text[j:])
				if !isNameChar(r) {
					break
				}
				j += n
			}
			words = append(words, word{i, j})
			i = j
		}
		if len(words) == 0 {
			continue
		}
		// A run that starts inside a word (after a letter, ' or -) cannot start a name with its first word.
		startOK := true
		if run[0] > 0 {
			r, _ := utf8.DecodeLastRuneInString(text[:run[0]])
			startOK = !isNameChar(r)
		}
		plainSep := func(i int) bool { return text[words[i].end] != '.' }
		for i := 0; i < len(words); i++ {
			w := text[words[i].start:words[i].end]
			if i > 0 || startOK {
				if isFirstName(w) {
					n := 0
					for k := 1; k <= 2 && i+k < len(words) && plainSep(i+k-1) &&
						isNameWord(text[words[i+k].start:words[i+k].end]); k++ {
						n = k
					}
					if n > 0 {
						spans = append(spans, []int{words[i].start, words[i+n].end})
						i += n
						continue
					}
				}
				if nameTitleSet[w] && i+1 < len(words) && isNameWord(text[words[i+1].start:words[i+1].end]) {
					spans = append(spans, []int{words[i].start, words[i+1].end})
					i++
				}
			}
		}
	}
	return spans
}

func orgRule() Rule {
	return Rule{Name: "org", Label: "ORG", Re: orgRe, Prefilter: prefilterOrg}
}

// prefilterName: every name has a space or tab followed by a capitalised word (an ASCII capital, or any
// non-ASCII byte, which may start an upper case letter).
func prefilterName(text string) bool {
	for i := 0; i+1 < len(text); i++ {
		if (text[i] == ' ' || text[i] == '\t') && (text[i+1] >= 'A' && text[i+1] <= 'Z' || text[i+1] >= 0x80) {
			return true
		}
	}
	return false
}

// prefilterOrg: the text must hold one of the legal-form suffixes.
func prefilterOrg(text string) bool {
	for _, s := range legalSuffixes {
		if strings.Contains(text, s) {
			return true
		}
	}
	return false
}

// WithAllowlist returns rs with every rule's Keep extended: a match whose text equals an allow-list entry
// (case-insensitive, whole match) is dropped. Entries are trimmed; empty ones are ignored. With no entries
// rs is returned as is. The input slice is not modified.
func WithAllowlist(rs []Rule, entries []string) []Rule {
	allowed := make(map[string]struct{}, len(entries))
	for _, e := range entries {
		if e = strings.TrimSpace(e); e != "" {
			allowed[strings.ToLower(e)] = struct{}{}
		}
	}
	if len(allowed) == 0 {
		return rs
	}
	out := make([]Rule, len(rs))
	for i, r := range rs {
		keep := r.Keep
		r.Keep = func(match string) bool {
			if _, ok := allowed[strings.ToLower(match)]; ok {
				return false
			}
			return keep == nil || keep(match)
		}
		out[i] = r
	}
	return out
}
