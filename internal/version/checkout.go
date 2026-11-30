package version

import (
	"bufio"
	"os"
	"path/filepath"
	"strings"
)

// checkoutCommit finds the commit of the source checkout that contains dir: the first directory upwards
// with a go.mod declaring `module hyshys` and a .git. It reads files only and returns "" on any problem.
func checkoutCommit(dir string) string {
	if dir == "" {
		return ""
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		return ""
	}
	for {
		if isHyshysModule(filepath.Join(dir, "go.mod")) {
			if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
				return headCommit(filepath.Join(dir, ".git"))
			}
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return ""
		}
		dir = parent
	}
}

func isHyshysModule(goMod string) bool {
	f, err := os.Open(goMod)
	if err != nil {
		return false
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) >= 2 && fields[0] == "module" {
			return strings.Trim(fields[1], "\"") == "hyshys"
		}
	}
	return false
}

// headCommit resolves HEAD for a .git directory, or a .git file that points to a worktree's git directory.
func headCommit(dotGit string) string {
	gitDir := dotGit
	st, err := os.Stat(dotGit)
	if err != nil {
		return ""
	}
	if !st.IsDir() {
		b, err := os.ReadFile(dotGit)
		if err != nil {
			return ""
		}
		rest, ok := strings.CutPrefix(strings.TrimSpace(string(b)), "gitdir:")
		if !ok {
			return ""
		}
		gitDir = strings.TrimSpace(rest)
		if !filepath.IsAbs(gitDir) {
			gitDir = filepath.Join(filepath.Dir(dotGit), gitDir)
		}
	}
	commonDir := gitDir
	if b, err := os.ReadFile(filepath.Join(gitDir, "commondir")); err == nil {
		if c := strings.TrimSpace(string(b)); c != "" {
			if !filepath.IsAbs(c) {
				c = filepath.Join(gitDir, c)
			}
			commonDir = c
		}
	}
	b, err := os.ReadFile(filepath.Join(gitDir, "HEAD"))
	if err != nil {
		return ""
	}
	head := strings.TrimSpace(string(b))
	if ref, ok := strings.CutPrefix(head, "ref:"); ok {
		return resolveRef(strings.TrimSpace(ref), gitDir, commonDir)
	}
	if isHash(head) {
		return head
	}
	return ""
}

func resolveRef(ref, gitDir, commonDir string) string {
	if !strings.HasPrefix(ref, "refs/") {
		return ""
	}
	for _, part := range strings.Split(ref, "/") {
		if part == "" || part == "." || part == ".." || strings.Contains(part, "\\") {
			return ""
		}
	}
	for _, d := range []string{gitDir, commonDir} {
		if b, err := os.ReadFile(filepath.Join(d, filepath.FromSlash(ref))); err == nil {
			if h := strings.TrimSpace(string(b)); isHash(h) {
				return h
			}
		}
	}
	for _, d := range []string{commonDir, gitDir} {
		if h := packedRef(filepath.Join(d, "packed-refs"), ref); h != "" {
			return h
		}
	}
	return ""
}

func packedRef(path, ref string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := sc.Text()
		if line == "" || line[0] == '#' || line[0] == '^' {
			continue
		}
		hash, name, ok := strings.Cut(line, " ")
		if ok && strings.TrimSpace(name) == ref && isHash(hash) {
			return hash
		}
	}
	return ""
}

// isHash reports whether s is a full object name: 40 (SHA-1) or 64 (SHA-256) hex digits.
func isHash(s string) bool {
	if len(s) != 40 && len(s) != 64 {
		return false
	}
	for _, c := range s {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	return true
}
