package version

import (
	"os"
	"path/filepath"
	"runtime/debug"
	"testing"
)

const (
	hashA = "0123456789abcdef0123456789abcdef01234567"
	hashB = "fedcba9876543210fedcba9876543210fedcba98"
)

func put(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestCheckoutCommit(t *testing.T) {
	const goMod = "module hyshys\n\ngo 1.22\n"
	tests := []struct {
		name  string
		setup func(root string) string // returns the start directory
		want  string
	}{
		{"branch ref", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/HEAD", "ref: refs/heads/main\n")
			put(t, r+"/.git/refs/heads/main", hashA+"\n")
			return r
		}, hashA},
		{"packed ref, started in a subfolder", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/HEAD", "ref: refs/heads/main\n")
			put(t, r+"/.git/packed-refs", "# pack-refs\n"+hashB+" refs/heads/other\n"+hashA+" refs/heads/main\n^"+hashB+"\n")
			put(t, r+"/cmd/hyshys/x.go", "package main")
			return r + "/cmd/hyshys"
		}, hashA},
		{"detached HEAD", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/HEAD", hashB+"\n")
			return r
		}, hashB},
		{"worktree", func(r string) string {
			put(t, r+"/main/.git/refs/heads/feature", "")
			put(t, r+"/main/.git/packed-refs", hashA+" refs/heads/feature\n")
			put(t, r+"/main/.git/worktrees/wt/HEAD", "ref: refs/heads/feature\n")
			put(t, r+"/main/.git/worktrees/wt/commondir", "../..\n")
			put(t, r+"/wt/go.mod", goMod)
			put(t, r+"/wt/.git", "gitdir: "+filepath.Join(r, "main", ".git", "worktrees", "wt")+"\n")
			return r + "/wt"
		}, hashA},
		{"worktree with relative gitdir and loose ref", func(r string) string {
			put(t, r+"/main/.git/refs/heads/feature", hashB+"\n")
			put(t, r+"/main/.git/worktrees/wt/HEAD", "ref: refs/heads/feature\n")
			put(t, r+"/main/.git/worktrees/wt/commondir", "../..\n")
			put(t, r+"/main/wt/go.mod", goMod)
			put(t, r+"/main/wt/.git", "gitdir: ../.git/worktrees/wt\n")
			return r + "/main/wt"
		}, hashB},
		{"other module is ignored", func(r string) string {
			put(t, r+"/go.mod", "module example.com/other\n")
			put(t, r+"/.git/HEAD", hashA+"\n")
			return r
		}, ""},
		{"no .git", func(r string) string {
			put(t, r+"/go.mod", goMod)
			return r
		}, ""},
		{"missing HEAD", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/refs/heads/main", hashA)
			return r
		}, ""},
		{"broken HEAD", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/HEAD", "garbage\n")
			return r
		}, ""},
		{"ref file missing", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/HEAD", "ref: refs/heads/gone\n")
			return r
		}, ""},
		{"malformed hash in ref", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/HEAD", "ref: refs/heads/main\n")
			put(t, r+"/.git/refs/heads/main", "not-a-hash\n")
			return r
		}, ""},
		{"ref escaping the git dir", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git/HEAD", "ref: refs/../../x\n")
			put(t, r+"/x", hashA)
			return r
		}, ""},
		{"broken gitdir file", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git", "nonsense")
			return r
		}, ""},
		{"gitdir points nowhere", func(r string) string {
			put(t, r+"/go.mod", goMod)
			put(t, r+"/.git", "gitdir: "+filepath.Join(r, "nope")+"\n")
			return r
		}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			if got := checkoutCommit(tt.setup(root)); got != tt.want {
				t.Errorf("commit = %q, want %q", got, tt.want)
			}
		})
	}
}

func stubEnv(t *testing.T, bi func() (*debug.BuildInfo, bool), dir string) {
	t.Helper()
	ob, og := readBuildInfo, getwd
	readBuildInfo = bi
	getwd = func() (string, error) { return dir, nil }
	resetForTest()
	t.Cleanup(func() { readBuildInfo, getwd = ob, og; resetForTest() })
}

func noBuildInfo() (*debug.BuildInfo, bool) { return nil, false }

func TestBuildInfoWinsOverCheckout(t *testing.T) {
	root := t.TempDir()
	put(t, root+"/go.mod", "module hyshys\n")
	put(t, root+"/.git/HEAD", hashB+"\n")
	stubEnv(t, func() (*debug.BuildInfo, bool) {
		return &debug.BuildInfo{Settings: []debug.BuildSetting{{Key: "vcs.revision", Value: hashA}}}, true
	}, root)
	if got := Current().Commit; got != "0123456" {
		t.Errorf("commit = %q, want build info 0123456", got)
	}
}

func TestCheckoutUsedWithoutBuildInfo(t *testing.T) {
	root := t.TempDir()
	put(t, root+"/go.mod", "module hyshys\n")
	put(t, root+"/.git/HEAD", hashB+"\n")
	stubEnv(t, noBuildInfo, root)
	got := Current()
	if got.Commit != "fedcba9" || got.Built != "unknown" {
		t.Errorf("got %+v", got)
	}
}

func TestUnknownWithoutAnything(t *testing.T) {
	stubEnv(t, noBuildInfo, t.TempDir())
	if got := Current().Commit; got != "unknown" {
		t.Errorf("commit = %q, want unknown", got)
	}
}

func TestCommitCachedAfterHeadChanges(t *testing.T) {
	root := t.TempDir()
	put(t, root+"/go.mod", "module hyshys\n")
	put(t, root+"/.git/HEAD", hashA+"\n")
	stubEnv(t, noBuildInfo, root)
	if got := Current().Commit; got != "0123456" {
		t.Fatalf("first = %q", got)
	}
	put(t, root+"/.git/HEAD", hashB+"\n")
	if got := Current().Commit; got != "0123456" {
		t.Errorf("after rewrite = %q, want cached 0123456", got)
	}
	if got := StartupLine(); got != "hyshys "+Version+" (commit 0123456)" {
		t.Errorf("line = %q", got)
	}
}

func TestStartupLine(t *testing.T) {
	tests := []struct {
		name string
		b    Build
		want string
	}{
		{"all", Build{"3633b78", "2026-11-30T11:35:13Z", false}, "hyshys 0.5.7 (commit 3633b78, 2026-11-30T11:35:13Z)"},
		{"modified", Build{"3633b78", "2026-11-30T11:35:13Z", true}, "hyshys 0.5.7 (commit 3633b78, 2026-11-30T11:35:13Z, modified)"},
		{"no time", Build{"3633b78", "unknown", false}, "hyshys 0.5.7 (commit 3633b78)"},
		{"no time, modified", Build{"3633b78", "unknown", true}, "hyshys 0.5.7 (commit 3633b78, modified)"},
		{"no commit", Build{"unknown", "unknown", false}, "hyshys 0.5.7 (commit unknown)"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := startupLine("0.5.7", tt.b); got != tt.want {
				t.Errorf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestModifiedFromBuildInfo(t *testing.T) {
	stubEnv(t, func() (*debug.BuildInfo, bool) {
		return &debug.BuildInfo{Settings: []debug.BuildSetting{
			{Key: "vcs.revision", Value: hashA},
			{Key: "vcs.time", Value: "2026-11-30T11:35:13Z"},
			{Key: "vcs.modified", Value: "true"},
		}}, true
	}, t.TempDir())
	want := "hyshys " + Version + " (commit 0123456, 2026-11-30T11:35:13Z, modified)"
	if got := StartupLine(); got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}
