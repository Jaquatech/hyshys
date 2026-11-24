package session

import (
	"fmt"
	"sync"
	"testing"
)

func TestRestoreAfterNewPlaceholder(t *testing.T) {
	x := newSession()
	ph1 := x.Placeholder("EMAIL", "a@b.com")
	if got, want := x.Restore("mail "+ph1), "mail a@b.com"; got != want {
		t.Fatalf("Restore = %q, want %q", got, want)
	}

	// A new pair must invalidate the cached replacer.
	ph2 := x.Placeholder("IPV4", "10.0.0.1")
	if got, want := x.Restore(ph1+" and "+ph2), "a@b.com and 10.0.0.1"; got != want {
		t.Fatalf("Restore after new placeholder = %q, want %q", got, want)
	}

	// An existing pair leaves the restore unchanged.
	if again := x.Placeholder("IPV4", "10.0.0.1"); again != ph2 {
		t.Fatalf("Placeholder for existing pair = %q, want %q", again, ph2)
	}
	if got, want := x.Restore(ph2), "10.0.0.1"; got != want {
		t.Fatalf("Restore = %q, want %q", got, want)
	}
}

func TestRestoreNoPlaceholdersFastPath(t *testing.T) {
	x := newSession()
	for _, text := range []string{"", "plain text", "<EMAIL_1> is not known yet"} {
		if got := x.Restore(text); got != text {
			t.Fatalf("empty session Restore(%q) = %q, want unchanged", text, got)
		}
	}

	x.Placeholder("EMAIL", "a@b.com")
	for _, text := range []string{"", "no angle brackets here"} {
		if got := x.Restore(text); got != text {
			t.Fatalf("Restore(%q) = %q, want unchanged", text, got)
		}
	}
}

func TestRestoreConcurrent(t *testing.T) {
	x := newSession()
	ph := x.Placeholder("EMAIL", "first@x.com")

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(2)
		go func(i int) {
			defer wg.Done()
			x.Placeholder("EMAIL", fmt.Sprintf("u%d@x.com", i))
		}(i)
		go func() {
			defer wg.Done()
			if got := x.Restore(ph + " stays"); got != "first@x.com stays" {
				t.Errorf("concurrent Restore = %q, want %q", got, "first@x.com stays")
			}
		}()
	}
	wg.Wait()

	// Every placeholder added concurrently must restore correctly afterwards.
	for i := 0; i < 20; i++ {
		want := fmt.Sprintf("u%d@x.com", i)
		ph := x.Placeholder("EMAIL", want)
		if got := x.Restore(ph); got != want {
			t.Fatalf("final Restore(%s) = %q, want %q", ph, got, want)
		}
	}
}
