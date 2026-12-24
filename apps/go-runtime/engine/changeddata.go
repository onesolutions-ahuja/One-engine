package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// Changed data after an action: clients update only components
// whose shared query touched an object the action wrote, and never
// re-read the whole page after a tap. The request cache records
// every object written in the request (record writes invalidate
// it); after the action, shared queries on those objects re-run
// once and return as changedData keyed by binding key, with
// changedQueryIds naming them. Aggregates on written objects
// refresh the same way. No writes = empty changed set.

// noteWrittenObject records one written object in the request.
func noteWrittenObject(ctx context.Context, object string) {
	cache := requestCacheFrom(ctx)
	if cache == nil || object == "" {
		return
	}
	cache.mu.Lock()
	if cache.writtenObjects == nil {
		cache.writtenObjects = map[string]bool{}
	}
	cache.writtenObjects[object] = true
	cache.mu.Unlock()
}

func noteWrittenRecord(ctx context.Context, object, recordID, operation string) {
	cache := requestCacheFrom(ctx)
	if cache == nil || recordID == "" {
		return
	}
	cache.mu.Lock()
	cache.written = append(cache.written, WrittenRecord{Object: object, ID: recordID, Operation: operation})
	cache.mu.Unlock()
}

// forgetWritten: a rolled back try saved nothing.
func forgetWritten(ctx context.Context) {
	if cache := requestCacheFrom(ctx); cache != nil {
		cache.mu.Lock()
		cache.written = nil
		cache.mu.Unlock()
	}
}

// writtenRecords lists each record once: made and then changed is made,
// and one removed later is removed.
func writtenRecords(ctx context.Context) []WrittenRecord {
	cache := requestCacheFrom(ctx)
	if cache == nil {
		return nil
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	at := map[string]int{}
	var out []WrittenRecord
	for _, item := range cache.written {
		key := item.Object + "/" + item.ID
		index, seen := at[key]
		if !seen {
			at[key] = len(out)
			out = append(out, item)
		} else if item.Operation == "delete" {
			out[index].Operation = "delete"
		}
	}
	return out
}

func writtenObjects(ctx context.Context) map[string]bool {
	cache := requestCacheFrom(ctx)
	if cache == nil {
		return nil
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	out := map[string]bool{}
	for object := range cache.writtenObjects {
		out[object] = true
	}
	return out
}

// changedDataFor re-runs shared queries/aggregates touching written
// objects. When page is given only that page's preload plan is
// refreshed; otherwise every shared query in the package.
func (server *Server) changedDataFor(ctx context.Context, session Session, pkg *tenantPackage, page string, values map[string]Value, changedNames []string) ([]string, map[string]any, error) {
	written := writtenObjects(ctx)
	changedIDs := []string{}
	changed := map[string]any{}
	if len(written) == 0 && (page == "" || len(values) == 0) {
		return changedIDs, changed, nil
	}
	queryIDs := map[string]bool{}
	aggregateIDs := map[string]bool{}
	if page != "" {
		plan := pkg.pagePlan(page)
		if plan != nil {
			page = plan.Page
			for _, id := range plan.Preload {
				queryIDs[id] = true
			}
			for _, id := range plan.AggregatePreload {
				aggregateIDs[id] = true
			}
		}
	} else {
		for id := range pkg.data.queriesByID {
			queryIDs[id] = true
		}
		for id := range pkg.data.aggregatesByID {
			aggregateIDs[id] = true
		}
	}
	var named []NamedQuery
	bindingsByQuery := map[string][]string{}
	for id := range queryIDs {
		shared := pkg.data.queriesByID[id]
		if shared == nil || shared.Kind == "picklist" ||
			// The current sale itself may be the new record.
			!written[shared.Object] &&
				!(shared.AutoRecordScope && (len(written) > 0 || len(changedNames) > 0)) &&
				!mentionsName(shared.Filter, changedNames) {
			continue
		}
		query, err := server.convertSharedQuery(ctx, shared, session, values)
		if err != nil {
			continue
		}
		changedIDs = append(changedIDs, id)
		keys := shared.Bindings
		if len(keys) == 0 {
			keys = []string{shared.Key}
		}
		bindingsByQuery[id] = keys
		named = append(named, NamedQuery{Name: id, Query: query})
	}
	if len(named) > 0 {
		results, failed := server.services.Data.QueryEach(ctx, session, named)
		for id, err := range failed {
			if stopsPage(ctx, err) {
				return nil, nil, err
			}
			componentFailed(bindingsByQuery[id], err)
		}
		for id, result := range results {
			for _, key := range bindingsByQuery[id] {
				changed[key] = result
			}
		}
	}
	totals := []*sharedAggregate{}
	for id := range aggregateIDs {
		shared := pkg.data.aggregatesByID[id]
		if shared == nil || !written[shared.Object] && !aggregateReads(shared, changedNames) ||
			page != "" && !shared.shownOn(page) {
			continue
		}
		totals = append(totals, shared)
	}
	for _, answer := range server.runAggregates(ctx, session, totals, values) {
		shared, value, err := answer.shared, answer.value, answer.err
		if err != nil {
			if stopsPage(ctx, err) {
				return nil, nil, err
			}
			componentFailed(shared.Bindings, err)
			continue
		}
		changedIDs = append(changedIDs, shared.ID)
		keys := shared.Bindings
		if len(keys) == 0 {
			keys = []string{shared.Key}
		}
		for _, key := range keys {
			changed[key] = value
		}
	}
	if page != "" {
		server.resolvePageBindings(ctx, session, pkg, page, values, changed, written)
	}
	sort.Strings(changedIDs)
	return changedIDs, changed, nil
}

// mentionsName reports whether saved JSON names one of the page values.
func mentionsName(raw []byte, names []string) bool {
	if len(raw) == 0 || len(names) == 0 {
		return false
	}
	text := strings.ToLower(string(raw))
	word := func(char byte) bool {
		return char == '_' || char >= '0' && char <= '9' || char >= 'a' && char <= 'z'
	}
	for _, name := range names {
		needle := strings.ToLower(name)
		if needle == "" {
			continue
		}
		for from := 0; ; {
			at := strings.Index(text[from:], needle)
			if at < 0 {
				break
			}
			start, end := from+at, from+at+len(needle)
			if (start == 0 || !word(text[start-1])) && (end == len(text) || !word(text[end])) {
				return true
			}
			from = end
		}
	}
	return false
}

func aggregateReads(shared *sharedAggregate, names []string) bool {
	for _, criterion := range shared.Criteria {
		if mentionsName(criterion.Value, names) {
			return true
		}
	}
	return false
}

// permissionsFingerprint identifies the session user's effective
// permissions. Offline caches clear when it changes. It hashes the
// user's role assignments and the permission rules reachable from
// them (plus licence), never any secret. Same permissions = same
// fingerprint across requests and restarts.
func (core *engineCore) permissionsFingerprint(ctx context.Context, session Session) string {
	hash := sha256.New()
	fmt.Fprintf(hash, "%s/%s/", session.tenantID, session.userID)
	if core.postgres() {
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT coalesce(string_agg(part, ',' ORDER BY part), '')
FROM (
  SELECT 'role:' || role_id::text AS part FROM md_user_roles
   WHERE tenant_id = $1 AND user_id = $2
  UNION ALL
  SELECT 'set:' || rps.permission_set_id::text
    FROM md_user_roles ur
    JOIN md_role_permission_sets rps
      ON rps.tenant_id = ur.tenant_id AND rps.role_id = ur.role_id
   WHERE ur.tenant_id = $1 AND ur.user_id = $2
  UNION ALL
  SELECT 'rule:' || rule.resource || ':' || rule.action || ':' || rule.effect
    FROM md_user_roles ur
    JOIN md_role_permission_sets rps
      ON rps.tenant_id = ur.tenant_id AND rps.role_id = ur.role_id
    JOIN md_permission_rules rule
      ON rule.tenant_id = ur.tenant_id
     AND rule.permission_set_id = rps.permission_set_id
   WHERE ur.tenant_id = $1 AND ur.user_id = $2
  UNION ALL
  SELECT 'scope:' || coalesce(string_agg(scope::text, ','), '')
    FROM md_permission_data_scopes
   WHERE tenant_id = $1
) parts`, session.tenantID, session.userID)
		if err == nil && len(rows) > 0 {
			if text, ok := rows[0]["coalesce"].(string); ok {
				hash.Write([]byte(text))
			}
		} else if err != nil {
			// Fail closed for caching: an unstable fingerprint
			// clears offline caches instead of trusting stale data.
			fmt.Fprintf(hash, "unavailable:%v", err)
		}
	} else if core.memory != nil {
		roles := append([]string{}, core.memory.rolesByUser[session.tenantID+"/"+session.userID]...)
		sort.Strings(roles)
		seed := map[string]any{"roles": roles}
		for _, pkg := range core.loader.all() {
			if pkg.app.TenantID != session.tenantID {
				continue
			}
			for _, role := range pkg.permissions.Roles {
				for _, held := range roles {
					if role.Name == held {
						seed[pkg.app.AppAPI+"/"+role.Name] = role
					}
				}
			}
		}
		encoded, _ := json.Marshal(seed)
		hash.Write(encoded)
	}
	return hex.EncodeToString(hash.Sum(nil))[:32]
}
