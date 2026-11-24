package session

import (
	"fmt"
	"strings"
	"testing"
)

// All values below are fictional test data.

const manyValues = 10000

// manyEmail is the i-th fictional email used by the benchmarks.
func manyEmail(i int) string {
	return fmt.Sprintf("user%05d@example.com", i)
}

// fullSession returns a session holding manyValues placeholders <EMAIL_1> to <EMAIL_10000>.
func fullSession() *Session {
	x := newSession()
	for i := 1; i <= manyValues; i++ {
		x.Placeholder("EMAIL", manyEmail(i))
	}
	return x
}

func BenchmarkPlaceholderMany(b *testing.B) {
	values := make([]string, manyValues)
	for i := range values {
		values[i] = manyEmail(i + 1)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		x := newSession()
		for _, v := range values {
			x.Placeholder("EMAIL", v)
		}
	}
}

func BenchmarkRestoreMany(b *testing.B) {
	const filler = "The quick brown fox jumps over the lazy dog and runs away. "

	b.Run("text_has_all_placeholders", func(b *testing.B) {
		x := fullSession()
		// About 500 KB: 40 bytes of prose, then one placeholder, 10,000 times.
		var sb strings.Builder
		for i := 1; i <= manyValues; i++ {
			sb.WriteString(filler[:40])
			fmt.Fprintf(&sb, "<EMAIL_%d> ", i)
		}
		text := sb.String()
		b.SetBytes(int64(len(text)))
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			x.Restore(text)
		}
	})

	b.Run("text_has_no_placeholders", func(b *testing.B) {
		x := fullSession()
		text := strings.Repeat(filler, 500*1024/len(filler)+1)[:500*1024]
		b.SetBytes(int64(len(text)))
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			x.Restore(text)
		}
	})
}
