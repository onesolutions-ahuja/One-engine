package engine

import (
	"fmt"
	"sort"
	"sync"
	"time"
)

// memoryState backs memory mode (tests and the sample package). It
// enforces the same package permissions and PIN lockout as Postgres
// mode; record sharing is simplified to owner or viewAll/modifyAll,
// because real sharing rules live in platform SQL.
type memoryState struct {
	mu            sync.Mutex
	accessTokens  map[string]Session
	refreshTokens map[string]Session
	records       map[string]map[string]Record // tenant/object -> id -> record
	recordOrder   map[string][]string
	rolesByUser   map[string][]string
	credentials   map[string]MemoryCredential
	pins          map[string]*pinRecord // tenant/user -> user PIN
	staffPins     map[string]*pinRecord // tenant/staff -> staff PIN
	users         map[string]MemoryUser // tenant/user -> user
	sequence      int
}

type pinRecord struct {
	hash        string
	failures    int
	lockedUntil time.Time
}

func newMemoryState(config *MemoryConfig) *memoryState {
	state := &memoryState{
		accessTokens:  map[string]Session{},
		refreshTokens: map[string]Session{},
		records:       map[string]map[string]Record{},
		recordOrder:   map[string][]string{},
		rolesByUser:   map[string][]string{},
		credentials:   map[string]MemoryCredential{},
		pins:          map[string]*pinRecord{},
		staffPins:     map[string]*pinRecord{},
		users:         map[string]MemoryUser{},
	}
	if config == nil {
		return state
	}
	for _, user := range config.Users {
		session := Session{
			tenantID: user.TenantID, userID: user.UserID,
			staffID: user.StaffID, staffName: user.StaffName,
			familyID: "memory-" + user.UserID, appAPI: user.AppAPI,
			profileAPI: user.ProfileAPI, displayName: user.DisplayName,
			email: user.Email, guest: user.Guest,
			expiresAt: time.Now().Add(24 * time.Hour), lastSeenAt: time.Now(),
		}
		if user.AccessToken != "" {
			state.accessTokens[user.AccessToken] = session
		}
		if user.RefreshToken != "" {
			state.refreshTokens[user.RefreshToken] = session
		}
		state.users[user.TenantID+"/"+user.UserID] = user
		if user.PIN != "" {
			if hash, err := hashPIN(user.PIN); err == nil {
				state.pins[user.TenantID+"/"+user.UserID] = &pinRecord{hash: hash}
			}
		}
		if user.StaffPIN != "" && user.StaffID != "" {
			if hash, err := hashPIN(user.StaffPIN); err == nil {
				state.staffPins[user.TenantID+"/"+user.StaffID] = &pinRecord{hash: hash}
			}
		}
	}
	for key, records := range config.Records {
		state.records[key] = map[string]Record{}
		for _, record := range records {
			id, _ := record["Id"].(string)
			if id == "" {
				state.sequence++
				id = fmt.Sprintf("memory-%d", state.sequence)
				record = cloneRecord(record)
				record["Id"] = id
			}
			state.records[key][id] = cloneRecord(record)
			state.recordOrder[key] = append(state.recordOrder[key], id)
		}
	}
	for key, roles := range config.RolesByUser {
		state.rolesByUser[key] = append([]string(nil), roles...)
	}
	for name, credential := range config.Credentials {
		state.credentials[name] = credential
	}
	return state
}

func cloneRecord(record Record) Record {
	if record == nil {
		return Record{}
	}
	clone := make(Record, len(record))
	for key, value := range record {
		clone[key] = value
	}
	return clone
}

func (state *memoryState) objectRecords(tenantID, object string) []Record {
	state.mu.Lock()
	defer state.mu.Unlock()
	key := tenantID + "/" + object
	var records []Record
	for _, id := range state.recordOrder[key] {
		if record, ok := state.records[key][id]; ok {
			if deleted, _ := record["IsDeleted"].(bool); deleted {
				continue
			}
			records = append(records, cloneRecord(record))
		}
	}
	return records
}

func (state *memoryState) getRecord(tenantID, object, id string) (Record, bool) {
	state.mu.Lock()
	defer state.mu.Unlock()
	record, ok := state.records[tenantID+"/"+object][id]
	if !ok {
		return nil, false
	}
	if deleted, _ := record["IsDeleted"].(bool); deleted {
		return nil, false
	}
	return cloneRecord(record), true
}

func (state *memoryState) putRecord(tenantID, object string, record Record) {
	state.mu.Lock()
	defer state.mu.Unlock()
	key := tenantID + "/" + object
	if state.records[key] == nil {
		state.records[key] = map[string]Record{}
	}
	id, _ := record["Id"].(string)
	if _, exists := state.records[key][id]; !exists {
		state.recordOrder[key] = append(state.recordOrder[key], id)
	}
	state.records[key][id] = cloneRecord(record)
}

func (state *memoryState) nextID() string {
	state.mu.Lock()
	defer state.mu.Unlock()
	state.sequence++
	return fmt.Sprintf("memory-%d", state.sequence)
}

// snapshot and restore give memory mode transaction rollback.
func (state *memoryState) snapshot() map[string]map[string]Record {
	state.mu.Lock()
	defer state.mu.Unlock()
	copy := map[string]map[string]Record{}
	for key, records := range state.records {
		copy[key] = map[string]Record{}
		for id, record := range records {
			copy[key][id] = cloneRecord(record)
		}
	}
	return copy
}

func (state *memoryState) restore(snapshot map[string]map[string]Record) {
	state.mu.Lock()
	defer state.mu.Unlock()
	state.records = snapshot
	state.recordOrder = map[string][]string{}
	for key, records := range snapshot {
		for id := range records {
			state.recordOrder[key] = append(state.recordOrder[key], id)
		}
		sort.Strings(state.recordOrder[key])
	}
}
