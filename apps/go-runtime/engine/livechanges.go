package engine

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"regexp"
	"sync"
	"time"
)

// Changes made anywhere, shown at once. The database already says who
// saved what (md_live_changes, main's live-changes.ts): the GO server
// listens to it and each open app asks "what is new since number N?",
// waiting on the line until something is. The page then reads again only
// what shows those objects, with its own rights.

const (
	liveKeep = 1000
	liveWait = 25 * time.Second
)

type liveEvent struct {
	number   int64
	tenantID string
	object   string
	client   string
	screen   string // a paired screen's device key
	setup    bool   // rights or pages changed: for tills only (tillWait)
	// The saved records, for the TS app's stream (webui.go).
	ids       []string
	count     int
	operation string
	// A tap passed on to this login's other screens (relay): never stored.
	relay  string // "preview" or "settled"
	userID string
	tap    liveTap
}

// liveTap is a tap's predicted record changes, then its answer, in the words
// of the main server (LiveRelay in live-changes.ts).
type liveTap struct {
	Batch   string          `json:"batch"`
	OK      *bool           `json:"ok,omitempty"`
	Device  string          `json:"device,omitempty"`
	Session string          `json:"session,omitempty"`
	Changes []liveTapChange `json:"changes"`
}

type liveTapChange struct {
	Object    string `json:"objectApiName"`
	Operation string `json:"operation"`
	Record    Record `json:"record"`
}

const (
	liveTapBytes   = 65536 // a bigger one is not passed on: the saved rows still go
	liveTapChanges = 100
	liveRowIDs     = 40 // rows go with a change up to this many
)

var liveBatchPattern = regexp.MustCompile(`^[0-9a-f]{8}$`)

// readLiveTap reads the "live" part of a save: the tap's name and, on the
// first send, what it predicts. Anything else gives no relay; the save goes on.
func readLiveTap(raw json.RawMessage) (batch string, changes []liveTapChange) {
	var body struct {
		Batch   string          `json:"batch"`
		Changes json.RawMessage `json:"changes"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &body) != nil || !liveBatchPattern.MatchString(body.Batch) {
		return "", nil
	}
	if len(body.Changes) > liveTapBytes || len(body.Changes) == 0 || json.Unmarshal(body.Changes, &changes) != nil {
		return body.Batch, nil
	}
	return body.Batch, checkedTapChanges(changes)
}

// checkedTapChanges: each an object, an operation and a row with an Id, or none.
func checkedTapChanges(changes []liveTapChange) []liveTapChange {
	if len(changes) > liveTapChanges {
		return nil
	}
	for _, change := range changes {
		id, _ := change.Record["Id"].(string)
		if id == "" || !uiNamePattern.MatchString(change.Object) ||
			change.Operation != "create" && change.Operation != "update" && change.Operation != "delete" {
			return nil
		}
	}
	return changes
}

// relay passes a tap on to this login's other open screens at once (a customer
// display shows it as fast as the till), before anything is saved. The stream
// leaves out what the login may not read.
func (hub *liveHub) relay(session Session, kind string, tap liveTap) {
	if tap.Changes == nil {
		tap.Changes = []liveTapChange{}
	}
	hub.add(liveEvent{tenantID: session.tenantID, userID: session.userID, relay: kind, tap: tap})
}

type liveHub struct {
	mu      sync.Mutex
	started bool
	number  int64
	lost    int64  // everything up to here may have been missed
	rights  func() // someone's rights may have changed
	events  []liveEvent
	wake    chan struct{}
}

func newLiveHub() *liveHub { return &liveHub{number: 1, wake: make(chan struct{})} }

func (hub *liveHub) add(event liveEvent) {
	hub.mu.Lock()
	hub.number++
	event.number = hub.number
	hub.events = append(hub.events, event)
	if len(hub.events) > liveKeep {
		hub.lost = hub.events[0].number
		hub.events = append([]liveEvent{}, hub.events[len(hub.events)-liveKeep:]...)
	}
	close(hub.wake)
	hub.wake = make(chan struct{})
	hub.mu.Unlock()
}

// miss tells every page to read again: the line to the database was down.
func (hub *liveHub) miss() {
	hub.mu.Lock()
	hub.number++
	hub.lost = hub.number
	close(hub.wake)
	hub.wake = make(chan struct{})
	hub.mu.Unlock()
	hub.rightsChanged()
}

func (hub *liveHub) rightsChanged() {
	if hub.rights != nil {
		hub.rights()
	}
}

type liveAnswer struct {
	Number  int64    `json:"number"`
	Again   bool     `json:"again,omitempty"`
	Objects []string `json:"objects"`
	Screens []string `json:"screens"`
}

// since collects what a tenant's page missed; the channel closes when
// there is more.
func (hub *liveHub) since(number int64, tenantID, client string) (liveAnswer, <-chan struct{}) {
	hub.mu.Lock()
	defer hub.mu.Unlock()
	answer := liveAnswer{Number: hub.number, Objects: []string{}, Screens: []string{}}
	if number <= 0 {
		return answer, hub.wake
	}
	// A number from another run of the server says nothing here.
	if number < hub.lost || number > hub.number {
		answer.Again = true
		return answer, hub.wake
	}
	objects, screens := map[string]bool{}, map[string]bool{}
	for _, event := range hub.events {
		if event.setup || event.relay != "" || event.number <= number || event.tenantID != tenantID || (client != "" && event.client == client) {
			continue
		}
		objects[event.object], screens[event.screen] = true, true
	}
	answer.Objects, answer.Screens = sortedNames(objects), sortedNames(screens)
	return answer, hub.wake
}

// changedFor: did anything of this tenant change after number? For a till's wait.
func (hub *liveHub) changedFor(number int64, tenantID string) (changed bool, now int64, wake <-chan struct{}) {
	hub.mu.Lock()
	defer hub.mu.Unlock()
	if number <= 0 || number < hub.lost || number > hub.number {
		return number > 0, hub.number, hub.wake
	}
	for _, event := range hub.events {
		if event.relay == "" && event.number > number && event.tenantID == tenantID {
			return true, hub.number, hub.wake
		}
	}
	return false, hub.number, hub.wake
}

// changesSince lists a tenant's saves one by one, for a stream; again is
// true when some may have been missed.
func (hub *liveHub) changesSince(number int64, tenantID string) (events []liveEvent, now int64, again bool, wake <-chan struct{}) {
	hub.mu.Lock()
	defer hub.mu.Unlock()
	if number > 0 && (number < hub.lost || number > hub.number) {
		return nil, hub.number, true, hub.wake
	}
	if number > 0 {
		for _, event := range hub.events {
			if !event.setup && event.number > number && event.tenantID == tenantID {
				events = append(events, event)
			}
		}
	}
	return events, hub.number, false, hub.wake
}

// take reads one database notice.
func (hub *liveHub) take(payload string) {
	var notice struct {
		Kind   string   `json:"k"`
		Tenant string   `json:"t"`
		Object string   `json:"o"`
		Client string   `json:"c"`
		Device string   `json:"d"`
		IDs    []string `json:"ids"`
		Count  int      `json:"n"`
		Op     string   `json:"op"`
	}
	if json.Unmarshal([]byte(payload), &notice) != nil || notice.Tenant == "" {
		return
	}
	switch notice.Kind {
	case "record":
		if notice.Object == "StaffMember" { // their permission set
			hub.rightsChanged()
		}
		hub.add(liveEvent{tenantID: notice.Tenant, object: notice.Object, client: notice.Client,
			ids: notice.IDs, count: notice.Count, operation: notice.Op})
	case "screen":
		hub.add(liveEvent{tenantID: notice.Tenant, screen: notice.Device})
	case "rbac", "page":
		tillSetupChanged.Store(notice.Tenant, time.Now())
		hub.rightsChanged()
		hub.add(liveEvent{tenantID: notice.Tenant, setup: true})
	}
}

// listen starts with the first page that asks, and lasts.
func (hub *liveHub) listen(store *postgresStore, stop <-chan struct{}) {
	hub.mu.Lock()
	if hub.started || store == nil {
		hub.mu.Unlock()
		return
	}
	hub.started = true
	hub.mu.Unlock()
	ctx, cancel := context.WithCancel(context.Background())
	if stop != nil {
		go func() { <-stop; cancel() }()
	}
	go func() {
		defer cancel()
		wait := 250 * time.Millisecond
		for ctx.Err() == nil {
			err := store.listen(ctx, "md_live_changes", func() { hub.miss(); wait = 250 * time.Millisecond }, hub.take)
			if ctx.Err() != nil {
				return
			}
			log.Printf("go-runtime: live changes: %v; trying again", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
			if wait *= 2; wait > 15*time.Second {
				wait = 15 * time.Second
			}
		}
	}()
}

// listen holds one connection on a channel until it breaks.
func (store *postgresStore) listen(ctx context.Context, channel string, ready func(), take func(string)) error {
	held, err := store.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	// The connection listens: it never goes back to the pool.
	connection := held.Hijack()
	defer connection.Close(context.Background())
	if _, err := connection.Exec(ctx, "LISTEN "+channel); err != nil {
		return err
	}
	ready()
	for {
		notice, err := connection.WaitForNotification(ctx)
		if err != nil {
			return err
		}
		take(notice.Payload)
	}
}

type clientIDKey struct{}

// withClientID marks the saves of one open app, so it is not told of its
// own.
func withClientID(ctx context.Context, id string) context.Context {
	if !deviceKeyPattern.MatchString(id) {
		return ctx
	}
	return context.WithValue(ctx, clientIDKey{}, id)
}

func markClient(ctx context.Context, tx querier) {
	if id, ok := ctx.Value(clientIDKey{}).(string); ok {
		_, _ = tx.exec(ctx, `SELECT set_config('une.client_id', $1, true)`, id)
	}
}

func (server *Server) handleLive(writer http.ResponseWriter, request *http.Request, session Session) {
	if _, err := server.packageFor(request.Context(), session, request.PathValue("app")); err != nil {
		writeError(writer, err)
		return
	}
	var body struct {
		Since  int64  `json:"since"`
		Client string `json:"client"`
	}
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	store, _ := server.core.database.(*postgresStore)
	server.core.live.listen(store, server.core.pollerStop)
	timer := time.NewTimer(liveWait)
	defer timer.Stop()
	for {
		answer, wake := server.core.live.since(body.Since, session.tenantID, body.Client)
		if len(answer.Objects) > 0 {
			// Only names of objects this person may read.
			checks := make([]PermissionCheck, len(answer.Objects))
			for index, object := range answer.Objects {
				checks[index] = PermissionCheck{Resource: object, Action: PermissionRead}
			}
			allowed, err := server.services.Permissions.AllowedMany(request.Context(), session, checks)
			if err != nil {
				writeError(writer, err)
				return
			}
			objects := []string{}
			for index, object := range answer.Objects {
				if allowed[checks[index]] {
					objects = append(objects, object)
				}
			}
			answer.Objects = objects
		}
		if body.Since <= 0 || answer.Again || len(answer.Objects) > 0 || len(answer.Screens) > 0 {
			writeJSON(writer, http.StatusOK, answer)
			return
		}
		select {
		case <-request.Context().Done():
			return
		case <-timer.C:
			writeJSON(writer, http.StatusOK, answer)
			return
		case <-wake:
		}
	}
}
