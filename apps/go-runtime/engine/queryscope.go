package engine

import (
	"context"
	"strings"
	"time"
)

// Scopes a component adds to its shared query, as the web page runtime
// does (pageComponentBindings.ts): the current sale and the person's
// chosen context record. Anything unclear shows no rows, never more.

const sessionParentLimit = 20

// shownOn reports whether a component of the page shows this query.
// Queries only an action's steps read run with that action.
func (shared *sharedQuery) shownOn(page string) bool {
	return shownOn(shared.Bindings, page)
}

// shownOn: a total only an action reads is worked out by that action.
func (shared *sharedAggregate) shownOn(page string) bool {
	return shownOn(shared.Bindings, page)
}

func shownOn(bindings []string, page string) bool {
	if len(bindings) == 0 {
		return true
	}
	for _, key := range bindings {
		if strings.HasPrefix(key, page+"/") && !strings.Contains(key, "/actionFlows#") {
			return true
		}
	}
	return false
}

func (server *Server) scopeQuery(ctx context.Context, shared *sharedQuery,
	session Session, values map[string]Value, query *Query) error {
	if shared.Context != "" {
		recordID, err := server.services.Flows.BusinessContext(ctx, session, "get", shared.Context, "")
		if err != nil || recordID == "" {
			query.Filter = &Filter{Operator: FilterConstFalse}
			return nil
		}
		query.Filter = &Filter{Operator: FilterEqual, Field: "Id", Value: recordID}
		return nil
	}
	if !shared.AutoRecordScope {
		return nil
	}
	scope := server.currentParentFilter(ctx, session, shared.Object, values)
	if scope == nil {
		scope = &Filter{Operator: FilterConstFalse}
	}
	if query.Filter == nil {
		query.Filter = scope
	} else {
		query.Filter = &Filter{Operator: FilterAnd, Children: []*Filter{query.Filter, scope}}
	}
	return nil
}

func lowerFirst(name string) string {
	if name == "" {
		return name
	}
	return strings.ToLower(name[:1]) + name[1:]
}

// currentParentFilter finds the one parent record the page works on: an
// active id the page published, else the parent that carries this page
// session's SessionKey. Nil when there is none or it is not clear.
func (server *Server) currentParentFilter(ctx context.Context, session Session,
	object string, values map[string]Value) *Filter {
	rules, err := server.core.loadObjectRules(ctx, session, object, false)
	if err != nil || rules == nil {
		return nil
	}
	type parent struct{ field, value string }
	published := false
	for _, prefix := range []string{"active", "current", ""} {
		var found []parent
		for _, api := range rules.order {
			rule := rules.fields[api]
			if rule == nil || rule.relatedObject == "" {
				continue
			}
			for _, name := range []string{rule.api, rule.relatedObject} {
				key := lowerFirst(name) + "Id"
				if prefix != "" {
					key = prefix + name + "Id"
				}
				value, sent := values[key]
				if !sent {
					continue
				}
				published = true
				id, ok := value.(string)
				if !ok || strings.TrimSpace(id) == "" {
					return nil
				}
				if len(found) == 0 || found[len(found)-1].field != rule.api {
					found = append(found, parent{rule.api, id})
				}
			}
		}
		if len(found) == 1 {
			return &Filter{Operator: FilterEqual, Field: found[0].field, Value: found[0].value}
		}
		if len(found) > 1 {
			return nil
		}
	}
	if published || session.PageSessionID() == "" {
		return nil
	}
	var matches []parent
	eligible := 0
	for _, api := range rules.order {
		rule := rules.fields[api]
		if rule == nil || rule.relatedObject == "" {
			continue
		}
		parentRules, err := server.core.loadObjectRules(ctx, session, rule.relatedObject, false)
		if err != nil || parentRules == nil || parentRules.fields["SessionKey"] == nil {
			continue
		}
		if eligible++; eligible > 8 {
			return nil
		}
		result, err := server.services.Data.Query(ctx, session, Query{
			ID: "session-parent:" + rule.relatedObject, Object: rule.relatedObject, AllFields: true,
			Filter: &Filter{Operator: FilterEqual, Field: "SessionKey", Value: session.PageSessionID()},
			Limit:  sessionParentLimit,
		})
		if err != nil || result.Total > sessionParentLimit {
			return nil
		}
		if len(result.Records) == 0 {
			continue
		}
		id := newestSessionParent(result.Records)
		if id == "" {
			return nil
		}
		matches = append(matches, parent{rule.api, id})
	}
	if len(matches) != 1 {
		return nil
	}
	return &Filter{Operator: FilterEqual, Field: matches[0].field, Value: matches[0].value}
}

// newestSessionParent picks the only parent, else the newest (a new sale
// after Clear or Hold); "" when the times cannot tell them apart.
func newestSessionParent(records []Record) string {
	newest, id := time.Time{}, ""
	tied := false
	for _, record := range records {
		recordID, _ := record["Id"].(string)
		if recordID == "" {
			return ""
		}
		if len(records) == 1 {
			return recordID
		}
		at, _, err := parseDateValue(record["CreatedAt"])
		if err != nil || at.IsZero() {
			return ""
		}
		switch {
		case id == "" || at.After(newest):
			newest, id, tied = at, recordID, false
		case at.Equal(newest):
			tied = true
		}
	}
	if tied {
		return ""
	}
	return id
}
