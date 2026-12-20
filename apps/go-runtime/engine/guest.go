package engine

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"regexp"
	"strings"

	"golang.org/x/crypto/scrypt"
)

// GuestLink copies GuestAccessService.link (GUESTLINK) exactly:
// Security manage, guest access on for an installed app, advisory
// lock per record, record exists / guest object match / readable by
// the actor, guest profile must exist, one guest user per record and
// app, live links and their session families revoked, secret shown
// once with only its sha256 hash stored. Memory mode has no guest
// tables and answers unavailable (documented in README).

type guestService struct {
	core *engineCore
}

var guestAppPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
var guestRecordPattern = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type originContextKey struct{}

// WithOrigin carries the request origin so a guest link can be a
// full URL, as the main runtime builds it from the request.
func WithOrigin(ctx context.Context, origin string) context.Context {
	return context.WithValue(ctx, originContextKey{}, strings.TrimSuffix(origin, "/"))
}

func originFrom(ctx context.Context) string {
	origin, _ := ctx.Value(originContextKey{}).(string)
	return origin
}

func (service *guestService) GuestLink(ctx context.Context, session Session, appAPIName string, recordID string) (string, error) {
	if !guestAppPattern.MatchString(appAPIName) {
		return "", &Error{Code: CodeValidation,
			Message: "GUESTLINK needs the app, e.g. GUESTLINK(SelfOrder, @recordId, AS(g))"}
	}
	if !guestRecordPattern.MatchString(recordID) {
		return "", &Error{Code: CodeValidation,
			Message: "GUESTLINK needs the record the guest belongs to (e.g. the table Id)"}
	}
	if !service.core.postgres() {
		return "", &Error{Code: CodeUnavailable,
			Message: "Guest links need the platform database; memory mode has no guest tables"}
	}
	if err := service.core.services.Permissions.Require(ctx, session, "Security", PermissionManage); err != nil {
		return "", err
	}
	database := service.core.querierFor(ctx)
	var linkURL string
	err := database.transaction(ctx, func(tx querier) error {
		guestUserID, objectAPI, _, _, err := service.guestUser(ctx, tx, session, appAPIName, recordID)
		if err != nil {
			return err
		}
		old, err := tx.query(ctx, `
UPDATE md_guest_links SET revoked_at = now()
WHERE tenant_id = $1 AND app_id = $2 AND record_id = $3 AND revoked_at IS NULL
RETURNING session_families`, session.tenantID, appAPIName, recordID)
		if err != nil {
			return err
		}
		var families []string
		for _, row := range old {
			families = append(families, rowStrings(row, "session_families")...)
		}
		if len(families) > 0 {
			for _, table := range []string{"md_sessions", "md_refresh_sessions"} {
				if _, err := tx.exec(ctx, `
UPDATE `+table+` SET revoked_at = now()
WHERE tenant_id = $1 AND family_id = ANY($2::uuid[]) AND revoked_at IS NULL`,
					session.tenantID, families); err != nil {
					return err
				}
			}
		}
		secretBytes := make([]byte, 32)
		if _, err := rand.Read(secretBytes); err != nil {
			return err
		}
		secret := base64.RawURLEncoding.EncodeToString(secretBytes)
		links, err := tx.query(ctx, `
INSERT INTO md_guest_links (tenant_id, app_id, object_api, record_id, user_id, secret_hash, created_by)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING replace(id::text, '-', '') AS id`,
			session.tenantID, appAPIName, objectAPI, recordID, guestUserID,
			tokenFingerprint(secret), session.userID)
		if err != nil {
			return err
		}
		path := "/guest/" + rowString(links[0], "id") + "." + secret
		linkURL = originFrom(ctx) + path
		return nil
	})
	if err != nil {
		return "", err
	}
	return linkURL, nil
}

// guestUser copies GuestAccessService.guestUser: Security manage
// is checked by callers, guest access on, record readable, guest
// profile exists, one guest user per record and app.
func (service *guestService) guestUser(ctx context.Context, tx querier, session Session, appAPIName, recordID string) (string, string, string, string, error) {
	settings, err := tx.query(ctx, `
SELECT m.guest_enabled, m.guest_page, m.guest_profile, m.guest_object
FROM md_apps a
JOIN md_app_installations i ON i.tenant_id = $1 AND i.app_id = a.id
JOIN md_app_entitlements e ON e.tenant_id = $1 AND e.app_id = a.id
  AND e.active = true AND (e.expires_at IS NULL OR e.expires_at > now())
JOIN md_tenant_app_metadata m ON m.tenant_id = $1 AND m.app_id = a.id
WHERE COALESCE(m.api_name, a.api_name) = $2 AND a.enabled = true
  AND (a.tenant_owner_id IS NULL OR a.tenant_owner_id = $1)
LIMIT 1`, session.tenantID, appAPIName)
	if err != nil {
		return "", "", "", "", err
	}
	if len(settings) == 0 {
		return "", "", "", "", &Error{Code: CodeNotFound, Message: "App " + appAPIName + " is not installed"}
	}
	setting := settings[0]
	if !rowBool(setting, "guest_enabled") {
		return "", "", "", "", &Error{Code: CodeValidation,
			Message: "Turn on Guest access for " + appAPIName + " in App Manager first"}
	}
	if _, err := tx.exec(ctx,
		`SELECT pg_advisory_xact_lock(hashtext($1))`,
		session.tenantID+":guest:"+recordID); err != nil {
		return "", "", "", "", err
	}
	kinds, err := tx.query(ctx, `
SELECT object_api FROM md_records
WHERE tenant_id = $1 AND id = $2 AND is_deleted = false`,
		session.tenantID, recordID)
	if err != nil {
		return "", "", "", "", err
	}
	if len(kinds) == 0 {
		return "", "", "", "", ErrNotFound
	}
	objectAPI := rowString(kinds[0], "object_api")
	guestObject := rowString(setting, "guest_object")
	if guestObject != "" && objectAPI != guestObject {
		return "", "", "", "", &Error{Code: CodeValidation, Message: appAPIName +
			" guests belong to a " + guestObject + ", not a " + objectAPI}
	}
	record, err := service.core.services.Records.Get(ctx, session, objectAPI, recordID)
	if err != nil {
		return "", "", "", "", err
	}
	name := toText(record["Name"])
	if name == "" {
		name = recordID
	}
	profileName := rowString(setting, "guest_profile")
	profiles, err := tx.query(ctx,
		`SELECT id FROM md_profiles WHERE tenant_id = $1 AND api_name = $2`,
		session.tenantID, profileName)
	if err != nil {
		return "", "", "", "", err
	}
	if len(profiles) == 0 {
		return "", "", "", "", &Error{Code: CodeValidation, Message: "The guest profile " +
			profileName + " does not exist (Setup > Profiles)"}
	}
	profileID := rowString(profiles[0], "id")
	email := strings.ToLower("guest-" + recordID + "@" + appAPIName + ".guest.invalid")
	displayName := "Guest · " + name
	if len([]rune(displayName)) > 120 {
		displayName = string([]rune(displayName)[:120])
	}
	users, err := tx.query(ctx,
		`SELECT id FROM md_users WHERE tenant_id = $1 AND lower(email) = $2`,
		session.tenantID, email)
	if err != nil {
		return "", "", "", "", err
	}
	var guestUserID string
	if len(users) == 0 {
		// Nobody knows this password: a guest signs in only
		// through its link or a paired tablet.
		secretBytes := make([]byte, 32)
		if _, err := rand.Read(secretBytes); err != nil {
			return "", "", "", "", err
		}
		passwordHash, err := hashPassword(base64.RawURLEncoding.EncodeToString(secretBytes) + "aA1!")
		if err != nil {
			return "", "", "", "", err
		}
		created, err := tx.query(ctx, `
INSERT INTO md_users (tenant_id, email, display_name, password_hash, enabled, landing_app_api, custom_fields)
VALUES ($1, $2, $3, $4, true, $5, jsonb_build_object('GuestOf', $6::text))
RETURNING id`, session.tenantID, email, displayName, passwordHash, appAPIName, recordID)
		if err != nil {
			return "", "", "", "", err
		}
		guestUserID = rowString(created[0], "id")
	} else {
		guestUserID = rowString(users[0], "id")
		if _, err := tx.exec(ctx, `
UPDATE md_users SET enabled = true, landing_app_api = $3, display_name = $5,
  custom_fields = COALESCE(custom_fields, '{}'::jsonb) || jsonb_build_object('GuestOf', $4::text)
WHERE tenant_id = $1 AND id = $2`,
			session.tenantID, guestUserID, appAPIName, recordID, displayName); err != nil {
			return "", "", "", "", err
		}
	}
	if _, err := tx.exec(ctx, `
INSERT INTO md_user_profiles (tenant_id, user_id, profile_id) VALUES ($1, $2, $3)
ON CONFLICT (tenant_id, user_id) DO UPDATE SET profile_id = EXCLUDED.profile_id`,
		session.tenantID, guestUserID, profileID); err != nil {
		return "", "", "", "", err
	}
	return guestUserID, objectAPI, name, rowString(setting, "guest_page"), nil
}

func rowStrings(row map[string]any, column string) []string {
	switch value := row[column].(type) {
	case []string:
		return value
	case []any:
		var strings []string
		for _, item := range value {
			if text, ok := item.(string); ok {
				strings = append(strings, text)
			}
		}
		return strings
	}
	return nil
}

// hashPassword copies AuthenticationService.hashPassword storage:
// scrypt with the salt hex string itself as the salt bytes.
func hashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	saltHex := hex.EncodeToString(salt)
	digest, err := scrypt.Key([]byte(password), []byte(saltHex), 16384, 8, 1, 64)
	if err != nil {
		return "", err
	}
	return "scrypt:" + saltHex + ":" + hex.EncodeToString(digest), nil
}
