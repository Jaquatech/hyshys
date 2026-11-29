package proxy

import "time"

// SetStreamIdleTimeout sets the idle timeout of streamed replies for a test and returns a function that restores it.
func SetStreamIdleTimeout(d time.Duration) (restore func()) {
	old := streamIdleTimeout
	streamIdleTimeout = d
	return func() { streamIdleTimeout = old }
}
