package packs

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"hyshys/internal/rules/spec"
)

func writePack(t *testing.T, dir, file string, p spec.Pack) {
	t.Helper()
	data, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, file), data, 0o600); err != nil {
		t.Fatal(err)
	}
}

func embeddedPack(t *testing.T, id string) spec.Pack {
	t.Helper()
	ps, err := Embedded()
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range ps {
		if p.Pack == id {
			return p
		}
	}
	t.Fatalf("no embedded pack %s", id)
	return spec.Pack{}
}

func TestLoadWithoutDirIsEmbedded(t *testing.T) {
	a, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := Embedded()
	if len(a) != len(b) {
		t.Errorf("Load(\"\") has %d packs, Embedded %d", len(a), len(b))
	}
}

func TestLoadDirOverridesAndAdds(t *testing.T) {
	dir := t.TempDir()
	base, _ := Embedded()

	nl := embeddedPack(t, "country-nl")
	nl.Version = "9.9.9"
	nl.Specs = nl.Specs[:1]
	writePack(t, dir, "nl.json", nl)

	extra := embeddedPack(t, "country-nl")
	extra.Pack = "custom"
	extra.Specs = extra.Specs[:1]
	extra.Specs[0].ID = "nl.extra"
	writePack(t, dir, "custom.json", extra)
	os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("not a pack"), 0o600)

	got, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(base)+1 {
		t.Fatalf("%d packs, want %d", len(got), len(base)+1)
	}
	pos := -1
	for i, p := range base {
		if p.Pack == "country-nl" {
			pos = i
		}
	}
	if got[pos].Pack != "country-nl" || got[pos].Version != "9.9.9" || len(got[pos].Specs) != 1 {
		t.Errorf("override at %d = %s %s with %d specs", pos, got[pos].Pack, got[pos].Version, len(got[pos].Specs))
	}
	if last := got[len(got)-1]; last.Pack != "custom" {
		t.Errorf("extra pack is %s, want it last", last.Pack)
	}
}

func TestLoadBrokenFileNamesTheFile(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "broken.json"), []byte(`{"schema":1,"pack":`), 0o600)
	_, err := Load(dir)
	if err == nil || !strings.Contains(err.Error(), "broken.json") {
		t.Fatalf("err = %v, want it to name broken.json", err)
	}

	dir = t.TempDir()
	bad := embeddedPack(t, "country-nl")
	bad.Pack = "bad"
	bad.Specs = []spec.Spec{bad.Specs[0]}
	bad.Specs[0].ID = "nl.bad"
	bad.Specs[0].Pattern = "(" // not RE2
	writePack(t, dir, "invalid.json", bad)
	if _, err := Load(dir); err == nil || !strings.Contains(err.Error(), "invalid.json") {
		t.Fatalf("err = %v, want it to name invalid.json", err)
	}
}

func TestLoadRejectsSpecIDInTwoPacks(t *testing.T) {
	dir := t.TempDir()
	dup := embeddedPack(t, "country-nl")
	dup.Pack = "dup"
	writePack(t, dir, "dup.json", dup)
	if _, err := Load(dir); err == nil || !strings.Contains(err.Error(), "nl.bsn") {
		t.Fatalf("err = %v, want the duplicate spec id", err)
	}
}

func TestLoadMissingDir(t *testing.T) {
	if _, err := Load(filepath.Join(t.TempDir(), "nope")); err == nil {
		t.Fatal("want an error for a missing directory")
	}
}
