// Package envfile reads a .env file and keeps only the HYSHYS_* settings.
// Every other line is discarded as soon as it is read, so values such as API
// keys kept in the same file never reach the proxy's memory.
package envfile

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

const (
	prefix = "HYSHYS_"
	bom    = "\xEF\xBB\xBF" // UTF-8 byte order mark
)

// Parse reads .env lines from r and returns only the HYSHYS_* keys.
// Later lines override earlier ones with the same key.
func Parse(r io.Reader) (map[string]string, error) {
	out := make(map[string]string)
	br := bufio.NewReader(r)
	first := true
	for {
		line, err := br.ReadString('\n')
		if err != nil && !errors.Is(err, io.EOF) {
			return nil, err
		}
		if first {
			line = strings.TrimPrefix(line, bom)
			first = false
		}
		if key, value, ok := parseLine(line); ok {
			out[key] = value
		}
		if err != nil { // io.EOF: the last line may have had no newline
			return out, nil
		}
	}
}

// parseLine returns the key and value of a HYSHYS_* assignment. It reports
// false for blank lines, comments, lines without '=' and every other key.
func parseLine(line string) (string, string, bool) {
	line = strings.TrimSpace(line)
	if line == "" || strings.HasPrefix(line, "#") {
		return "", "", false
	}
	if rest, found := strings.CutPrefix(line, "export "); found {
		line = strings.TrimLeft(rest, " ")
	}
	key, value, found := strings.Cut(line, "=")
	if !found {
		return "", "", false
	}
	key = strings.TrimSpace(key)
	if !strings.HasPrefix(key, prefix) {
		return "", "", false
	}
	value = strings.TrimSpace(value)
	if n := len(value); n >= 2 && (value[0] == '"' || value[0] == '\'') && value[n-1] == value[0] {
		value = value[1 : n-1]
	}
	return key, value, true
}

// Load parses the file at path. A missing file gives an empty map and no error.
func Load(path string) (map[string]string, error) {
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return map[string]string{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("envfile: open %s: %w", path, err)
	}
	defer f.Close()
	m, err := Parse(f)
	if err != nil {
		return nil, fmt.Errorf("envfile: read %s: %w", path, err)
	}
	return m, nil
}

// Getenv returns a lookup that prefers the real environment (real) and falls
// back to file. A nil real means os.Getenv.
func Getenv(file map[string]string, real func(string) string) func(string) string {
	if real == nil {
		real = os.Getenv
	}
	return func(key string) string {
		if v := real(key); v != "" {
			return v
		}
		return file[key]
	}
}
