package engine

import (
	"testing"
	"time"
)

func TestTillUpdateTime(t *testing.T) {
	at := func(text string) time.Time {
		value, err := time.ParseInLocation("2006-01-02 15:04", text, time.Local)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	for _, check := range []struct {
		since, now, time string
		due              bool
	}{
		{"2026-12-24 14:00", "2026-12-24 20:00", "03:00", false}, // downloaded in the day: waits for the night
		{"2026-12-24 14:00", "2026-12-25 03:00", "03:00", true},
		{"2026-12-24 02:59", "2026-12-24 03:01", "03:00", true},
		{"2026-12-24 03:30", "2026-12-25 02:59", "03:00", false},
		{"2026-12-24 14:00", "2026-12-26 09:00", "03:00", true}, // off at 3 am: switches when next on
		{"2026-12-24 14:00", "2026-12-24 23:59", "nonsense", false},
	} {
		if got := dueSince(at(check.since), check.time, at(check.now)); got != check.due {
			t.Errorf("since %s, now %s, at %s: due %v, want %v", check.since, check.now, check.time, got, check.due)
		}
	}
}
