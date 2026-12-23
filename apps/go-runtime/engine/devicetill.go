package engine

import (
	"context"
	"log"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Which till a device is: @ThisPage.Till.Id / .Name / .Code / .Location /
// .LocationCode, and @ThisPage.Device.Key / .MirrorKey / .Ip / .Agent.
// Same rules as the main server (till-assignment-service.ts,
// till-login-service.ts, page-code-runtime.ts findDeviceTill).
//
// The device only says its key; a key can be copied, so it never proves
// anything. The sign-in that holds the till does. Nothing the client says
// about Till, Session or Ip is believed: they are written here, from the
// server's own data, before a formula or action reads them.

const (
	tillObject     = "NamedDevice"
	tillDeviceType = "POS Terminal"
	tillLookupTime = 10 * time.Second
)

var deviceKeyPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)

type cachedTill struct {
	till      map[string]Value
	mirrorKey string
	until     time.Time
}

// deviceTills keeps the last answers for a few seconds: a page asks on
// every tap, and a till hardly ever changes.
type deviceTills struct {
	mu      sync.Mutex
	entries map[string]cachedTill
}

func (tills *deviceTills) get(key string) (cachedTill, bool) {
	if tills == nil {
		return cachedTill{}, false
	}
	tills.mu.Lock()
	defer tills.mu.Unlock()
	entry, ok := tills.entries[key]
	return entry, ok && time.Now().Before(entry.until)
}

func (tills *deviceTills) put(key string, entry cachedTill) {
	if tills == nil {
		return
	}
	tills.mu.Lock()
	defer tills.mu.Unlock()
	if tills.entries == nil || len(tills.entries) > 5000 {
		tills.entries = map[string]cachedTill{}
	}
	entry.until = time.Now().Add(tillLookupTime)
	tills.entries[key] = entry
}

// forget drops a tenant's answers: a Named Device was saved.
func (tills *deviceTills) forget(tenantID string) {
	if tills == nil {
		return
	}
	tills.mu.Lock()
	defer tills.mu.Unlock()
	for key := range tills.entries {
		if strings.HasPrefix(key, tenantID+"/") {
			delete(tills.entries, key)
		}
	}
}

// fillPageValues writes what only the server knows into the page's
// values and returns them.
func (server *Server) fillPageValues(ctx context.Context, request *http.Request, session Session, values map[string]Value) map[string]Value {
	if values == nil {
		values = map[string]Value{}
	}
	// The older flat spelling must not stand in for them either.
	for name := range values {
		lower := strings.ToLower(name)
		for _, own := range []string{"thispage.till.", "thispage.session.", "thispage.device.ip", "till.", "session.id"} {
			if strings.HasPrefix(lower, own) {
				delete(values, name)
			}
		}
	}
	page := childMap(values, "ThisPage")
	putValue(page, "Session", map[string]any{"Id": session.FamilyID()})
	device := childMap(page, "Device")
	key, _ := nestedValue(device, []string{"Key"})
	deviceKey, _ := key.(string)
	if !deviceKeyPattern.MatchString(deviceKey) {
		deviceKey = ""
	}
	putValue(device, "Key", deviceKey)
	putValue(device, "Ip", limitText(clientAddress(request), 64))
	putValue(device, "Agent", limitText(request.UserAgent(), 255))
	till, mirrorKey := server.core.tillOfDevice(ctx, session, deviceKey)
	// A display opened from a till says which till it follows.
	opener, _ := nestedValue(device, []string{"MirrorKey"})
	if text, _ := opener.(string); !deviceKeyPattern.MatchString(text) {
		putValue(device, "MirrorKey", mirrorKey)
	}
	putValue(page, "Till", till)
	return values
}

func limitText(text string, limit int) string {
	if len(text) > limit {
		return text[:limit]
	}
	return text
}

func noTill() map[string]Value {
	return map[string]Value{"Id": "", "Name": "", "Code": "", "Location": "", "LocationCode": ""}
}

// tillOfDevice returns this device's till (blank when it is none) and the
// key of the device whose sale it shows.
func (core *engineCore) tillOfDevice(ctx context.Context, session Session, deviceKey string) (map[string]Value, string) {
	if deviceKey == "" {
		return noTill(), ""
	}
	cacheKey := session.tenantID + "/" + session.userID + "/" + session.FamilyID() + "/" + deviceKey
	entry, ok := core.deviceTills.get(cacheKey)
	if !ok {
		entry = cachedTill{till: core.findDeviceTill(ctx, session, deviceKey),
			mirrorKey: core.findMirrorKey(ctx, session, deviceKey)}
		core.deviceTills.put(cacheKey, entry)
	}
	// Each request gets a copy of its own.
	return clonePageValues(entry.till), entry.mirrorKey
}

// activeTills lists active POS Terminals, at most two.
func (core *engineCore) activeTills(ctx context.Context, session Session, field, value string) ([]Record, error) {
	children := []*Filter{
		{Operator: FilterEqual, Field: "DeviceType", Value: tillDeviceType},
		{Operator: FilterEqual, Field: "Active", Value: true},
	}
	if field != "" {
		children = append(children, &Filter{Operator: FilterEqual, Field: field, Value: value})
	}
	result, err := core.services.Data.Query(ctx, session, Query{
		Object: tillObject, AllFields: true, Limit: 2,
		Filter: &Filter{Operator: FilterAnd, Children: children},
	})
	return result.Records, err
}

func (core *engineCore) findDeviceTill(ctx context.Context, session Session, deviceKey string) map[string]Value {
	found := noTill()
	tills, err := core.activeTills(ctx, session, "DeviceId", deviceKey)
	if err != nil {
		// No right to read Named Devices, or none in this company.
		return found
	}
	if len(tills) == 0 {
		return found
	}
	id := recordIDText(tills[0]["Id"])
	allowed, err := core.mayUseTill(ctx, session, id)
	if err != nil {
		log.Printf("go-runtime: till login: %v", err)
	}
	if !allowed {
		return found
	}
	found["Id"] = id
	found["Name"] = toText(tills[0]["Name"])
	found["Code"] = toText(tills[0]["Code"])
	location := recordIDText(tills[0]["Location"])
	found["Location"] = location
	if location != "" {
		if record, err := core.services.Records.Get(ctx, session, "Location", location); err == nil {
			found["LocationCode"] = toText(record["Code"])
		}
	}
	return found
}

// findMirrorKey: a till shows its own sale; a customer display shows the
// till it is linked to, or the shop's only till.
func (core *engineCore) findMirrorKey(ctx context.Context, session Session, deviceKey string) string {
	for _, link := range []struct{ field, value string }{{"CustomerDisplayKey", deviceKey}, {"", ""}} {
		tills, err := core.activeTills(ctx, session, link.field, link.value)
		if err != nil {
			continue
		}
		if len(tills) == 0 || (link.field == "" && len(tills) != 1) {
			continue
		}
		if key := toText(tills[0]["DeviceId"]); deviceKeyPattern.MatchString(key) {
			return key
		}
	}
	return deviceKey
}

// ---- One live sign-in per till (md_till_logins, shared with main) ----

func (core *engineCore) tillLoginsKept(ctx context.Context, db querier) bool {
	rows, err := db.query(ctx, `SELECT to_regclass('md_till_logins') IS NOT NULL
  AND to_regclass('md_session_groups') IS NOT NULL
  AND to_regclass('md_device_app_logins') IS NOT NULL AS kept`)
	return err == nil && len(rows) > 0 && rowBool(rows[0], "kept")
}

// loginGroup: the sign-ins of one browser share a group.
func loginGroup(ctx context.Context, db querier, session Session) (string, error) {
	rows, err := db.query(ctx, `SELECT login_group FROM md_session_groups WHERE tenant_id = $1 AND family_id = $2`,
		session.tenantID, session.familyID)
	if err != nil {
		return "", err
	}
	if len(rows) > 0 {
		return rowString(rows[0], "login_group"), nil
	}
	return session.familyID, nil
}

// tillFree is true when group holds the till or no live sign-in does.
func tillFree(ctx context.Context, db querier, tenantID, tillID, group string) (free bool, held bool, err error) {
	rows, err := db.query(ctx, `SELECT login_group FROM md_till_logins WHERE tenant_id = $1 AND till_id = $2`, tenantID, tillID)
	if err != nil {
		return false, false, err
	}
	if len(rows) == 0 {
		return true, false, nil
	}
	holder := rowString(rows[0], "login_group")
	if holder == group {
		return true, true, nil
	}
	live, err := db.query(ctx, `
SELECT 1 AS live FROM (SELECT $2::uuid AS family_id UNION
  SELECT family_id FROM md_session_groups WHERE tenant_id = $1 AND login_group = $2::uuid) f
WHERE EXISTS (SELECT 1 FROM md_refresh_sessions r WHERE r.tenant_id = $1 AND r.family_id = f.family_id
    AND r.revoked_at IS NULL AND r.expires_at > now() AND r.absolute_expires_at > now())
  OR EXISTS (SELECT 1 FROM md_sessions s WHERE s.tenant_id = $1 AND s.family_id = f.family_id
    AND s.revoked_at IS NULL AND s.expires_at > now())
LIMIT 1`, tenantID, holder)
	return len(live) == 0, false, err
}

func lockTill(ctx context.Context, tx querier, tenantID, tillID string) error {
	_, err := tx.exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, tenantID+":till-login:"+tillID)
	return err
}

func holdTill(ctx context.Context, tx querier, tenantID, tillID, group string) error {
	// A sign-in is one till.
	if _, err := tx.exec(ctx, `DELETE FROM md_till_logins WHERE tenant_id = $1 AND login_group = $2 AND till_id <> $3`,
		tenantID, group, tillID); err != nil {
		return err
	}
	_, err := tx.exec(ctx, `
INSERT INTO md_till_logins (tenant_id, till_id, login_group) VALUES ($1, $2, $3)
ON CONFLICT (tenant_id, till_id) DO UPDATE SET login_group = EXCLUDED.login_group, claimed_at = now()`,
		tenantID, tillID, group)
	return err
}

// linkTillDevice remembers which app sign-in uses the device.
func linkTillDevice(ctx context.Context, tx querier, session Session, deviceID string, used bool) error {
	if !used || session.appAPI == "" || session.familyID == "" {
		_, err := tx.exec(ctx, `DELETE FROM md_device_app_logins WHERE tenant_id = $1 AND device_id = $2`,
			session.tenantID, deviceID)
		return err
	}
	_, err := tx.exec(ctx, `
INSERT INTO md_device_app_logins (tenant_id, device_id, app_api, family_id) VALUES ($1, $2, $3, $4)
ON CONFLICT (tenant_id, device_id) DO UPDATE
SET app_api = EXCLUDED.app_api, family_id = EXCLUDED.family_id, linked_at = now()`,
		session.tenantID, deviceID, session.appAPI, session.familyID)
	return err
}

// mayUseTill: yes when this sign-in holds the till, or no live one does
// (it then holds it).
func (core *engineCore) mayUseTill(ctx context.Context, session Session, tillID string) (bool, error) {
	if !core.postgres() {
		return true, nil
	}
	if session.familyID == "" {
		return false, nil
	}
	db := core.querierFor(ctx)
	if !core.tillLoginsKept(ctx, db) {
		return true, nil
	}
	group, err := loginGroup(ctx, db, session)
	if err != nil {
		return false, err
	}
	free, held, err := tillFree(ctx, db, session.tenantID, tillID, group)
	if err != nil || held || !free {
		return held && err == nil, err
	}
	allowed := false
	err = db.transaction(ctx, func(tx querier) error {
		if err := lockTill(ctx, tx, session.tenantID, tillID); err != nil {
			return err
		}
		free, _, err := tillFree(ctx, tx, session.tenantID, tillID, group)
		if err != nil || !free {
			return err
		}
		if err := holdTill(ctx, tx, session.tenantID, tillID, group); err != nil {
			return err
		}
		allowed = true
		return linkTillDevice(ctx, tx, session, tillID, true)
	})
	return allowed && err == nil, err
}

// tillSaved runs with every save of a Named Device's DeviceId: picking a
// till, or taking one over, makes this sign-in the one that holds it.
func (core *engineCore) tillSaved(ctx context.Context, tx querier, session Session, object, recordID string, values map[string]Value) error {
	if object != tillObject {
		return nil
	}
	core.deviceTills.forget(session.tenantID)
	saved, changed := values["DeviceId"]
	if !changed || !core.tillLoginsKept(ctx, tx) {
		return nil
	}
	used := strings.TrimSpace(toText(saved)) != ""
	if err := lockTill(ctx, tx, session.tenantID, recordID); err != nil {
		return err
	}
	if err := linkTillDevice(ctx, tx, session, recordID, used); err != nil {
		return err
	}
	if used && session.familyID != "" {
		record, err := core.services.Records.Get(context.WithValue(ctx, txContextKey{}, tx), session, tillObject, recordID)
		if err != nil {
			return err
		}
		active := toText(record["Active"])
		if toText(record["DeviceType"]) == tillDeviceType && strings.EqualFold(active, "true") {
			group, err := loginGroup(ctx, tx, session)
			if err != nil {
				return err
			}
			return holdTill(ctx, tx, session.tenantID, recordID, group)
		}
	}
	_, err := tx.exec(ctx, `DELETE FROM md_till_logins WHERE tenant_id = $1 AND till_id = $2`, session.tenantID, recordID)
	return err
}
