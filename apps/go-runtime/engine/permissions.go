package engine

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"regexp"
	"strings"
	"time"

	"golang.org/x/crypto/scrypt"
)

// Permission enforcement (step 6). Postgres mode calls the platform's
// own md_rbac_decision / md_record_access functions, so assignments,
// data scopes, sharing, licences and deny rules are read live from
// platform SQL and can never drift from the current runtime. Memory
// mode enforces the package roles instead, for tests and the sample.

type permissionService struct {
	core *engineCore
}

// cachedDecision is one RBAC answer held briefly. Real
// md_rbac_decision costs ~1-2ms a call and md_object_access_fast
// ~10ms; a page load asks the same questions repeatedly. Answers
// are cached for two seconds per tenant/user/resource/action, so a
// permission change takes at most two seconds to bite. Errors are
// never cached: missing platform functions fail closed every time.
//
// A till keeps them longer: its rights change only when the platform
// sends new ones (takeSetup) or a Staff Member changes, and both forget
// every answer at once. A sale asks for the same dozen rights at each tap.
type cachedDecision struct {
	allowed bool
	expires time.Time
	round   int64
}

const (
	decisionCacheTTL     = 2 * time.Second
	tillDecisionCacheTTL = 5 * time.Minute // a right that ends at a set time ends within this
)

// decisionRound goes up each time the answers are forgotten. An answer worked
// out before that moment is not kept after it.
func (core *engineCore) decisionRound() int64 {
	if core.decisionRounds == nil {
		return 0
	}
	return core.decisionRounds.Load()
}

func (core *engineCore) forgetDecisions() {
	if core.decisionRounds != nil {
		core.decisionRounds.Add(1)
	}
	if core.decisions != nil {
		core.decisions.Clear()
	}
}

func (core *engineCore) cachedDecision(key string) (bool, bool) {
	if core.decisions == nil {
		return false, false
	}
	value, ok := core.decisions.Load(key)
	if !ok {
		return false, false
	}
	decision := value.(cachedDecision)
	if decision.round != core.decisionRound() || time.Now().After(decision.expires) {
		core.decisions.Delete(key)
		return false, false
	}
	return decision.allowed, true
}

// storeDecision keeps an answer; round is decisionRound from before it was asked.
func (core *engineCore) storeDecision(key string, allowed bool, round int64) {
	if core.decisions == nil {
		return
	}
	keep := decisionCacheTTL
	if core.till != nil {
		keep = tillDecisionCacheTTL
	}
	core.decisions.Store(key, cachedDecision{allowed: allowed, expires: time.Now().Add(keep), round: round})
}

func (service *permissionService) Allowed(ctx context.Context, session Session, resource string, action PermissionAction) (bool, error) {
	answers, err := service.AllowedMany(ctx, session, []PermissionCheck{{Resource: resource, Action: action}})
	if err != nil {
		return false, err
	}
	return answers[PermissionCheck{Resource: resource, Action: action}], nil
}

func (service *permissionService) AllowedMany(ctx context.Context, session Session, checks []PermissionCheck) (map[PermissionCheck]bool, error) {
	answers := make(map[PermissionCheck]bool, len(checks))
	if len(checks) == 0 {
		return answers, nil
	}
	if session.tenantID == "" || session.userID == "" {
		for _, check := range checks {
			answers[check] = false
		}
		return answers, nil
	}
	if service.core.postgres() {
		missing := make([]PermissionCheck, 0, len(checks))
		for _, check := range checks {
			key := session.tenantID + "/" + session.userID + "/" + session.staffID + "/" + check.Resource + "/" + string(check.Action)
			if allowed, ok := service.core.cachedDecision(key); ok {
				answers[check] = allowed
			} else {
				missing = append(missing, check)
			}
		}
		if len(missing) == 0 {
			return answers, nil
		}
		checks = missing
		resources := make([]string, len(checks))
		actions := make([]string, len(checks))
		for index, check := range checks {
			resources[index] = check.Resource
			actions[index] = string(check.Action)
		}
		// The platform's one decision (rbac-engine.ts): the user's rights
		// AND, while a Staff Member works on the session, their set's.
		// Till.Refund and Till_Refund are the same custom permission.
		staffCheck, arguments := "", []any{session.tenantID, session.userID, resources, actions}
		if session.staffID != "" {
			staffCheck = `
  AND (st.permission_set IS NULL OR md_staff_allowed($1, st.permission_set, q.resource, q.action))`
			arguments = append(arguments, session.staffID)
		}
		staffJoin := ""
		if session.staffID != "" {
			staffJoin = `
CROSS JOIN (SELECT md_staff_permission_set($1, $5::uuid) AS permission_set) st`
		}
		round := service.core.decisionRound()
		rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT q.ordinal::integer AS ordinal,
  (d.allow_granted OR COALESCE(o.allow_granted, false))`+staffCheck+` AS allow_granted,
  (d.deny_granted OR COALESCE(o.deny_granted, false)) AS deny_granted
FROM unnest($3::text[], $4::text[]) WITH ORDINALITY AS q(resource, action, ordinal)
CROSS JOIN LATERAL md_rbac_decision($1, $2, q.resource, q.action) d
LEFT JOIN LATERAL md_rbac_decision($1, $2, replace(q.resource, '.', '_'), q.action) o
  ON q.resource LIKE 'CustomPermission:%.%'`+staffJoin+`
ORDER BY q.ordinal`, arguments...)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			ordinal := int(rowInt(row, "ordinal")) - 1
			if ordinal < 0 || ordinal >= len(checks) {
				continue
			}
			answers[checks[ordinal]] = rowBool(row, "allow_granted") && !rowBool(row, "deny_granted")
		}
		for _, check := range checks {
			if _, ok := answers[check]; !ok {
				answers[check] = false
			}
			key := session.tenantID + "/" + session.userID + "/" + session.staffID + "/" + check.Resource + "/" + string(check.Action)
			service.core.storeDecision(key, answers[check], round)
		}
		return answers, nil
	}
	roles := service.core.memoryRoles(session)
	for _, check := range checks {
		answers[check] = packageAllowed(roles, check.Resource, check.Action)
	}
	return answers, nil
}

func (service *permissionService) Require(ctx context.Context, session Session, resource string, action PermissionAction) error {
	allowed, err := service.Allowed(ctx, session, resource, action)
	if err != nil {
		return err
	}
	if !allowed {
		return ErrPermissionDenied
	}
	return nil
}

func (service *permissionService) RequireRecord(ctx context.Context, session Session, object string, recordID string, action PermissionAction) error {
	if service.core.postgres() {
		// Asked of every record saved, md_record_access took two thirds of a save. Where the
		// object's records are all alike for this user only the deleted mark and the record
		// type are left to check, as the main server does (fastRecordAccess, record-access-fast.ts).
		fast, err := service.core.objectAccessFast(ctx, session.tenantID, session.userID, object, action)
		if err != nil {
			return err
		}
		access := "md_record_access($1, $2, id, $5)"
		if fast {
			access = `(($5 = 'delete' OR NOT is_deleted) AND (record_type_id IS NULL
  OR md_rbac_allowed($1, $2, 'RecordType:' || object_api || '.' || record_type_id, 'read')))`
		}
		rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT `+access+` AS allowed
FROM md_records WHERE tenant_id = $1 AND object_api = $3 AND id = $4`,
			session.tenantID, session.userID, object, recordID, string(action))
		if err != nil {
			return err
		}
		if len(rows) == 0 || !rowBool(rows[0], "allowed") {
			return ErrPermissionDenied
		}
		if session.staffID != "" {
			return service.Require(ctx, session, object, action)
		}
		return nil
	}
	record, found := service.core.memory.getRecord(session.tenantID, object, recordID)
	if !found {
		return ErrPermissionDenied
	}
	if !service.core.memoryRecordAllowed(session, object, record, action) {
		return ErrPermissionDenied
	}
	return nil
}

// memoryRoles resolves the package roles for a memory-mode user. The
// package is found through the session app, or any package for the
// tenant when the session is a platform session.
func (core *engineCore) memoryRoles(session Session) []role {
	names := core.memory.rolesByUser[session.tenantID+"/"+session.userID]
	var pkg *tenantPackage
	if session.appAPI != "" {
		pkg = core.loader.currentByAPI(session.tenantID, session.appAPI)
	}
	if pkg == nil {
		for _, candidate := range core.loader.all() {
			if candidate.app.TenantID == session.tenantID {
				pkg = candidate
				break
			}
		}
	}
	if pkg == nil {
		return nil
	}
	var roles []role
	for _, candidate := range pkg.permissions.Roles {
		for _, name := range names {
			if candidate.Name == name {
				roles = append(roles, candidate)
			}
		}
	}
	return roles
}

// packageAllowed is deny-by-default, deny wins, over package roles.
func packageAllowed(roles []role, resource string, action PermissionAction) bool {
	allowed := false
	for _, role := range roles {
		if roleDenies(role, resource, action) {
			return false
		}
		if roleAllows(role, resource, action) {
			allowed = true
		}
	}
	return allowed
}

func roleDenies(role role, resource string, action PermissionAction) bool {
	if strings.HasPrefix(resource, "CustomPermission:") {
		return role.Deny.CustomPerms[strings.TrimPrefix(resource, "CustomPermission:")]
	}
	if object, field, isField := strings.Cut(resource, "."); isField && !strings.Contains(resource, ":") {
		if fields, ok := role.Deny.Objects[object]; ok {
			_ = field
			return fields[string(action)]
		}
		return false
	}
	if actions, ok := role.Deny.Objects[resource]; ok {
		return actions[string(action)]
	}
	for _, other := range role.OtherResources {
		if other.Resource == resource && other.Action == string(action) && other.Effect == "deny" {
			return true
		}
	}
	return false
}

func roleAllows(role role, resource string, action PermissionAction) bool {
	switch {
	case strings.HasPrefix(resource, "App:"):
		if action == PermissionRead {
			return role.AppAccess.Read
		}
		if action == PermissionManage {
			return role.AppAccess.Manage
		}
		return false
	case strings.HasPrefix(resource, "CustomPermission:"):
		return role.CustomPerms[strings.TrimPrefix(resource, "CustomPermission:")]
	case strings.HasPrefix(resource, "Tab:"):
		return action == PermissionRead && role.AppAccess.Read
	}
	if object, field, isField := strings.Cut(resource, "."); isField {
		rights, ok := role.Objects[object]
		if !ok {
			return false
		}
		fieldRights, ok := rights.Fields[field]
		if !ok {
			return false
		}
		switch action {
		case PermissionRead:
			return fieldRights.Read
		case PermissionCreate:
			return fieldRights.Create
		case PermissionEdit:
			return fieldRights.Edit
		case PermissionDelete:
			return fieldRights.Delete
		}
		return false
	}
	if rights, ok := role.Objects[resource]; ok {
		switch action {
		case PermissionRead:
			return rights.Read
		case PermissionCreate:
			return rights.Create
		case PermissionEdit:
			return rights.Edit
		case PermissionDelete:
			return rights.Delete
		case PermissionViewAll:
			return rights.ViewAll
		case PermissionModifyAll:
			return rights.ModifyAll
		}
		return false
	}
	for _, other := range role.OtherResources {
		if other.Resource == resource && other.Action == string(action) && other.Effect != "deny" {
			return true
		}
	}
	return false
}

// memoryRecordAllowed: owner, or viewAll/modifyAll on the object.
func (core *engineCore) memoryRecordAllowed(session Session, object string, record Record, action PermissionAction) bool {
	roles := core.memoryRoles(session)
	if !packageAllowed(roles, object, action) {
		return false
	}
	if packageAllowed(roles, object, PermissionModifyAll) {
		return true
	}
	if action == PermissionRead && packageAllowed(roles, object, PermissionViewAll) {
		return true
	}
	owner, _ := record["OwnerId"].(string)
	return owner == "" || owner == session.userID
}

// readableFields returns the fields of an object this user may read,
// or nil meaning "ask the platform" (Postgres mode checks each field
// through RBAC in one batch).
func (core *engineCore) readableFields(ctx context.Context, session Session, object string, fields []string) (map[string]bool, error) {
	checks := make([]PermissionCheck, 0, len(fields)+1)
	checks = append(checks, PermissionCheck{Resource: object, Action: PermissionRead})
	for _, field := range fields {
		checks = append(checks, PermissionCheck{Resource: object + "." + field, Action: PermissionRead})
	}
	answers, err := core.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return nil, err
	}
	if !answers[PermissionCheck{Resource: object, Action: PermissionRead}] {
		return nil, ErrPermissionDenied
	}
	readable := map[string]bool{}
	for _, field := range fields {
		readable[field] = answers[PermissionCheck{Resource: object + "." + field, Action: PermissionRead}]
	}
	return readable, nil
}

// stripUnreadableFields removes fields the user may not read. System
// fields always stay, as in the runtime.
func stripUnreadableFields(record Record, readable map[string]bool) Record {
	system := map[string]bool{
		"Id": true, "CreatedAt": true, "LastModifiedDate": true,
		"OwnerId": true, "RecordTypeId": true,
	}
	stripped := make(Record, len(record))
	for key, value := range record {
		if system[key] || readable[key] {
			stripped[key] = value
		}
	}
	return stripped
}

// --- PIN verification: copies till-pin-service.ts exactly ---
//
// 4-8 digits, scrypt hash "scrypt:<saltHex>:<digestHex>", Node
// default scrypt cost (N=16384, r=8, p=1), key length 64. Five wrong
// tries lock for 15 minutes; success resets the counter. The check
// joins the action transaction when there is one (main runtime: a
// rolled-back action also rolls back the counter); a direct check
// runs in its own transaction. Limit and lockout are identical.

var pinPattern = regexp.MustCompile(`^[0-9]{4,8}$`)
var pinHashPattern = regexp.MustCompile(`^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$`)
var userIDPattern = regexp.MustCompile(`(?i)^[0-9a-f-]{36}$`)

const pinMaxFailures = 5
const pinLockDuration = 15 * time.Minute

func hashPIN(pin string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	// The platform uses the salt hex string itself as the scrypt
	// salt bytes (till-pin-service.ts), not the decoded bytes.
	saltHex := hex.EncodeToString(salt)
	digest, err := scrypt.Key([]byte(pin), []byte(saltHex), 16384, 8, 1, 64)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("scrypt:%s:%s", saltHex, hex.EncodeToString(digest)), nil
}

func checkPINHash(storedHash, pin string) bool {
	match := pinHashPattern.FindStringSubmatch(storedHash)
	if match == nil || !pinPattern.MatchString(pin) {
		return false
	}
	expected, err := hex.DecodeString(match[2])
	if err != nil {
		return false
	}
	// Salt bytes are the hex string itself, as the platform stores it.
	digest, err := scrypt.Key([]byte(pin), []byte(match[1]), 16384, 8, 1, 64)
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(digest, expected) == 1
}

func (service *permissionService) VerifyPIN(ctx context.Context, session Session, userID string, pin string) (bool, error) {
	targetID := session.userID
	if userIDPattern.MatchString(userID) {
		targetID = userID
	}
	if service.core.postgres() {
		return service.verifyPINPostgres(ctx, session, targetID, pin)
	}
	return service.verifyPINMemory(session, targetID, pin), nil
}

func (service *permissionService) verifyPINMemory(session Session, targetID, pin string) bool {
	memory := service.core.memory
	memory.mu.Lock()
	defer memory.mu.Unlock()
	record, isUser := memory.pins[session.tenantID+"/"+targetID]
	if !isUser {
		// StaffMember fallback: only the actor's own staff record.
		user, known := memory.users[session.tenantID+"/"+session.userID]
		if !known || user.StaffID != targetID {
			return false
		}
		record = memory.staffPins[session.tenantID+"/"+targetID]
		if record == nil {
			return false
		}
	}
	if !record.lockedUntil.IsZero() && record.lockedUntil.After(time.Now()) {
		return false
	}
	verified := checkPINHash(record.hash, pin)
	if verified {
		record.failures = 0
		record.lockedUntil = time.Time{}
	} else {
		record.failures++
		if record.failures >= pinMaxFailures {
			record.lockedUntil = time.Now().Add(pinLockDuration)
		}
	}
	return verified
}

func (service *permissionService) verifyPINPostgres(ctx context.Context, session Session, targetID, pin string) (bool, error) {
	database := service.core.querierFor(ctx)
	users, err := database.query(ctx,
		`SELECT 1 AS found FROM md_users WHERE tenant_id = $1 AND id = $2`,
		session.tenantID, targetID)
	if err != nil {
		return false, err
	}
	if len(users) == 0 {
		return service.verifyStaffPINPostgres(ctx, session, targetID, pin)
	}
	var verified bool
	err = database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT till_pin_hash, till_pin_failures, till_pin_locked_until
FROM md_users WHERE tenant_id = $1 AND id = $2 AND enabled = true FOR UPDATE`,
			session.tenantID, targetID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		row := rows[0]
		if lockedUntil, ok := row["till_pin_locked_until"].(time.Time); ok && lockedUntil.After(time.Now()) {
			return nil
		}
		verified = checkPINHash(rowString(row, "till_pin_hash"), pin)
		failures := int64(0)
		if !verified {
			failures = rowInt(row, "till_pin_failures") + 1
		}
		if _, err := tx.exec(ctx, `
UPDATE md_users SET till_pin_failures = $3,
  till_pin_locked_until = CASE WHEN $3 >= 5 THEN now() + interval '15 minutes' ELSE NULL END
WHERE tenant_id = $1 AND id = $2`, session.tenantID, targetID, failures); err != nil {
			return err
		}
		action := "TillPinRejected"
		if verified {
			action = "TillPinVerified"
		}
		_, err = tx.exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, subject_user_id, action)
VALUES ($1, $2, $3, $4)`, session.tenantID, session.userID, targetID, action)
		return err
	})
	return verified, err
}

func (service *permissionService) verifyStaffPINPostgres(ctx context.Context, session Session, staffID, pin string) (bool, error) {
	// A Staff Member of this shop, whichever login is on the device (server.ts).
	if guest, err := service.core.guestScreen(ctx, session); err != nil || guest {
		return false, err
	}
	staff, err := service.core.staffPerson(ctx, session, staffID)
	if err != nil || staff == nil || staff.status != "ok" {
		return false, err
	}
	var verified bool
	err = service.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT pin_hash, failures, locked_until FROM md_staff_pins
WHERE tenant_id = $1 AND staff_member_id = $2 FOR UPDATE`,
			session.tenantID, staffID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		row := rows[0]
		if lockedUntil, ok := row["locked_until"].(time.Time); ok && lockedUntil.After(time.Now()) {
			return nil
		}
		verified = checkPINHash(rowString(row, "pin_hash"), pin)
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
		_, err = tx.exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, action, details)
VALUES ($1, $2, $3, $4::jsonb)`, session.tenantID, session.userID, action,
			fmt.Sprintf(`{"staffMemberId":%q}`, staffID))
		return err
	})
	return verified, err
}

// tokenFingerprint is how the platform stores session tokens:
// sha256 hex of the token, never the token itself.
func tokenFingerprint(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// VerifyPersonPIN is the owner-approved VERIFYPIN gate (the main
// runtime has no such gate): true when the PIN matches any enabled
// user in the tenant holding the named role or the custom permission
// CustomPermission:<name> read. Each candidate is checked with the
// same lockout and audit as VerifyPIN, stopping at the first match.
func (service *permissionService) VerifyPersonPIN(ctx context.Context, session Session, pin string, roleOrPermission string) (bool, error) {
	if session.tenantID == "" || roleOrPermission == "" || !pinPattern.MatchString(pin) {
		return false, nil
	}
	if service.core.postgres() {
		rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT u.id FROM md_users u
WHERE u.tenant_id = $1 AND u.enabled = true
  AND (EXISTS (SELECT 1 FROM md_user_roles ur
        JOIN md_roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
        WHERE ur.tenant_id = u.tenant_id AND ur.user_id = u.id AND r.api_name = $2)
    OR md_rbac_allowed($1, u.id, 'CustomPermission:' || $2, 'read'))
ORDER BY u.id`, session.tenantID, roleOrPermission)
		if err != nil {
			return false, err
		}
		for _, row := range rows {
			verified, err := service.verifyPINPostgres(ctx, session, rowString(row, "id"), pin)
			if err != nil {
				return false, err
			}
			if verified {
				return true, nil
			}
		}
		return false, nil
	}
	// Memory mode: package roles and custom permissions by user.
	memory := service.core.memory
	for key, user := range memory.users {
		if user.TenantID != session.tenantID {
			continue
		}
		candidate := Session{tenantID: session.tenantID, userID: user.UserID, appAPI: session.appAPI}
		holds := false
		for _, roleName := range memory.rolesByUser[key] {
			if roleName == roleOrPermission {
				holds = true
			}
		}
		if !holds {
			allowed, err := service.Allowed(ctx, candidate,
				"CustomPermission:"+roleOrPermission, PermissionRead)
			if err != nil {
				return false, err
			}
			holds = allowed
		}
		if holds && service.verifyPINMemory(session, user.UserID, pin) {
			return true, nil
		}
	}
	return false, nil
}
