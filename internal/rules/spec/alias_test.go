package spec

import (
	"strings"
	"testing"
)

// TestBuiltinAlias (eu03b): builtin_alias must name a built-in rule, and CompilePack leaves out a spec whose
// alias is among the enabled built-ins.
func TestBuiltinAlias(t *testing.T) {
	p := mutated(t, `"languages": ["es", "en"], "default_action": "placeholder",`,
		`"languages": ["es", "en"], "default_action": "placeholder", "builtin_alias": "email",`)
	if errs := Validate(p); len(errs) != 0 {
		t.Fatalf("alias email rejected: %v", errs)
	}
	count := func(opts CompileOptions) int {
		rs, errs := CompilePack(p, opts)
		if len(errs) != 0 {
			t.Fatal(errs)
		}
		return len(rs)
	}
	if n := count(CompileOptions{}); n != 2 {
		t.Errorf("no builtins: %d rules, want 2", n)
	}
	if n := count(CompileOptions{Builtins: []string{"phone"}}); n != 2 {
		t.Errorf("phone enabled: %d rules, want 2", n)
	}
	if n := count(CompileOptions{Builtins: []string{"email"}}); n != 1 {
		t.Errorf("email enabled: %d rules, want 1", n)
	}
	p.Specs[0].BuiltinAlias = "nope"
	if errs := Validate(p); len(errs) != 1 || !strings.Contains(errs[0].Error(), "builtin_alias") {
		t.Errorf("unknown alias: %v", errs)
	}
}
