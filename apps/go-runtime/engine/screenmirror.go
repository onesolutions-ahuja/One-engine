package engine

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Screen mirror, copying ScreenPairingService mirror methods
// exactly: a selling device reports the sale (page session) it is
// on, the MultiPage tab each page shows, component values
// (@Pages.Page.Component.Value = x) and Sub runs (@Pages.Page.Sub)
// for the screens paired with it; a paired screen polls
// current-session (main client: every 2s, no long-poll) and reads
// its corner code. State is one md_screen_devices row per
// tenant+device; memory mode keeps the same state in a core map.
// No rate limit in main on these routes, so none here. All routes
// are signed-in (the screen's own session included); the corner
// code additionally requires the paired screen's own device key.

var (
	mirrorComponentPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
	mirrorPropertyPattern  = regexp.MustCompile(`^[A-Za-z]{1,40}$`)
	mirrorMultiPagePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,99}$`)
	mirrorSubPattern       = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,59}$`)
)

// memoryScreenDevice is one md_screen_devices row in memory mode.
type memoryScreenDevice struct {
	sessionKey   string
	sessionAt    *time.Time
	seenAt       *time.Time
	offline      bool
	cornerSecret string
	pageTabs     map[string]int
	pageValues   map[string]any
	pageRuns     map[string]int
}

func (core *engineCore) memoryDevice(tenantID, deviceKey string) *memoryScreenDevice {
	if core.memoryScreenDevices == nil {
		core.memoryScreenDevices = map[string]*memoryScreenDevice{}
	}
	key := tenantID + "\x00" + deviceKey
	device := core.memoryScreenDevices[key]
	if device == nil {
		device = &memoryScreenDevice{
			pageTabs:   map[string]int{},
			pageValues: map[string]any{},
			pageRuns:   map[string]int{},
		}
		core.memoryScreenDevices[key] = device
	}
	return device
}

// screenReportSession: the sale a device is on (main reportSession).
func (core *engineCore) screenReportSession(ctx context.Context, session Session, deviceKey, sessionID any) error {
	key, _ := deviceKey.(string)
	if !pairingDevicePattern.MatchString(key) {
		return pairingFail("This device has no valid device key")
	}
	sale, _ := sessionID.(string)
	if !guestRecordPattern.MatchString(sale) {
		return pairingFail("Invalid page session")
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		device := core.memoryDevice(session.tenantID, key)
		now := time.Now()
		device.sessionKey, device.sessionAt, device.seenAt, device.offline = sale, &now, &now, false
		return nil
	}
	_, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_screen_devices (tenant_id, device_key, session_key, session_at, seen_at, offline)
VALUES ($1, $2, $3, now(), now(), false)
ON CONFLICT (tenant_id, device_key) DO UPDATE
SET session_key = EXCLUDED.session_key, session_at = now(), seen_at = now(), offline = false`,
		session.tenantID, key, sale)
	return err
}

// screenCurrentSession: the sale the mirrored device is on, its
// page tabs, values and runs (main currentSession). An invalid
// mirror key answers empty, never an error.
func (core *engineCore) screenCurrentSession(ctx context.Context, session Session, mirrorKey any) (map[string]any, error) {
	empty := map[string]any{
		"sessionId": "", "tabs": map[string]int{},
		"values": map[string]any{}, "runs": map[string]int{},
	}
	key, _ := mirrorKey.(string)
	if !pairingDevicePattern.MatchString(key) {
		return empty, nil
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		device := core.memoryScreenDevices[session.tenantID+"\x00"+key]
		if device == nil {
			return empty, nil
		}
		tabs := make(map[string]int, len(device.pageTabs))
		for name, tab := range device.pageTabs {
			tabs[name] = tab
		}
		values := make(map[string]any, len(device.pageValues))
		for name, value := range device.pageValues {
			values[name] = value
		}
		runs := make(map[string]int, len(device.pageRuns))
		for name, run := range device.pageRuns {
			runs[name] = run
		}
		return map[string]any{
			"sessionId": device.sessionKey, "tabs": tabs, "values": values, "runs": runs,
		}, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT session_key, page_tabs, page_values, page_runs
FROM md_screen_devices WHERE tenant_id = $1 AND device_key = $2`,
		session.tenantID, key)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return empty, nil
	}
	row := rows[0]
	return map[string]any{
		"sessionId": rowString(row, "session_key"),
		"tabs":      rowIntMap(row, "page_tabs"),
		"values":    rowValueMap(row, "page_values"),
		"runs":      rowIntMap(row, "page_runs"),
	}, nil
}

// rowValueMap reads a jsonb object column (map, raw bytes or text).
func rowValueMap(row map[string]any, column string) map[string]any {
	switch value := row[column].(type) {
	case map[string]any:
		return value
	case []byte:
		decoded := map[string]any{}
		_ = json.Unmarshal(value, &decoded)
		return decoded
	case string:
		decoded := map[string]any{}
		_ = json.Unmarshal([]byte(value), &decoded)
		return decoded
	default:
		return map[string]any{}
	}
}

func rowIntMap(row map[string]any, column string) map[string]int {
	result := map[string]int{}
	for name, value := range rowValueMap(row, column) {
		if number, ok := value.(float64); ok {
			result[name] = int(number)
		}
	}
	return result
}

// utf16Length is JavaScript string length (main value.length).
func utf16Length(value string) int {
	length := 0
	for _, r := range value {
		length++
		if r > 0xFFFF {
			length++
		}
	}
	return length
}

// screensShowing counts paired screens following this device that
// show that page (main screensShowing).
func (core *engineCore) screensShowing(ctx context.Context, session Session, deviceKey, page string) (int, error) {
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		count := 0
		for _, pairing := range core.memoryPairings {
			if pairing.tenantID == session.tenantID && pairing.mirrorKey == deviceKey &&
				strings.EqualFold(pairing.page, page) &&
				pairing.revokedAt == nil && pairing.approvedAt != nil {
				count++
			}
		}
		return count, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT count(*) AS count FROM md_screen_pairings
WHERE tenant_id = $1 AND mirror_key = $2 AND lower(page_api_name) = $3
  AND revoked_at IS NULL AND approved_at IS NOT NULL`,
		session.tenantID, deviceKey, strings.ToLower(page))
	if err != nil || len(rows) == 0 {
		return 0, err
	}
	return int(rowInt(rows[0], "count")), nil
}

// screenShowTab: SCREEN(page, MultiPage, n) (main showTab).
func (core *engineCore) screenShowTab(ctx context.Context, session Session, deviceKey, page, multiPage, tab any) (int, error) {
	key, _ := deviceKey.(string)
	if !pairingDevicePattern.MatchString(key) {
		return 0, pairingFail("This device has no valid device key")
	}
	pageName, _ := page.(string)
	if !pairingPagePattern.MatchString(pageName) {
		return 0, pairingFail("Choose the page")
	}
	multiPageName, _ := multiPage.(string)
	if !mirrorMultiPagePattern.MatchString(multiPageName) {
		return 0, pairingFail("Choose the MultiPage")
	}
	number, ok := tab.(float64)
	if !ok || number != math.Trunc(number) || number < 0 || number > 9999 {
		return 0, pairingFail("Choose a tab number")
	}
	tabKey := strings.ToLower(pageName) + "|" + strings.ToLower(multiPageName)
	if !core.postgres() {
		core.pairingMu.Lock()
		core.memoryDevice(session.tenantID, key).pageTabs[tabKey] = int(number)
		core.pairingMu.Unlock()
		return core.screensShowing(ctx, session, key, pageName)
	}
	if _, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_screen_devices (tenant_id, device_key, page_tabs)
VALUES ($1, $2, jsonb_build_object($3::text, $4::int))
ON CONFLICT (tenant_id, device_key) DO UPDATE
SET page_tabs = COALESCE(md_screen_devices.page_tabs, '{}'::jsonb)
  || jsonb_build_object($3::text, $4::int)`,
		session.tenantID, key, tabKey, int(number)); err != nil {
		return 0, err
	}
	return core.screensShowing(ctx, session, key, pageName)
}

// screenShowValue: @Pages.Page.Component.Value = x (main showValue).
// At most 200 values kept; a new key past that starts the list again.
func (core *engineCore) screenShowValue(ctx context.Context, session Session, deviceKey, page, component, property, value any) (int, error) {
	key, _ := deviceKey.(string)
	if !pairingDevicePattern.MatchString(key) {
		return 0, pairingFail("This device has no valid device key")
	}
	pageName, _ := page.(string)
	if !pairingPagePattern.MatchString(pageName) {
		return 0, pairingFail("Choose the page")
	}
	componentName, _ := component.(string)
	if !mirrorComponentPattern.MatchString(componentName) {
		return 0, pairingFail("Choose the component")
	}
	propertyName, _ := property.(string)
	if !mirrorPropertyPattern.MatchString(propertyName) {
		return 0, pairingFail("Choose the property")
	}
	switch typed := value.(type) {
	case nil:
		value = ""
	case string:
		if utf16Length(typed) > 20000 {
			return 0, pairingFail("This value is too long for another screen")
		}
	case float64, bool:
	default:
		return 0, pairingFail("A value must be text, a number or TRUE/FALSE")
	}
	valueKey := strings.ToLower(pageName + "|" + componentName + "|" + propertyName)
	if !core.postgres() {
		core.pairingMu.Lock()
		device := core.memoryDevice(session.tenantID, key)
		if len(device.pageValues) >= 200 {
			if _, exists := device.pageValues[valueKey]; !exists {
				device.pageValues = map[string]any{}
			}
		}
		device.pageValues[valueKey] = value
		core.pairingMu.Unlock()
		return core.screensShowing(ctx, session, key, pageName)
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return 0, err
	}
	if _, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_screen_devices (tenant_id, device_key, page_values)
VALUES ($1, $2, jsonb_build_object($3::text, $4::jsonb))
ON CONFLICT (tenant_id, device_key) DO UPDATE SET page_values = CASE
  WHEN (SELECT count(*) FROM jsonb_object_keys(COALESCE(md_screen_devices.page_values, '{}'::jsonb))) >= 200
    AND NOT COALESCE(md_screen_devices.page_values, '{}'::jsonb) ? $3::text
  THEN jsonb_build_object($3::text, $4::jsonb)
  ELSE COALESCE(md_screen_devices.page_values, '{}'::jsonb) || jsonb_build_object($3::text, $4::jsonb) END`,
		session.tenantID, key, valueKey, string(encoded)); err != nil {
		return 0, err
	}
	return core.screensShowing(ctx, session, key, pageName)
}

// screenRunSub: @Pages.Page.SubName (main runSub); the counter goes
// up by one each time, wrapping at 1,000,000.
func (core *engineCore) screenRunSub(ctx context.Context, session Session, deviceKey, page, sub any) (int, error) {
	key, _ := deviceKey.(string)
	if !pairingDevicePattern.MatchString(key) {
		return 0, pairingFail("This device has no valid device key")
	}
	pageName, _ := page.(string)
	if !pairingPagePattern.MatchString(pageName) {
		return 0, pairingFail("Choose the page")
	}
	subName, _ := sub.(string)
	if !mirrorSubPattern.MatchString(subName) {
		return 0, pairingFail("Choose the Sub")
	}
	runKey := strings.ToLower(pageName + "|" + subName)
	if !core.postgres() {
		core.pairingMu.Lock()
		device := core.memoryDevice(session.tenantID, key)
		device.pageRuns[runKey] = device.pageRuns[runKey]%1000000 + 1
		core.pairingMu.Unlock()
		return core.screensShowing(ctx, session, key, pageName)
	}
	if _, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_screen_devices (tenant_id, device_key, page_runs)
VALUES ($1, $2, jsonb_build_object($3::text, 1))
ON CONFLICT (tenant_id, device_key) DO UPDATE
SET page_runs = COALESCE(md_screen_devices.page_runs, '{}'::jsonb)
  || jsonb_build_object($3::text, COALESCE((md_screen_devices.page_runs->>$3::text)::int, 0) % 1000000 + 1)`,
		session.tenantID, key, runKey); err != nil {
		return 0, err
	}
	return core.screensShowing(ctx, session, key, pageName)
}

// cornerCodeFor is main cornerCodeFor: 4 digits from the device
// secret and the minute (HMAC-SHA256, first 8 hex digits mod 10000).
func cornerCodeFor(secret string, minute int64) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(minute, 10)))
	digest := hex.EncodeToString(mac.Sum(nil))
	value, _ := strconv.ParseInt(digest[:8], 16, 64)
	return strconv.Itoa(int(value%10000) + 10000)[1:]
}

// screenCornerCode: only the paired screen itself (its own device
// key, in this tenant) may read the corner code (main cornerCode).
func (core *engineCore) screenCornerCode(ctx context.Context, session Session, screenKey, mirrorKey any) (map[string]any, error) {
	mirror, _ := mirrorKey.(string)
	if !pairingDevicePattern.MatchString(mirror) {
		return nil, pairingFail("This screen follows no device")
	}
	screen, _ := screenKey.(string)
	if !pairingDevicePattern.MatchString(screen) {
		return nil, pairingFail("This screen has no valid device key")
	}
	var deviceName, secret string
	if !core.postgres() {
		core.pairingMu.Lock()
		found := false
		for _, pairing := range core.memoryPairings {
			if pairing.tenantID == session.tenantID && pairing.mirrorKey == mirror &&
				pairing.screenKey == screen && pairing.revokedAt == nil && pairing.approvedAt != nil {
				deviceName, found = pairing.deviceName, true
				break
			}
		}
		if !found {
			core.pairingMu.Unlock()
			return nil, &userActionError{message: "Only a paired screen shows its code", status: 403}
		}
		device := core.memoryDevice(session.tenantID, mirror)
		if device.cornerSecret == "" {
			generated, err := newToken()
			if err != nil {
				core.pairingMu.Unlock()
				return nil, err
			}
			device.cornerSecret = generated
		}
		secret = device.cornerSecret
		core.pairingMu.Unlock()
	} else {
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT p.device_name FROM md_screen_pairings p
WHERE p.tenant_id = $1 AND p.mirror_key = $2 AND p.screen_key = $3
  AND p.revoked_at IS NULL AND p.approved_at IS NOT NULL LIMIT 1`,
			session.tenantID, mirror, screen)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, &userActionError{message: "Only a paired screen shows its code", status: 403}
		}
		deviceName = rowString(rows[0], "device_name")
		generated, err := newToken()
		if err != nil {
			return nil, err
		}
		secretRows, err := core.querierFor(ctx).query(ctx, `
INSERT INTO md_screen_devices (tenant_id, device_key, corner_secret)
VALUES ($1, $2, $3)
ON CONFLICT (tenant_id, device_key) DO UPDATE
SET corner_secret = COALESCE(md_screen_devices.corner_secret, EXCLUDED.corner_secret)
RETURNING corner_secret`, session.tenantID, mirror, generated)
		if err != nil || len(secretRows) == 0 {
			return nil, err
		}
		secret = rowString(secretRows[0], "corner_secret")
	}
	now := time.Now()
	return map[string]any{
		"code":        cornerCodeFor(secret, now.Unix()/60),
		"device":      deviceName,
		"secondsLeft": 60 - int(now.Unix()%60),
	}, nil
}
