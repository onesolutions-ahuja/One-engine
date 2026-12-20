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
	mu                 sync.Mutex
	accessTokens       map[string]Session
	refreshTokens      map[string]Session
	records            map[string]map[string]Record // tenant/object -> id -> record
	recordOrder        map[string][]string
	rolesByUser        map[string][]string
	credentials        map[string]MemoryCredential
	pins               map[string]*pinRecord    // tenant/user -> user PIN
	staffPins          map[string]*pinRecord    // tenant/staff -> staff PIN
	users              map[string]MemoryUser    // tenant/user -> user
	clearedLinks       map[string][]clearedLink // tenant/group -> links
	businessCalendars  map[string]map[string]Value
	approvalProcesses  map[string]map[string]Value
	connectorProviders map[string]map[string]Value
	mediaAssets        map[string]*printImage // tenant/id -> stored PDF/image
	reports            []ReportDefinition
	reportFolders      []MemoryReportFolder
	reportPrincipals   map[string][]string // tenant/user -> share principal keys
	sequence           int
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
		clearedLinks:  map[string][]clearedLink{},
	}
	if config == nil {
		return state
	}
	state.businessCalendars = config.BusinessCalendars
	state.approvalProcesses = config.ApprovalProcesses
	state.connectorProviders = config.ConnectorProviders
	state.reports = config.Reports
	state.reportFolders = config.ReportFolders
	state.reportPrincipals = config.ReportPrincipals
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
type memorySnapshot struct {
	records       map[string]map[string]Record
	clearedLinks  map[string][]clearedLink
	reports       []ReportDefinition
	reportFolders []MemoryReportFolder
}

func (state *memoryState) snapshot() memorySnapshot {
	state.mu.Lock()
	defer state.mu.Unlock()
	copy := map[string]map[string]Record{}
	for key, records := range state.records {
		copy[key] = map[string]Record{}
		for id, record := range records {
			copy[key][id] = cloneRecord(record)
		}
	}
	links := map[string][]clearedLink{}
	for key, entries := range state.clearedLinks {
		links[key] = append([]clearedLink(nil), entries...)
	}
	reports := make([]ReportDefinition, len(state.reports))
	for index, report := range state.reports {
		reports[index] = cloneReportDefinition(report)
	}
	return memorySnapshot{records: copy, clearedLinks: links,
		reports: reports, reportFolders: append([]MemoryReportFolder(nil), state.reportFolders...)}
}

func (state *memoryState) restore(snapshot memorySnapshot) {
	state.mu.Lock()
	defer state.mu.Unlock()
	state.records = snapshot.records
	state.clearedLinks = snapshot.clearedLinks
	state.reports = snapshot.reports
	state.reportFolders = snapshot.reportFolders
	state.recordOrder = map[string][]string{}
	for key, records := range snapshot.records {
		for id := range records {
			state.recordOrder[key] = append(state.recordOrder[key], id)
		}
		sort.Strings(state.recordOrder[key])
	}
}

// allRecords returns every record of a tenant including deleted,
// keyed tenant/object, for cascade restore.
func (state *memoryState) allRecords(tenantID string) map[string][]Record {
	state.mu.Lock()
	defer state.mu.Unlock()
	result := map[string][]Record{}
	for key, records := range state.records {
		if len(key) <= len(tenantID) || key[:len(tenantID)+1] != tenantID+"/" {
			continue
		}
		for _, id := range state.recordOrder[key] {
			if record, ok := records[id]; ok {
				result[key] = append(result[key], cloneRecord(record))
			}
		}
	}
	return result
}

func (state *memoryState) rememberClearedLink(tenantID, groupID string, link clearedLink) {
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.clearedLinks == nil {
		state.clearedLinks = map[string][]clearedLink{}
	}
	key := tenantID + "/" + groupID
	state.clearedLinks[key] = append(state.clearedLinks[key], link)
}

func (state *memoryState) clearedLinksFor(tenantID, groupID string) []clearedLink {
	state.mu.Lock()
	defer state.mu.Unlock()
	return append([]clearedLink(nil), state.clearedLinks[tenantID+"/"+groupID]...)
}

// memoryTargetLive reports whether any live record has this id.
func (core *engineCore) memoryTargetLive(tenantID, recordID string) bool {
	for _, records := range core.memory.allRecords(tenantID) {
		for _, record := range records {
			if record["Id"] == recordID && record["IsDeleted"] != true {
				return true
			}
		}
	}
	return false
}

// hasCredential reports whether a named credential exists in memory
// mode. Memory credentials are keyed by name only (test/sample
// mode has no per-tenant credential store).
func (state *memoryState) hasCredential(tenantID, name string) bool {
	_, ok := state.credentials[name]
	return ok
}
