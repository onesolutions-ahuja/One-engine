package engine

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"
)

// Staff Member PINs. The platform login proves the shop, the PIN proves the
// person: a PIN works under any login of the shop, and the person then works
// as their own user (StaffMember.User) with their own limits. The questions
// are the main server's SQL functions (staff-permissions.ts), so the main
// server, this one and a till give the same answer.

type staffPerson struct {
	name, parent, permissionSet, status string
}

// staffPerson is one Staff Member of the session's company, or nil.
func (core *engineCore) staffPerson(ctx context.Context, session Session, staffID string) (*staffPerson, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT name, parent::text AS parent, permission_set::text AS permission_set, status FROM md_staff_signin($1, $2::uuid)`,
		session.tenantID, staffID)
	if functionMissing(err) {
		return core.staffPersonBefore(ctx, session, staffID)
	}
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return &staffPerson{name: rowString(rows[0], "name"), parent: rowString(rows[0], "parent"),
		permissionSet: rowString(rows[0], "permission_set"), status: rowString(rows[0], "status")}, nil
}

// functionMissing: this program is newer than its database (a till updated
// before the platform sent the new functions): the rules from before apply.
func functionMissing(err error) bool {
	var database *pgconn.PgError
	return errors.As(err, &database) && database.Code == "42883"
}

// staffPersonBefore: only the signed-in user's own active staff.
func (core *engineCore) staffPersonBefore(ctx context.Context, session Session, staffID string) (*staffPerson, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT md_record_field($1, r.id, 'Name') AS name, md_staff_permission_set($1, r.id)::text AS permission_set
FROM md_records r WHERE r.tenant_id = $1 AND r.id = $2::uuid AND r.object_api = 'StaffMember' AND NOT r.is_deleted
  AND md_record_field($1, r.id, 'User') = $3 AND COALESCE(md_record_field($1, r.id, 'Active'), 'true') <> 'false'`,
		session.tenantID, staffID, session.userID)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return &staffPerson{name: rowString(rows[0], "name"), parent: session.userID,
		permissionSet: rowString(rows[0], "permission_set"), status: "ok"}, nil
}

// staffUser is the user a sign-in works as while a Staff Member is on it, and
// whether that user may sign in from this address.
func staffUser(ctx context.Context, database querier, tenantID, login, staffID string, address any) (string, bool, error) {
	rows, err := database.query(ctx, `
SELECT w.person::text AS person, md_login_boundary_allowed($1, w.person, $4::inet) AS allowed
FROM (SELECT md_staff_user($1, $2::uuid, $3::uuid) AS person) w`, tenantID, login, staffID, address)
	if functionMissing(err) {
		return login, true, nil
	}
	if err != nil || len(rows) == 0 {
		return login, false, err
	}
	return rowString(rows[0], "person"), rowBool(rows[0], "allowed"), nil
}

// guestScreen: a guest's screen (a QR link) by the server's own list, not by
// what the browser says.
func (core *engineCore) guestScreen(ctx context.Context, session Session) (bool, error) {
	if session.guest || session.familyID == "" || !core.postgres() {
		return session.guest, nil
	}
	rows, err := core.querierFor(ctx).query(ctx,
		`SELECT 1 AS found FROM md_guest_links WHERE tenant_id = $1 AND $2::uuid = ANY(session_families) LIMIT 1`,
		session.tenantID, session.familyID)
	return len(rows) > 0, err
}

// staffNeedsTwoSteps: an Admin's PIN alone does not open a user protected by a
// two-step check from another person's login (till-pin-service.ts).
func (core *engineCore) staffNeedsTwoSteps(ctx context.Context, session Session, parent string) (bool, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT 1 AS found FROM md_tenant_mfa_policies m WHERE m.tenant_id = $1 AND m.mode <> 'Off'
  AND (EXISTS (SELECT 1 FROM md_user_mfa_secrets x WHERE x.tenant_id = $1 AND x.user_id = $3)
    OR EXISTS (SELECT 1 FROM md_webauthn_credentials w WHERE w.tenant_id = $1 AND w.user_id = $3))
  AND NOT EXISTS (SELECT 1 FROM md_sessions s WHERE s.tenant_id = $1 AND s.family_id = $2 AND s.revoked_at IS NULL
    AND (s.user_id = $3 OR s.mfa_verified))`, session.tenantID, session.familyID, parent)
	return len(rows) > 0, err
}

// requireStaffChange: may this sign-in change a Staff Member's PIN ("pin"), or
// their user, role and Permission Set ("rights")? An Admin of the till, or
// whoever may Manage Users. target "": a new one.
func (core *engineCore) requireStaffChange(ctx context.Context, session Session, kind, target, newUser string) error {
	none := func(id string) any {
		if id == "" {
			return nil
		}
		return id
	}
	rows, err := core.querierFor(ctx).query(ctx,
		`SELECT md_staff_change($1, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7) AS answer`,
		session.tenantID, session.userID, none(session.staffID), none(target), kind, none(newUser), session.appAPI != "")
	if err != nil && !functionMissing(err) {
		return err
	}
	answer := ""
	if len(rows) > 0 {
		answer = rowString(rows[0], "answer")
	}
	switch answer {
	case "yes":
		return nil
	case "signin":
		return &Error{Code: CodePermissionDenied, Message: "Only an Admin can do this: an Admin signs in with their PIN first (Permission denied)"}
	case "no":
		if kind == "pin" {
			return onlyAdminChangesPIN()
		}
		return &Error{Code: CodePermissionDenied, Message: "You cannot change your own permission set (Permission denied)"}
	}
	return core.services.Permissions.Require(ctx, session, "SystemPermission:ManageUsers", PermissionRead)
}

func onlyAdminChangesPIN() error {
	return &Error{Code: CodePermissionDenied, Message: "Only an Admin can set or change a PIN (Permission denied)"}
}

// guardStaffRights: who a Staff Member works for and what they may do is a
// permission change. The same value again is no change.
func (core *engineCore) guardStaffRights(ctx context.Context, session Session, recordID string, values map[string]Value) error {
	now := map[string]any{}
	read := false
	changedUser, changed := "", false
	for _, field := range []string{"User", "Role", "PermissionSet"} {
		value, given := values[field]
		if !given {
			continue
		}
		if recordID != "" && !read {
			rows, err := core.querierFor(ctx).query(ctx, `
SELECT md_record_field($1, $2::uuid, 'User') AS "User", md_record_field($1, $2::uuid, 'Role') AS "Role",
  md_record_field($1, $2::uuid, 'PermissionSet') AS "PermissionSet"`, session.tenantID, recordID)
			if err != nil {
				return err
			}
			if len(rows) > 0 {
				now = rows[0]
			}
			read = true
		}
		wanted := strings.TrimSpace(recordIDText(value))
		if wanted == rowString(now, field) {
			continue
		}
		changed = true
		if field == "User" {
			changedUser = wanted
		}
	}
	if !changed {
		return nil
	}
	return core.requireStaffChange(ctx, session, "rights", recordID, changedUser)
}

// --- why a PIN does not work ---

type pinState struct {
	reason                   string
	triesLeft, lockedMinutes int64
}

var personIDPattern = regexp.MustCompile(`(?i)^[0-9a-f-]{36}$`)

// pinStatus is the state of a Staff Member's or a user's PIN. Reason "": not a
// person of this company, or a guest asks.
func (core *engineCore) pinStatus(ctx context.Context, session Session, id string) (pinState, error) {
	if !personIDPattern.MatchString(id) || !core.postgres() {
		return pinState{}, nil
	}
	if guest, err := core.guestScreen(ctx, session); err != nil || guest {
		return pinState{}, err
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT s.status, p.pin_hash IS NOT NULL AS has_pin, COALESCE(p.failures, 0)::bigint AS failures,
  GREATEST(0, CEIL(COALESCE(EXTRACT(EPOCH FROM p.locked_until - now()), 0) / 60))::bigint AS locked_minutes
FROM md_staff_signin($1, $2::uuid) s LEFT JOIN md_staff_pins p ON p.tenant_id = $1 AND p.staff_member_id = $2::uuid
UNION ALL SELECT 'ok', till_pin_hash IS NOT NULL, COALESCE(till_pin_failures, 0)::bigint,
  GREATEST(0, CEIL(COALESCE(EXTRACT(EPOCH FROM till_pin_locked_until - now()), 0) / 60))::bigint
FROM md_users WHERE tenant_id = $1 AND id = $2::uuid AND enabled = true`, session.tenantID, id)
	if err != nil || len(rows) == 0 {
		return pinState{}, err
	}
	row := rows[0]
	failures, locked := rowInt(row, "failures"), rowInt(row, "locked_minutes")
	switch status := rowString(row, "status"); {
	case status != "ok":
		return pinState{reason: strings.Replace(status, "_", "", 1)}, nil
	case !rowBool(row, "has_pin"):
		return pinState{reason: "nopin"}, nil
	case locked > 0:
		return pinState{reason: "locked", lockedMinutes: locked}, nil
	case failures > 0:
		// After a lock one more wrong try locks again.
		return pinState{reason: "wrong", triesLeft: max(1, 5-failures)}, nil
	}
	return pinState{reason: "ok", triesLeft: 5}, nil
}

func (state pinState) message() string {
	count := func(number int64, one, more string) string {
		if number == 1 {
			return "1 " + one
		}
		return fmt.Sprintf("%d %s", number, more)
	}
	switch state.reason {
	case "wrong":
		return "Wrong PIN. " + count(state.triesLeft, "try", "tries") + " left"
	case "locked":
		return "Locked for " + count(state.lockedMinutes, "minute", "minutes") + ". An admin can set a new PIN to unlock it"
	case "nopin":
		return "No PIN yet. Ask your admin to set it"
	case "nostaff":
		return "Sign in with your PIN first"
	case "badpin":
		return "The new PIN must have 4 to 8 digits"
	case "inactive":
		return "This person is not active"
	case "noparent":
		return "This person has no user to work under. Ask an admin to choose one"
	case "norole":
		return "This person has no role. Ask an admin to choose one"
	}
	return ""
}

// value is PINSTATUS(id, what).
func (state pinState) value(what string) (Value, error) {
	switch strings.ToLower(strings.TrimSpace(what)) {
	case "", "reason":
		return state.reason, nil
	case "message":
		return state.message(), nil
	case "triesleft":
		return float64(state.triesLeft), nil
	case "lockedminutes":
		return float64(state.lockedMinutes), nil
	}
	return nil, fmt.Errorf(`PINSTATUS answers "Reason", "Message", "TriesLeft" or "LockedMinutes" (PINSTATUS also "CanSetPin")`)
}

// answer is what a refused sign-in says beside its error.
func (state pinState) answer(message string) map[string]any {
	body := map[string]any{"error": message}
	if state.reason == "" {
		return body
	}
	body["reason"] = state.reason
	if state.reason == "ok" || state.reason == "wrong" || state.reason == "locked" {
		body["triesLeft"], body["lockedMinutes"] = state.triesLeft, state.lockedMinutes
	}
	return body
}

func (state *actionState) evalPINStatus(ctx context.Context, node *exprNode) (Value, error) {
	if err := argCount(node, 1, 2); err != nil {
		return nil, err
	}
	if state.core == nil {
		return nil, &Error{Code: CodeUnavailable, Message: "PIN checks are not available"}
	}
	args, err := state.evalArgs(ctx, node)
	if err != nil {
		return nil, err
	}
	what := ""
	if len(args) == 2 {
		what = toText(args[1])
	}
	if strings.EqualFold(strings.TrimSpace(what), "CanSetPin") {
		return state.core.maySetStaffPIN(ctx, state.session, recordIDText(args[0]))
	}
	status, err := state.core.pinStatus(ctx, state.session, recordIDText(args[0]))
	if err != nil {
		return nil, err
	}
	return status.value(what)
}

// whyNoSignIn is a refused sign-in's answer: a staff member's says why (a
// user's does not, as on the main server).
func (core *engineCore) whyNoSignIn(ctx context.Context, session Session, person string, known *Error) map[string]any {
	plain := map[string]any{"error": known.Message}
	if !core.postgres() || !personIDPattern.MatchString(person) || strings.Contains(known.Message, "two-step") {
		return plain
	}
	staff, err := core.staffPerson(ctx, session, person)
	if err != nil || staff == nil {
		return plain
	}
	status, err := core.pinStatus(ctx, session, person)
	if err != nil {
		return plain
	}
	return status.answer(known.Message)
}

// maySetStaffPIN is PINSTATUS(id, "CanSetPin"): would this sign-in be let set
// that person's PIN?
func (core *engineCore) maySetStaffPIN(ctx context.Context, session Session, id string) (bool, error) {
	if !personIDPattern.MatchString(id) || !core.postgres() {
		return false, nil
	}
	if guest, err := core.guestScreen(ctx, session); err != nil || guest {
		return false, err
	}
	staff, err := core.staffPerson(ctx, session, id)
	if err != nil || staff == nil {
		return false, err
	}
	err = core.requireStaffChange(ctx, session, "pin", id, "")
	var known *Error
	if errors.As(err, &known) && known.Code == CodePermissionDenied {
		return false, nil
	}
	return err == nil, err
}

// changeOwnPIN is the person's own change: the PIN they have, checked and
// counted like any try, then the new one.
func (core *engineCore) changeOwnPIN(ctx context.Context, session Session, old, next string) (pinState, error) {
	if session.staffID == "" || !core.postgres() {
		return pinState{reason: "nostaff"}, nil
	}
	now, err := core.pinStatus(ctx, session, session.staffID)
	if err != nil || now.reason != "ok" && now.reason != "wrong" {
		return now, err
	}
	if !pinPattern.MatchString(next) {
		now.reason = "badpin"
		return now, nil
	}
	checked := ""
	err = core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		var err error
		if checked, err = (&sessionService{core: txCore}).verifyStaffPINForSignIn(ctx, session, session.staffID, old); err != nil || checked != "ok" {
			return err
		}
		if err := txCore.keepStaffPIN(ctx, session, session.staffID, next, true); err != nil {
			return err
		}
		_, err = txCore.querierFor(ctx).exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, action, details)
VALUES ($1, $2, 'StaffPinChanged', jsonb_build_object('staffMemberId', $3::text))`, session.tenantID, session.userID, session.staffID)
		return err
	})
	if err != nil {
		return pinState{}, err
	}
	if checked != "ok" {
		return core.pinStatus(ctx, session, session.staffID)
	}
	return pinState{reason: "ok", triesLeft: 5}, nil
}

// evalChangePIN is CHANGEPIN(OldPin, NewPin [, what]).
func (state *actionState) evalChangePIN(ctx context.Context, node *exprNode) (Value, error) {
	if err := argCount(node, 2, 3); err != nil {
		return nil, err
	}
	if state.core == nil {
		return nil, &Error{Code: CodeUnavailable, Message: "PIN checks are not available"}
	}
	args, err := state.evalArgs(ctx, node)
	if err != nil {
		return nil, err
	}
	what := ""
	if len(args) == 3 {
		what = toText(args[2])
	}
	// A wrong third value is said before anything is changed.
	if _, err := (pinState{}).value(what); err != nil {
		return nil, err
	}
	status, err := state.core.changeOwnPIN(ctx, state.session, toText(args[0]), toText(args[1]))
	if err != nil {
		return nil, err
	}
	if status.reason == "ok" && strings.EqualFold(strings.TrimSpace(what), "Message") {
		return "PIN changed", nil
	}
	return status.value(what)
}
