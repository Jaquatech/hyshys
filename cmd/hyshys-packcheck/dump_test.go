package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestDumpVerdicts(t *testing.T) {
	stdin = strings.NewReader("DE89370400440532013000\nDE89370400440532013001\n\n")
	defer func() { stdin = nil }()
	var out, errOut bytes.Buffer
	if code := run([]string{"--dump", "iban"}, &out, &errOut); code != 0 {
		t.Fatalf("exit %d: %s", code, errOut.String())
	}
	want := "DE89370400440532013000\t1\nDE89370400440532013001\t0\n\t0\n"
	if out.String() != want {
		t.Errorf("got %q, want %q", out.String(), want)
	}
}

func TestDumpGenerateRoundTrip(t *testing.T) {
	var gen, errOut bytes.Buffer
	args := []string{"-dump", "luhn", "-params", `{"length":[13,19]}`, "-gen", "20", "-seed", "5"}
	if code := run(args, &gen, &errOut); code != 0 {
		t.Fatalf("exit %d: %s", code, errOut.String())
	}
	if n := strings.Count(gen.String(), "\n"); n != 20 {
		t.Fatalf("%d numbers", n)
	}
	var again bytes.Buffer
	run(args, &again, &errOut)
	if again.String() != gen.String() {
		t.Error("same seed, different numbers")
	}
	stdin = strings.NewReader(gen.String())
	defer func() { stdin = nil }()
	var out bytes.Buffer
	if code := run([]string{"-dump", "luhn", "-params", `{"length":[13,19]}`}, &out, &errOut); code != 0 {
		t.Fatalf("exit %d: %s", code, errOut.String())
	}
	if strings.Count(out.String(), "\t1\n") != 20 {
		t.Errorf("generated numbers not all accepted:\n%s", out.String())
	}
}

func TestDumpErrors(t *testing.T) {
	for _, args := range [][]string{
		{"-dump", "nope"},
		{"-dump", "luhn", "-params", "{"},
		{"-dump", "luhn", "-params", `{"x":1}`},
		{"-dump", "nope", "-gen", "1"},
	} {
		var out, errOut bytes.Buffer
		if code := run(args, &out, &errOut); code != 2 {
			t.Errorf("%v: exit %d", args, code)
		}
		if errOut.Len() == 0 {
			t.Errorf("%v: no message", args)
		}
	}
}
