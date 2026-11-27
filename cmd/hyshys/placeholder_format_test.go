package main

import (
	"errors"
	"strings"
	"testing"

	"hyshys/internal/session"
)

func TestPlaceholderFormatFromEnv(t *testing.T) {
	tests := []struct {
		name    string
		value   string // HYSHYS_PLACEHOLDER_FORMAT; "" means unset
		want    string
		wantErr bool
	}{
		{name: "unset gives the default", value: "", want: session.DefaultFormat},
		{name: "custom", value: "[[{LABEL}_{N}]]", want: "[[{LABEL}_{N}]]"},
		{name: "missing number", value: "<{LABEL}>", wantErr: true},
		{name: "missing label", value: "<{N}>", wantErr: true},
		{name: "whitespace", value: "<{LABEL} {N}>", wantErr: true},
		{name: "number last", value: "{LABEL}_{N}", wantErr: true},
		{name: "too long", value: "{LABEL}" + strings.Repeat("x", 40) + "{N}", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			getenv := func(key string) string {
				if key == "HYSHYS_PLACEHOLDER_FORMAT" {
					return tt.value
				}
				return ""
			}
			got, err := placeholderFormat(getenv)
			if tt.wantErr {
				if err == nil {
					t.Fatalf("placeholderFormat(%q) = %q, want an error", tt.value, got)
				}
				// The error must not echo the value, which an operator may want kept out of logs.
				if strings.Contains(err.Error(), tt.value) {
					t.Errorf("error echoes the value: %v", err)
				}
				if !errors.Is(err, session.ErrFormat) {
					t.Errorf("error = %v, want it to wrap session.ErrFormat", err)
				}
				return
			}
			if err != nil || got != tt.want {
				t.Fatalf("placeholderFormat(%q) = %q, %v; want %q", tt.value, got, err, tt.want)
			}
		})
	}
}
