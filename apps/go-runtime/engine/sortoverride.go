package engine

import (
	"context"
	"strings"
)

// Table server-sort: POST data/query may carry
// sort:[{field,descending}] overriding the shared query sort, so a
// table header tap re-sorts on the server instead of the client
// sorting one page. A sort field must be a schema field of the
// query object, a dotted lookup path the query already reads, or a
// system field; direct fields
// must be readable by this user. Anything else is a clear error,
// never a silent unsorted page.
func (server *Server) validateSortOverride(ctx context.Context, session Session, pkg *tenantPackage, shared *sharedQuery, requested []sortRequestField) ([]SortField, error) {
	if len(requested) > 5 {
		return nil, &Error{Code: CodeValidation, Message: "Too many sort fields"}
	}
	// Fields the query reads: direct name, and dotted path.
	direct := map[string]bool{}
	paths := map[string]SortField{}
	for _, field := range shared.Fields {
		path := field.RelationshipPath
		if len(path) > 0 && path[len(path)-1] == field.Field {
			path = path[:len(path)-1]
		}
		if len(path) == 0 {
			direct[field.Field] = true
		} else {
			paths[strings.Join(append(append([]string{}, path...), field.Field), ".")] =
				SortField{Field: field.Field, RelationshipPath: path}
		}
	}
	if schema, ok := pkg.data.Schema.Objects[shared.Object]; ok {
		for _, field := range schema.Fields {
			direct[field] = true
		}
	}
	for _, system := range []string{"Id", "CreatedDate", "LastModifiedDate"} {
		direct[system] = true
	}
	var sortFields []SortField
	var directNames []string
	for _, entry := range requested {
		field := strings.TrimSpace(entry.Field)
		descending := entry.Descending || strings.EqualFold(entry.Direction, "desc")
		if entry.Direction != "" && !strings.EqualFold(entry.Direction, "asc") &&
			!strings.EqualFold(entry.Direction, "desc") {
			return nil, &Error{Code: CodeValidation, Message: "Invalid sort direction " + entry.Direction}
		}
		if held, ok := paths[field]; ok {
			held.Descending = descending
			sortFields = append(sortFields, held)
			continue
		}
		if !direct[field] {
			return nil, &Error{Code: CodeValidation,
				Message: "Cannot sort by " + field + ": not a field of " + shared.Object}
		}
		sortFields = append(sortFields, SortField{Field: field, Descending: descending})
		if field != "Id" && field != "CreatedDate" && field != "LastModifiedDate" {
			directNames = append(directNames, field)
		}
	}
	if len(directNames) > 0 {
		readable, err := server.core.readableFields(ctx, session, shared.Object, directNames)
		if err != nil {
			return nil, err
		}
		for _, field := range directNames {
			if !readable[field] {
				return nil, &Error{Code: CodePermissionDenied,
					Message: "Field is not readable: " + shared.Object + "." + field}
			}
		}
	}
	return sortFields, nil
}
