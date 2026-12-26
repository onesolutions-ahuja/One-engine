package tillline

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// The platform's side: it joins two callers, the till and the helper.
//
// Each side takes what the other sent as one long answer ("down") and sends
// its own in numbered pieces ("up"). Plain HTTP: it passes the platform's web
// server and any shop's network as they are.

const (
	waitFor    = 25 * time.Second // a till's question is held open this long
	onlineFor  = 60 * time.Second // a till that asked this recently can be called
	joinWithin = 30 * time.Second // both sides must be there by then
	stillHere  = 20 * time.Second // an empty piece, so that nothing on the way hangs up
	maxPiece   = 256 << 10
	maxLines   = 32
	maxPerTill = 4
	signedFor  = 2 * time.Minute
)

// Call: a line to take part in, and this side's key to it.
type Call struct {
	Line string `json:"line"`
	Key  string `json:"key"`
}

var (
	ErrNotAllowed = errors.New("this key does not open tills")
	ErrOffline    = errors.New("this till is not reachable now: it is off or has no internet")
	ErrBusy       = errors.New("too many lines are open")
)

type side struct {
	key   string
	in    chan []byte // what this side is sent
	taken bool
	mu    sync.Mutex // one piece at a time
	next  int
}

type line struct {
	till  string
	sides [2]*side
	done  chan struct{}
	once  sync.Once
}

func (line *line) end() { line.once.Do(func() { close(line.done) }) }

type waiting struct {
	seen  time.Time
	calls chan Call
}

// Relay is the platform's exchange. It keeps nothing: a restart ends the lines.
type Relay struct {
	Keys  []ed25519.PublicKey
	mu    sync.Mutex
	tills map[string]*waiting
	lines map[string]*line
	seen  map[string]time.Time // nonces used
}

func NewRelay(keys []ed25519.PublicKey) *Relay {
	return &Relay{Keys: keys, tills: map[string]*waiting{}, lines: map[string]*line{}, seen: map[string]time.Time{}}
}

func random() string {
	content := make([]byte, 32)
	if _, err := rand.Read(content); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(content)
}

// Check: signed by a support key, for this platform, just now, and never seen before.
// more: other keys that count for this question (the help code of one till).
func (relay *Relay) Check(question Signed, action, host string, more ...ed25519.PublicKey) error {
	now := time.Now()
	age := now.Sub(time.Unix(question.At, 0))
	if question.Action != action || question.Host != host || age > signedFor || age < -signedFor ||
		len(question.Nonce) < 20 || len(question.Nonce) > 100 || !question.SignedBy(relay.Keys) && !question.SignedBy(more) {
		return ErrNotAllowed
	}
	relay.mu.Lock()
	defer relay.mu.Unlock()
	for nonce, at := range relay.seen {
		if now.Sub(at) > 3*signedFor {
			delete(relay.seen, nonce)
		}
	}
	if _, used := relay.seen[question.Nonce]; used {
		return ErrNotAllowed
	}
	relay.seen[question.Nonce] = now
	return nil
}

func (relay *Relay) waiter(till string) *waiting {
	found := relay.tills[till]
	if found == nil {
		found = &waiting{calls: make(chan Call, maxPerTill)}
		relay.tills[till] = found
	}
	return found
}

// Wait: the till's question "is anyone calling?". An empty Call: no.
func (relay *Relay) Wait(ctx context.Context, till string) Call {
	relay.mu.Lock()
	waiter := relay.waiter(till)
	waiter.seen = time.Now()
	relay.mu.Unlock()
	defer func() {
		if ctx.Err() == nil {
			relay.mu.Lock()
			waiter.seen = time.Now()
			relay.mu.Unlock()
		}
	}()
	select {
	case call := <-waiter.calls:
		return call
	case <-ctx.Done():
	case <-time.After(waitFor):
	}
	return Call{}
}

// Online: the till asked a moment ago.
func (relay *Relay) Online(till string) bool {
	relay.mu.Lock()
	defer relay.mu.Unlock()
	waiter := relay.tills[till]
	return waiter != nil && time.Since(waiter.seen) < onlineFor
}

// Open: a line to a till. The caller has been checked.
func (relay *Relay) Open(till string) (Call, error) {
	relay.mu.Lock()
	defer relay.mu.Unlock()
	waiter := relay.tills[till]
	if waiter == nil || time.Since(waiter.seen) >= onlineFor {
		return Call{}, ErrOffline
	}
	same := 0
	for _, open := range relay.lines {
		if open.till == till {
			same++
		}
	}
	if len(relay.lines) >= maxLines || same >= maxPerTill {
		return Call{}, ErrBusy
	}
	id := random()
	made := &line{till: till, done: make(chan struct{})}
	for index := range made.sides {
		made.sides[index] = &side{key: random(), in: make(chan []byte, 4)}
	}
	select {
	case waiter.calls <- Call{Line: id, Key: made.sides[0].key}:
	default:
		return Call{}, ErrBusy
	}
	relay.lines[id] = made
	go func() {
		select {
		case <-made.done:
		case <-time.After(joinWithin):
			made.sides[0].mu.Lock()
			first := made.sides[0].taken
			made.sides[0].mu.Unlock()
			made.sides[1].mu.Lock()
			second := made.sides[1].taken
			made.sides[1].mu.Unlock()
			if !first || !second {
				made.end()
			}
			<-made.done
		}
		time.Sleep(5 * time.Second) // the last pieces are still being taken
		relay.mu.Lock()
		delete(relay.lines, id)
		relay.mu.Unlock()
	}()
	return Call{Line: id, Key: made.sides[1].key}, nil
}

// EndTill hangs up every line of a till (it was blocked).
func (relay *Relay) EndTill(till string) {
	relay.mu.Lock()
	defer relay.mu.Unlock()
	for _, open := range relay.lines {
		if open.till == till {
			open.end()
		}
	}
}

// find: the line and the caller's own side (0 the till, 1 the helper).
func (relay *Relay) find(request *http.Request) (*line, int) {
	relay.mu.Lock()
	found := relay.lines[request.PathValue("line")]
	relay.mu.Unlock()
	if found == nil {
		return nil, 0
	}
	key := []byte(request.Header.Get("X-Line-Key"))
	for index, side := range found.sides {
		if subtle.ConstantTimeCompare(key, []byte(side.key)) == 1 {
			return found, index
		}
	}
	return nil, 0
}

// Down: what the other side sends, as it comes.
func (relay *Relay) Down(writer http.ResponseWriter, request *http.Request) {
	line, index := relay.find(request)
	if line == nil {
		http.NotFound(writer, request)
		return
	}
	mine := line.sides[index]
	mine.mu.Lock()
	taken := mine.taken
	mine.taken = true
	mine.mu.Unlock()
	if taken {
		http.Error(writer, "taken", http.StatusConflict)
		return
	}
	defer line.end()
	writer.Header().Set("Content-Type", "application/octet-stream")
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("X-Accel-Buffering", "no")
	flush := http.NewResponseController(writer)
	send := func(piece []byte) bool {
		var size [4]byte
		binary.BigEndian.PutUint32(size[:], uint32(len(piece)))
		if _, err := writer.Write(size[:]); err != nil {
			return false
		}
		if _, err := writer.Write(piece); err != nil {
			return false
		}
		return flush.Flush() == nil
	}
	if !send(nil) {
		return
	}
	tick := time.NewTicker(stillHere)
	defer tick.Stop()
	for {
		select {
		case piece := <-mine.in:
			if !send(piece) {
				return
			}
			continue
		default:
		}
		select {
		case piece := <-mine.in:
			if !send(piece) {
				return
			}
		case <-tick.C:
			if !send(nil) {
				return
			}
		case <-request.Context().Done():
			return
		case <-line.done:
			for { // what was sent before the other side hung up
				select {
				case piece := <-mine.in:
					if !send(piece) {
						return
					}
				default:
					return
				}
			}
		}
	}
}

// Up: piece n from this side. Sent again (its answer was lost) it counts once.
func (relay *Relay) Up(writer http.ResponseWriter, request *http.Request) {
	line, index := relay.find(request)
	if line == nil {
		http.NotFound(writer, request)
		return
	}
	number, err := strconv.Atoi(request.URL.Query().Get("n"))
	piece, readErr := io.ReadAll(http.MaxBytesReader(writer, request.Body, maxPiece))
	if err != nil || readErr != nil {
		http.Error(writer, "bad piece", http.StatusBadRequest)
		return
	}
	mine, other := line.sides[index], line.sides[1-index]
	mine.mu.Lock()
	defer mine.mu.Unlock()
	if number < mine.next {
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	if number > mine.next {
		http.Error(writer, "a piece is missing", http.StatusConflict)
		return
	}
	if len(piece) > 0 {
		select {
		case other.in <- piece:
		case <-line.done:
			http.Error(writer, "ended", http.StatusGone)
			return
		case <-request.Context().Done():
			return
		case <-time.After(time.Minute):
			line.end()
			http.Error(writer, "nobody takes it", http.StatusGone)
			return
		}
	}
	mine.next++
	if request.URL.Query().Get("end") == "1" {
		line.end()
	}
	writer.WriteHeader(http.StatusNoContent)
}
