package engine

import (
	"sync"
	"time"
)

// Rate limits copied from the main runtime. Main limits only:
// guest link open 30/minute/IP, screen pairing 10/minute per
// tenant+user, screen start 30/minute/IP. Main has NO general
// API/page-action limit and NO login IP limit (password/PIN
// lockouts only), so none is invented here. The GO Publish HTTP
// Wired in http.go: POST /api/go/auth/guest/open (30/min/IP),
// POST /api/go/auth/screen/start (30/min/IP) and pairing approve
// (10/min per tenant+user, in pairing.go). Not applied to auth or
// action endpoints, matching main.

const (
	guestOpenLimit    = 30
	pairingLimit      = 10
	screenStartLimit  = 30
	rateLimitWindow   = time.Minute
	rateLimitMessage  = "Too many tries. Wait a minute."
	pairingLimitError = "Too many tries. Wait a minute and try again"
	screenStartError  = "Too many screens asked for a code. Wait a minute."
)

// slidingLimiter is a per-key sliding-window limiter.
type slidingLimiter struct {
	mu     sync.Mutex
	limit  int
	window time.Duration
	hits   map[string][]time.Time
	now    func() time.Time
}

func newSlidingLimiter(limit int, window time.Duration) *slidingLimiter {
	return &slidingLimiter{limit: limit, window: window, hits: map[string][]time.Time{}, now: time.Now}
}

// allow records one attempt and reports whether it is within
// limit. Main pushes every attempt (successes and blocked alike)
// and blocks when the minute holds more than the limit, so the
// 31st guest open / screen start and the 11th pairing try fail.
func (limiter *slidingLimiter) allow(key string) bool {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	now := limiter.now()
	cutoff := now.Add(-limiter.window)
	if len(limiter.hits) > 5000 {
		limiter.hits = map[string][]time.Time{}
	}
	kept := limiter.hits[key][:0]
	for _, hit := range limiter.hits[key] {
		if hit.After(cutoff) {
			kept = append(kept, hit)
		}
	}
	kept = append(kept, now)
	limiter.hits[key] = kept
	return len(kept) <= limiter.limit
}
