package engine

import (
	"context"
	"regexp"
	"strings"
)

// Guest link open, copying GuestAccessService.open exactly: token
// <32-hex id>.<43-char secret>, link by id + secret hash, guest
// access still on with a page, session as the record's guest user,
// family remembered so a new link or Off ends it. Memory mode
// keeps links created in tests in core maps; GuestLink itself
// stays Postgres-only, as before.

const (
	guestLinkGoneMessage  = "This link is no longer valid. Ask a member of staff for help."
	guestAccessOffMessage = "Ordering here is switched off at the moment. Ask a member of staff."
)

var guestTokenPattern = regexp.MustCompile(`^([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$`)

// memoryGuestLink is one md_guest_links row in memory mode, plus
// the app's guest settings the open path checks.
type memoryGuestLink struct {
	id         string
	tenantID   string
	appID      string
	objectAPI  string
	recordID   string
	userID     string
	secretHash string
	enabled    bool
	page       string
	revoked    bool
	families   []string
}

// guestSettings copies guestSettings(): installed + entitled app
// with tenant metadata, by API name.
func (core *engineCore) guestSettings(ctx context.Context, tenantID, appID string) (enabled bool, page string, found bool, err error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT m.guest_enabled, m.guest_page FROM md_apps a
JOIN md_app_installations i ON i.tenant_id = $1 AND i.app_id = a.id
JOIN md_app_entitlements e ON e.tenant_id = $1 AND e.app_id = a.id
  AND e.active = true AND (e.expires_at IS NULL OR e.expires_at > now())
JOIN md_tenant_app_metadata m ON m.tenant_id = $1 AND m.app_id = a.id
WHERE COALESCE(m.api_name, a.api_name) = $2 AND a.enabled = true
  AND (a.tenant_owner_id IS NULL OR a.tenant_owner_id = $1)
LIMIT 1`, tenantID, appID)
	if err != nil {
		return false, "", false, err
	}
	if len(rows) == 0 {
		return false, "", false, nil
	}
	return rowBool(rows[0], "guest_enabled"), rowString(rows[0], "guest_page"), true, nil
}

// guestPage is the app's guest page while guest access is on.
func (core *engineCore) guestPage(ctx context.Context, tenantID, appID string) (string, error) {
	enabled, page, found, err := core.guestSettings(ctx, tenantID, appID)
	if err != nil {
		return "", err
	}
	if !found || !enabled || page == "" {
		return "", &userActionError{message: guestAccessOffMessage, status: 423}
	}
	return page, nil
}

func (core *engineCore) guestPageMemory(tenantID, appID string) (string, error) {
	core.pairingMu.Lock()
	defer core.pairingMu.Unlock()
	for _, link := range core.memoryGuestLinks {
		if link.tenantID == tenantID && link.appID == appID {
			if !link.enabled || link.page == "" {
				break
			}
			return link.page, nil
		}
	}
	return "", &userActionError{message: guestAccessOffMessage, status: 423}
}

// guestOpen signs in as the record's guest and returns the target.
func (core *engineCore) guestOpen(ctx context.Context, token string) (map[string]any, TokenPair, error) {
	gone := &userActionError{message: guestLinkGoneMessage, status: 410}
	match := guestTokenPattern.FindStringSubmatch(token)
	if match == nil {
		return nil, TokenPair{}, gone
	}
	hexID, secret := match[1], match[2]
	id := hexID[0:8] + "-" + hexID[8:12] + "-" + hexID[12:16] + "-" + hexID[16:20] + "-" + hexID[20:32]
	if !core.postgres() {
		core.pairingMu.Lock()
		link := core.memoryGuestLinks[id]
		if link == nil || link.revoked || link.secretHash != tokenFingerprint(secret) {
			core.pairingMu.Unlock()
			return nil, TokenPair{}, gone
		}
		snapshot := *link
		core.pairingMu.Unlock()
		if !snapshot.enabled || snapshot.page == "" {
			return nil, TokenPair{}, &userActionError{message: guestAccessOffMessage, status: 423}
		}
		session, tokens, err := core.issueMemorySession(snapshot.tenantID, snapshot.userID, true)
		if err != nil {
			if signInRefused(err) {
				return nil, TokenPair{}, gone
			}
			return nil, TokenPair{}, err
		}
		core.pairingMu.Lock()
		if current := core.memoryGuestLinks[id]; current != nil {
			current.families = append(current.families, session.familyID)
		}
		core.pairingMu.Unlock()
		return map[string]any{
			"appId": snapshot.appID, "pageApiName": snapshot.page,
			"recordId": snapshot.recordID, "objectApiName": snapshot.objectAPI,
		}, tokens, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT id, tenant_id, user_id, app_id, object_api, record_id
FROM md_guest_links WHERE id = $1 AND secret_hash = $2 AND revoked_at IS NULL`,
		id, tokenFingerprint(secret))
	if err != nil {
		return nil, TokenPair{}, err
	}
	if len(rows) == 0 {
		return nil, TokenPair{}, gone
	}
	link := rows[0]
	page, err := core.guestPage(ctx, rowString(link, "tenant_id"), rowString(link, "app_id"))
	if err != nil {
		return nil, TokenPair{}, err
	}
	sessions := &sessionService{core: core}
	_, tokens, err := sessions.issueTrustedDeviceSession(ctx,
		rowString(link, "tenant_id"), rowString(link, "user_id"), false, true)
	if err != nil {
		if signInRefused(err) {
			return nil, TokenPair{}, gone
		}
		return nil, TokenPair{}, err
	}
	_, _ = core.querierFor(ctx).exec(ctx, `
UPDATE md_guest_links SET last_used_at = now(),
  session_families = COALESCE((SELECT array_agg(DISTINCT f)
    FROM unnest(array_append(session_families,
      (SELECT family_id FROM md_sessions WHERE tenant_id = $3 AND token_hash = $2))) f
    WHERE f IS NOT NULL), session_families)
WHERE id = $1 AND tenant_id = $3`,
		rowString(link, "id"), tokenFingerprint(tokens.AccessToken), rowString(link, "tenant_id"))
	return map[string]any{
		"appId": rowString(link, "app_id"), "pageApiName": page,
		"recordId": rowString(link, "record_id"), "objectApiName": rowString(link, "object_api"),
	}, tokens, nil
}

// pairingGuestFor is PAIRGUEST's guest user + page (main
// pairingGuest): Security manage, guest user made once.
func (core *engineCore) pairingGuestFor(ctx context.Context, session Session, appID, recordID string) (pairingGuest, error) {
	if !guestAppPattern.MatchString(appID) {
		return pairingGuest{}, &Error{Code: CodeValidation,
			Message: "PAIRGUEST needs the app, e.g. PAIRGUEST(SelfOrder, @recordId)"}
	}
	if !guestRecordPattern.MatchString(recordID) {
		return pairingGuest{}, &Error{Code: CodeValidation,
			Message: "PAIRGUEST needs the record the guest belongs to (e.g. the table Id)"}
	}
	if !core.postgres() {
		// Memory: the guest user is a configured memory user whose
		// email follows the guest pattern, page from a memory link.
		email := strings.ToLower("guest-" + recordID + "@" + appID + ".guest.invalid")
		for _, user := range core.memory.users {
			if user.TenantID == session.tenantID && strings.ToLower(user.Email) == email {
				page, err := core.guestPageMemory(session.tenantID, appID)
				if err != nil {
					return pairingGuest{}, err
				}
				name := user.DisplayName
				return pairingGuest{userID: user.UserID, recordID: recordID, name: name, page: page}, nil
			}
		}
		return pairingGuest{}, &Error{Code: CodeUnavailable,
			Message: "Guest tablets need the platform database; memory mode has no guest tables"}
	}
	if err := core.services.Permissions.Require(ctx, session, "Security", PermissionManage); err != nil {
		return pairingGuest{}, err
	}
	guests := &guestService{core: core}
	var guest pairingGuest
	err := core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		userID, _, name, page, err := guests.guestUser(ctx, tx, session, appID, recordID)
		if err != nil {
			return err
		}
		guest = pairingGuest{userID: userID, recordID: recordID, name: name, page: page}
		return nil
	})
	return guest, err
}
