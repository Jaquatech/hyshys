package rules

import (
	"math/rand"
	"reflect"
	"strings"
	"testing"
)

// findNames (the fast finder) must give the same spans as nameRe (the reference regex).
func TestFindNamesEqualsRegex(t *testing.T) {
	vocab := []string{"Matti", "Anna", "Anna-Liisa", "Anna-liisa", "Dr", "Dr.", "Mrs", "Prof", "Herra", "Smith", "O'Brien", "Meikäläinen",
		"Äiti", "MARK", "Mark", "mark", "Rose", "and", "the", "Softico", "Oy", "Virtanen-Koski", "X", "Jo", "Jan", ".", ",", "\n", "42"}
	seps := []string{" ", " ", " ", "  ", "\t", ". ", ", ", "\n"}
	rng := rand.New(rand.NewSource(7))
	for i := 0; i < 3000; i++ {
		var b strings.Builder
		for n := rng.Intn(12) + 1; n > 0; n-- {
			b.WriteString(vocab[rng.Intn(len(vocab))])
			b.WriteString(seps[rng.Intn(len(seps))])
		}
		text := b.String()
		var want [][]int
		want = append(want, nameRe.FindAllStringIndex(text, -1)...)
		got := findNames(text)
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("text %q: findNames = %v, regex = %v", text, got, want)
		}
	}
}
