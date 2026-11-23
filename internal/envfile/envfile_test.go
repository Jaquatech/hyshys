package envfile

import (
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	const sample = "# comment\n" +
		"HYSHYS_ADDR=127.0.0.1:9000\n" +
		"export HYSHYS_UPSTREAM = http://localhost:11434\n" +
		"HYSHYS_DB=\"my db.db\"\n" +
		"ANTHROPIC_API_KEY=sk-ant-should-not-appear\n" +
		"OTHER=1\n" +
		"no equals sign here\n"

	tests := []struct {
		name  string
		input string
		want  map[string]string
	}{
		{
			name:  "mixed file keeps only HYSHYS_ keys",
			input: sample,
			want: map[string]string{
				"HYSHYS_ADDR":     "127.0.0.1:9000",
				"HYSHYS_DB":       "my db.db",
				"HYSHYS_UPSTREAM": "http://localhost:11434",
			},
		},
		{
			name:  "split at first equals and quotes removed",
			input: "HYSHYS_X='a=b'\n",
			want:  map[string]string{"HYSHYS_X": "a=b"},
		},
		{
			name:  "empty value is kept",
			input: "HYSHYS_Y=\n",
			want:  map[string]string{"HYSHYS_Y": ""},
		},
		{
			name:  "last duplicate wins",
			input: "HYSHYS_A=1\nHYSHYS_A=2\n",
			want:  map[string]string{"HYSHYS_A": "2"},
		},
		{
			name:  "CRLF line endings",
			input: "HYSHYS_A=1\r\nHYSHYS_B=2\r\n",
			want:  map[string]string{"HYSHYS_A": "1", "HYSHYS_B": "2"},
		},
		{
			name:  "leading BOM is ignored",
			input: "\xEF\xBB\xBFHYSHYS_A=1\nHYSHYS_B=2",
			want:  map[string]string{"HYSHYS_A": "1", "HYSHYS_B": "2"},
		},
		{
			name:  "last line without newline",
			input: "HYSHYS_A=1",
			want:  map[string]string{"HYSHYS_A": "1"},
		},
		{
			name:  "mismatched quotes are kept",
			input: "HYSHYS_A=\"x'\n",
			want:  map[string]string{"HYSHYS_A": "\"x'"},
		},
		{
			name:  "empty input",
			input: "",
			want:  map[string]string{},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Parse(strings.NewReader(tt.input))
			if err != nil {
				t.Fatalf("Parse: unexpected error: %v", err)
			}
			if !maps.Equal(got, tt.want) {
				t.Fatalf("Parse: got %d keys, want %d keys (or values differ)", len(got), len(tt.want))
			}
		})
	}
}

func TestParseDropsOtherKeys(t *testing.T) {
	got, err := Parse(strings.NewReader("HYSHYS_ADDR=x\nANTHROPIC_API_KEY=y\nOTHER=1\n"))
	if err != nil {
		t.Fatalf("Parse: unexpected error: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("Parse: got %d keys, want 1", len(got))
	}
	if _, ok := got["ANTHROPIC_API_KEY"]; ok {
		t.Fatal("Parse: non-HYSHYS key was stored")
	}
}

func TestLoad(t *testing.T) {
	dir := t.TempDir()
	present := filepath.Join(dir, ".env")
	if err := os.WriteFile(present, []byte("HYSHYS_DB=test.db\nOTHER=secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name    string
		path    string
		want    map[string]string
		wantErr bool
	}{
		{
			name: "missing file gives empty map",
			path: filepath.Join(dir, "missing.env"),
			want: map[string]string{},
		},
		{
			name: "existing file is parsed",
			path: present,
			want: map[string]string{"HYSHYS_DB": "test.db"},
		},
		{
			name:    "directory path is an error",
			path:    dir,
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Load(tt.path)
			if tt.wantErr {
				if err == nil {
					t.Fatal("Load: want error, got nil")
				}
				return
			}
			if err != nil {
				t.Fatalf("Load: unexpected error: %v", err)
			}
			if got == nil {
				t.Fatal("Load: got nil map")
			}
			if !maps.Equal(got, tt.want) {
				t.Fatalf("Load: got %v, want %v", got, tt.want)
			}
		})
	}
}

func TestGetenv(t *testing.T) {
	file := map[string]string{"HYSHYS_A": "from-file", "HYSHYS_B": "from-file-b"}

	tests := []struct {
		name string
		real func(string) string
		key  string
		want string
	}{
		{
			name: "real value wins",
			real: func(k string) string { return map[string]string{"HYSHYS_A": "real"}[k] },
			key:  "HYSHYS_A",
			want: "real",
		},
		{
			name: "empty real value falls back to file",
			real: func(string) string { return "" },
			key:  "HYSHYS_B",
			want: "from-file-b",
		},
		{
			name: "missing everywhere is empty",
			real: func(string) string { return "" },
			key:  "HYSHYS_NOPE",
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Getenv(file, tt.real)(tt.key); got != tt.want {
				t.Fatalf("Getenv: got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGetenvNilRealDoesNotPanic(t *testing.T) {
	t.Setenv("HYSHYS_ENVFILE_TEST", "")
	f := Getenv(map[string]string{"HYSHYS_ENVFILE_TEST": "file"}, nil)
	if got := f("HYSHYS_ENVFILE_TEST"); got != "file" {
		t.Fatalf("Getenv(nil real): got %q, want %q", got, "file")
	}
}
