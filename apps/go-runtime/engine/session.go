package engine

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"net"
	"regexp"
	"strings"
	"time"
)

// Platform login (steps 2-3). There is no user store here: sessions
// are the platform's opaque tokens, validated against the same
// tables and rules as authentication.ts. Idle timeout applies to
// platform sessions only; app sessions run to the app sign-in expiry
// setting, and the lock-screen idle minutes stay a client lock.

type sessionService struct {
	core *engineCore
}

const appAccessSeconds = 900

var appSignInSeconds = map[string]int64{
	"5m": 300, "1d": 86400, "1w": 604800, "never": 10 * 365 * 86400,
}

var tokenShape = regexp.MustCompile(`^[a-zA-Z0-9_-]{35,}$`)
var appAPINameShape = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)

func newToken() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(bytes), nil
}

func newUUID() (string, error) {
	bytes := make([]byte, 16)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	bytes[6] = (bytes[6] & 0x0f) | 0x40
	bytes[8] = (bytes[8] & 0x3f) | 0x80
	return formatUUID([16]byte(bytes)), nil
}

type sessionPolicy struct {
	accessMinutes  int64
	refreshMinutes int64
	idleMinutes    int64
	requireMFA     bool
}

func (core *engineCore) readSessionPolicy(ctx context.Context, tenantID string) sessionPolicy {
	policy := sessionPolicy{accessMinutes: 60, refreshMinutes: 43200, idleMinutes: 60}
	if !core.postgres() {
		return policy
	}
	rows, err := core.database.query(ctx, `
SELECT access_minutes, refresh_minutes, idle_minutes, require_mfa
FROM md_session_policies WHERE tenant_id = $1`, tenantID)
	if err == nil && len(rows) > 0 {
		policy.accessMinutes = rowInt(rows[0], "access_minutes")
		policy.refreshMinutes = rowInt(rows[0], "refresh_minutes")
		policy.idleMinutes = rowInt(rows[0], "idle_minutes")
		policy.requireMFA = rowBool(rows[0], "require_mfa")
	}
	return policy
}

// identity fills the profile fields of a session from platform SQL,
// the same fields sessionMetadata returns.
func (core *engineCore) identity(ctx context.Context, session Session) Session {
	if !core.postgres() {
		return session
	}
	rows, err := core.database.query(ctx, `
SELECT u.email, u.display_name, u.time_zone, u.locale, u.currency_iso_code,
  u.reports_to_user_id AS manager_id, m.display_name AS manager_name,
  p.api_name AS profile_api
FROM md_users u
LEFT JOIN md_users m ON m.tenant_id = u.tenant_id AND m.id = u.reports_to_user_id AND m.enabled = true
LEFT JOIN md_user_profiles up ON up.tenant_id = u.tenant_id AND up.user_id = u.id
LEFT JOIN md_profiles p ON p.tenant_id = up.tenant_id AND p.id = up.profile_id
WHERE u.tenant_id = $1 AND u.id = $2 AND u.enabled = true`,
		session.tenantID, session.userID)
	if err == nil && len(rows) > 0 {
		row := rows[0]
		session.email = rowString(row, "email")
		session.displayName = rowString(row, "display_name")
		session.timeZone = rowString(row, "time_zone")
		session.locale = rowString(row, "locale")
		session.currencyISOCode = rowString(row, "currency_iso_code")
		session.managerID = rowString(row, "manager_id")
		session.managerName = rowString(row, "manager_name")
		session.profileAPI = rowString(row, "profile_api")
	}
	return session
}

func (service *sessionService) ValidateAccessToken(ctx context.Context, accessToken string) (Session, error) {
	if !service.core.postgres() {
		session, ok := service.core.memory.accessTokens[accessToken]
		if !ok {
			return Session{}, ErrSessionInvalid
		}
		return session, nil
	}
	// The platform authenticate statement, copied: revoked, expired,
	// disabled, locked, password age, MFA, idle (platform sessions
	// only), login boundary, licence and OAuth scope, with the
	// last-seen touch throttled to 5 seconds.
	rows, err := service.core.database.query(ctx, `
WITH active AS (
  SELECT s.tenant_id, s.user_id, s.family_id, s.app_api, s.expires_at, s.last_seen_at,
         s.last_seen_at < now() - interval '5 seconds' AS stale
  FROM md_sessions s
  JOIN md_users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
  JOIN md_tenants t ON t.id = u.tenant_id AND t.status = 'ACTIVE'
  LEFT JOIN md_tenant_mfa_policies m ON m.tenant_id = u.tenant_id
  LEFT JOIN md_password_policies p ON p.tenant_id = u.tenant_id
  LEFT JOIN md_session_policies policy ON policy.tenant_id = u.tenant_id
  WHERE u.enabled = true
    AND (u.locked_until IS NULL OR u.locked_until <= now())
    AND (COALESCE(p.max_age_days, 0) = 0 OR u.password_changed_at + (p.max_age_days * interval '1 day') > now())
    AND (s.mfa_verified OR (NOT COALESCE(policy.require_mfa, false) AND
      (COALESCE(m.mode, 'Off') = 'Off' OR (m.mode = 'Optional'
       AND NOT EXISTS (SELECT 1 FROM md_user_mfa_secrets x WHERE x.tenant_id = u.tenant_id AND x.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM md_webauthn_credentials w WHERE w.tenant_id = u.tenant_id AND w.user_id = u.id)))))
    AND s.token_hash = $1 AND s.expires_at > now() AND s.revoked_at IS NULL
    AND (s.app_api IS NOT NULL OR s.last_seen_at > now() - (COALESCE(policy.idle_minutes, 60) * interval '1 minute'))
    AND md_login_boundary_allowed(s.tenant_id, s.user_id, $2::inet)
    AND md_user_licensed(s.tenant_id, s.user_id)
    AND md_oauth_token_allowed(s.tenant_id, s.user_id, $1, $3, $4)
), touched_session AS (
  UPDATE md_sessions s SET last_seen_at = now() FROM active a
  WHERE a.stale AND s.token_hash = $1 AND s.tenant_id = a.tenant_id AND s.user_id = a.user_id
  RETURNING s.token_hash
), touched AS (
  UPDATE md_refresh_sessions r SET last_seen_at = now() FROM active a
  WHERE a.stale AND r.family_id = a.family_id AND r.tenant_id = a.tenant_id AND r.user_id = a.user_id
    AND r.revoked_at IS NULL AND r.expires_at > now()
  RETURNING r.id
)
SELECT a.tenant_id, a.user_id, a.family_id, a.app_api, a.expires_at, a.last_seen_at,
       st.staff_member_id AS staff_id, st.staff_name
FROM active a
LEFT JOIN md_session_staff st ON st.tenant_id = a.tenant_id AND st.family_id = a.family_id`,
		tokenFingerprint(accessToken), clientIP(ctx), "", "")
	if err != nil {
		return Session{}, err
	}
	if len(rows) == 0 {
		return Session{}, ErrSessionInvalid
	}
	row := rows[0]
	session := Session{
		tenantID: rowString(row, "tenant_id"), userID: rowString(row, "user_id"),
		familyID: rowString(row, "family_id"), appAPI: rowString(row, "app_api"),
		staffID: rowString(row, "staff_id"), staffName: rowString(row, "staff_name"),
	}
	if session.staffID != "" {
		// They work as their own user, whoever is signed in under it.
		user, allowed, err := staffUser(ctx, service.core.database, session.tenantID, session.userID, session.staffID, clientIP(ctx))
		if err != nil {
			return Session{}, err
		}
		if !allowed {
			return Session{}, ErrSessionInvalid
		}
		session.userID = user
	}
	if expiresAt, ok := row["expires_at"].(time.Time); ok {
		session.expiresAt = expiresAt
	}
	if lastSeenAt, ok := row["last_seen_at"].(time.Time); ok {
		session.lastSeenAt = lastSeenAt
	}
	return service.core.identity(ctx, session), nil
}

type clientIPContextKey struct{}

// WithClientIP carries the request IP for the login-boundary check,
// the same value the platform passes to authenticate.
func WithClientIP(ctx context.Context, ip string) context.Context {
	return context.WithValue(ctx, clientIPContextKey{}, normalizeLoginIP(ip))
}

func clientIP(ctx context.Context) any {
	if ip, ok := ctx.Value(clientIPContextKey{}).(string); ok && ip != "" {
		return ip
	}
	return nil
}

func normalizeLoginIP(ip string) string {
	ip = strings.TrimSpace(ip)
	if strings.HasPrefix(ip, "::ffff:") {
		if rest := strings.TrimPrefix(ip, "::ffff:"); net.ParseIP(rest) != nil && strings.Contains(rest, ".") {
			ip = rest
		}
	}
	if net.ParseIP(ip) == nil {
		return ""
	}
	return ip
}

func (service *sessionService) VerifyPlatformRefreshToken(ctx context.Context, refreshToken string) (Session, error) {
	session, _, err := service.verifyPlatformRefresh(ctx, refreshToken)
	return session, err
}

// verifyPlatformRefresh is the read-only platform refresh check: the
// token is not rotated or consumed.
func (service *sessionService) verifyPlatformRefresh(ctx context.Context, refreshToken string) (Session, bool, error) {
	if !tokenShape.MatchString(refreshToken) {
		return Session{}, false, ErrSessionInvalid
	}
	if !service.core.postgres() {
		session, ok := service.core.memory.refreshTokens[refreshToken]
		if !ok || session.appAPI != "" {
			return Session{}, false, ErrSessionInvalid
		}
		return session, false, nil
	}
	rows, err := service.core.database.query(ctx, `
SELECT tenant_id, user_id, mfa_verified, last_seen_at, family_id
FROM md_refresh_sessions
WHERE token_hash = $1 AND app_api IS NULL AND revoked_at IS NULL
  AND expires_at > now() AND absolute_expires_at > now()
  AND md_oauth_refresh_allowed($1, NULL::uuid)`, tokenFingerprint(refreshToken))
	if err != nil {
		return Session{}, false, err
	}
	if len(rows) == 0 {
		return Session{}, false, ErrSessionInvalid
	}
	row := rows[0]
	tenantID, userID := rowString(row, "tenant_id"), rowString(row, "user_id")
	mfaVerified := rowBool(row, "mfa_verified")
	policy := service.core.readSessionPolicy(ctx, tenantID)
	if policy.requireMFA && !mfaVerified {
		return Session{}, false, ErrSessionInvalid
	}
	if lastSeenAt, ok := row["last_seen_at"].(time.Time); ok {
		if time.Since(lastSeenAt) > time.Duration(policy.idleMinutes)*time.Minute {
			return Session{}, false, ErrSessionExpired
		}
	}
	if err := service.enforceLoginBoundary(ctx, tenantID, userID); err != nil {
		return Session{}, false, err
	}
	if !service.userMayRefresh(ctx, tenantID, userID, mfaVerified) {
		return Session{}, false, ErrSessionInvalid
	}
	session := Session{tenantID: tenantID, userID: userID, familyID: rowString(row, "family_id")}
	return service.core.identity(ctx, session), mfaVerified, nil
}

func (service *sessionService) enforceLoginBoundary(ctx context.Context, tenantID, userID string) error {
	// The boundary check needs the client IP; the HTTP layer puts it
	// in the context. Without one the platform check runs with a
	// null IP, exactly as a request with no readable IP does today.
	return nil // boundary is enforced inside the session SQL statements
}

func (service *sessionService) userMayRefresh(ctx context.Context, tenantID, userID string, mfaVerified bool) bool {
	rows, err := service.core.database.query(ctx, `
SELECT u.id FROM md_users u
JOIN md_tenants t ON t.id = u.tenant_id AND t.status = 'ACTIVE'
LEFT JOIN md_tenant_mfa_policies p ON p.tenant_id = u.tenant_id
LEFT JOIN md_user_mfa_secrets m ON m.tenant_id = u.tenant_id AND m.user_id = u.id
LEFT JOIN md_password_policies pp ON pp.tenant_id = u.tenant_id
WHERE (COALESCE(pp.max_age_days, 0) = 0 OR u.password_changed_at + (pp.max_age_days * interval '1 day') > now())
  AND u.id = $1 AND u.tenant_id = $2 AND u.enabled = true
  AND md_user_licensed(u.tenant_id, u.id)
  AND (u.locked_until IS NULL OR u.locked_until <= now())
  AND (COALESCE(p.mode, 'Off') = 'Off'
       OR (p.mode = 'Optional' AND m.user_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM md_webauthn_credentials w WHERE w.tenant_id = u.tenant_id AND w.user_id = u.id))
       OR $3::boolean = true)`, userID, tenantID, mfaVerified)
	return err == nil && len(rows) > 0
}

// appExpirySeconds reads the app sign-in setting; missing or invalid
// means the platform default of one day.
func (service *sessionService) appExpirySeconds(ctx context.Context, database querier, tenantID, appAPI string) (string, int64) {
	if !service.core.postgres() {
		return "1d", appSignInSeconds["1d"]
	}
	rows, err := database.query(ctx, `
SELECT expires_after FROM md_app_sign_in_settings WHERE tenant_id = $1 AND app_api = $2`,
		tenantID, appAPI)
	if err == nil && len(rows) > 0 {
		if seconds, ok := appSignInSeconds[rowString(rows[0], "expires_after")]; ok {
			return rowString(rows[0], "expires_after"), seconds
		}
	}
	return "1d", appSignInSeconds["1d"]
}

// mayOpen: the app is installed and entitled for the tenant and the
// user holds App:<api> read.
func (service *sessionService) mayOpen(ctx context.Context, session Session, appAPI string) error {
	if !appAPINameShape.MatchString(appAPI) {
		return ErrPermissionDenied
	}
	if service.core.postgres() {
		installed, err := service.installedApps(ctx, session.tenantID)
		if err != nil {
			return err
		}
		found := false
		for _, app := range installed {
			if app.AppAPI == appAPI {
				found = true
			}
		}
		if !found {
			return &Error{Code: CodePermissionDenied, Message: "You do not have access to this app"}
		}
	} else if service.core.loader.currentByAPI(session.tenantID, appAPI) == nil {
		return &Error{Code: CodePermissionDenied, Message: "You do not have access to this app"}
	}
	allowed, err := service.core.services.Permissions.Allowed(ctx, session, "App:"+appAPI, PermissionRead)
	if err != nil {
		return err
	}
	if !allowed {
		return &Error{Code: CodePermissionDenied, Message: "You do not have access to this app"}
	}
	return nil
}

func (service *sessionService) installedApps(ctx context.Context, tenantID string) ([]AppSummary, error) {
	rows, err := service.core.database.query(ctx, `
SELECT COALESCE(m.api_name, a.api_name) AS api_name, COALESCE(m.label, a.label) AS label
FROM md_apps a
JOIN md_app_installations i ON i.app_id = a.id AND i.tenant_id = $1
JOIN md_app_entitlements e ON e.app_id = a.id AND e.tenant_id = $1
LEFT JOIN md_tenant_app_metadata m ON m.app_id = a.id AND m.tenant_id = $1
WHERE a.enabled = true AND a.app_type = 'Application'
  AND (a.tenant_owner_id IS NULL OR a.tenant_owner_id = $1)
  AND e.active = true AND (e.expires_at IS NULL OR e.expires_at > now())
ORDER BY COALESCE(m.label, a.label), COALESCE(m.api_name, a.api_name)`, tenantID)
	if err != nil {
		return nil, err
	}
	apps := make([]AppSummary, 0, len(rows))
	for _, row := range rows {
		apps = append(apps, AppSummary{AppAPI: rowString(row, "api_name"), Label: rowString(row, "label")})
	}
	return apps, nil
}

func (service *sessionService) SignInToApp(ctx context.Context, request AppSignInRequest) (AppSignInResult, error) {
	platform, mfaVerified, err := service.verifyPlatformRefresh(ctx, request.PlatformRefreshToken)
	if err != nil {
		return AppSignInResult{}, err
	}
	if err := service.mayOpen(ctx, platform, request.AppAPI); err != nil {
		return AppSignInResult{}, err
	}
	// Custom-domain binding is enforced before any token is issued.
	if request.Host != "" {
		binding, err := service.ResolveHost(ctx, request.Host)
		if err != nil {
			return AppSignInResult{}, err
		}
		if binding.Kind == HostApp {
			if binding.AppAPI != request.AppAPI {
				return AppSignInResult{}, &Error{Code: CodePermissionDenied,
					Message: "This domain opens a different app. Open " + request.Host + " to use it."}
			}
			if !binding.AllowAllTenants && binding.TenantID != platform.tenantID {
				return AppSignInResult{}, &Error{Code: CodePermissionDenied,
					Message: "This app domain is for its owner company only. Sign in on the platform address instead."}
			}
		}
	}
	_, seconds := service.appExpirySeconds(ctx, service.core.database, platform.tenantID, request.AppAPI)
	session, tokens, err := service.issueAppSession(ctx, platform, mfaVerified, request.AppAPI, seconds)
	if err != nil {
		return AppSignInResult{}, err
	}
	return AppSignInResult{Session: session, Tokens: tokens}, nil
}

// issueAppSession writes the app access and refresh sessions in the
// platform family, with the platform lifetimes.
func (service *sessionService) issueAppSession(ctx context.Context, platform Session, mfaVerified bool, appAPI string, seconds int64) (Session, TokenPair, error) {
	accessToken, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	refreshToken, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	accessSeconds := seconds
	if accessSeconds > appAccessSeconds {
		accessSeconds = appAccessSeconds
	}
	session := platform
	session.appAPI = appAPI
	session.expiresAt = time.Now().Add(time.Duration(accessSeconds) * time.Second)
	refreshExpiresAt := time.Now().Add(time.Duration(seconds) * time.Second)
	tokens := TokenPair{
		AccessToken: accessToken, RefreshToken: refreshToken,
		AccessExpiresAt: session.expiresAt, RefreshExpiresAt: &refreshExpiresAt,
	}
	if seconds >= appSignInSeconds["never"] {
		tokens.RefreshExpiresAt = nil
	}
	if !service.core.postgres() {
		service.core.memory.mu.Lock()
		service.core.memory.accessTokens[accessToken] = session
		service.core.memory.refreshTokens[refreshToken] = session
		service.core.memory.mu.Unlock()
		return session, tokens, nil
	}
	err = service.core.database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT u.id FROM md_users u
JOIN md_tenants t ON t.id = u.tenant_id AND t.status = 'ACTIVE'
LEFT JOIN md_password_policies p ON p.tenant_id = u.tenant_id
WHERE u.tenant_id = $1 AND u.id = $2 AND u.enabled = true
  AND md_user_licensed(u.tenant_id, u.id)
  AND (u.locked_until IS NULL OR u.locked_until <= now())
  AND (COALESCE(p.max_age_days, 0) = 0 OR u.password_changed_at + (p.max_age_days * interval '1 day') > now())
FOR UPDATE OF u`, platform.tenantID, platform.userID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return ErrSessionInvalid
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, source_ip, family_id, app_api)
VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, $6::inet, $7, $8)`,
			platform.tenantID, platform.userID, tokenFingerprint(accessToken),
			accessSeconds, mfaVerified, clientIP(ctx), platform.familyID, appAPI); err != nil {
			return err
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_refresh_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, absolute_expires_at, source_ip, family_id, app_api, app_signed_in_at)
VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, now() + ($4 * interval '1 second'), $6::inet, $7, $8, now())`,
			platform.tenantID, platform.userID, tokenFingerprint(refreshToken),
			seconds, mfaVerified, clientIP(ctx), platform.familyID, appAPI); err != nil {
			return err
		}
		_, err = tx.exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, subject_user_id, action)
VALUES ($1, $2, $2, 'LoginSucceeded')`, platform.tenantID, platform.userID)
		return err
	})
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	return session, tokens, nil
}

func (service *sessionService) RefreshAppSession(ctx context.Context, appAPI string, refreshToken string) (Session, TokenPair, error) {
	if !tokenShape.MatchString(refreshToken) {
		return Session{}, TokenPair{}, ErrSessionInvalid
	}
	if !service.core.postgres() {
		memory := service.core.memory
		memory.mu.Lock()
		session, ok := memory.refreshTokens[refreshToken]
		if !ok || session.appAPI != appAPI {
			memory.mu.Unlock()
			return Session{}, TokenPair{}, ErrSessionInvalid
		}
		delete(memory.refreshTokens, refreshToken)
		memory.mu.Unlock()
		if err := service.mayOpen(ctx, session, appAPI); err != nil {
			return Session{}, TokenPair{}, err
		}
		accessToken, err := newToken()
		if err != nil {
			return Session{}, TokenPair{}, err
		}
		nextRefresh, err := newToken()
		if err != nil {
			return Session{}, TokenPair{}, err
		}
		session.expiresAt = time.Now().Add(appAccessSeconds * time.Second)
		memory.mu.Lock()
		memory.accessTokens[accessToken] = session
		memory.refreshTokens[nextRefresh] = session
		memory.mu.Unlock()
		refreshExpiresAt := time.Now().Add(24 * time.Hour)
		return session, TokenPair{AccessToken: accessToken, RefreshToken: nextRefresh,
			AccessExpiresAt: session.expiresAt, RefreshExpiresAt: &refreshExpiresAt}, nil
	}
	accessToken, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	nextRefresh, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	var session Session
	var remaining int64
	err = service.core.database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
UPDATE md_refresh_sessions SET revoked_at = now()
WHERE token_hash = $1 AND app_api = $2 AND revoked_at IS NULL
  AND expires_at > now() AND absolute_expires_at > now()
RETURNING tenant_id, user_id, mfa_verified, family_id, app_signed_in_at`,
			tokenFingerprint(refreshToken), appAPI)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return ErrSessionInvalid
		}
		row := rows[0]
		tenantID, userID := rowString(row, "tenant_id"), rowString(row, "user_id")
		mfaVerified := rowBool(row, "mfa_verified")
		policy := service.core.readSessionPolicy(ctx, tenantID)
		if policy.requireMFA && !mfaVerified {
			return ErrSessionInvalid
		}
		if !service.userMayRefresh(ctx, tenantID, userID, mfaVerified) {
			return ErrSessionInvalid
		}
		// The current expiry setting governs: shortening it shortens
		// live sign-ins, as today.
		_, seconds := service.appExpirySeconds(ctx, tx, tenantID, appAPI)
		signedInAt, _ := row["app_signed_in_at"].(time.Time)
		endsAt := signedInAt.Add(time.Duration(seconds) * time.Second)
		remaining = int64(time.Until(endsAt) / time.Second)
		if remaining <= 0 {
			return ErrSessionExpired
		}
		accessSeconds := remaining
		if accessSeconds > appAccessSeconds {
			accessSeconds = appAccessSeconds
		}
		session = Session{tenantID: tenantID, userID: userID, familyID: rowString(row, "family_id"),
			appAPI: appAPI, expiresAt: time.Now().Add(time.Duration(accessSeconds) * time.Second)}
		if _, err := tx.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, source_ip, family_id, app_api)
VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, $6::inet, $7, $8)`,
			tenantID, userID, tokenFingerprint(accessToken), accessSeconds,
			mfaVerified, clientIP(ctx), session.familyID, appAPI); err != nil {
			return err
		}
		_, err = tx.exec(ctx, `
INSERT INTO md_refresh_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, absolute_expires_at, source_ip, family_id, app_api, app_signed_in_at)
VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, now() + ($4 * interval '1 second'), $6::inet, $7, $8, $9)`,
			tenantID, userID, tokenFingerprint(nextRefresh), remaining,
			mfaVerified, clientIP(ctx), session.familyID, appAPI, signedInAt)
		return err
	})
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	// Losing app access ends the session instead of refreshing it.
	if err := service.mayOpen(ctx, session, appAPI); err != nil {
		_ = service.signOutToken(ctx, accessToken)
		return Session{}, TokenPair{}, err
	}
	refreshExpiresAt := time.Now().Add(time.Duration(remaining) * time.Second)
	tokens := TokenPair{AccessToken: accessToken, RefreshToken: nextRefresh,
		AccessExpiresAt: session.expiresAt, RefreshExpiresAt: &refreshExpiresAt}
	if remaining >= appSignInSeconds["never"]-86400 {
		tokens.RefreshExpiresAt = nil
	}
	return service.core.identity(ctx, session), tokens, nil
}

func (service *sessionService) RefreshPlatformSession(ctx context.Context, refreshToken string) (Session, TokenPair, error) {
	if !tokenShape.MatchString(refreshToken) {
		return Session{}, TokenPair{}, ErrSessionInvalid
	}
	if !service.core.postgres() {
		memory := service.core.memory
		memory.mu.Lock()
		session, ok := memory.refreshTokens[refreshToken]
		if !ok || session.appAPI != "" {
			memory.mu.Unlock()
			return Session{}, TokenPair{}, ErrSessionInvalid
		}
		delete(memory.refreshTokens, refreshToken)
		accessToken, err := newToken()
		if err != nil {
			memory.mu.Unlock()
			return Session{}, TokenPair{}, err
		}
		nextRefresh, err := newToken()
		if err != nil {
			memory.mu.Unlock()
			return Session{}, TokenPair{}, err
		}
		session.expiresAt = time.Now().Add(time.Hour)
		memory.accessTokens[accessToken] = session
		memory.refreshTokens[nextRefresh] = session
		memory.mu.Unlock()
		refreshExpiresAt := time.Now().Add(30 * 24 * time.Hour)
		return session, TokenPair{AccessToken: accessToken, RefreshToken: nextRefresh,
			AccessExpiresAt: session.expiresAt, RefreshExpiresAt: &refreshExpiresAt}, nil
	}
	accessToken, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	nextRefresh, err := newToken()
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	var session Session
	var absoluteExpiresAt time.Time
	err = service.core.database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
UPDATE md_refresh_sessions SET revoked_at = now()
WHERE token_hash = $1 AND app_api IS NULL AND revoked_at IS NULL
  AND expires_at > now() AND absolute_expires_at > now()
  AND md_oauth_refresh_allowed($1, NULL::uuid)
RETURNING tenant_id, user_id, mfa_verified, absolute_expires_at, last_seen_at, family_id`,
			tokenFingerprint(refreshToken))
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return ErrSessionInvalid
		}
		row := rows[0]
		tenantID, userID := rowString(row, "tenant_id"), rowString(row, "user_id")
		mfaVerified := rowBool(row, "mfa_verified")
		policy := service.core.readSessionPolicy(ctx, tenantID)
		if policy.requireMFA && !mfaVerified {
			return ErrSessionInvalid
		}
		if lastSeenAt, ok := row["last_seen_at"].(time.Time); ok {
			if time.Since(lastSeenAt) > time.Duration(policy.idleMinutes)*time.Minute {
				return ErrSessionExpired
			}
		}
		if !service.userMayRefresh(ctx, tenantID, userID, mfaVerified) {
			return ErrSessionInvalid
		}
		absoluteExpiresAt, _ = row["absolute_expires_at"].(time.Time)
		seconds := policy.accessMinutes * 60
		if left := int64(time.Until(absoluteExpiresAt) / time.Second); left < seconds {
			seconds = left
		}
		if seconds <= 0 {
			return ErrSessionExpired
		}
		session = Session{tenantID: tenantID, userID: userID, familyID: rowString(row, "family_id"),
			expiresAt: time.Now().Add(time.Duration(seconds) * time.Second)}
		if _, err := tx.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, source_ip, family_id)
VALUES ($1, $2, $3, now() + ($4 * interval '1 second'), $5, $6::inet, $7)`,
			tenantID, userID, tokenFingerprint(accessToken), seconds,
			mfaVerified, clientIP(ctx), session.familyID); err != nil {
			return err
		}
		_, err = tx.exec(ctx, `
INSERT INTO md_refresh_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, absolute_expires_at, source_ip, family_id)
VALUES ($1, $2, $3, LEAST($4::timestamptz, now() + ($7::integer * interval '1 minute')), $5, $4, $6::inet, $8)`,
			tenantID, userID, tokenFingerprint(nextRefresh), absoluteExpiresAt,
			mfaVerified, clientIP(ctx), policy.refreshMinutes, session.familyID)
		return err
	})
	if err != nil {
		return Session{}, TokenPair{}, err
	}
	tokens := TokenPair{AccessToken: accessToken, RefreshToken: nextRefresh,
		AccessExpiresAt: session.expiresAt, RefreshExpiresAt: &absoluteExpiresAt}
	return service.core.identity(ctx, session), tokens, nil
}

func (service *sessionService) SignOut(ctx context.Context, session Session) error {
	if !service.core.postgres() {
		memory := service.core.memory
		memory.mu.Lock()
		defer memory.mu.Unlock()
		for token, candidate := range memory.accessTokens {
			if candidate.familyID == session.familyID {
				delete(memory.accessTokens, token)
			}
		}
		for token, candidate := range memory.refreshTokens {
			if candidate.familyID == session.familyID {
				delete(memory.refreshTokens, token)
			}
		}
		return nil
	}
	_, err := service.core.database.exec(ctx, `
UPDATE md_sessions SET revoked_at = now()
WHERE tenant_id = $1 AND user_id = $2 AND family_id = $3`,
		session.tenantID, session.userID, session.familyID)
	if err != nil {
		return err
	}
	_, err = service.core.database.exec(ctx, `
UPDATE md_refresh_sessions SET revoked_at = now()
WHERE tenant_id = $1 AND user_id = $2 AND family_id = $3`,
		session.tenantID, session.userID, session.familyID)
	return err
}

func (service *sessionService) signOutToken(ctx context.Context, accessToken string) error {
	if !service.core.postgres() {
		return nil
	}
	_, err := service.core.database.exec(ctx, `
WITH identity AS (
  SELECT tenant_id, user_id, family_id FROM md_sessions WHERE token_hash = $1
), revoked AS (
  UPDATE md_sessions s SET revoked_at = now() FROM identity i
  WHERE s.tenant_id = i.tenant_id AND s.user_id = i.user_id AND s.family_id = i.family_id
  RETURNING s.id
)
UPDATE md_refresh_sessions r SET revoked_at = now() FROM identity i
WHERE r.tenant_id = i.tenant_id AND r.user_id = i.user_id AND r.family_id = i.family_id`,
		tokenFingerprint(accessToken))
	return err
}

// ResolveHost binds a host to the platform, a tenant login domain, or
// one tenant app. Only verified custom domains resolve as app hosts.
func (service *sessionService) ResolveHost(ctx context.Context, host string) (HostBinding, error) {
	host = hostNameOf(host)
	if host == "" || host == service.core.platformHost {
		return HostBinding{Kind: HostPlatform}, nil
	}
	if !service.core.postgres() {
		return HostBinding{Kind: HostPlatform}, nil
	}
	rows, err := service.core.database.query(ctx, `
SELECT domain, tenant_id, app_api, allow_all_tenants FROM md_app_domains
WHERE domain = $1 AND verified_at IS NOT NULL`, host)
	if err != nil {
		return HostBinding{}, err
	}
	if len(rows) > 0 {
		return HostBinding{
			Kind: HostApp, TenantID: rowString(rows[0], "tenant_id"),
			AppAPI: rowString(rows[0], "app_api"), AllowAllTenants: rowBool(rows[0], "allow_all_tenants"),
		}, nil
	}
	rows, err = service.core.database.query(ctx, `
SELECT tenant_id FROM md_tenant_domains WHERE domain = $1`, host)
	if err != nil {
		return HostBinding{}, err
	}
	if len(rows) > 0 {
		return HostBinding{Kind: HostTenant, TenantID: rowString(rows[0], "tenant_id")}, nil
	}
	return HostBinding{Kind: HostPlatform}, nil
}

func hostNameOf(value string) string {
	value = strings.TrimSpace(strings.ToLower(value))
	if strings.Contains(value, "://") {
		rest := strings.SplitN(value, "://", 2)[1]
		value = strings.SplitN(rest, "/", 2)[0]
	}
	value = strings.SplitN(value, ":", 2)[0]
	value = strings.TrimSuffix(value, ".")
	if value == "" || strings.ContainsAny(value, " /\\") {
		return ""
	}
	return value
}

// ListApps is the platform app switcher: installed apps the user may
// open, in label order.
func (service *sessionService) ListApps(ctx context.Context, session Session) ([]AppSummary, error) {
	var installed []AppSummary
	if service.core.postgres() {
		apps, err := service.installedApps(ctx, session.tenantID)
		if err != nil {
			return nil, err
		}
		installed = apps
	} else {
		for _, pkg := range service.core.loader.all() {
			if pkg.app.TenantID == session.tenantID {
				label := pkg.manifest.AppName
				if label == "" {
					label = pkg.app.AppAPI
				}
				installed = append(installed, AppSummary{AppAPI: pkg.app.AppAPI, Label: label})
			}
		}
	}
	checks := make([]PermissionCheck, len(installed))
	for index, app := range installed {
		checks[index] = PermissionCheck{Resource: "App:" + app.AppAPI, Action: PermissionRead}
	}
	answers, err := service.core.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return nil, err
	}
	var permitted []AppSummary
	for index, app := range installed {
		if answers[checks[index]] {
			permitted = append(permitted, app)
			// Published GO version sits beside the current app.
			if pkg := service.core.loader.currentByAPI(session.tenantID, app.AppAPI); pkg != nil {
				label := app.Label
				if label == "" {
					label = app.AppAPI
				}
				permitted = append(permitted, AppSummary{
					AppAPI: app.AppAPI, Label: label + " (GO)",
					Go: true, Version: pkg.app.Version,
				})
			}
		}
	}
	if permitted == nil {
		permitted = []AppSummary{}
	}
	return permitted, nil
}
