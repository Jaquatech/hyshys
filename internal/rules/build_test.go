package rules

import (
	"strings"
	"testing"
)

func TestBuild(t *testing.T) {
	tests := []struct {
		name      string
		defs      []Def
		wantNames []string // rule names in order
		wantErrs  []string // substrings, one per error, in order
		text      string   // if set, Find over the built rules must match wantFind
		wantFind  []string // "Rule:Value"
	}{
		{
			name: "three builtins",
			defs: []Def{
				{Name: "email", Kind: "builtin", Pattern: "email"},
				{Name: "IPV4", Kind: "builtin", Pattern: "IPV4"},
				{Name: "Phone", Kind: "builtin", Pattern: "Phone"},
			},
			wantNames: []string{"email", "ipv4", "phone"},
		},
		{
			name:     "unknown builtin hides pattern",
			defs:     []Def{{Name: "x", Kind: "builtin", Pattern: "nope"}},
			wantErrs: []string{`rule "x": unknown built-in`},
		},
		{
			name:      "regex finds value",
			defs:      []Def{{Name: "project", Kind: "regex", Pattern: `PROJ-\d{4}`, Label: "PROJECT"}},
			wantNames: []string{"project"},
			text:      "see PROJ-1234 now",
			wantFind:  []string{"project:PROJ-1234"},
		},
		{
			name:     "regex invalid",
			defs:     []Def{{Name: "bad", Kind: "regex", Pattern: "(", Label: "BAD"}},
			wantErrs: []string{`rule "bad": invalid pattern`},
		},
		{
			name:     "label lower case",
			defs:     []Def{{Name: "lc", Kind: "regex", Pattern: `x\d`, Label: "project"}},
			wantErrs: []string{`rule "lc": label must be upper case`},
		},
		{
			name:     "regex matches empty",
			defs:     []Def{{Name: "empty", Kind: "regex", Pattern: "a*", Label: "EMPTY"}},
			wantErrs: []string{`rule "empty": pattern matches empty text`},
		},
		{
			name:     "regex empty pattern",
			defs:     []Def{{Name: "none", Kind: "regex", Pattern: "", Label: "NONE"}},
			wantErrs: []string{`rule "none": pattern must be 1 to 500 bytes`},
		},
		{
			name:      "keyword phrase whole words any case",
			defs:      []Def{{Name: "aurora", Kind: "keyword", Pattern: "Project Aurora", Label: "CODENAME"}},
			wantNames: []string{"aurora"},
			text:      "about project aurora today",
			wantFind:  []string{"aurora:project aurora"},
		},
		{
			name:      "keyword phrase not inside longer word",
			defs:      []Def{{Name: "aurora", Kind: "keyword", Pattern: "Project Aurora", Label: "CODENAME"}},
			wantNames: []string{"aurora"},
			text:      "superproject auroras",
			wantFind:  nil,
		},
		{
			name:      "keyword with trailing symbol has no word boundary",
			defs:      []Def{{Name: "cpp", Kind: "keyword", Pattern: "C++", Label: "LANG"}},
			wantNames: []string{"cpp"},
			text:      "we use C++ daily",
			wantFind:  []string{"cpp:C++"},
		},
		{
			name:      "keyword with dot matches literally",
			defs:      []Def{{Name: "dot", Kind: "keyword", Pattern: "a.b", Label: "DOT"}},
			wantNames: []string{"dot"},
			text:      "a.b axb",
			wantFind:  []string{"dot:a.b"},
		},
		{
			name:     "keyword empty after trim",
			defs:     []Def{{Name: "blank", Kind: "keyword", Pattern: "   ", Label: "BLANK"}},
			wantErrs: []string{`rule "blank": pattern must be 1 to 200 bytes`},
		},
		{
			name:     "unknown kind",
			defs:     []Def{{Name: "weird", Kind: "glob", Pattern: "*", Label: "X"}},
			wantErrs: []string{`rule "weird": unknown kind`},
		},
		{
			name: "bad definition in the middle keeps the rest in order",
			defs: []Def{
				{Name: "first", Kind: "builtin", Pattern: "email"},
				{Name: "bad", Kind: "regex", Pattern: "(", Label: "BAD"},
				{Name: "last", Kind: "builtin", Pattern: "phone"},
			},
			wantNames: []string{"email", "phone"},
			wantErrs:  []string{`rule "bad": invalid pattern`},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, errs := Build(tt.defs)

			var names []string
			for _, r := range got {
				names = append(names, r.Name)
			}
			if strings.Join(names, ",") != strings.Join(tt.wantNames, ",") {
				t.Fatalf("Build() names = %v, want %v", names, tt.wantNames)
			}

			if len(errs) != len(tt.wantErrs) {
				t.Fatalf("Build() errors = %v, want %d error(s)", errs, len(tt.wantErrs))
			}
			for i, err := range errs {
				if !strings.Contains(err.Error(), tt.wantErrs[i]) {
					t.Fatalf("error %d = %q, want it to contain %q", i, err, tt.wantErrs[i])
				}
				if strings.Contains(err.Error(), "nope") {
					t.Fatalf("error %q leaks the pattern", err)
				}
			}

			if tt.text != "" {
				var found []string
				for _, m := range Find(tt.text, got) {
					found = append(found, m.Rule+":"+m.Value)
				}
				if strings.Join(found, "|") != strings.Join(tt.wantFind, "|") {
					t.Fatalf("Find(%q) = %v, want %v", tt.text, found, tt.wantFind)
				}
			}
		})
	}
}
