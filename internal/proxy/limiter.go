package proxy

import (
	"context"
	"sync"
	"time"
)

type acquireOutcome int

const (
	acquireOK acquireOutcome = iota
	acquireQueueFull
	acquireQueueTimeout
	acquireCanceled
)

// gatePool keeps per-upstream concurrency gates across ruleset snapshot refreshes,
// so active in-flight counts and FIFO waiters are never reset when the DB reloads.
type gatePool struct {
	mu    sync.Mutex
	gates map[string]*gate
}

type gate struct {
	mu       sync.Mutex
	maxConc  int
	inFlight int
	waiters  []chan struct{}
}

func newGatePool() *gatePool {
	return &gatePool{gates: make(map[string]*gate)}
}

func (p *gatePool) get(id string) *gate {
	p.mu.Lock()
	defer p.mu.Unlock()
	g, ok := p.gates[id]
	if !ok {
		g = &gate{}
		p.gates[id] = g
	}
	return g
}

func (p *gatePool) acquire(ctx context.Context, id string, maxConc, maxQueue int, timeout time.Duration) (func(), acquireOutcome) {
	if maxConc <= 0 {
		return func() {}, acquireOK
	}
	g := p.get(id)
	release := func() {
		g.mu.Lock()
		g.releaseLocked()
		g.mu.Unlock()
	}
	var once sync.Once
	safeRelease := func() { once.Do(release) }

	g.mu.Lock()
	g.maxConc = maxConc
	// Wake eligible FIFO waiters if maxConc increased.
	for g.inFlight < g.maxConc && len(g.waiters) > 0 {
		w := g.waiters[0]
		g.waiters = g.waiters[1:]
		g.inFlight++
		close(w)
	}
	if g.inFlight < maxConc && len(g.waiters) == 0 {
		g.inFlight++
		g.mu.Unlock()
		return safeRelease, acquireOK
	}
	if maxQueue <= 0 || len(g.waiters) >= maxQueue {
		g.mu.Unlock()
		return nil, acquireQueueFull
	}
	ch := make(chan struct{})
	g.waiters = append(g.waiters, ch)
	g.mu.Unlock()

	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case <-ch:
		return safeRelease, acquireOK
	case <-timer.C:
		g.mu.Lock()
		select {
		case <-ch:
			g.mu.Unlock()
			return safeRelease, acquireOK
		default:
			g.removeWaiterLocked(ch)
			g.mu.Unlock()
			return nil, acquireQueueTimeout
		}
	case <-ctx.Done():
		g.mu.Lock()
		select {
		case <-ch:
			// Slot was handed off just as caller canceled; return it immediately so no slot leaks.
			g.releaseLocked()
			g.mu.Unlock()
			return nil, acquireCanceled
		default:
			g.removeWaiterLocked(ch)
			g.mu.Unlock()
			return nil, acquireCanceled
		}
	}
}

func (g *gate) releaseLocked() {
	if len(g.waiters) > 0 && g.inFlight <= g.maxConc {
		w := g.waiters[0]
		g.waiters = g.waiters[1:]
		close(w)
		return
	}
	g.inFlight--
}

func (g *gate) removeWaiterLocked(ch chan struct{}) {
	for i, w := range g.waiters {
		if w == ch {
			g.waiters = append(g.waiters[:i], g.waiters[i+1:]...)
			return
		}
	}
}
