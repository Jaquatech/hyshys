package proxy_test

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"hyshys/internal/proxy"
)

// BenchmarkLiveLarge runs the live handler end to end: anonymize, forward to an echoing upstream,
// restore and answer. The body is dense PII, one line per 200 bytes.
func BenchmarkLiveLarge(b *testing.B) {
	srv := httptest.NewServer(&echoUpstream{})
	b.Cleanup(srv.Close)
	h := proxy.NewLive(options(srv.URL, nil))

	for _, size := range []int{100 << 10, 1 << 20} {
		name := "100KB/dense"
		if size == 1<<20 {
			name = "1MB/dense"
		}
		b.Run(name, func(b *testing.B) {
			text, _ := largeText(size, 200)
			body := largeChatBody(b, text)
			b.SetBytes(int64(len(body)))
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader(body))
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, req)
				if rec.Code != http.StatusOK {
					b.Fatalf("status %d, want 200", rec.Code)
				}
			}
		})
	}
}
