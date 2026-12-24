package engine

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// People and the company, shown as records (the User and Tenant routes of
// server.ts, NativeTenantRecordReader). They are kept in the platform's own
// tables: each field needs its own right, a person sees only the people in
// their reporting scope, and nobody can switch themselves off.

const userScope = `(md_effective_reporting_scope($1, $2, 'User') IS NULL OR md_reporting_scope($1, $2, id, md_effective_reporting_scope($1, $2, 'User')))`
const userColumns = `id, email, display_name, enabled, landing_app_api, reports_to_user_id, custom_fields`

var (
	standardUserFields = wordSet("Id Name Email Username Enabled IsActive Password Tenant LandingApp ReportsToId CreatedAt LastModifiedDate OwnerId RecordTypeId")
	userEmail          = regexp.MustCompile(`^\S+@\S+\.\S+$`)
	reportsToID        = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f-]{27}$`)
	landingApp         = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,127}$`)
)

type customUserField struct{ api, dataType string }

func (core *engineCore) customUserFields(ctx context.Context, session Session) ([]customUserField, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT api_name, data_type FROM md_field_definitions WHERE tenant_id = $1 AND object_api = 'User' AND deleted_at IS NULL`, session.tenantID)
	if err != nil {
		return nil, err
	}
	var fields []customUserField
	for _, row := range rows {
		if name := rowString(row, "api_name"); !standardUserFields[name] {
			fields = append(fields, customUserField{name, rowString(row, "data_type")})
		}
	}
	return fields, nil
}

func jsonColumn(value any) map[string]any {
	object := map[string]any{}
	switch raw := value.(type) {
	case map[string]any:
		return raw
	case []byte:
		_ = json.Unmarshal(raw, &object)
	case string:
		_ = json.Unmarshal([]byte(raw), &object)
	}
	return object
}

func (core *engineCore) userRecords(ctx context.Context, session Session, rows []map[string]any) ([]Record, error) {
	custom, err := core.customUserFields(ctx, session)
	if err != nil {
		return nil, err
	}
	names := []string{"Name", "Email", "Username", "IsActive", "Enabled", "Tenant", "ReportsToId"}
	for _, field := range custom {
		names = append(names, field.api)
	}
	checks := make([]PermissionCheck, len(names))
	for index, name := range names {
		checks[index] = PermissionCheck{Resource: "User." + name, Action: PermissionRead}
	}
	allowed, err := core.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return nil, err
	}
	records := []Record{}
	for _, row := range rows {
		name, email, enabled := rowString(row, "display_name"), rowString(row, "email"), rowBool(row, "enabled")
		if name == "" {
			name = email
		}
		values := map[string]any{"Name": name, "Email": email, "Username": email, "IsActive": enabled, "Enabled": enabled, "Tenant": session.tenantID, "ReportsToId": nil}
		if manager := rowString(row, "reports_to_user_id"); manager != "" {
			values["ReportsToId"] = manager
		}
		stored := jsonColumn(row["custom_fields"])
		record := Record{"Id": rowString(row, "id"), "LandingApp": rowString(row, "landing_app_api")}
		for index, field := range names {
			if !allowed[checks[index]] {
				continue
			}
			if value, standard := values[field]; standard {
				record[field] = value
			} else {
				record[field] = stored[field]
			}
		}
		records = append(records, record)
	}
	return records, nil
}

func (core *engineCore) userInScope(ctx context.Context, session Session, id string) error {
	if uuidText.MatchString(id) {
		rows, err := core.querierFor(ctx).query(ctx, `SELECT 1 AS found FROM md_users WHERE tenant_id = $1 AND id = $3 AND `+userScope, session.tenantID, session.userID, id)
		if err != nil {
			return err
		}
		if len(rows) > 0 {
			return nil
		}
	}
	return ErrPermissionDenied
}

func (core *engineCore) readUser(ctx context.Context, session Session, id string) (Record, error) {
	if err := core.userInScope(ctx, session, id); err != nil {
		return nil, err
	}
	rows, err := core.querierFor(ctx).query(ctx, `SELECT `+userColumns+` FROM md_users WHERE tenant_id = $1 AND id = $2`, session.tenantID, id)
	if err != nil {
		return nil, err
	}
	records, err := core.userRecords(ctx, session, rows)
	if err != nil {
		return nil, err
	}
	if len(records) == 0 {
		return nil, ErrNotFound
	}
	return records[0], nil
}

func (server *Server) uiUsers(request *http.Request, session Session) (any, error) {
	ctx := request.Context()
	if err := server.services.Permissions.Require(ctx, session, "User", PermissionRead); err != nil {
		return nil, err
	}
	question, err := parseListQuestion(map[string][]string{"limit": request.URL.Query()["limit"], "offset": request.URL.Query()["offset"]})
	if err != nil {
		return nil, err
	}
	database := server.core.querierFor(ctx)
	rows, err := database.query(ctx, `SELECT `+userColumns+` FROM md_users WHERE tenant_id = $1 AND `+userScope+` ORDER BY email, id LIMIT $3 OFFSET $4`,
		session.tenantID, session.userID, min(question.limit, 100), question.offset)
	if err != nil {
		return nil, err
	}
	records, err := server.core.userRecords(ctx, session, rows)
	if err != nil {
		return nil, err
	}
	count, err := database.query(ctx, `SELECT count(*) AS total FROM md_users WHERE tenant_id = $1 AND `+userScope, session.tenantID, session.userID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"records": records, "total": rowInt(count[0], "total")}, nil
}

func (server *Server) uiUser(request *http.Request, session Session) (any, error) {
	ctx := request.Context()
	if err := server.services.Permissions.Require(ctx, session, "User", PermissionRead); err != nil {
		return nil, err
	}
	record, err := server.core.readUser(ctx, session, request.PathValue("id"))
	if err != nil {
		return nil, err
	}
	checks := []PermissionCheck{{"User", PermissionCreate}, {"Security", "manage"}, {"User", PermissionEdit}, {"User", PermissionDelete}}
	allowed, err := server.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return nil, err
	}
	return map[string]any{"record": record, "recordPermissions": map[string]any{"Create": allowed[checks[0]] && allowed[checks[1]],
		"Edit": allowed[checks[2]], "Delete": allowed[checks[3]]}}, nil
}

type userInput struct {
	email, name, landing, manager, password *string
	enabled                                 *bool
	managerGiven                            bool
	custom                                  map[string]any
}

// readUserInput checks what may be written on a person, field by field.
func (core *engineCore) readUserInput(ctx context.Context, session Session, values map[string]Value, action PermissionAction) (*userInput, error) {
	names := make([]string, 0, len(values))
	for name := range values {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		if name == "LandingApp" {
			continue
		}
		if err := core.services.Permissions.Require(ctx, session, "User."+name, action); err != nil {
			return nil, err
		}
	}
	input, creating := &userInput{custom: map[string]any{}}, action == PermissionCreate
	text := func(name string) (*string, bool) {
		value, given := values[name]
		if !given {
			return nil, true
		}
		typed, ok := value.(string)
		return &typed, ok
	}
	for _, name := range []string{"Id", "CreatedAt", "LastModifiedDate", "OwnerId", "RecordTypeId"} {
		if _, given := values[name]; given {
			return nil, uiInvalid("Unknown field: " + name)
		}
	}
	var ok bool
	if input.email, ok = text("Email"); values["Email"] == nil {
		input.email, ok = text("Username")
	}
	if !ok || input.email != nil && !userEmail.MatchString(*input.email) {
		return nil, uiInvalid("Invalid user email")
	}
	if input.name, ok = text("Name"); !ok {
		return nil, uiInvalid("Invalid user name")
	}
	if value, given := values["ReportsToId"]; given {
		input.managerGiven = true
		if value != nil {
			if input.manager, ok = text("ReportsToId"); !ok || !reportsToID.MatchString(*input.manager) {
				return nil, uiInvalid("Invalid reporting manager")
			}
		}
	}
	if tenant, isText := text("Tenant"); !isText || tenant != nil && !userIDPattern.MatchString(*tenant) {
		return nil, uiInvalid("Invalid tenant")
	} else if tenant != nil && *tenant != "" && *tenant != session.tenantID {
		return nil, ErrPermissionDenied
	}
	for _, name := range []string{"IsActive", "Enabled"} {
		value, given := values[name]
		if !given {
			continue
		}
		flag, isFlag := value.(bool)
		if !isFlag {
			return nil, uiInvalid(map[string]string{"IsActive": "Invalid active flag", "Enabled": "Invalid enabled flag"}[name])
		}
		if input.enabled != nil && *input.enabled != flag {
			return nil, uiInvalid("Conflicting active flags")
		}
		input.enabled = &flag
	}
	if input.landing, ok = text("LandingApp"); !ok || input.landing != nil && *input.landing != "Setup" && !landingApp.MatchString(*input.landing) {
		return nil, uiInvalid("Invalid landing app")
	}
	if input.password, ok = text("Password"); creating && (input.email == nil || input.password == nil || !ok) {
		return nil, uiInvalid("Invalid user credentials")
	} else if !creating && values["Password"] != nil {
		return nil, uiInvalid("Invalid password edit")
	}
	custom, err := core.customUserFields(ctx, session)
	if err != nil {
		return nil, err
	}
	for _, name := range names {
		if standardUserFields[name] {
			continue
		}
		at := slices.IndexFunc(custom, func(field customUserField) bool { return field.api == name })
		if at < 0 {
			return nil, uiInvalid("Unknown field: " + name)
		}
		if input.custom[name], err = customUserValue(custom[at], values[name]); err != nil {
			return nil, err
		}
	}
	if input.landing != nil && *input.landing != "Setup" {
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT 1 AS found FROM md_apps a
JOIN md_app_installations i ON i.tenant_id = $1 AND i.app_id = a.id
JOIN md_app_entitlements e ON e.tenant_id = $1 AND e.app_id = a.id
LEFT JOIN md_tenant_app_metadata m ON m.tenant_id = $1 AND m.app_id = a.id
WHERE COALESCE(m.api_name, a.api_name) = $2 AND a.enabled = true AND (a.tenant_owner_id IS NULL OR a.tenant_owner_id = $1)
  AND e.active = true AND (e.expires_at IS NULL OR e.expires_at > now())`, session.tenantID, *input.landing)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, uiInvalid("Landing app must be installed and licensed for this tenant")
		}
	}
	return input, nil
}

func customUserValue(field customUserField, value Value) (any, error) {
	if value == nil || value == "" {
		return nil, nil
	}
	switch field.dataType {
	case "number", "currency", "percent":
		number, ok := value.(float64)
		if text, isText := value.(string); isText {
			parsed, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
			number, ok = parsed, err == nil
		}
		if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
			return nil, uiInvalid(field.api + " must be a number")
		}
		return number, nil
	case "boolean", "checkbox":
		if _, ok := value.(bool); !ok {
			return nil, uiInvalid(field.api + " must be true or false")
		}
		return value, nil
	case "text", "textarea", "email", "phone", "url", "picklist":
		if text, ok := value.(string); !ok || utf16Length(text) > 1000 {
			return nil, uiInvalid("Invalid value for " + field.api)
		}
		return value, nil
	}
	return nil, uiInvalid(field.api + ": this field type is not supported on User")
}

func (server *Server) uiCreateUser(request *http.Request, session Session) (any, error) {
	ctx, permissions := request.Context(), server.services.Permissions
	if err := permissions.Require(ctx, session, "User", PermissionCreate); err != nil {
		return nil, err
	}
	values, err := uiValues(request)
	if err != nil {
		return nil, uiInvalid("Invalid user")
	}
	if err := permissions.Require(ctx, session, "Security", "manage"); err != nil {
		return nil, err
	}
	input, err := server.core.readUserInput(ctx, session, values, PermissionCreate)
	if err != nil {
		return nil, err
	}
	if err := server.core.checkNewPassword(ctx, session, *input.password); err != nil {
		return nil, err
	}
	hash, err := hashPIN(*input.password) // the platform keeps both the same way
	if err != nil {
		return nil, err
	}
	custom, _ := json.Marshal(input.custom)
	id := ""
	err = server.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
INSERT INTO md_users (tenant_id, email, display_name, password_hash, enabled, landing_app_api, reports_to_user_id, custom_fields)
VALUES ($1, $2, COALESCE($3, ''), $4, COALESCE($5, true), COALESCE($6, 'Setup'), $7, $8::jsonb) RETURNING id`,
			session.tenantID, input.email, input.name, hash, input.enabled, input.landing, input.manager, string(custom))
		if err != nil {
			return err
		}
		id = rowString(rows[0], "id")
		_, err = tx.exec(ctx, `
INSERT INTO md_user_profiles (tenant_id, user_id, profile_id) SELECT $1, $2, id FROM md_profiles WHERE tenant_id = $1 AND api_name = 'Default'`, session.tenantID, id)
		return err
	})
	if err != nil {
		return nil, err
	}
	record, err := server.core.readUser(ctx, session, id)
	return map[string]any{"record": record}, err
}

// checkNewPassword is the company's password policy (password-policy-service.ts).
func (core *engineCore) checkNewPassword(ctx context.Context, session Session, password string) error {
	if utf16Length(password) < 12 || utf16Length(password) > 1024 {
		return uiInvalid("Invalid password: length must be 12 to 1024 characters")
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT min_length, require_uppercase, require_lowercase, require_number, require_symbol FROM md_password_policies WHERE tenant_id = $1`, session.tenantID)
	if err != nil || len(rows) == 0 {
		return err
	}
	if length := rowInt(rows[0], "min_length"); int64(utf16Length(password)) < length {
		return uiInvalid("Invalid password: length must be " + strconv.FormatInt(length, 10) + " to 1024 characters")
	}
	for _, rule := range [][3]string{{"require_uppercase", `[A-Z]`, "uppercase letter"}, {"require_lowercase", `[a-z]`, "lowercase letter"},
		{"require_number", `[0-9]`, "number"}, {"require_symbol", `[^A-Za-z0-9\s]`, "symbol"}} {
		if rowBool(rows[0], rule[0]) && !regexp.MustCompile(rule[1]).MatchString(password) {
			return uiInvalid("Invalid password: requires a " + rule[2])
		}
	}
	return nil
}

func (server *Server) uiUpdateUser(request *http.Request, session Session) (any, error) {
	ctx, id, permissions := request.Context(), request.PathValue("id"), server.services.Permissions
	if err := permissions.Require(ctx, session, "User", PermissionEdit); err != nil {
		return nil, err
	}
	values, err := uiValues(request)
	if err != nil {
		return nil, uiInvalid("Invalid user")
	}
	_, landing := values["LandingApp"]
	_, manager := values["ReportsToId"]
	if landing || manager {
		if err := permissions.Require(ctx, session, "Security", "manage"); err != nil {
			return nil, err
		}
	}
	input, err := server.core.readUserInput(ctx, session, values, PermissionEdit)
	if err != nil {
		return nil, err
	}
	if err := server.core.userInScope(ctx, session, id); err != nil {
		return nil, err
	}
	off := input.enabled != nil && !*input.enabled
	if off && id == session.userID {
		return nil, uiInvalid("Invalid self deactivation")
	}
	err = server.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		before, err := tx.query(ctx, `SELECT reports_to_user_id FROM md_users WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, session.tenantID, id)
		if err != nil {
			return err
		}
		if len(before) == 0 {
			return ErrNotFound
		}
		custom, _ := json.Marshal(input.custom)
		if _, err := tx.exec(ctx, `
UPDATE md_users SET email = COALESCE($3, email), display_name = COALESCE($4, display_name), enabled = COALESCE($5, enabled),
  landing_app_api = COALESCE($6, landing_app_api), reports_to_user_id = CASE WHEN $7::boolean THEN $8::uuid ELSE reports_to_user_id END,
  custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $9::jsonb
WHERE tenant_id = $1 AND id = $2`, session.tenantID, id, input.email, input.name, input.enabled, input.landing, input.managerGiven, input.manager, string(custom)); err != nil {
			return err
		}
		previous := before[0]["reports_to_user_id"]
		if input.managerGiven && (input.manager == nil) != (previous == nil) || input.manager != nil && *input.manager != rowString(before[0], "reports_to_user_id") {
			if _, err := tx.exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, subject_user_id, action, details)
VALUES ($1, $2, $3, 'user.reporting.change', jsonb_build_object('previous', $4::text, 'requested', $5::text))`,
				session.tenantID, session.userID, id, previous, input.manager); err != nil {
				return err
			}
		}
		if off {
			return signOutEverywhere(ctx, tx, session, id)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	record, err := server.core.readUser(ctx, session, id)
	return map[string]any{"record": record}, err
}

func signOutEverywhere(ctx context.Context, tx querier, session Session, id string) error {
	for _, table := range []string{"md_sessions", "md_refresh_sessions"} {
		if _, err := tx.exec(ctx, `UPDATE `+table+` SET revoked_at = now() WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL`, session.tenantID, id); err != nil {
			return err
		}
	}
	return nil
}

func (server *Server) uiDeleteUser(request *http.Request, session Session) (any, error) {
	ctx, id := request.Context(), request.PathValue("id")
	if err := server.services.Permissions.Require(ctx, session, "User", PermissionDelete); err != nil {
		return nil, err
	}
	if id == session.userID {
		return nil, uiInvalid("Invalid self deactivation")
	}
	if err := server.core.userInScope(ctx, session, id); err != nil {
		return nil, err
	}
	return nil, server.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		if _, err := tx.exec(ctx, `UPDATE md_users SET enabled = false WHERE tenant_id = $1 AND id = $2`, session.tenantID, id); err != nil {
			return err
		}
		return signOutEverywhere(ctx, tx, session, id)
	})
}

// --- the company ---

func (core *engineCore) tenantRecord(ctx context.Context, session Session) (Record, error) {
	if err := core.services.Permissions.Require(ctx, session, "Tenant", PermissionRead); err != nil {
		return nil, err
	}
	rows, err := core.querierFor(ctx).query(ctx, `SELECT id, name, slug FROM md_tenants WHERE id = $1`, session.tenantID)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	record := Record{"Id": rowString(rows[0], "id")}
	for field, column := range map[string]string{"Name": "name", "Slug": "slug"} {
		allowed, err := core.services.Permissions.Allowed(ctx, session, "Tenant."+field, PermissionRead)
		if err != nil {
			return nil, err
		}
		if allowed {
			record[field] = rowString(rows[0], column)
		}
	}
	return record, nil
}

func (server *Server) uiTenants(request *http.Request, session Session) (any, error) {
	query := request.URL.Query()
	question, err := parseListQuestion(map[string][]string{"limit": query["limit"], "offset": query["offset"], "search": query["search"]})
	if err != nil {
		return nil, err
	}
	record, err := server.core.tenantRecord(request.Context(), session)
	if err != nil {
		return nil, err
	}
	term := strings.ToLower(strings.TrimSpace(question.search))
	matched := term == ""
	for _, field := range []string{"Name", "Slug"} {
		matched = matched || strings.Contains(strings.ToLower(toText(record[field])), term)
	}
	records, total := []Record{}, 0
	if matched {
		if total = 1; question.offset == 0 {
			records = append(records, record)
		}
	}
	return map[string]any{"records": records, "total": total}, nil
}

func (server *Server) uiTenant(request *http.Request, session Session) (any, error) {
	if request.PathValue("id") != session.tenantID {
		return nil, ErrNotFound
	}
	record, err := server.core.tenantRecord(request.Context(), session)
	return map[string]any{"record": record}, err
}
