package engine

import (
	"context"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"time"
)

// "Who am I" (/api/auth/me) for somebody who just entered a PIN on this till.
// The platform's own answer for them is kept once it has come; before that, or
// with no internet, the till works it out as the platform does
// (session-metadata.ts): the sign-in's answer, narrowed to what the staff
// member's Permission Set allows (staff-permissions.ts). Without it the app
// started again from the beginning after such a PIN.

// What the platform's words for the sign-in's capabilities stand for. Setup is
// not on a till: a staff member with a set of their own gets none of it here.
var sessionCapabilities = map[string][2]string{
	"metadata:read": {"ObjectDefinition", "read"}, "metadata:write": {"ObjectDefinition", "create"},
	"security:read": {"Security", "read"}, "security:manage": {"Security", "manage"},
	"platform:tenants:manage": {"Tenant", "manage"}, "flows:run": {"Flow", "execute"},
	"flows:manage": {"FlowDefinition", "manage"}, "flows:system-context": {"FlowDefinition", "system-context"},
	"licence:manage": {"Licence", "manage"},
}
var objectRightPattern = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9_]*)\.(Create|Read|Edit|Delete)$`)

const offlineBlockedSQL = `
WITH sets AS (
  SELECT permission_set_id AS id FROM md_permission_assignments WHERE tenant_id = $1 AND user_id = $2
  UNION SELECT rp.permission_set_id FROM md_user_roles ur
    JOIN md_role_permission_sets rp ON rp.tenant_id = ur.tenant_id AND rp.role_id = ur.role_id WHERE ur.tenant_id = $1 AND ur.user_id = $2
  UNION SELECT pp.permission_set_id FROM md_user_profiles up
    JOIN md_profile_permission_sets pp ON pp.tenant_id = up.tenant_id AND pp.profile_id = up.profile_id WHERE up.tenant_id = $1 AND up.user_id = $2
  UNION SELECT gs.permission_set_id FROM md_user_permission_groups ug
    JOIN md_permission_group_sets gs ON gs.tenant_id = ug.tenant_id AND gs.group_id = ug.group_id WHERE ug.tenant_id = $1 AND ug.user_id = $2
  UNION SELECT md_staff_permission_set($1, $3::uuid)
), blocked AS (
  SELECT DISTINCT substr(r.resource, 9) AS name FROM md_permission_rules r JOIN sets s ON s.id = r.permission_set_id
  WHERE r.tenant_id = $1 AND r.effect = 'deny' AND r.action = 'use' AND starts_with(r.resource, 'Offline:')
)
SELECT b.name, COALESCE(NULLIF(f.label, ''), NULLIF(o.label, ''), b.name) AS label FROM blocked b
  LEFT JOIN md_object_definitions o ON o.tenant_id = $1 AND o.api_name = b.name
  LEFT JOIN md_field_definitions f ON f.tenant_id = $1 AND f.object_api || '.' || f.api_name = b.name`

// staffAnswer keeps the till's own answer for this staff member, when it can
// make one; the platform is asked for its own behind the scenes.
func (till *tillSync) staffAnswer(ctx context.Context, who, key string) bool {
	path, staff, ofStaff := strings.Cut(key, "#")
	if !ofStaff || path != "/api/auth/me" || !uuidPattern.MatchString(staff) || !uuidPattern.MatchString(who) {
		return false
	}
	rows, err := till.database.query(ctx, `SELECT body FROM till_answers WHERE who = $1 AND key = $2`, who, path)
	if err != nil || len(rows) == 0 {
		return false
	}
	var answer map[string]any
	body, _ := rows[0]["body"].([]byte)
	if json.Unmarshal(body, &answer) != nil {
		return false
	}
	user, _ := answer["user"].(map[string]any)
	tenant, _ := user["tenantId"].(string)
	if user == nil || !uuidPattern.MatchString(tenant) || user["staffId"] != nil && user["staffId"] != "" {
		return false
	}
	person, err := till.database.query(ctx, `
SELECT md_record_field($1, $2, 'Name') AS name, md_staff_permission_set($1, $2)::text AS permission_set`, tenant, staff)
	if err != nil || len(person) == 0 {
		return false
	}
	user["staffId"], user["staffName"] = staff, rowString(person[0], "name")
	if set := rowString(person[0], "permission_set"); set != "" && till.narrow(ctx, tenant, set, user) != nil {
		return false
	}
	blocked, err := till.database.query(ctx, offlineBlockedSQL, tenant, who, staff)
	if err != nil {
		return false
	}
	offline := map[string]any{}
	for _, row := range blocked {
		offline[rowString(row, "name")] = rowString(row, "label")
	}
	user["offlineBlocked"] = offline
	if body, err = json.Marshal(answer); err != nil {
		return false
	}
	till.keepAnswer(ctx, who, key, "application/json; charset=utf-8", body)
	// Good to show now, and old enough that the platform's own is asked for.
	till.stateMu.Lock()
	at := till.setupAt.Add(time.Millisecond)
	till.stateMu.Unlock()
	if made := time.Now().Add(-2 * tillAnswerFresh); made.After(at) {
		at = made
	}
	_, err = till.database.exec(ctx, `UPDATE till_answers SET at = $3 WHERE who = $1 AND key = $2`, who, key, at)
	return err == nil
}

// narrow leaves the sign-in only what the staff member's set allows too.
func (till *tillSync) narrow(ctx context.Context, tenant, set string, user map[string]any) error {
	var resources, actions []string
	var keep []func(bool)
	ask := func(resource, action string, answer func(bool)) {
		resources, actions, keep = append(resources, resource), append(actions, action), append(keep, answer)
	}
	fields, _ := user["fieldAccess"].(map[string]any)
	for name, value := range fields {
		access, _ := value.(map[string]any)
		for _, action := range []string{"read", "edit"} {
			if access[action] == true {
				ask(name, action, func(allowed bool) { access[action] = allowed })
			}
		}
	}
	types, _ := user["recordTypeAccess"].(map[string]any)
	for name, value := range types {
		if value != true {
			continue
		}
		refuse := func(allowed bool) {
			if !allowed {
				types[name] = false
			}
		}
		object, _, _ := strings.Cut(name, ".")
		ask("RecordType:"+name, "read", refuse)
		ask(object, "read", refuse)
	}
	names := func(key string, check func(name string) (string, string, bool)) {
		list, _ := user[key].([]any)
		kept := make([]bool, len(list))
		for index, value := range list {
			name, _ := value.(string)
			if resource, action, known := check(name); known {
				ask(resource, action, func(allowed bool) { kept[index] = allowed })
			}
		}
		keep = append(keep, func(bool) {
			left := []any{}
			for index, value := range list {
				if kept[index] {
					left = append(left, value)
				}
			}
			user[key] = left
		})
		resources, actions = append(resources, ""), append(actions, "")
	}
	names("permissions", func(name string) (string, string, bool) {
		check, known := sessionCapabilities[name]
		return check[0], check[1], known
	})
	names("customPermissions", func(name string) (string, string, bool) {
		if right := objectRightPattern.FindStringSubmatch(name); right != nil {
			return right[1], strings.ToLower(right[2]), true
		}
		return "CustomPermission:" + name, "read", true
	})
	rows, err := till.database.query(ctx, `
SELECT q.ordinal::integer AS ordinal, q.resource = '' OR md_staff_allowed($1, $2, q.resource, q.action) AS allowed
FROM unnest($3::text[], $4::text[]) WITH ORDINALITY AS q(resource, action, ordinal)`, tenant, set, resources, actions)
	if err != nil {
		return err
	}
	slices.SortFunc(rows, func(a, b map[string]any) int { return int(rowInt(a, "ordinal") - rowInt(b, "ordinal")) })
	for _, row := range rows {
		keep[rowInt(row, "ordinal")-1](rowBool(row, "allowed"))
	}
	return nil
}
