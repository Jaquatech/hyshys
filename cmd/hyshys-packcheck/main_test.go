package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEmbeddedPacksPass(t *testing.T) {
	var out, errOut bytes.Buffer
	paths := []string{"eu-core", "country-de", "country-fr", "country-nl", "country-es", "country-it", "country-pl", "country-se", "country-fi"}
	for i, p := range paths {
		paths[i] = "../../internal/rules/packs/" + p + ".json"
	}
	if code := run(paths, &out, &errOut); code != 0 {
		t.Fatalf("exit %d\n%s%s", code, out.String(), errOut.String())
	}
	for _, id := range []string{"es.dni", "nl.bsn", "de.idnr", "fr.nir", "it.iva", "pl.pesel", "se.personnummer", "fi.hetu"} {
		if !strings.Contains(out.String(), id) {
			t.Errorf("table lacks %s:\n%s", id, out.String())
		}
	}
}

func TestFailingPackExitsNonZero(t *testing.T) {
	dir := t.TempDir()
	good, err := os.ReadFile("../../internal/rules/packs/country-es.json")
	if err != nil {
		t.Fatal(err)
	}
	// A wrong expected text makes one vector fail.
	bad := strings.Replace(string(good), "Mi DNI es <NATIONAL_ID_1>", "Mi DNI es <WRONG_1>", 1)
	path := filepath.Join(dir, "bad.json")
	if err := os.WriteFile(path, []byte(bad), 0o600); err != nil {
		t.Fatal(err)
	}
	var out, errOut bytes.Buffer
	if code := run([]string{path}, &out, &errOut); code != 1 {
		t.Errorf("exit %d, want 1\n%s", code, out.String())
	}
	if code := run([]string{filepath.Join(dir, "missing.json")}, &out, &errOut); code != 1 {
		t.Errorf("missing file: exit %d, want 1", code)
	}
	if code := run(nil, &out, &errOut); code != 2 {
		t.Errorf("no args: exit %d, want 2", code)
	}
}
