package engine

import (
	"context"
	"crypto/rand"
	"fmt"
	"math/big"
	"regexp"
	"strings"
	"time"
)

// Paired screens, copying ScreenPairingService exactly: a screen
// with no sign-in gets a 4-digit code (10 minutes) and keeps a poll
// secret; a signed-in person approves the code; the screen collects
// a long-lived key once (365 days, renewed on resume) and signs in
// as the person who paired it, own session family. PAIRGUEST pairs
// a tablet as a record's guest instead. Only hashes are stored.
// Postgres uses md_screen_pairings; memory mode keeps the same
// state in core maps for tests and the sample.

const (
	screenCodeMinutes = 10
	screenKeyDays     = 365
	screenGoneMessage = "This screen is no longer paired. Pair it again from the till."
)

var (
	pairingSecretPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	pairingDevicePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)
	pairingAppPattern    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
	pairingPagePattern   = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
	pairingCodePattern   = regexp.MustCompile(`^\d{4}$`)
)

// userActionError is a message for the person (main UserActionError,
// HTTP 400 unless status says otherwise), never an outage.
type userActionError struct {
	message string
	status  int
}

func (err *userActionError) Error() string { return err.message }

func pairingFail(message string) error {
	return &userActionError{message: message, status: 400}
}

type pairedScreen struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	AppID      string  `json:"appId"`
	Page       string  `json:"pageApiName"`
	PairedAt   string  `json:"pairedAt"`
	LastSeenAt *string `json:"lastSeenAt"`
	Online     bool    `json:"online"`
}

type screenTarget struct {
	AppID      string
	Page       string
	DeviceName string
	MirrorKey  string
}

// memoryPairing is one md_screen_pairings row in memory mode.
type memoryPairing struct {
	id             string
	code           string
	pollHash       string
	keyHash        string
	screenKey      string
	codeExpiresAt  time.Time
	tenantID       string
	userID         string
	mfaVerified    bool
	deviceRecordID string
	deviceName     string
	mirrorKey      string
	appID          string
	page           string
	screenName     string
	guest          bool
	approvedAt     *time.Time
	lastSeenAt     *time.Time
	expiresAt      *time.Time
	revokedAt      *time.Time
	families       []string
	createdAt      time.Time
}

func screenNameLabel(name string) string {
	cleaned := strings.Map(func(r rune) rune {
		if r < 0x20 {
			return -1
		}
		return r
	}, name)
	cleaned = strings.TrimSpace(cleaned)
	if len(cleaned) > 60 {
		cleaned = cleaned[:60]
	}
	return cleaned
}

func pairingCode() (string, error) {
	value, err := rand.Int(rand.Reader, big.NewInt(10000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%04d", value.Int64()), nil
}

// allowPairingTry is main allowTry: 10 tries/minute per
// tenant+user, successes counted too, 11th refused.
func (core *engineCore) allowPairingTry(session Session) bool {
	if core.pairingLimiter == nil {
		core.pairingLimiter = newSlidingLimiter(pairingLimit, rateLimitWindow)
	}
	return core.pairingLimiter.allow(session.tenantID + "\x00" + session.userID)
}

// screenStart: /display with no sign-in, a new 4-digit code.
func (core *engineCore) screenStart(ctx context.Context, screenKey string) (map[string]any, error) {
	if !pairingDevicePattern.MatchString(screenKey) {
		return nil, pairingFail("This screen has no valid device key")
	}
	poll, err := newToken()
	if err != nil {
		return nil, err
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		now := time.Now()
		for attempt := 0; attempt < 20; attempt++ {
			code, err := pairingCode()
			if err != nil {
				return nil, err
			}
			taken := false
			for _, pairing := range core.memoryPairings {
				if pairing.code == code && pairing.approvedAt == nil && pairing.revokedAt == nil && pairing.codeExpiresAt.After(now) {
					taken = true
					break
				}
			}
			if taken {
				continue
			}
			id, err := newUUID()
			if err != nil {
				return nil, err
			}
			expires := now.Add(screenCodeMinutes * time.Minute)
			core.memoryPairings[id] = &memoryPairing{
				id: id, code: code, pollHash: tokenFingerprint(poll),
				screenKey: screenKey, codeExpiresAt: expires, createdAt: now,
			}
			return map[string]any{"code": code, "poll": poll, "expiresAt": expires.UTC().Format(time.RFC3339)}, nil
		}
		return nil, pairingFail("No pairing code is free right now. Try again in a minute")
	}
	database := core.querierFor(ctx)
	for attempt := 0; attempt < 20; attempt++ {
		code, err := pairingCode()
		if err != nil {
			return nil, err
		}
		rows, err := database.query(ctx, `
INSERT INTO md_screen_pairings (code, poll_hash, screen_key, code_expires_at)
SELECT $1, $2, $3, now() + ($4::integer * interval '1 minute')
WHERE NOT EXISTS (SELECT 1 FROM md_screen_pairings
  WHERE code = $1 AND approved_at IS NULL AND revoked_at IS NULL AND code_expires_at > now())
RETURNING code_expires_at`, code, tokenFingerprint(poll), screenKey, screenCodeMinutes)
		if err != nil {
			return nil, err
		}
		if len(rows) > 0 {
			return map[string]any{
				"code": code, "poll": poll,
				"expiresAt": rowTimeText(rows[0], "code_expires_at"),
			}, nil
		}
	}
	return nil, pairingFail("No pairing code is free right now. Try again in a minute")
}

func rowTimeText(row map[string]any, column string) string {
	switch value := row[column].(type) {
	case time.Time:
		return value.UTC().Format(time.RFC3339)
	case string:
		return value
	default:
		return ""
	}
}

// screenSignIn issues the screen's session and remembers its
// family so unpairing ends it, as main signIn does.
func (core *engineCore) screenSignIn(ctx context.Context, pairingID, tenantID, userID string, mfaVerified, guest bool) (Session, TokenPair, error) {
	if tenantID == "" || userID == "" {
		return Session{}, TokenPair{}, &userActionError{message: screenGoneMessage, status: 410}
	}
	if !core.postgres() {
		return core.issueMemorySession(tenantID, userID, guest)
	}
	sessions := &sessionService{core: core}
	session, tokens, err := sessions.issueTrustedDeviceSession(ctx, tenantID, userID, mfaVerified, guest)
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	_, _ = core.querierFor(ctx).exec(ctx, `
UPDATE md_screen_pairings SET last_seen_at = now(),
  session_families = (SELECT array_agg(DISTINCT f) FROM unnest(array_append(session_families,
    (SELECT family_id FROM md_sessions WHERE tenant_id = $3 AND token_hash = $2))) f WHERE f IS NOT NULL)
WHERE id = $1 AND tenant_id = $3`, pairingID, tokenFingerprint(tokens.AccessToken), tenantID)
	return session, tokens, nil
}

// issueMemorySession signs a memory-mode user in with fresh tokens.
func (core *engineCore) issueMemorySession(tenantID, userID string, guest bool) (Session, TokenPair, error) {
	user, ok := core.memory.users[tenantID+"/"+userID]
	if !ok {
		return Session{}, TokenPair{}, wrongPINOrPassword()
	}
	accessToken, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	refreshToken, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	familyID, err := newUUID()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	expires := time.Now().Add(time.Hour)
	refreshExpires := time.Now().Add(30 * 24 * time.Hour)
	session := Session{
		tenantID: tenantID, userID: userID, familyID: familyID,
		displayName: user.DisplayName, email: user.Email, guest: guest,
		expiresAt: expires, lastSeenAt: time.Now(),
	}
	core.memory.mu.Lock()
	core.memory.accessTokens[accessToken] = session
	core.memory.refreshTokens[refreshToken] = session
	core.memory.mu.Unlock()
	return session, TokenPair{
		AccessToken: accessToken, RefreshToken: refreshToken,
		AccessExpiresAt: expires, RefreshExpiresAt: &refreshExpires,
	}, nil
}

func signInRefused(err error) bool {
	return err != nil && (strings.Contains(err.Error(), "Wrong PIN or password") ||
		strings.Contains(err.Error(), "Invalid credentials") ||
		strings.Contains(err.Error(), "two-step check") ||
		strings.Contains(err.Error(), "MFA required"))
}

// screenPoll: paired gives the key and first session, once.
func (core *engineCore) screenPoll(ctx context.Context, poll string) (map[string]any, TokenPair, error) {
	if !pairingSecretPattern.MatchString(poll) {
		return map[string]any{"status": "expired"}, TokenPair{}, nil
	}
	key, err := newToken()
	if err != nil {
		return nil, TokenPair{}, err
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		var found *memoryPairing
		now := time.Now()
		for _, pairing := range core.memoryPairings {
			if pairing.pollHash == tokenFingerprint(poll) && pairing.revokedAt == nil &&
				(pairing.approvedAt != nil || pairing.codeExpiresAt.After(now)) {
				found = pairing
				break
			}
		}
		if found == nil {
			core.pairingMu.Unlock()
			return map[string]any{"status": "expired"}, TokenPair{}, nil
		}
		if found.approvedAt == nil {
			core.pairingMu.Unlock()
			return map[string]any{"status": "waiting"}, TokenPair{}, nil
		}
		found.keyHash = tokenFingerprint(key)
		found.pollHash = ""
		expires := now.Add(screenKeyDays * 24 * time.Hour)
		found.expiresAt = &expires
		snapshot := *found
		core.pairingMu.Unlock()
		_, tokens, err := core.screenSignIn(ctx, snapshot.id, snapshot.tenantID, snapshot.userID, snapshot.mfaVerified, snapshot.guest)
		if err != nil {
			if signInRefused(err) {
				core.revokePairingMemory(snapshot.id)
				return map[string]any{"status": "expired"}, TokenPair{}, nil
			}
			return nil, TokenPair{}, err
		}
		return map[string]any{
			"status": "paired", "key": key, "appId": snapshot.appID,
			"pageApiName": snapshot.page, "deviceName": snapshot.deviceName,
			"mirrorKey": snapshot.mirrorKey,
		}, tokens, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
UPDATE md_screen_pairings
SET key_hash = CASE WHEN approved_at IS NOT NULL THEN $2 ELSE key_hash END,
    poll_hash = CASE WHEN approved_at IS NOT NULL THEN NULL ELSE poll_hash END,
    expires_at = CASE WHEN approved_at IS NOT NULL THEN now() + ($3::integer * interval '1 day') ELSE expires_at END
WHERE poll_hash = $1 AND revoked_at IS NULL
  AND (approved_at IS NOT NULL OR code_expires_at > now())
RETURNING id, tenant_id, user_id, mfa_verified, device_name, mirror_key,
  app_id, page_api_name, guest, (approved_at IS NULL) AS waiting`,
		tokenFingerprint(poll), tokenFingerprint(key), screenKeyDays)
	if err != nil {
		return nil, TokenPair{}, err
	}
	if len(rows) == 0 {
		return map[string]any{"status": "expired"}, TokenPair{}, nil
	}
	row := rows[0]
	if rowBool(row, "waiting") {
		return map[string]any{"status": "waiting"}, TokenPair{}, nil
	}
	_, tokens, err := core.screenSignIn(ctx, rowString(row, "id"), rowString(row, "tenant_id"),
		rowString(row, "user_id"), rowBool(row, "mfa_verified"), rowBool(row, "guest"))
	if err != nil {
		if signInRefused(err) {
			_ = core.revokePairingRow(ctx, rowString(row, "id"))
			return map[string]any{"status": "expired"}, TokenPair{}, nil
		}
		return nil, TokenPair{}, err
	}
	return map[string]any{
		"status": "paired", "key": key, "appId": rowString(row, "app_id"),
		"pageApiName": rowString(row, "page_api_name"),
		"deviceName":  rowString(row, "device_name"), "mirrorKey": rowString(row, "mirror_key"),
	}, tokens, nil
}

// screenResume: the saved screen key signs the screen in again.
func (core *engineCore) screenResume(ctx context.Context, key string) (map[string]any, TokenPair, error) {
	gone := &userActionError{message: screenGoneMessage, status: 410}
	if !pairingSecretPattern.MatchString(key) {
		return nil, TokenPair{}, gone
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		var found *memoryPairing
		now := time.Now()
		for _, pairing := range core.memoryPairings {
			if pairing.keyHash == tokenFingerprint(key) && pairing.revokedAt == nil &&
				pairing.approvedAt != nil && pairing.expiresAt != nil && pairing.expiresAt.After(now) {
				found = pairing
				break
			}
		}
		if found == nil {
			core.pairingMu.Unlock()
			return nil, TokenPair{}, gone
		}
		expires := now.Add(screenKeyDays * 24 * time.Hour)
		found.expiresAt = &expires
		found.lastSeenAt = &now
		snapshot := *found
		core.pairingMu.Unlock()
		page := snapshot.page
		if snapshot.guest {
			guestPage, err := core.guestPageMemory(snapshot.tenantID, snapshot.appID)
			if err != nil {
				return nil, TokenPair{}, err
			}
			page = guestPage
		}
		_, tokens, err := core.screenSignIn(ctx, snapshot.id, snapshot.tenantID, snapshot.userID, snapshot.mfaVerified, snapshot.guest)
		if err != nil {
			if signInRefused(err) {
				core.revokePairingMemory(snapshot.id)
				return nil, TokenPair{}, gone
			}
			return nil, TokenPair{}, err
		}
		return map[string]any{
			"appId": snapshot.appID, "pageApiName": page,
			"deviceName": snapshot.deviceName, "mirrorKey": snapshot.mirrorKey,
		}, tokens, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
UPDATE md_screen_pairings SET last_seen_at = now(),
  expires_at = now() + ($2::integer * interval '1 day')
WHERE key_hash = $1 AND revoked_at IS NULL AND approved_at IS NOT NULL AND expires_at > now()
RETURNING id, tenant_id, user_id, mfa_verified, device_name, mirror_key, app_id, page_api_name, guest`,
		tokenFingerprint(key), screenKeyDays)
	if err != nil {
		return nil, TokenPair{}, err
	}
	if len(rows) == 0 {
		return nil, TokenPair{}, gone
	}
	row := rows[0]
	page := rowString(row, "page_api_name")
	if rowBool(row, "guest") {
		guestPage, err := core.guestPage(ctx, rowString(row, "tenant_id"), rowString(row, "app_id"))
		if err != nil {
			return nil, TokenPair{}, err
		}
		page = guestPage
	}
	_, tokens, err := core.screenSignIn(ctx, rowString(row, "id"), rowString(row, "tenant_id"),
		rowString(row, "user_id"), rowBool(row, "mfa_verified"), rowBool(row, "guest"))
	if err != nil {
		if signInRefused(err) {
			_ = core.revokePairingRow(ctx, rowString(row, "id"))
			return nil, TokenPair{}, gone
		}
		return nil, TokenPair{}, err
	}
	return map[string]any{
		"appId": rowString(row, "app_id"), "pageApiName": page,
		"deviceName": rowString(row, "device_name"), "mirrorKey": rowString(row, "mirror_key"),
	}, tokens, nil
}

type pairingDevice struct {
	id        string
	name      string
	deviceKey string
}

// pairingDeviceFor resolves the NamedDevice record by its DeviceId
// key, as main pairingDevice does; the record must be readable.
func (core *engineCore) pairingDeviceFor(ctx context.Context, session Session, deviceKey string) (pairingDevice, error) {
	if !pairingDevicePattern.MatchString(deviceKey) {
		return pairingDevice{}, pairingFail("Set this device up first (e.g. choose which till it is)")
	}
	if !core.postgres() {
		core.memory.mu.Lock()
		defer core.memory.mu.Unlock()
		for id, record := range core.memory.records[session.tenantID+"/NamedDevice"] {
			if text, _ := record["DeviceId"].(string); text == deviceKey {
				name, _ := record["Name"].(string)
				return pairingDevice{id: id, name: name, deviceKey: deviceKey}, nil
			}
		}
		return pairingDevice{}, pairingFail("Set this device up first (e.g. choose which till it is)")
	}
	// NamedDevice lookup by DeviceId through the record service so
	// record access is enforced exactly as a normal read.
	result, err := core.services.Data.Query(ctx, session, Query{
		Object: "NamedDevice", Fields: []FieldRef{{Field: "Name"}, {Field: "DeviceId"}},
		Filter: &Filter{Operator: FilterEqual, Field: "DeviceId", Value: deviceKey},
		Limit:  1,
	})
	if err != nil {
		return pairingDevice{}, err
	}
	if len(result.Records) == 0 {
		return pairingDevice{}, pairingFail("Set this device up first (e.g. choose which till it is)")
	}
	record := result.Records[0]
	id, _ := record["Id"].(string)
	name, _ := record["Name"].(string)
	if !guestRecordPattern.MatchString(id) {
		return pairingDevice{}, pairingFail("Set this device up first (e.g. choose which till it is)")
	}
	return pairingDevice{id: id, name: name, deviceKey: deviceKey}, nil
}

// sessionMFA reports whether the caller's own sign-in passed MFA.
func (core *engineCore) sessionMFA(ctx context.Context, bearer string) bool {
	if len(bearer) < 20 {
		return false
	}
	if !core.postgres() {
		return false
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT mfa_verified FROM md_sessions
WHERE tenant_id = (SELECT tenant_id FROM md_sessions WHERE token_hash = $1)
  AND token_hash = $1 AND revoked_at IS NULL`, tokenFingerprint(bearer))
	return err == nil && len(rows) > 0 && rowBool(rows[0], "mfa_verified")
}

// screenApprove pairs a screen with this device and page.
func (core *engineCore) screenApprove(ctx context.Context, session Session, mfaVerified bool, code string, device pairingDevice, appID, page, name string) (pairedScreen, error) {
	label := screenNameLabel(name)
	code = strings.TrimSpace(code)
	if !pairingCodePattern.MatchString(code) {
		return pairedScreen{}, pairingFail("Type the 4-digit code shown on the screen")
	}
	if !pairingAppPattern.MatchString(appID) {
		return pairedScreen{}, pairingFail("Choose the app this screen belongs to")
	}
	if !pairingPagePattern.MatchString(page) {
		return pairedScreen{}, pairingFail("Choose the page this screen shows")
	}
	if !guestRecordPattern.MatchString(device.id) || !pairingDevicePattern.MatchString(device.deviceKey) {
		return pairedScreen{}, pairingFail("Set this device up first (e.g. choose which till it is)")
	}
	if !core.allowPairingTry(session) {
		return pairedScreen{}, pairingFail(pairingLimitError)
	}
	deviceName := device.name
	if len(deviceName) > 120 {
		deviceName = deviceName[:120]
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		now := time.Now()
		var found *memoryPairing
		for _, pairing := range core.memoryPairings {
			if pairing.code == code && pairing.approvedAt == nil && pairing.revokedAt == nil && pairing.codeExpiresAt.After(now) {
				if found == nil || pairing.createdAt.After(found.createdAt) {
					found = pairing
				}
			}
		}
		if found == nil {
			return pairedScreen{}, pairingFail("That code is wrong or has expired. Check the code on the screen")
		}
		found.tenantID, found.userID, found.mfaVerified = session.tenantID, session.userID, mfaVerified
		found.deviceRecordID, found.deviceName, found.mirrorKey = device.id, deviceName, device.deviceKey
		found.appID, found.page, found.code, found.screenName = appID, page, "", label
		found.approvedAt = &now
		if found.screenKey == device.deviceKey {
			revoked := now
			found.revokedAt = &revoked
			found.keyHash, found.pollHash = "", ""
			return pairedScreen{}, pairingFail("Open /display on the other screen, not on this device")
		}
		displayName := label
		if displayName == "" {
			displayName = "Display"
		}
		return pairedScreen{
			ID: found.id, Name: displayName, AppID: appID, Page: page,
			PairedAt: now.UTC().Format(time.RFC3339),
		}, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
UPDATE md_screen_pairings
SET tenant_id = $2, user_id = $3, mfa_verified = $4, device_record_id = $5,
    device_name = $6, mirror_key = $7, app_id = $8, page_api_name = $9,
    approved_at = now(), code = NULL, screen_name = $10
WHERE id = (SELECT id FROM md_screen_pairings
  WHERE code = $1 AND approved_at IS NULL AND revoked_at IS NULL AND code_expires_at > now()
  ORDER BY created_at DESC LIMIT 1)
RETURNING id, screen_key, approved_at`,
		code, session.tenantID, session.userID, mfaVerified, device.id,
		deviceName, device.deviceKey, appID, page, nullIfEmpty(label))
	if err != nil {
		return pairedScreen{}, err
	}
	if len(rows) == 0 {
		return pairedScreen{}, pairingFail("That code is wrong or has expired. Check the code on the screen")
	}
	if rowString(rows[0], "screen_key") == device.deviceKey {
		_ = core.revokePairingRow(ctx, rowString(rows[0], "id"))
		return pairedScreen{}, pairingFail("Open /display on the other screen, not on this device")
	}
	displayName := label
	if displayName == "" {
		displayName = "Display"
	}
	return pairedScreen{
		ID: rowString(rows[0], "id"), Name: displayName, AppID: appID, Page: page,
		PairedAt: rowTimeText(rows[0], "approved_at"),
	}, nil
}

func nullIfEmpty(value string) any {
	if value == "" {
		return nil
	}
	return value
}

// screenApproveGuest pairs a tablet as a record's guest.
func (core *engineCore) screenApproveGuest(ctx context.Context, session Session, code string, guest pairingGuest, appID, name string) (pairedScreen, error) {
	label := screenNameLabel(name)
	if label == "" {
		label = guest.name
		if len(label) > 60 {
			label = label[:60]
		}
	}
	code = strings.TrimSpace(code)
	if !pairingCodePattern.MatchString(code) {
		return pairedScreen{}, pairingFail("Type the 4-digit code shown on the screen")
	}
	if !pairingAppPattern.MatchString(appID) {
		return pairedScreen{}, pairingFail("Choose the app this screen belongs to")
	}
	if !pairingPagePattern.MatchString(guest.page) {
		return pairedScreen{}, pairingFail("Choose the guest page in App Manager")
	}
	if !guestRecordPattern.MatchString(guest.userID) || !guestRecordPattern.MatchString(guest.recordID) {
		return pairedScreen{}, pairingFail("Choose the record this screen is for")
	}
	if !core.allowPairingTry(session) {
		return pairedScreen{}, pairingFail(pairingLimitError)
	}
	deviceName := guest.name
	if len(deviceName) > 120 {
		deviceName = deviceName[:120]
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		now := time.Now()
		var found *memoryPairing
		for _, pairing := range core.memoryPairings {
			if pairing.code == code && pairing.approvedAt == nil && pairing.revokedAt == nil && pairing.codeExpiresAt.After(now) {
				if found == nil || pairing.createdAt.After(found.createdAt) {
					found = pairing
				}
			}
		}
		if found == nil {
			return pairedScreen{}, pairingFail("That code is wrong or has expired. Check the code on the screen")
		}
		found.tenantID, found.userID, found.mfaVerified = session.tenantID, guest.userID, false
		found.deviceRecordID, found.deviceName, found.mirrorKey = guest.recordID, deviceName, ""
		found.appID, found.page, found.code, found.screenName, found.guest = appID, guest.page, "", label, true
		found.approvedAt = &now
		return pairedScreen{
			ID: found.id, Name: label, AppID: appID, Page: guest.page,
			PairedAt: now.UTC().Format(time.RFC3339),
		}, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
UPDATE md_screen_pairings
SET tenant_id = $2, user_id = $3, mfa_verified = false, device_record_id = $4,
    device_name = $5, mirror_key = NULL, app_id = $6, page_api_name = $7,
    approved_at = now(), code = NULL, screen_name = $8, guest = true
WHERE id = (SELECT id FROM md_screen_pairings
  WHERE code = $1 AND approved_at IS NULL AND revoked_at IS NULL AND code_expires_at > now()
  ORDER BY created_at DESC LIMIT 1)
RETURNING id, approved_at`,
		code, session.tenantID, guest.userID, guest.recordID, deviceName, appID, guest.page, label)
	if err != nil {
		return pairedScreen{}, err
	}
	if len(rows) == 0 {
		return pairedScreen{}, pairingFail("That code is wrong or has expired. Check the code on the screen")
	}
	return pairedScreen{
		ID: rowString(rows[0], "id"), Name: label, AppID: appID, Page: guest.page,
		PairedAt: rowTimeText(rows[0], "approved_at"),
	}, nil
}

type pairingGuest struct {
	userID   string
	recordID string
	name     string
	page     string
}

// screenList lists screens paired with one device record.
func (core *engineCore) screenList(ctx context.Context, session Session, deviceRecordID string) ([]pairedScreen, error) {
	if !guestRecordPattern.MatchString(deviceRecordID) {
		return []pairedScreen{}, nil
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		screens := []pairedScreen{}
		now := time.Now()
		for _, pairing := range core.memoryPairings {
			if pairing.tenantID == session.tenantID && pairing.deviceRecordID == deviceRecordID &&
				pairing.approvedAt != nil && pairing.revokedAt == nil {
				name := pairing.screenName
				if name == "" {
					name = fmt.Sprintf("Display %d", len(screens)+1)
				}
				var seen *string
				online := false
				if pairing.lastSeenAt != nil {
					text := pairing.lastSeenAt.UTC().Format(time.RFC3339)
					seen = &text
					online = now.Sub(*pairing.lastSeenAt) < time.Minute
				}
				screens = append(screens, pairedScreen{
					ID: pairing.id, Name: name, AppID: pairing.appID, Page: pairing.page,
					PairedAt:   pairing.approvedAt.UTC().Format(time.RFC3339),
					LastSeenAt: seen, Online: online,
				})
			}
		}
		return screens, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT p.id, p.screen_name, p.app_id, p.page_api_name, p.approved_at,
  GREATEST(p.last_seen_at, (SELECT max(s.last_seen_at) FROM md_sessions s
    WHERE s.tenant_id = p.tenant_id AND s.family_id = ANY(p.session_families)
      AND s.revoked_at IS NULL)) AS seen
FROM md_screen_pairings p
WHERE p.tenant_id = $1 AND p.device_record_id = $2
  AND p.approved_at IS NOT NULL AND p.revoked_at IS NULL
ORDER BY p.approved_at`, session.tenantID, deviceRecordID)
	if err != nil {
		return nil, err
	}
	screens := make([]pairedScreen, 0, len(rows))
	now := time.Now()
	for index, row := range rows {
		name := rowString(row, "screen_name")
		if name == "" {
			name = fmt.Sprintf("Display %d", index+1)
		}
		var seen *string
		online := false
		if text := rowTimeText(row, "seen"); text != "" {
			seen = &text
			if parsed, err := time.Parse(time.RFC3339, text); err == nil {
				online = now.Sub(parsed) < time.Minute
			}
		}
		screens = append(screens, pairedScreen{
			ID: rowString(row, "id"), Name: name, AppID: rowString(row, "app_id"),
			Page: rowString(row, "page_api_name"), PairedAt: rowTimeText(row, "approved_at"),
			LastSeenAt: seen, Online: online,
		})
	}
	return screens, nil
}

func (core *engineCore) screenRename(ctx context.Context, session Session, id, name string) (bool, error) {
	if !guestRecordPattern.MatchString(id) {
		return false, pairingFail("Choose a screen")
	}
	label := screenNameLabel(name)
	if label == "" {
		return false, pairingFail("Type a name for the screen")
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		pairing := core.memoryPairings[id]
		if pairing == nil || pairing.tenantID != session.tenantID || pairing.revokedAt != nil {
			return false, nil
		}
		pairing.screenName = label
		return true, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
UPDATE md_screen_pairings SET screen_name = $3
WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL RETURNING id`,
		id, session.tenantID, label)
	return len(rows) > 0, err
}

func (core *engineCore) screenPairedDevice(ctx context.Context, session Session, id string) (string, error) {
	if !guestRecordPattern.MatchString(id) {
		return "", nil
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		defer core.pairingMu.Unlock()
		pairing := core.memoryPairings[id]
		if pairing == nil || pairing.tenantID != session.tenantID || pairing.revokedAt != nil {
			return "", nil
		}
		return pairing.deviceRecordID, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT device_record_id FROM md_screen_pairings
WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL`, id, session.tenantID)
	if err != nil || len(rows) == 0 {
		return "", err
	}
	return rowString(rows[0], "device_record_id"), nil
}

// screenRevoke unpairs: key and every session it was given stop.
func (core *engineCore) screenRevoke(ctx context.Context, session Session, id string) (bool, error) {
	if !guestRecordPattern.MatchString(id) {
		return false, pairingFail("Choose a screen")
	}
	if !core.postgres() {
		core.pairingMu.Lock()
		pairing := core.memoryPairings[id]
		exists := pairing != nil && pairing.tenantID == session.tenantID && pairing.revokedAt == nil
		core.pairingMu.Unlock()
		if !exists {
			return false, nil
		}
		core.revokePairingMemory(id)
		return true, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT id FROM md_screen_pairings
WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL`, id, session.tenantID)
	if err != nil {
		return false, err
	}
	if len(rows) == 0 {
		return false, nil
	}
	return true, core.revokePairingRow(ctx, id)
}

func (core *engineCore) revokePairingMemory(id string) {
	core.pairingMu.Lock()
	defer core.pairingMu.Unlock()
	pairing := core.memoryPairings[id]
	if pairing == nil {
		return
	}
	now := time.Now()
	pairing.revokedAt = &now
	pairing.keyHash, pairing.pollHash, pairing.code = "", "", ""
	core.memory.mu.Lock()
	for token, session := range core.memory.accessTokens {
		for _, family := range pairing.families {
			if session.familyID == family {
				delete(core.memory.accessTokens, token)
			}
		}
	}
	for token, session := range core.memory.refreshTokens {
		for _, family := range pairing.families {
			if session.familyID == family {
				delete(core.memory.refreshTokens, token)
			}
		}
	}
	core.memory.mu.Unlock()
}

func (core *engineCore) revokePairingRow(ctx context.Context, id string) error {
	return core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
UPDATE md_screen_pairings SET revoked_at = now(), key_hash = NULL, poll_hash = NULL, code = NULL
WHERE id = $1 RETURNING tenant_id, session_families`, id)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		tenantID := rowString(rows[0], "tenant_id")
		families := rowStrings(rows[0], "session_families")
		if tenantID == "" || len(families) == 0 {
			return nil
		}
		for _, table := range []string{"md_sessions", "md_refresh_sessions"} {
			if _, err := tx.exec(ctx, `
UPDATE `+table+` SET revoked_at = now()
WHERE tenant_id = $1 AND family_id = ANY($2::uuid[]) AND revoked_at IS NULL`,
				tenantID, families); err != nil {
				return err
			}
		}
		return nil
	})
}
