package engine

import (
	"context"
	"crypto/subtle"
	"encoding/hex"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/scrypt"
)

// SignInPerson copies POST /api/me/staff-signin (SIGNIN) exactly:
// guest sessions are refused; an enabled md_users row wins over a
// StaffMember record; staff PIN sign-in keeps the same token and
// marks md_session_staff for the family; user PIN sign-in issues a
// trusted-device session; password sign-in issues a password
// session. PIN lockout is 5 wrong tries = 15 minutes (staff: the 5th
// wrong already answers Locked; user PIN: the 5th still answers
// Wrong, the next answers Locked, matching the route's pre-check).
// Password lockout is the route's in-memory map, 5 wrong = 15
// minutes. The old session is never revoked.

var signInUserIDPattern = regexp.MustCompile(`(?i)^[0-9a-f-]{36}$`)

func wrongPINOrPassword() error {
	return &Error{Code: CodeSessionInvalid, Message: "Wrong PIN or password"}
}

func signInLocked() error {
	return &Error{Code: CodeConflict, Message: "Locked"}
}

type pendingSignIn struct {
	session Session
	tokens  TokenPair
	at      time.Time
}

// Pending sign-in tokens: api.go has no field for them on
// ActionResult, so SignInPerson parks them on the core keyed by the
// actor and the HTTP actions handler surfaces them once as
// access_token / refresh_token / staff in the action response.
func (core *engineCore) parkSignIn(actor Session, session Session, tokens TokenPair) {
	if core.pendingMu == nil {
		core.pendingMu = &sync.Mutex{}
	}
	core.pendingMu.Lock()
	defer core.pendingMu.Unlock()
	if core.pendingSignIns == nil {
		core.pendingSignIns = map[string]pendingSignIn{}
	}
	core.pendingSignIns[actor.tenantID+"/"+actor.userID+"/"+actor.familyID] =
		pendingSignIn{session: session, tokens: tokens, at: time.Now()}
}

func (core *engineCore) takePendingSignIn(actor Session) (pendingSignIn, bool) {
	if core.pendingMu == nil {
		return pendingSignIn{}, false
	}
	core.pendingMu.Lock()
	defer core.pendingMu.Unlock()
	key := actor.tenantID + "/" + actor.userID + "/" + actor.familyID
	pending, ok := core.pendingSignIns[key]
	delete(core.pendingSignIns, key)
	if !ok || time.Since(pending.at) > 5*time.Minute {
		return pendingSignIn{}, false
	}
	return pending, true
}

func (service *sessionService) SignInPerson(ctx context.Context, session Session, userID string, pinOrPassword string) (Session, TokenPair, error) {
	if session.guest {
		return Session{}, TokenPair{}, &Error{Code: CodePermissionDenied,
			Message: "Guest screens cannot sign staff in"}
	}
	if !signInUserIDPattern.MatchString(userID) || pinOrPassword == "" || len(pinOrPassword) > 200 {
		return Session{}, TokenPair{}, wrongPINOrPassword()
	}
	if !service.core.postgres() {
		return service.signInPersonMemory(ctx, session, userID, pinOrPassword)
	}
	database := service.core.querierFor(ctx)
	rows, err := database.query(ctx, `
SELECT password_hash, till_pin_locked_until FROM md_users
WHERE tenant_id = $1 AND id = $2 AND enabled = true`, session.tenantID, userID)
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	if len(rows) == 0 {
		return service.signInStaffPostgres(ctx, session, userID, pinOrPassword)
	}
	person := rows[0]
	if pinPattern.MatchString(pinOrPassword) {
		if lockedUntil, ok := person["till_pin_locked_until"].(time.Time); ok && lockedUntil.After(time.Now()) {
			return Session{}, TokenPair{}, signInLocked()
		}
		permissions := &permissionService{core: service.core}
		verified, err := permissions.verifyPINPostgres(ctx, session, userID, pinOrPassword)
		if err != nil {
			return Session{}, TokenPair{}, err
		}
		if !verified {
			return Session{}, TokenPair{}, wrongPINOrPassword()
		}
		return service.issuePersonSession(ctx, session, userID, true)
	}
	// Password: in-memory lockout, as the route keeps it.
	if service.passwordLocked(session.tenantID, userID) {
		return Session{}, TokenPair{}, signInLocked()
	}
	verified := verifyPasswordHash(pinOrPassword, rowString(person, "password_hash"))
	action := "StaffPasswordRejected"
	if verified {
		action = "StaffPasswordVerified"
	}
	if _, err := database.exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, subject_user_id, action)
VALUES ($1, $2, $3, $4)`, session.tenantID, session.userID, userID, action); err != nil {
		return Session{}, TokenPair{}, err
	}
	if !verified {
		service.recordPasswordFailure(session.tenantID, userID)
		return Session{}, TokenPair{}, wrongPINOrPassword()
	}
	service.clearPasswordFailures(session.tenantID, userID)
	return service.issuePersonSession(ctx, session, userID, false)
}

func (service *sessionService) signInStaffPostgres(ctx context.Context, session Session, staffID, secret string) (Session, TokenPair, error) {
	if guest, err := service.core.guestScreen(ctx, session); err != nil || guest {
		if err == nil {
			err = &Error{Code: CodePermissionDenied, Message: "Guest screens cannot sign staff in"}
		}
		return Session{}, TokenPair{}, err
	}
	staff, err := service.core.staffPerson(ctx, session, staffID)
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	if staff == nil || staff.status == "inactive" || !pinPattern.MatchString(secret) {
		return Session{}, TokenPair{}, wrongPINOrPassword()
	}
	if staff.status != "ok" {
		return Session{}, TokenPair{}, &Error{Code: CodePermissionDenied,
			Message: pinState{reason: strings.Replace(staff.status, "_", "", 1)}.message()}
	}
	checked, err := service.verifyStaffPINForSignIn(ctx, session, staffID, secret)
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	switch checked {
	case "locked":
		return Session{}, TokenPair{}, signInLocked()
	case "ok":
	default:
		return Session{}, TokenPair{}, wrongPINOrPassword()
	}
	if session.familyID == "" {
		return Session{}, TokenPair{}, ErrSessionInvalid
	}
	if staff.permissionSet == "" {
		if twoSteps, err := service.core.staffNeedsTwoSteps(ctx, session, staff.parent); err != nil || twoSteps {
			if err == nil {
				err = &Error{Code: CodePermissionDenied, Message: "This person needs to sign in with email (two-step check)"}
			}
			return Session{}, TokenPair{}, err
		}
	}
	name := staff.name
	if _, err := service.core.querierFor(ctx).exec(ctx, `
INSERT INTO md_session_staff (tenant_id, family_id, staff_member_id, staff_name)
VALUES ($1, $2, $3, $4)
ON CONFLICT (tenant_id, family_id) DO UPDATE
SET staff_member_id = EXCLUDED.staff_member_id,
    staff_name = EXCLUDED.staff_name, signed_in_at = now()`,
		session.tenantID, session.familyID, staffID, name); err != nil {
		return Session{}, TokenPair{}, err
	}
	if till := service.core.till; till != nil {
		if err := till.keepNews(ctx, service.core.querierFor(ctx), tillNews{Kind: "staff", Family: session.familyID, Staff: staffID, At: time.Now()}); err != nil {
			return Session{}, TokenPair{}, err
		}
	}
	// From here on they work as their own user, whoever is signed in under it.
	next := session
	next.userID = staff.parent
	next = service.core.identity(ctx, next)
	next.staffID = staffID
	next.staffName = name
	service.core.parkSignIn(session, next, TokenPair{})
	return next, TokenPair{}, nil
}

// verifyStaffPINForSignIn is StaffPinService.verify: 'ok', 'wrong'
// or 'locked', where the 5th wrong already answers 'locked'.
func (service *sessionService) verifyStaffPINForSignIn(ctx context.Context, session Session, staffID, pin string) (string, error) {
	checked := "wrong"
	err := service.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT pin_hash, failures, locked_until FROM md_staff_pins
WHERE tenant_id = $1 AND staff_member_id = $2 FOR UPDATE`, session.tenantID, staffID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		row := rows[0]
		if lockedUntil, ok := row["locked_until"].(time.Time); ok && lockedUntil.After(time.Now()) {
			checked = "locked"
			return nil
		}
		verified := checkPINHash(rowString(row, "pin_hash"), pin)
		failures := int64(0)
		if !verified {
			failures = rowInt(row, "failures") + 1
		}
		if _, err := tx.exec(ctx, `
UPDATE md_staff_pins SET failures = $3,
  locked_until = CASE WHEN $3 >= 5 THEN now() + interval '15 minutes' ELSE NULL END
WHERE tenant_id = $1 AND staff_member_id = $2`, session.tenantID, staffID, failures); err != nil {
			return err
		}
		action := "StaffPinRejected"
		if verified {
			action = "StaffPinVerified"
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, action, details)
VALUES ($1, $2, $3, $4::jsonb)`, session.tenantID, session.userID, action,
			`{"staffMemberId":"`+staffID+`"}`); err != nil {
			return err
		}
		switch {
		case verified:
			checked = "ok"
		case failures >= pinMaxFailures:
			checked = "locked"
		}
		return nil
	})
	return checked, err
}

// issuePersonSession issues the new platform session for a user PIN
// (trusted device) or password sign-in, copying
// issueTrustedDeviceSession / issuePasswordSession + issue():
// platform policy lifetimes, login boundary, licence, MFA refusal.
func (service *sessionService) issuePersonSession(ctx context.Context, actor Session, userID string, trustedDevice bool) (Session, TokenPair, error) {
	return service.issueSessionForPerson(ctx, actor, userID, trustedDevice, false, false, true)
}

// issueTrustedDeviceSession copies AuthenticationService.
// issueTrustedDeviceSession for guest links and paired screens:
// same issue() checks, mfaVerified as the pairing recorded it, no
// sign-in token parking (the endpoint returns the tokens itself).
func (service *sessionService) issueTrustedDeviceSession(ctx context.Context, tenantID, userID string, mfaVerified, guest bool) (Session, TokenPair, error) {
	return service.issueSessionForPerson(ctx, Session{tenantID: tenantID}, userID, true, mfaVerified, guest, false)
}

func (service *sessionService) issueSessionForPerson(ctx context.Context, actor Session, userID string, trustedDevice, mfaVerified, guest, park bool) (Session, TokenPair, error) {
	database := service.core.querierFor(ctx)
	if trustedDevice {
		rows, err := database.query(ctx, `
SELECT 1 AS found FROM md_users WHERE tenant_id = $1 AND id = $2
  AND enabled = true AND (locked_until IS NULL OR locked_until <= now())`,
			actor.tenantID, userID)
		if err != nil {
			return Session{}, TokenPair{}, err
		}
		if len(rows) == 0 {
			return Session{}, TokenPair{}, wrongPINOrPassword()
		}
	} else {
		rows, err := database.query(ctx, `
SELECT (COALESCE(p.mode, 'Off') = 'Required'
  OR (p.mode = 'Optional' AND (m.user_id IS NOT NULL
    OR EXISTS (SELECT 1 FROM md_webauthn_credentials w
      WHERE w.tenant_id = u.tenant_id AND w.user_id = u.id)))) AS required
FROM md_users u
LEFT JOIN md_tenant_mfa_policies p ON p.tenant_id = u.tenant_id
LEFT JOIN md_user_mfa_secrets m ON m.tenant_id = u.tenant_id AND m.user_id = u.id
WHERE u.tenant_id = $1 AND u.id = $2 AND u.enabled = true
  AND (u.locked_until IS NULL OR u.locked_until <= now())`, actor.tenantID, userID)
		if err != nil {
			return Session{}, TokenPair{}, err
		}
		if len(rows) == 0 {
			return Session{}, TokenPair{}, wrongPINOrPassword()
		}
		if rowBool(rows[0], "required") {
			return Session{}, TokenPair{}, mfaSignInError()
		}
	}
	policy := service.core.readSessionPolicy(ctx, actor.tenantID)
	if policy.requireMFA && !mfaVerified {
		// issue() with mfaVerified=false refuses, both paths.
		return Session{}, TokenPair{}, mfaSignInError()
	}
	if ip := clientIP(ctx); ip != nil {
		rows, err := database.query(ctx,
			`SELECT md_login_boundary_allowed($1, $2, $3::inet) AS allowed`,
			actor.tenantID, userID, ip)
		if err != nil {
			return Session{}, TokenPair{}, err
		}
		if len(rows) == 0 || !rowBool(rows[0], "allowed") {
			return Session{}, TokenPair{}, &Error{Code: CodePermissionDenied,
				Message: "Sign-in is not allowed from this location"}
		}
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
	accessSeconds := policy.accessMinutes * 60
	if refreshSeconds := policy.refreshMinutes * 60; refreshSeconds < accessSeconds {
		accessSeconds = refreshSeconds
	}
	refreshSeconds := policy.refreshMinutes * 60
	session := Session{
		tenantID: actor.tenantID, userID: userID, familyID: familyID,
		expiresAt: time.Now().Add(time.Duration(accessSeconds) * time.Second),
	}
	err = database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT u.id FROM md_users u
JOIN md_tenants t ON t.id = u.tenant_id AND t.status = 'ACTIVE'
LEFT JOIN md_password_policies p ON p.tenant_id = u.tenant_id
WHERE u.tenant_id = $1 AND u.id = $2 AND u.enabled = true
  AND md_user_licensed(u.tenant_id, u.id)
  AND (u.locked_until IS NULL OR u.locked_until <= now())
  AND (COALESCE(p.max_age_days, 0) = 0
    OR u.password_changed_at + (p.max_age_days * interval '1 day') > now())
FOR UPDATE OF u`, actor.tenantID, userID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return wrongPINOrPassword()
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, source_ip, family_id)
VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $7, $5::inet, $6)`,
			actor.tenantID, userID, tokenFingerprint(accessToken), accessSeconds,
			clientIP(ctx), familyID, mfaVerified); err != nil {
			return err
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_refresh_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, absolute_expires_at, source_ip, family_id)
VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $7, now() + ($4 * interval '1 second'), $5::inet, $6)`,
			actor.tenantID, userID, tokenFingerprint(refreshToken), refreshSeconds,
			clientIP(ctx), familyID, mfaVerified); err != nil {
			return err
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, subject_user_id, action)
VALUES ($1, $2, $2, 'LoginSucceeded')`, actor.tenantID, userID); err != nil {
			return err
		}
		// Same browser, same login group (till stays), when the
		// table exists.
		if actor.familyID != "" {
			_, _ = tx.exec(ctx, `
INSERT INTO md_session_groups (tenant_id, family_id, login_group)
VALUES ($1, $2, COALESCE(
  (SELECT login_group FROM md_session_groups WHERE tenant_id = $1 AND family_id = $3), $3))
ON CONFLICT (tenant_id, family_id) DO UPDATE SET login_group = EXCLUDED.login_group`,
				actor.tenantID, familyID, actor.familyID)
		}
		// A till made this sign-in itself: the platform must know it too, or
		// its pictures, settings and renewals would be refused there.
		if till := service.core.till; till != nil && !guest {
			return till.keepNews(ctx, tx, tillNews{Kind: "signin", User: userID, Family: familyID, Before: actor.familyID,
				Access: tokenFingerprint(accessToken), Refresh: tokenFingerprint(refreshToken),
				AccessExpires: session.expiresAt, RefreshExpires: time.Now().Add(time.Duration(refreshSeconds) * time.Second)})
		}
		return nil
	})
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	refreshExpiresAt := time.Now().Add(time.Duration(refreshSeconds) * time.Second)
	tokens := TokenPair{
		AccessToken: accessToken, RefreshToken: refreshToken,
		AccessExpiresAt: session.expiresAt, RefreshExpiresAt: &refreshExpiresAt,
	}
	session.guest = guest
	session = service.core.identity(ctx, session)
	session.guest = guest
	if park {
		service.core.parkSignIn(actor, session, tokens)
	}
	return session, tokens, nil
}

func mfaSignInError() error {
	return &Error{Code: CodePermissionDenied,
		Message: "This person needs to sign in with email (two-step check)"}
}

// verifyPasswordHash copies AuthenticationService.verifyPassword:
// scrypt with the salt hex string itself as the salt bytes.
func verifyPasswordHash(password, encoded string) bool {
	parts := strings.Split(encoded, ":")
	if len(parts) != 3 || parts[0] != "scrypt" || parts[1] == "" {
		return false
	}
	expected, err := hex.DecodeString(parts[2])
	if err != nil || len(expected) != 64 {
		return false
	}
	digest, err := scrypt.Key([]byte(password), []byte(parts[1]), 16384, 8, 1, 64)
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(digest, expected) == 1
}

type passwordFail struct {
	count int
	until time.Time
}

func (service *sessionService) passwordFails() map[string]passwordFail {
	if service.core.pendingMu == nil {
		service.core.pendingMu = &sync.Mutex{}
	}
	if service.core.passwordFailures == nil {
		service.core.passwordFailures = map[string]passwordFail{}
	}
	return service.core.passwordFailures
}

func (service *sessionService) passwordLocked(tenantID, userID string) bool {
	fails := service.passwordFails()
	service.core.pendingMu.Lock()
	defer service.core.pendingMu.Unlock()
	fail, ok := fails[tenantID+":"+userID]
	return ok && fail.until.After(time.Now())
}

func (service *sessionService) recordPasswordFailure(tenantID, userID string) {
	fails := service.passwordFails()
	service.core.pendingMu.Lock()
	defer service.core.pendingMu.Unlock()
	if len(fails) > 10000 {
		for key := range fails {
			delete(fails, key)
		}
	}
	key := tenantID + ":" + userID
	count := 1
	if fail, ok := fails[key]; ok && fail.until.IsZero() {
		count = fail.count + 1
	}
	if count >= 5 {
		fails[key] = passwordFail{count: 0, until: time.Now().Add(15 * time.Minute)}
	} else {
		fails[key] = passwordFail{count: count}
	}
}

func (service *sessionService) clearPasswordFailures(tenantID, userID string) {
	fails := service.passwordFails()
	service.core.pendingMu.Lock()
	defer service.core.pendingMu.Unlock()
	delete(fails, tenantID+":"+userID)
}

// signInPersonMemory: staff PIN and user PIN against memory data.
// Memory users hold no password, so password sign-in always fails
// with the wrong-PIN-or-password error.
func (service *sessionService) signInPersonMemory(ctx context.Context, session Session, userID, secret string) (Session, TokenPair, error) {
	memory := service.core.memory
	target, isUser := memory.users[session.tenantID+"/"+userID]
	if !isUser {
		actor, known := memory.users[session.tenantID+"/"+session.userID]
		if !known || actor.StaffID != userID || !pinPattern.MatchString(secret) {
			return Session{}, TokenPair{}, wrongPINOrPassword()
		}
		checked := service.verifyMemoryPINRecord(memory.staffPins[session.tenantID+"/"+userID], secret)
		switch checked {
		case "locked":
			return Session{}, TokenPair{}, signInLocked()
		case "ok":
		default:
			return Session{}, TokenPair{}, wrongPINOrPassword()
		}
		next := session
		next.staffID = userID
		next.staffName = actor.StaffName
		service.core.parkSignIn(session, next, TokenPair{})
		return next, TokenPair{}, nil
	}
	if !pinPattern.MatchString(secret) {
		return Session{}, TokenPair{}, wrongPINOrPassword()
	}
	record := memory.pins[session.tenantID+"/"+userID]
	if record != nil && record.lockedUntil.After(time.Now()) {
		return Session{}, TokenPair{}, signInLocked()
	}
	if service.verifyMemoryPINRecord(record, secret) != "ok" {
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
	next := Session{
		tenantID: session.tenantID, userID: userID,
		familyID:   "memory-" + userID + "-" + accessToken[:8],
		profileAPI: target.ProfileAPI, displayName: target.DisplayName,
		email: target.Email, expiresAt: time.Now().Add(time.Hour),
	}
	refreshExpiresAt := time.Now().Add(30 * 24 * time.Hour)
	tokens := TokenPair{
		AccessToken: accessToken, RefreshToken: refreshToken,
		AccessExpiresAt: next.expiresAt, RefreshExpiresAt: &refreshExpiresAt,
	}
	memory.mu.Lock()
	memory.accessTokens[accessToken] = next
	memory.refreshTokens[refreshToken] = next
	memory.mu.Unlock()
	service.core.parkSignIn(session, next, tokens)
	return next, tokens, nil
}

// verifyMemoryPINRecord applies the PIN counter/lockout to one
// memory record, answering 'ok', 'wrong' or 'locked' (5th wrong
// already locked, as StaffPinService does).
func (service *sessionService) verifyMemoryPINRecord(record *pinRecord, pin string) string {
	if record == nil {
		return "wrong"
	}
	memory := service.core.memory
	memory.mu.Lock()
	defer memory.mu.Unlock()
	if record.lockedUntil.After(time.Now()) {
		return "locked"
	}
	if checkPINHash(record.hash, pin) {
		record.failures = 0
		record.lockedUntil = time.Time{}
		return "ok"
	}
	record.failures++
	if record.failures >= pinMaxFailures {
		record.lockedUntil = time.Now().Add(pinLockDuration)
		return "locked"
	}
	return "wrong"
}
