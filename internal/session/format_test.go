package session

import (
	"strings"
	"testing"
	"time"
)

func TestValidFormat(t *testing.T) {
	tests := []struct {
		name   string
		format string
		ok     bool
	}{
		{"default", DefaultFormat, true},
		{"brackets", "[[{LABEL}_{N}]]", true},
		{"no prefix", "{LABEL}_{N}", true},
		{"forty characters", "{LABEL}" + strings.Repeat("x", 40-len("{LABEL}{N}")) + "{N}", true},
		{"forty one characters", "{LABEL}" + strings.Repeat("x", 41-len("{LABEL}{N}")) + "{N}", false},
		{"non-ascii counts characters", "«{LABEL}_{N}»" + strings.Repeat("é", 40-len("«{LABEL}_{N}»")), true},
		{"missing label", "<_{N}>", false},
		{"missing number", "<{LABEL}>", false},
		{"lower case placeholder", "<{label}_{n}>", false},
		{"space", "<{LABEL} {N}>", false},
		{"tab", "<{LABEL}\t{N}>", false},
		{"newline", "<{LABEL}_{N}>\n", false},
		{"control character", "<{LABEL}_{N}>\x00", false},
		{"empty", "", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidFormat(tt.format)
			if (err == nil) != tt.ok {
				t.Fatalf("ValidFormat(%q) = %v, want ok=%t", tt.format, err, tt.ok)
			}
			if err != nil && strings.Contains(err.Error(), tt.format) && tt.format != "" {
				t.Errorf("error text echoes the format: %v", err)
			}
		})
	}
}

func TestRender(t *testing.T) {
	tests := []struct {
		format, label string
		n             int
		want          string
	}{
		{DefaultFormat, "EMAIL", 1, "<EMAIL_1>"},
		{DefaultFormat, "IPV4", 12, "<IPV4_12>"},
		{"[[{LABEL}_{N}]]", "EMAIL", 1, "[[EMAIL_1]]"},
		{"{N}{LABEL}", "A", 2, "2A"},
		// A label is never scanned for placeholders.
		{"<{LABEL}_{N}>", "{N}", 3, "<{N}_3>"},
	}
	for _, tt := range tests {
		if got := Render(tt.format, tt.label, tt.n); got != tt.want {
			t.Errorf("Render(%q, %q, %d) = %q, want %q", tt.format, tt.label, tt.n, got, tt.want)
		}
	}
}

func TestPlaceholderWithCustomFormatNumbersPerLabel(t *testing.T) {
	s, err := NewStoreWithFormat(time.Hour, nil, "[[{LABEL}_{N}]]")
	if err != nil {
		t.Fatalf("NewStoreWithFormat: %v", err)
	}
	x := s.Get("a")
	if got := x.Placeholder("EMAIL", "a@b.fi"); got != "[[EMAIL_1]]" {
		t.Fatalf("first EMAIL = %q, want [[EMAIL_1]]", got)
	}
	if got := x.Placeholder("EMAIL", "c@d.fi"); got != "[[EMAIL_2]]" {
		t.Fatalf("second EMAIL = %q, want [[EMAIL_2]]", got)
	}
	if got := x.Placeholder("IPV4", "10.0.0.1"); got != "[[IPV4_1]]" {
		t.Fatalf("first IPV4 = %q, want [[IPV4_1]]", got)
	}
	if got := x.Placeholder("EMAIL", "a@b.fi"); got != "[[EMAIL_1]]" {
		t.Fatalf("repeated pair = %q, want [[EMAIL_1]]", got)
	}
}

func TestRestoreWithCustomFormat(t *testing.T) {
	s, err := NewStoreWithFormat(time.Hour, nil, "[[{LABEL}_{N}]]")
	if err != nil {
		t.Fatalf("NewStoreWithFormat: %v", err)
	}
	x := s.Get("a")
	ph1 := x.Placeholder("EMAIL", "a@b.fi")
	ph2 := x.Placeholder("EMAIL", "c@d.fi")
	ph3 := x.Placeholder("IPV4", "10.0.0.1")

	text := "to " + ph1 + " and " + ph2 + " from " + ph3 + ", unknown [[PHONE_1]] and <EMAIL_1>"
	want := "to a@b.fi and c@d.fi from 10.0.0.1, unknown [[PHONE_1]] and <EMAIL_1>"
	if got := x.Restore(text); got != want {
		t.Fatalf("Restore = %q, want %q", got, want)
	}
	if got := x.Restore("no brackets here"); got != "no brackets here" {
		t.Fatalf("Restore without the prefix = %q, want unchanged", got)
	}
}

func TestRestoreWithFormatWithoutPrefix(t *testing.T) {
	s, err := NewStoreWithFormat(time.Hour, nil, "{LABEL}_{N}")
	if err != nil {
		t.Fatalf("NewStoreWithFormat: %v", err)
	}
	x := s.Get("a")
	ph := x.Placeholder("EMAIL", "a@b.fi")
	if ph != "EMAIL_1" {
		t.Fatalf("placeholder = %q, want EMAIL_1", ph)
	}
	if got := x.Restore("mail EMAIL_1 now"); got != "mail a@b.fi now" {
		t.Fatalf("Restore = %q, want restored", got)
	}
}

func TestNewStoreWithFormatRejectsInvalidFormat(t *testing.T) {
	for _, format := range []string{"<EMAIL>", "<{LABEL} {N}>", ""} {
		if s, err := NewStoreWithFormat(time.Hour, nil, format); err == nil || s != nil {
			t.Errorf("NewStoreWithFormat(%q) = %v, %v; want an error", format, s, err)
		}
	}
}

func TestDefaultStoreKeepsDefaultFormat(t *testing.T) {
	s := NewStore(time.Hour, nil)
	if s.Format() != DefaultFormat {
		t.Fatalf("Format = %q, want %q", s.Format(), DefaultFormat)
	}
	if got := s.Get("a").Placeholder("EMAIL", "a@b.fi"); got != "<EMAIL_1>" {
		t.Fatalf("default placeholder = %q, want <EMAIL_1>", got)
	}
}

func TestDetachedSessionIsNotKept(t *testing.T) {
	s, err := NewStoreWithFormat(time.Hour, nil, "[[{LABEL}_{N}]]")
	if err != nil {
		t.Fatalf("NewStoreWithFormat: %v", err)
	}
	live := s.Get("live")
	live.Placeholder("EMAIL", "a@b.fi")

	dry := s.Detached()
	if got := dry.Placeholder("EMAIL", "a@b.fi"); got != "[[EMAIL_1]]" {
		t.Fatalf("detached placeholder = %q, want [[EMAIL_1]] (numbering starts at 1)", got)
	}
	if s.Len() != 1 {
		t.Fatalf("store holds %d sessions, want 1: a detached session must not be kept", s.Len())
	}
	if live.Len() != 1 {
		t.Fatalf("live session has %d pairs, want 1", live.Len())
	}
}
