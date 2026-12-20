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
// API has no guest-open/pairing/screen-start endpoints yet, so
// these limiters are ready to wire when those endpoints land;
// they are not applied to auth or action endpoints.

const (
	guestOpenLimit    = 30
	pairingLimit      = 10
	screenStartLimit  = 30
	rateLimitWindow   = time.Minute
	rateLimitMessage  = "Too many tries. Wait a minute."
	pairingLimitError = "Too many pairing tries. Wait a minute."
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

// allow records one attempt and reports whether it is within limit.
func (limiter *slidingLimiter) allow(key string) bool {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	now := limiter.now()
	cutoff := now.Add(-limiter.window)
	kept := limiter.hits[key][:0]
	for _, hit := range limiter.hits[key] {
		if hit.After(cutoff) {
			kept = append(kept, hit)
		}
	}
	if len(kept) >= limiter.limit {
		limiter.hits[key] = kept
		return false
	}
	limiter.hits[key] = append(kept, now)
	return true
}
