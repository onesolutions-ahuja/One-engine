package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// Rights shown as records: permission sets, custom permissions, who has
// which, and each set's Object and field rights (setup-records.ts). They are
// read from the platform's own tables, and changed only by someone who may
// manage users, never for themselves and never beyond their own rights.

const rightsSettings = "SystemPermission:ManageUsers"

func setupID(key string) string {
	return "overlay(overlay(md5(" + key + ") placing '8' from 13 for 1) placing '8' from 17 for 1)::uuid"
}

var (
	customPermissionID = setupID("tenant_id::text || ':permission:' || name")
	assignmentID       = setupID("tenant_id::text || ':assignment:' || user_id::text || permission_set_id::text")
	grantID            = setupID("tenant_id::text || ':grant:' || permission_set_id::text || resource")
)

// setRight: what one permission set alone gives: an allow and no deny.
func setRight(resource, action string) string {
	rule := func(effect string) string {
		return `EXISTS (SELECT 1 FROM md_permission_rules r WHERE r.tenant_id = s.tenant_id AND r.permission_set_id = s.id
  AND r.resource IN (` + resource + `, '*') AND r.action IN ('` + action + `', '*') AND r.effect = '` + effect + `')`
	}
	return "(" + rule("allow") + " AND NOT " + rule("deny") + ")"
}

// setupSources: $1 is the tenant.
var setupSources = map[string]string{
	"PermissionSet": `SELECT id AS "Id", api_name AS "Name", COALESCE(label, api_name) AS "Label", description AS "Description"
  FROM md_permission_sets WHERE tenant_id = $1`,
	"CustomPermission": `SELECT ` + customPermissionID + ` AS "Id", name AS "Name",
  regexp_replace(replace(name, '_', ' '), '([a-z])([A-Z])', '\1 \2', 'g') AS "Label", app AS "App"
  FROM (SELECT $1::uuid AS tenant_id, n.name, (SELECT d.app_api FROM md_custom_permission_definitions d WHERE d.tenant_id = $1 AND d.name = n.name) AS app
    FROM (SELECT name FROM md_custom_permission_definitions WHERE tenant_id = $1
      UNION SELECT substr(resource, 18) FROM md_permission_rules WHERE tenant_id = $1 AND resource LIKE 'CustomPermission:%') n) p`,
	"UserPermissionSet": `SELECT ` + assignmentID + ` AS "Id", user_id AS "User", permission_set_id AS "PermissionSet"
  FROM md_permission_assignments WHERE tenant_id = $1`,
	"PermissionSetCustomPermission": `SELECT ` + grantID + ` AS "Id", permission_set_id AS "PermissionSet", ` + customPermissionID + ` AS "CustomPermission"
  FROM (SELECT *, substr(resource, 18) AS name FROM md_permission_rules WHERE tenant_id = $1 AND resource LIKE 'CustomPermission:%'
    AND action = 'read' AND effect = 'allow') r`,
	"ObjectAccess": `SELECT ` + setupID("s.tenant_id::text || ':object-access:' || s.id::text || ':' || o.api_name") + ` AS "Id", s.id AS "PermissionSet", o.api_name AS "Object",
  ` + setRight("o.api_name", "read") + ` AS "Read", ` + setRight("o.api_name", "create") + ` AS "Create",
  ` + setRight("o.api_name", "edit") + ` AS "Edit", ` + setRight("o.api_name", "delete") + ` AS "Delete"
  FROM md_permission_sets s JOIN md_object_definitions o ON o.tenant_id = s.tenant_id AND o.deleted_at IS NULL WHERE s.tenant_id = $1`,
	"FieldAccess": `SELECT ` + setupID("s.tenant_id::text || ':field-access:' || s.id::text || ':' || f.object_api || '.' || f.api_name") + ` AS "Id", s.id AS "PermissionSet",
  f.object_api AS "Object", f.api_name AS "Field", ` + setRight("f.object_api || '.' || f.api_name", "read") + ` AS "Read",
  ` + setRight("f.object_api || '.' || f.api_name", "edit") + ` AS "Edit"
  FROM md_permission_sets s JOIN md_field_definitions f ON f.tenant_id = s.tenant_id AND f.deleted_at IS NULL WHERE s.tenant_id = $1`,
}

// setupShapes: each one's fields, in order, and their kind.
var setupShapes = map[string][][2]string{
	"PermissionSet":                 {{"Id", "text"}, {"Name", "text"}, {"Label", "text"}, {"Description", "text"}},
	"CustomPermission":              {{"Id", "text"}, {"Name", "text"}, {"Label", "text"}, {"App", "text"}},
	"UserPermissionSet":             {{"Id", "text"}, {"User", "reference"}, {"PermissionSet", "reference"}},
	"PermissionSetCustomPermission": {{"Id", "text"}, {"PermissionSet", "reference"}, {"CustomPermission", "reference"}},
	"ObjectAccess": {{"Id", "text"}, {"PermissionSet", "reference"}, {"Object", "text"}, {"Read", "boolean"}, {"Create", "boolean"},
		{"Edit", "boolean"}, {"Delete", "boolean"}},
	"FieldAccess": {{"Id", "text"}, {"PermissionSet", "reference"}, {"Object", "text"}, {"Field", "text"}, {"Read", "boolean"}, {"Edit", "boolean"}},
}

// accessRights: what each toggle grid changes, and the rule it writes.
var accessRights = map[string]map[string]PermissionAction{
	"ObjectAccess": {"Read": PermissionRead, "Create": PermissionCreate, "Edit": PermissionEdit, "Delete": PermissionDelete},
	"FieldAccess":  {"Read": PermissionRead, "Edit": PermissionEdit},
}

func (core *engineCore) isSetupObject(object string) bool {
	return core.postgres() && setupShapes[object] != nil
}

// setupRecords reads rights as records. where turns the readable fields into
// conditions of the caller's own.
func (core *engineCore) setupRecords(ctx context.Context, session Session, object, id string, limit, offset int, order string, descending bool,
	where func(builder *sqlBuilder, fields map[string]*listField) (string, error)) (*QueryResult, error) {
	permissions := core.services.Permissions
	if err := permissions.Require(ctx, session, object, PermissionRead); err != nil {
		return nil, err
	}
	var checks []PermissionCheck
	for _, field := range setupShapes[object] {
		checks = append(checks, PermissionCheck{Resource: object + "." + field[0], Action: PermissionRead})
	}
	allowed, err := permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return nil, err
	}
	fields, columns := map[string]*listField{}, []string{}
	for index, field := range setupShapes[object] {
		if field[0] != "Id" && !allowed[checks[index]] {
			continue
		}
		column := `r."` + field[0] + `"`
		columns = append(columns, column)
		fields[field[0]] = &listField{api: field[0], dataType: field[1], kind: field[1], value: column, text: column + "::text"}
	}
	builder := &sqlBuilder{}
	builder.bind(session.tenantID)
	filter := "true"
	if id != "" {
		filter = `r."Id" = ` + builder.bind(id)
	}
	if where != nil {
		more, err := where(builder, fields)
		if err != nil {
			return nil, err
		}
		if more != "" {
			filter += " AND (" + more + ")"
		}
	}
	if order == "" {
		order = "Id"
	}
	if fields[order] == nil {
		return nil, uiInvalid("Invalid setup record field")
	}
	direction := "ASC"
	if descending {
		direction = "DESC"
	}
	rows, err := core.querierFor(ctx).query(ctx, fmt.Sprintf(`SELECT %s, count(*) OVER () AS total FROM (%s) r WHERE %s ORDER BY r."%s" %s, r."Id" ASC LIMIT %s OFFSET %s`,
		strings.Join(columns, ", "), setupSources[object], filter, order, direction, builder.bind(min(100, max(1, limit))), builder.bind(max(0, offset))), builder.args...)
	if err != nil {
		return nil, err
	}
	result := &QueryResult{Records: []Record{}}
	for _, row := range rows {
		result.Total = rowInt(row, "total")
		record := Record{}
		for name, field := range fields {
			switch {
			case field.kind == "boolean":
				record[name] = rowBool(row, name)
			case row[name] == nil:
				record[name] = nil
			default:
				record[name] = rowString(row, name)
			}
		}
		result.Records = append(result.Records, record)
	}
	return result, nil
}

// listSetupRecords answers a list of the live UI.
func (core *engineCore) listSetupRecords(ctx context.Context, session Session, object string, question *listQuestion) (*QueryResult, error) {
	if question.scope != "" && question.scope != "all" || question.filterOperator != "Equals" {
		return nil, uiInvalid("Unsupported setup record filter")
	}
	offset := question.offset
	if question.cursor != nil {
		// The next page starts after as many rows as were given.
		direction := question.sortDirection
		if direction == "" {
			direction = "asc"
		}
		field := ""
		if question.cursor.Field != nil {
			field = *question.cursor.Field
		}
		if field != question.sortField || question.cursor.Direction != direction {
			return nil, uiInvalid("Invalid setup record cursor")
		}
		offset = 0
	}
	result, err := core.setupRecords(ctx, session, object, "", question.limit, offset, question.sortField, question.sortDirection == "desc",
		func(builder *sqlBuilder, fields map[string]*listField) (string, error) {
			var where []string
			equal := func(name, value *string) error {
				if name == nil {
					return nil
				}
				if fields[*name] == nil || value == nil {
					return uiInvalid("Invalid setup record field")
				}
				where = append(where, fields[*name].text+" = "+builder.bind(*value)+"::text")
				return nil
			}
			if err := equal(question.relatedField, question.relatedID); err != nil {
				return "", err
			}
			if err := equal(question.filterField, question.filterValue); err != nil {
				return "", err
			}
			if question.search != "" {
				term := builder.bind("%" + question.search + "%")
				var found []string
				for _, field := range setupShapes[object] {
					if fields[field[0]] != nil {
						found = append(found, fields[field[0]].text+" ILIKE "+term)
					}
				}
				where = append(where, strings.Join(found, " OR "))
			}
			if len(question.filters) > 0 {
				var conditions []string
				for _, filter := range question.filters {
					condition, err := listCondition(builder, filter, fields, session.tenantID)
					if err != nil {
						return "", err
					}
					conditions = append(conditions, condition)
				}
				joined, err := joinLogic(question.logic, conditions)
				if err != nil {
					return "", err
				}
				where = append(where, joined)
			}
			if cursor := question.cursor; cursor != nil {
				name := question.sortField
				if name == "" {
					name = "Id"
				}
				if fields[name] == nil {
					return "", uiInvalid("Invalid setup record field")
				}
				value, id := "NULL::text", builder.bind(cursor.ID)
				if cursor.Value != nil {
					value = builder.bind(*cursor.Value) + "::text"
				}
				comparison := map[string]string{"asc": ">", "desc": "<"}[cursor.Direction]
				where = append(where, fmt.Sprintf(`%s %s %s OR (%s IS NOT DISTINCT FROM %s AND r."Id" > %s::uuid)`,
					fields[name].text, comparison, value, fields[name].text, value, id))
			}
			if len(where) == 0 {
				return "", nil
			}
			return "(" + strings.Join(where, ") AND (") + ")", nil
		})
	if err != nil || len(result.Records) == 0 {
		return result, err
	}
	last := result.Records[len(result.Records)-1]
	cursor := listCursor{Direction: "asc", ID: toText(last["Id"])}
	if question.sortDirection != "" {
		cursor.Direction = question.sortDirection
	}
	name := "Id"
	if question.sortField != "" {
		name, cursor.Field = question.sortField, &question.sortField
	}
	if value := last[name]; value != nil {
		text := storedText(nil, value)
		cursor.Value = &text
	}
	result.NextCursor = encodeListCursor(cursor)
	return result, nil
}

// querySetup answers an action's read (GETRECORD, FOREACH, REPEAT ...).
func (core *engineCore) querySetup(ctx context.Context, session Session, query Query) (*QueryResult, error) {
	order, descending := "", false
	if len(query.Sort) > 0 {
		order, descending = query.Sort[0].Field, query.Sort[0].Descending
	}
	offset := query.Offset
	if query.Cursor != "" {
		if decoded, err := decodeCursor(query.Cursor); err == nil {
			offset = decoded
		}
	}
	result, err := core.setupRecords(ctx, session, query.Object, "", clampLimit(query.Limit), offset, order, descending,
		func(builder *sqlBuilder, fields map[string]*listField) (string, error) {
			native := &nativeObject{columns: map[string]nativeField{}}
			for name, field := range fields {
				meta := nativeField{columnName: field.value, sqlType: "text", dataType: field.kind, system: true}
				if field.kind == "boolean" {
					meta.sqlType = "boolean"
				} else if field.kind == "reference" || name == "Id" {
					meta.sqlType = "uuid"
				}
				native.columns[name] = meta
			}
			return native.filterSQL(query.Filter, builder, session.tenantID)
		})
	if err == nil && offset+len(result.Records) < int(result.Total) {
		result.NextCursor = encodeCursor(offset + len(result.Records))
	}
	return result, err
}

func (core *engineCore) getSetup(ctx context.Context, session Session, object, id string) (Record, error) {
	if !uuidPattern.MatchString(id) {
		return nil, ErrNotFound
	}
	result, err := core.setupRecords(ctx, session, object, id, 1, 0, "", false, nil)
	if err != nil {
		return nil, err
	}
	if len(result.Records) == 0 {
		return nil, ErrNotFound
	}
	return result.Records[0], nil
}

// --- changes ---

var errNoSetupRecord = &Error{Code: CodeNotFound, Message: "Setup record not found"}

// holdsReservedSet: only its own holders may hand out the platform's sets.
func (core *engineCore) holdsReservedSet(ctx context.Context, session Session, name string) (bool, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT EXISTS (SELECT 1 FROM md_tenants t JOIN md_users u ON u.tenant_id = t.id AND u.id = $2
    WHERE t.id = $1 AND t.status = 'ACTIVE' AND u.enabled = true AND u.user_type = 'internal')
  AND EXISTS (
    SELECT 1 FROM md_permission_assignments a JOIN md_permission_sets p ON p.tenant_id = a.tenant_id AND p.id = a.permission_set_id
      WHERE a.tenant_id = $1 AND a.user_id = $2 AND p.api_name = $3
    UNION ALL SELECT 1 FROM md_user_roles ur JOIN md_role_permission_sets rp ON rp.tenant_id = ur.tenant_id AND rp.role_id = ur.role_id
      JOIN md_permission_sets p ON p.tenant_id = rp.tenant_id AND p.id = rp.permission_set_id
      WHERE ur.tenant_id = $1 AND ur.user_id = $2 AND p.api_name = $3
    UNION ALL SELECT 1 FROM md_user_profiles up JOIN md_profile_permission_sets pp ON pp.tenant_id = up.tenant_id AND pp.profile_id = up.profile_id
      JOIN md_permission_sets p ON p.tenant_id = pp.tenant_id AND p.id = pp.permission_set_id
      WHERE up.tenant_id = $1 AND up.user_id = $2 AND p.api_name = $3
    UNION ALL SELECT 1 FROM md_user_permission_groups ug JOIN md_permission_group_sets gs ON gs.tenant_id = ug.tenant_id AND gs.group_id = ug.group_id
      JOIN md_permission_sets p ON p.tenant_id = gs.tenant_id AND p.id = gs.permission_set_id
      WHERE ug.tenant_id = $1 AND ug.user_id = $2 AND p.api_name = $3) AS holds`, session.tenantID, session.userID, name)
	return err == nil && len(rows) > 0 && rowBool(rows[0], "holds"), err
}

// setOf reads a permission set that this person may change.
func (core *engineCore) setOf(ctx context.Context, session Session, setID string) (map[string]any, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT api_name, navigation_default_access FROM md_permission_sets WHERE tenant_id = $1 AND id::text = $2`, session.tenantID, setID)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, uiInvalid("Unknown permission set")
	}
	if name := rowString(rows[0], "api_name"); name == "OneEngine" || name == "PlatformDeveloper" {
		if holds, err := core.holdsReservedSet(ctx, session, name); err != nil || !holds {
			if err == nil {
				err = &Error{Code: CodePermissionDenied, Message: "Reserved permission set"}
			}
			return nil, err
		}
	}
	return rows[0], nil
}

// changeRights runs one change of rights: one at a time for a company, judged
// by the rights as they are now, and known to every server afterwards.
func (core *engineCore) changeRights(ctx context.Context, session Session, required string, action PermissionAction, run func(tx *engineCore) error) error {
	return core.withWriteTransaction(ctx, func(tx *engineCore) error {
		database := tx.querierFor(ctx)
		if required == rightsSettings {
			if _, err := database.query(ctx, `SELECT id FROM md_tenants WHERE id = $1 FOR UPDATE`, session.tenantID); err != nil {
				return err
			}
		}
		core.forgetDecisions()
		if err := tx.services.Permissions.Require(ctx, session, required, action); err != nil {
			return err
		}
		if err := run(tx); err != nil {
			return err
		}
		core.forgetDecisions()
		if required != rightsSettings {
			return nil
		}
		_, err := database.exec(ctx, `
INSERT INTO md_rbac_revisions (tenant_id, revision) VALUES ($1, 1)
ON CONFLICT (tenant_id) DO UPDATE SET revision = md_rbac_revisions.revision + 1`, session.tenantID)
		return err
	})
}

func (core *engineCore) forgetDecisions() {
	if core.decisions != nil {
		core.decisions.Clear()
	}
}

func (core *engineCore) logRights(ctx context.Context, session Session, subject any, action string, details map[string]any) error {
	encoded, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = core.querierFor(ctx).exec(ctx, `
INSERT INTO md_security_events (tenant_id, actor_user_id, subject_user_id, action, details) VALUES ($1, $2, $3, $4, $5::jsonb)`,
		session.tenantID, session.userID, subject, action, string(encoded))
	return err
}

// linkSetup gives (values) or takes back (id) a permission set of a person or
// a custom permission of a set. It answers the link's Id.
func (core *engineCore) linkSetup(ctx context.Context, session Session, object string, values map[string]Value, id string) (string, error) {
	person := object == "UserPermissionSet"
	if !person && object != "PermissionSetCustomPermission" {
		return "", uiInvalid("Read-only setup object")
	}
	key := map[bool]string{true: "User", false: "CustomPermission"}[person]
	made := ""
	err := core.changeRights(ctx, session, rightsSettings, PermissionRead, func(tx *engineCore) error {
		database := tx.querierFor(ctx)
		link := map[string]string{}
		if values != nil {
			set, setOK := values["PermissionSet"].(string)
			other, otherOK := values[key].(string)
			if len(values) != 2 || !setOK || !otherOK {
				return uiInvalid("Invalid permission assignment")
			}
			link["PermissionSet"], link[key] = set, other
		} else {
			rows, err := database.query(ctx, `SELECT * FROM (`+setupSources[object]+`) links WHERE "Id"::text = $2`, session.tenantID, strings.ToLower(id))
			if err != nil {
				return err
			}
			if len(rows) == 0 {
				return errNoSetupRecord
			}
			link["PermissionSet"], link[key] = rowString(rows[0], "PermissionSet"), rowString(rows[0], key)
		}
		set, err := tx.setOf(ctx, session, link["PermissionSet"])
		if err != nil {
			return err
		}
		permissions := tx.services.Permissions
		customName := ""
		if person {
			if link["User"] == session.userID {
				return &Error{Code: CodePermissionDenied, Message: "Cannot change own permission set assignment"}
			}
			if err := tx.mayHandOver(ctx, session, link["PermissionSet"], values != nil, rowString(set, "navigation_default_access") == "Allow"); err != nil {
				return err
			}
		} else {
			rows, err := database.query(ctx, `SELECT "Name" FROM (`+setupSources["CustomPermission"]+`) p WHERE "Id"::text = $2`, session.tenantID, link[key])
			if err != nil {
				return err
			}
			if len(rows) == 0 {
				return uiInvalid("Unknown custom permission")
			}
			customName = rowString(rows[0], "Name")
			if err := permissions.Require(ctx, session, "CustomPermission:"+customName, PermissionRead); err != nil {
				return err
			}
		}
		var rows []map[string]any
		switch {
		case values != nil && person:
			rows, err = database.query(ctx, `INSERT INTO md_permission_assignments (tenant_id, user_id, permission_set_id) VALUES ($1, $2, $3) RETURNING `+assignmentID+` AS id`,
				session.tenantID, link["User"], link["PermissionSet"])
		case values != nil:
			rows, err = database.query(ctx, `INSERT INTO md_permission_rules (tenant_id, permission_set_id, resource, action, effect)
VALUES ($1, $2, $3, 'read', 'allow') RETURNING `+grantID+` AS id`, session.tenantID, link["PermissionSet"], "CustomPermission:"+customName)
		case person:
			rows, err = database.query(ctx, `DELETE FROM md_permission_assignments WHERE tenant_id = $1 AND `+assignmentID+` = $2 RETURNING `+assignmentID+` AS id`,
				session.tenantID, id)
		default:
			rows, err = database.query(ctx, `DELETE FROM md_permission_rules WHERE tenant_id = $1 AND resource LIKE 'CustomPermission:%'
AND action = 'read' AND effect = 'allow' AND `+grantID+` = $2 RETURNING `+grantID+` AS id`, session.tenantID, id)
		}
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return errNoSetupRecord
		}
		made = rowString(rows[0], "id")
		details := map[string]any{"object": object, "operation": map[bool]string{true: "assign", false: "revoke"}[values != nil], "permissionSetId": link["PermissionSet"]}
		var subject any
		if person {
			subject = link["User"]
		} else {
			details["customPermissionId"] = link[key]
		}
		return tx.logRights(ctx, session, subject, "rbac.policies.update", details)
	})
	return made, err
}

// mayHandOver: nobody gives a set with a right they do not have themselves,
// nor takes back one that holds a right from them.
func (core *engineCore) mayHandOver(ctx context.Context, session Session, setID string, giving, opensNavigation bool) error {
	database := core.querierFor(ctx)
	effect := map[bool]string{true: "allow", false: "deny"}[giving]
	rules, err := database.query(ctx, `SELECT resource, action FROM md_permission_rules WHERE tenant_id = $1 AND permission_set_id::text = $2 AND effect = $3 AND resource NOT LIKE 'Offline:%'`,
		session.tenantID, setID, effect)
	if err != nil {
		return err
	}
	var checks []PermissionCheck
	for _, rule := range rules {
		checks = append(checks, PermissionCheck{Resource: rowString(rule, "resource"), Action: PermissionAction(rowString(rule, "action"))})
	}
	if giving && opensNavigation {
		checks = append(checks, PermissionCheck{Resource: "App:*", Action: PermissionRead}, PermissionCheck{Resource: "Tab:*", Action: PermissionRead})
	}
	// A wide right can meet a narrower deny or a muted group right.
	for _, rule := range slices.Clone(checks) {
		if !slices.Contains([]string{"*", "Flow", "App:*", "Tab:*"}, rule.Resource) && rule.Action != "*" {
			continue
		}
		exceptions, err := database.query(ctx, `
SELECT DISTINCT resource, action FROM (
  SELECT resource, action FROM md_permission_rules WHERE tenant_id = $1 AND effect = 'deny' AND resource NOT LIKE 'Offline:%'
  UNION SELECT resource, action FROM md_permission_group_mutes WHERE tenant_id = $1) e
WHERE ($2 = '*' OR resource IN ('*', $2) OR ($2 = 'Flow' AND resource LIKE 'Flow:%')
    OR ($2 IN ('App:*', 'Tab:*') AND split_part(resource, ':', 1) = split_part($2, ':', 1)))
  AND ($3 = '*' OR action IN ('*', $3))`, session.tenantID, rule.Resource, string(rule.Action))
		if err != nil {
			return err
		}
		for _, exception := range exceptions {
			check := PermissionCheck{Resource: rowString(exception, "resource"), Action: PermissionAction(rowString(exception, "action"))}
			if check.Resource == "*" {
				check.Resource = rule.Resource
			}
			if check.Action == "*" {
				check.Action = rule.Action
			}
			checks = append(checks, check)
		}
	}
	allowed, err := core.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return err
	}
	for _, check := range checks {
		if !allowed[check] {
			return ErrPermissionDenied
		}
	}
	return nil
}

// permissionApp: the app a custom permission belongs to, or every app.
func (core *engineCore) permissionApp(ctx context.Context, session Session, value Value) (any, error) {
	if value == nil || value == "" {
		return nil, nil
	}
	if name, ok := value.(string); ok {
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT api_name FROM (
  SELECT COALESCE(m.api_name, a.api_name) AS api_name FROM md_apps a JOIN md_app_installations i ON i.app_id = a.id AND i.tenant_id = $1
    LEFT JOIN md_tenant_app_metadata m ON m.tenant_id = $1 AND m.app_id = a.id
  UNION SELECT api_name FROM md_tenant_app_metadata WHERE tenant_id = $1) apps
WHERE lower(api_name) = lower($2) LIMIT 1`, session.tenantID, name)
		if err != nil {
			return nil, err
		}
		if len(rows) > 0 {
			return rowString(rows[0], "api_name"), nil
		}
	}
	return nil, uiInvalid("App must be the API name of an app you have, or blank for every app")
}

var customPermissionName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)

func (core *engineCore) createCustomPermission(ctx context.Context, session Session, values map[string]Value) (string, error) {
	name, _ := values["Name"].(string)
	for key := range values {
		if key != "Name" && key != "Label" && key != "App" {
			name = ""
		}
	}
	if !customPermissionName.MatchString(name) {
		return "", uiInvalid("A custom permission needs a Name: letters, digits and _ (e.g. Till_Refund)")
	}
	made := ""
	err := core.changeRights(ctx, session, "Security", "manage", func(tx *engineCore) error {
		app, err := tx.permissionApp(ctx, session, values["App"])
		if err != nil {
			return err
		}
		added, err := tx.querierFor(ctx).query(ctx, `
INSERT INTO md_custom_permission_definitions (tenant_id, name, app_api) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING name`, session.tenantID, name, app)
		if err != nil {
			return err
		}
		if len(added) == 0 {
			return uiInvalid("That custom permission already exists")
		}
		if err := tx.logRights(ctx, session, nil, "rbac.custom-permission.create", map[string]any{"name": name, "app": app}); err != nil {
			return err
		}
		rows, err := tx.querierFor(ctx).query(ctx, `SELECT "Id" FROM (`+setupSources["CustomPermission"]+`) c WHERE "Name" = $2`, session.tenantID, name)
		if err == nil && len(rows) > 0 {
			made = rowString(rows[0], "Id")
		}
		return err
	})
	return made, err
}

func (core *engineCore) updateCustomPermission(ctx context.Context, session Session, id string, values map[string]Value) error {
	if _, supplied := values["App"]; !supplied || len(values) != 1 {
		return uiInvalid("Only the App of a custom permission can be changed")
	}
	return core.changeRights(ctx, session, "Security", "manage", func(tx *engineCore) error {
		rows, err := tx.querierFor(ctx).query(ctx, `SELECT "Name" FROM (`+setupSources["CustomPermission"]+`) c WHERE "Id"::text = $2`, session.tenantID, strings.ToLower(id))
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return errNoSetupRecord
		}
		app, err := tx.permissionApp(ctx, session, values["App"])
		if err != nil {
			return err
		}
		if _, err := tx.querierFor(ctx).exec(ctx, `
INSERT INTO md_custom_permission_definitions (tenant_id, name, app_api) VALUES ($1, $2, $3)
ON CONFLICT (tenant_id, name) DO UPDATE SET app_api = EXCLUDED.app_api`, session.tenantID, rowString(rows[0], "Name"), app); err != nil {
			return err
		}
		return tx.logRights(ctx, session, nil, "rbac.custom-permission.update", map[string]any{"name": rowString(rows[0], "Name"), "app": app})
	})
}

// updateAccess turns a set's rights on an Object or a field on or off. On is
// an allow rule; off takes it away, with a deny when a wider rule still allows.
func (core *engineCore) updateAccess(ctx context.Context, session Session, object, id string, values map[string]Value) error {
	rights := accessRights[object]
	valid := len(values) > 0
	names := []string{}
	for name, value := range values {
		_, isSwitch := value.(bool)
		valid = valid && isSwitch && rights[name] != ""
		names = append(names, name)
	}
	if !valid {
		known := map[string]string{"ObjectAccess": "Read, Create, Edit, Delete", "FieldAccess": "Read, Edit"}[object]
		return uiInvalid(object + " changes only " + known + " (TRUE or FALSE)")
	}
	slices.Sort(names)
	return core.changeRights(ctx, session, rightsSettings, PermissionRead, func(tx *engineCore) error {
		database := tx.querierFor(ctx)
		rows, err := database.query(ctx, `SELECT * FROM (`+setupSources[object]+`) access WHERE "Id"::text = $2`, session.tenantID, strings.ToLower(id))
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return errNoSetupRecord
		}
		setID := rowString(rows[0], "PermissionSet")
		set, err := tx.setOf(ctx, session, setID)
		if err != nil {
			return err
		}
		locked, err := database.query(ctx, `
SELECT 1 AS found FROM md_metadata_package_components c
JOIN md_metadata_package_installations p ON p.tenant_id = c.tenant_id AND p.package_api = c.package_api
WHERE c.tenant_id = $1 AND c.component_type = 'permission-set' AND c.component_api = $2
  AND c.component_state = 'Active' AND p.active = true AND p.package_type = 'Managed'`, session.tenantID, rowString(set, "api_name"))
		if err != nil {
			return err
		}
		if len(locked) > 0 {
			return &Error{Code: CodePermissionDenied, Message: "Managed package metadata is read-only: " + rowString(set, "api_name")}
		}
		resource := rowString(rows[0], "Object")
		if object == "FieldAccess" {
			resource += "." + rowString(rows[0], "Field")
		}
		for _, name := range names {
			action, on := string(rights[name]), values[name].(bool)
			if on {
				if err := tx.services.Permissions.Require(ctx, session, resource, rights[name]); err != nil {
					return err
				}
			}
			if _, err := database.exec(ctx, `DELETE FROM md_permission_rules WHERE tenant_id = $1 AND permission_set_id = $2 AND resource = $3 AND action = $4`,
				session.tenantID, setID, resource, action); err != nil {
				return err
			}
			effect := "allow"
			if !on {
				wider, err := database.query(ctx, `
SELECT 1 AS found FROM md_permission_rules WHERE tenant_id = $1 AND permission_set_id = $2
  AND resource IN ($3, '*') AND action IN ($4, '*') AND effect = 'allow' LIMIT 1`, session.tenantID, setID, resource, action)
				if err != nil {
					return err
				}
				if len(wider) == 0 {
					continue
				}
				effect = "deny"
			}
			if _, err := database.exec(ctx, `INSERT INTO md_permission_rules (tenant_id, permission_set_id, resource, action, effect) VALUES ($1, $2, $3, $4, $5)`,
				session.tenantID, setID, resource, action, effect); err != nil {
				return err
			}
		}
		return tx.logRights(ctx, session, nil, "rbac.policies.update", map[string]any{"object": object, "operation": "toggle",
			"permissionSetId": setID, "resource": resource, "changes": values})
	})
}

func (core *engineCore) createSetup(ctx context.Context, session Session, object string, values map[string]Value) (Record, error) {
	id, err := "", error(nil)
	if object == "CustomPermission" {
		id, err = core.createCustomPermission(ctx, session, values)
	} else {
		id, err = core.linkSetup(ctx, session, object, values, "")
	}
	if err != nil {
		return nil, err
	}
	return core.afterSetup(ctx, session, object, id, "create")
}

func (core *engineCore) updateSetup(ctx context.Context, session Session, object, id string, values map[string]Value) (Record, error) {
	custom := object == "CustomPermission"
	if !custom && accessRights[object] == nil {
		return nil, uiInvalid("Read-only setup fields")
	}
	if !uuidPattern.MatchString(id) {
		return nil, uiInvalid("Invalid record ID")
	}
	err := error(nil)
	if custom {
		err = core.updateCustomPermission(ctx, session, id, values)
	} else {
		err = core.updateAccess(ctx, session, object, id, values)
	}
	if err != nil {
		return nil, err
	}
	return core.afterSetup(ctx, session, object, id, "update")
}

func (core *engineCore) deleteSetup(ctx context.Context, session Session, object, id string) error {
	if _, err := core.linkSetup(ctx, session, object, nil, id); err != nil {
		return err
	}
	invalidateRequestCache(ctx)
	noteWrittenObject(ctx, object)
	noteWrittenRecord(ctx, object, id, "delete")
	return nil
}

// afterSetup reads the changed row back. Who may change rights but not see
// them keeps only its Id.
func (core *engineCore) afterSetup(ctx context.Context, session Session, object, id, operation string) (Record, error) {
	invalidateRequestCache(ctx)
	noteWrittenObject(ctx, object)
	noteWrittenRecord(ctx, object, id, operation)
	if record, err := core.getSetup(ctx, session, object, id); err == nil {
		return record, nil
	}
	return Record{"Id": id}, nil
}
