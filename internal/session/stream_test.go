package session

import (
	"fmt"
	"math/rand"
	"strings"
	"testing"
)

// streamOut feeds chunks to a restorer and returns what it emitted per chunk, then the flushed rest.
func streamOut(r *StreamRestorer, chunks ...string) (out []string, flushed string) {
	for _, c := range chunks {
		out = append(out, r.Write(c))
	}
	return out, r.Flush()
}

func joinStream(r *StreamRestorer, chunks ...string) string {
	out, flushed := streamOut(r, chunks...)
	return strings.Join(out, "") + flushed
}

func TestStreamRestorePlaceholderInOneChunk(t *testing.T) {
	x := newSession()
	ph := x.Placeholder("EMAIL", "jan@example.fi")
	got := joinStream(x.NewStreamRestorer(), "mail "+ph+" now")
	if want := "mail jan@example.fi now"; got != want {
		t.Fatalf("stream = %q, want %q", got, want)
	}
}

func TestStreamRestoreSplitAtEveryPosition(t *testing.T) {
	x, err := NewStoreWithFormat(0, nil, "[[{LABEL}_{N}]]")
	if err != nil {
		t.Fatal(err)
	}
	sess := x.Get("s")
	email := sess.Placeholder("EMAIL", "jan@example.fi")
	var secret string
	for i := 1; i <= 12; i++ {
		secret = sess.Placeholder("SECRET", fmt.Sprintf("value-%d", i))
	}
	if secret != "[[SECRET_12]]" {
		t.Fatalf("secret placeholder = %q", secret)
	}

	for _, ph := range []string{"<EMAIL_1>", email, secret} {
		text := "a " + ph + " b"
		want := sess.Restore(text)
		for i := 0; i <= len(text); i++ {
			got := joinStream(sess.NewStreamRestorer(), text[:i], text[i:])
			if got != want {
				t.Errorf("split at %d of %q: got %q, want %q", i, text, got, want)
			}
		}
	}
}

func TestStreamRestoreBackToBackPlaceholders(t *testing.T) {
	x := newSession()
	a := x.Placeholder("EMAIL", "a@b.fi")
	b := x.Placeholder("IPV4", "10.0.0.1")
	text := a + b + a
	for i := 0; i <= len(text); i++ {
		got := joinStream(x.NewStreamRestorer(), text[:i], text[i:])
		if want := "a@b.fi10.0.0.1a@b.fi"; got != want {
			t.Errorf("split at %d: got %q, want %q", i, got, want)
		}
	}
}

func TestStreamRestoreLessThanIsNotDelayed(t *testing.T) {
	x := newSession()
	x.Placeholder("EMAIL", "a@b.fi")
	r := x.NewStreamRestorer()

	if got := r.Write("a < b"); got != "a < b" {
		t.Errorf("Write(%q) = %q, want it emitted at once", "a < b", got)
	}
	if got := r.Write("<div>"); got != "<div>" {
		t.Errorf("Write(%q) = %q, want it emitted at once", "<div>", got)
	}
	// A lone "<" is a prefix of a placeholder, so it is held until the next chunk shows it is not one.
	if got := r.Write("<"); got != "" {
		t.Errorf("Write(%q) = %q, want it held", "<", got)
	}
	if got := r.Write("b>"); got != "<b>" {
		t.Errorf("Write(%q) after %q = %q, want %q", "b>", "<", got, "<b>")
	}
	if got := r.Flush(); got != "" {
		t.Errorf("Flush = %q, want empty", got)
	}
}

func TestStreamRestoreUnknownPlaceholderUnchanged(t *testing.T) {
	x := newSession()
	x.Placeholder("EMAIL", "a@b.fi")
	text := "see <EMAIL_9> and <IPV4_1>"
	got := joinStream(x.NewStreamRestorer(), strings.Split(text, "")...)
	if got != text {
		t.Fatalf("stream = %q, want unchanged %q", got, text)
	}
}

func TestStreamRestoreWithoutPlaceholdersHoldsNothing(t *testing.T) {
	x := newSession()
	r := x.NewStreamRestorer()
	if got := r.Write("<EMAIL"); got != "<EMAIL" {
		t.Fatalf("Write = %q, want it emitted at once", got)
	}
	if got := r.Flush(); got != "" {
		t.Fatalf("Flush = %q, want empty", got)
	}
}

func TestStreamRestoreFlushDanglingPrefix(t *testing.T) {
	x := newSession()
	x.Placeholder("EMAIL", "a@b.fi")
	r := x.NewStreamRestorer()
	if got := r.Write("x <EMA"); got != "x " {
		t.Fatalf("Write = %q, want %q", got, "x ")
	}
	if got := r.Flush(); got != "<EMA" {
		t.Fatalf("Flush = %q, want the unfinished prefix unchanged", got)
	}
	if got := r.Flush(); got != "" {
		t.Fatalf("second Flush = %q, want empty", got)
	}
}

func TestStreamRestoreNewPlaceholderDuringStream(t *testing.T) {
	x := newSession()
	x.Placeholder("EMAIL", "a@b.fi")
	r := x.NewStreamRestorer()
	if got := r.Write("<E"); got != "" {
		t.Fatalf("Write = %q, want it held", got)
	}
	// Another request adds a placeholder while this stream is open; the held prefix must now be restored.
	if ph := x.Placeholder("EMAIL", "c@d.fi"); ph != "<EMAIL_2>" {
		t.Fatalf("second placeholder = %q, want <EMAIL_2>", ph)
	}
	if got := r.Write("MAIL_2> ok"); got != "c@d.fi ok" {
		t.Fatalf("Write = %q, want the new placeholder restored", got)
	}
}

func TestStreamRestoreUnicodeAcrossChunks(t *testing.T) {
	x := newSession()
	ph := x.Placeholder("EMAIL", "jan@example.fi")
	text := "Hyvää päivää, 日本語 ✓ " + ph + " — ok 😀"
	want := x.Restore(text)
	// Split at every rune boundary, so no chunk holds half a character.
	for i := range text {
		got := joinStream(x.NewStreamRestorer(), text[:i], text[i:])
		if got != want {
			t.Errorf("split at byte %d: got %q, want %q", i, got, want)
		}
	}
	// Single runes as chunks.
	var chunks []string
	for _, r := range text {
		chunks = append(chunks, string(r))
	}
	if got := joinStream(x.NewStreamRestorer(), chunks...); got != want {
		t.Errorf("rune chunks: got %q, want %q", got, want)
	}
}

// TestStreamRestoreMatchesRestore is a property test: for random texts cut into random chunks, the streamed
// output equals Restore of the whole text.
func TestStreamRestoreMatchesRestore(t *testing.T) {
	x, err := NewStoreWithFormat(0, nil, "[[{LABEL}_{N}]]")
	if err != nil {
		t.Fatal(err)
	}
	sess := x.Get("p")
	phs := []string{
		sess.Placeholder("EMAIL", "jan@example.fi"),
		sess.Placeholder("IPV4", "10.0.0.1"),
		sess.Placeholder("IPV4", "10.0.0.2"),
		sess.Placeholder("SECRET", "hunter2"),
	}
	pieces := append([]string{"<", "[", "]", "[[", "]]", "a", " ", "é", "日", "<EMAIL_9>", "[[X_1]", "[["}, phs...)

	rng := rand.New(rand.NewSource(7))
	for iter := 0; iter < 500; iter++ {
		var b strings.Builder
		for n := rng.Intn(25); n > 0; n-- {
			b.WriteString(pieces[rng.Intn(len(pieces))])
		}
		text := b.String()
		want := sess.Restore(text)

		var chunks []string
		for rest := text; rest != ""; {
			k := 1 + rng.Intn(len(rest))
			// Cut only on rune boundaries, as JSON strings are whole runes.
			for k < len(rest) && rest[k]&0xC0 == 0x80 {
				k++
			}
			chunks = append(chunks, rest[:k])
			rest = rest[k:]
		}
		if got := joinStream(sess.NewStreamRestorer(), chunks...); got != want {
			t.Fatalf("iteration %d: chunks %q: got %q, want %q", iter, chunks, got, want)
		}
	}
}
