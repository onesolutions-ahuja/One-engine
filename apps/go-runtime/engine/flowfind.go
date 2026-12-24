package engine

import (
	"context"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

// The records a flow step asks for (Get Records, and Update or Delete by filter), copying the main
// runtime's own query (FlowRecordQuery.find): it compares and sorts values as text except numbers,
// and gives the records it chose in the order they were made.

type flowFind struct {
	conditions           []flowCondition
	logic                Value
	sortField, sortOrder string
	scope                string
	limit                int
}

var flowPlainNumber = regexp.MustCompile(`^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$`)

func (run *flowRun) findRecords(ctx context.Context, object string, find flowFind) ([]Record, error) {
	if !run.core.postgres() {
		logic, _ := find.logic.(string)
		filter, err := run.flowFilter(ctx, find.conditions, logic)
		if err != nil {
			return nil, err
		}
		records, _, err := run.queryFlowRecords(ctx, object, filter, find.sortField, find.sortOrder, find.limit)
		return records, err
	}
	if !flowNamePattern.MatchString(object) || len(find.conditions) > flowConditionCap {
		return nil, flowErrorf("Invalid Flow record query")
	}
	rights := run.core.services.Permissions
	if err := rights.Require(ctx, run.session, object, PermissionRead); err != nil {
		return nil, err
	}
	database := run.core.querierFor(ctx)
	rows, err := database.query(ctx,
		`SELECT api_name, data_type FROM md_field_definitions WHERE tenant_id = $1 AND object_api = $2`, run.session.tenantID, object)
	if err != nil {
		return nil, err
	}
	kinds := map[string]string{}
	for _, row := range rows {
		kinds[rowString(row, "api_name")] = rowString(row, "data_type")
	}
	native, err := run.core.nativeMetadata(ctx, run.session.tenantID, object)
	if err != nil {
		return nil, err
	}
	text := func(field string) string {
		if expression, known := native.textExpression(field); known {
			return expression
		}
		return "NULL::text"
	}
	builder := &sqlBuilder{args: []any{run.session.tenantID, object, run.session.userID}}
	predicates := make([]string, 0, len(find.conditions))
	for _, condition := range find.conditions {
		predicate, err := run.findPredicate(ctx, object, condition, kinds, text, builder)
		if err != nil {
			return nil, err
		}
		predicates = append(predicates, "("+predicate+")")
	}
	where, err := flowLogicSQL(find.logic, predicates)
	if err != nil {
		return nil, err
	}
	owner := "TRUE"
	switch find.scope {
	case "", "all":
	case "own":
		owner = "r.owner_id = $3"
	case "direct", "descendants":
		owner = "r.owner_id IS NOT NULL AND md_reporting_scope($1, $3, r.owner_id, '" + find.scope + "')"
	default:
		return nil, flowErrorf("Invalid Flow owner scope")
	}
	order, err := run.findOrder(ctx, object, find, kinds, text)
	if err != nil {
		return nil, err
	}
	limit := builder.bind(find.limit)
	chosen, err := database.query(ctx, `
SELECT chosen.id FROM (
  SELECT r.id::text AS id, r.created_at FROM `+pgx.Identifier{native.tableName}.Sanitize()+` nr
  JOIN md_records r ON r.tenant_id = nr.tenant_id AND r.id = nr.id
  WHERE r.tenant_id = $1 AND r.object_api = $2 AND r.is_deleted = false AND nr.is_deleted = false
    AND md_record_access($1, $3, r.id, 'read') AND (`+where+`) AND (`+owner+`)
  ORDER BY `+order+` LIMIT `+limit+`
) chosen ORDER BY chosen.created_at, chosen.id::uuid`, builder.args...)
	if err != nil {
		return nil, err
	}
	return run.recordsByID(ctx, object, chosen)
}

// recordsByID reads the chosen records with the person's own rights, in the order given.
func (run *flowRun) recordsByID(ctx context.Context, object string, chosen []map[string]any) ([]Record, error) {
	records := make([]Record, 0, len(chosen))
	for start := 0; start < len(chosen); start += 100 {
		part := chosen[start:min(start+100, len(chosen))]
		ids := make([]Value, len(part))
		for index, row := range part {
			ids[index] = rowString(row, "id")
		}
		found, _, err := run.queryFlowRecords(ctx, object, &Filter{Operator: FilterIn, Field: "Id", Value: ids}, "", "", len(ids))
		if err != nil {
			return nil, err
		}
		byID := map[string]Record{}
		for _, record := range found {
			id, _ := record["Id"].(string)
			byID[id] = record
		}
		for _, id := range ids {
			if record := byID[id.(string)]; record != nil {
				records = append(records, record)
			}
		}
	}
	return records, nil
}

func (run *flowRun) findPredicate(ctx context.Context, object string, condition flowCondition, kinds map[string]string, text func(string) string, builder *sqlBuilder) (string, error) {
	field, _ := condition.field.(string)
	if !flowNamePattern.MatchString(field) {
		return "", flowErrorf("Invalid Flow record condition field")
	}
	expression := ""
	kind, known := kinds[field]
	switch {
	case field == "Id":
		expression = "r.id::text"
	case field == "OwnerId":
		expression = "COALESCE(r.owner_id, r.owner_queue_id)::text"
	case !known:
		return "", flowErrorf("Unknown Flow filter field: %s", field)
	default:
		if allowed, err := run.core.services.Permissions.Allowed(ctx, run.session, object+"."+field, PermissionRead); err != nil {
			return "", err
		} else if !allowed {
			return "", flowErrorf("Flow filter field is not readable: %s", field)
		}
		expression = text(field)
	}
	var value Value
	if condition.hasValue {
		var err error
		if value, err = run.evalConfigValue(ctx, condition.value); err != nil {
			return "", err
		}
	}
	operator := normalizeFlowOperator(condition.operator)
	switch operator {
	case "":
		operator = "equals"
	case "isnull":
		return expression + " IS NULL", nil
	case "isnotnull":
		return expression + " IS NOT NULL", nil
	}
	signs := map[string]string{"equals": "=", "notequals": "<>", "greaterthan": ">", "greaterthanorequalto": ">=",
		"lessthan": "<", "lessthanorequalto": "<="}
	searches := map[string]bool{"contains": true, "startswith": true, "endswith": true, "doesnotcontain": true, "notcontains": true}
	if signs[operator] == "" && !searches[operator] {
		return "", flowErrorf("Unsupported Flow query operator: %s", condition.operator)
	}
	if value == nil {
		switch operator {
		case "equals":
			return expression + " IS NULL", nil
		case "notequals":
			return expression + " IS NOT NULL", nil
		}
		return "", flowErrorf("Flow query comparison requires a value")
	}
	valueKind, written, plain := flowScalarText(value)
	if !plain {
		return "", flowErrorf("Flow record condition values must be scalar")
	}
	if searches[operator] {
		if valueKind != "string" {
			return "", flowErrorf("Flow text query requires a text value")
		}
		switch kind {
		case "", "text", "email", "phone", "url", "textarea", "longtext", "richtext", "picklist", "multipicklist":
		default:
			return "", flowErrorf("Flow text query operator requires a text field")
		}
		lowered, searched := "lower("+expression+")", builder.bind(strings.ToLower(written.(string)))+"::text"
		switch operator {
		case "contains":
			return "strpos(" + lowered + ", " + searched + ") > 0", nil
		case "startswith":
			return "left(" + lowered + ", length(" + searched + ")) = " + searched, nil
		case "endswith":
			return "right(" + lowered + ", length(" + searched + ")) = " + searched, nil
		}
		return "strpos(" + lowered + ", " + searched + ") = 0 AND " + lowered + " IS NOT NULL", nil
	}
	switch kind {
	case "number", "currency", "percent":
		if valueKind == "boolean" || !flowPlainNumber.MatchString(written.(string)) {
			return "", flowErrorf("Invalid numeric Flow query value")
		}
		return "CASE WHEN " + expression + ` ~ '^-?[0-9]+(\.[0-9]+)?$' THEN ` + expression + "::numeric END " +
			signs[operator] + " " + builder.bind(written) + "::text::numeric", nil
	}
	return expression + " " + signs[operator] + " " + builder.bind(written) + "::text", nil
}

func (run *flowRun) findOrder(ctx context.Context, object string, find flowFind, kinds map[string]string, text func(string) string) (string, error) {
	if find.sortField == "" {
		return "r.created_at ASC, r.id ASC", nil
	}
	if !flowNamePattern.MatchString(find.sortField) {
		return "", flowErrorf("Invalid Flow sort field")
	}
	direction := " ASC"
	switch find.sortOrder {
	case "", "Ascending", "asc":
	case "Descending", "desc":
		direction = " DESC"
	default:
		return "", flowErrorf("Invalid Flow sort order")
	}
	switch find.sortField {
	case "Id":
		return "r.id" + direction, nil
	case "OwnerId":
		return "COALESCE(r.owner_id, r.owner_queue_id)" + direction + " NULLS LAST, r.id ASC", nil
	case "CreatedAt":
		return "r.created_at" + direction + ", r.id ASC", nil
	case "LastModifiedDate":
		return "r.updated_at" + direction + ", r.id ASC", nil
	}
	if _, known := kinds[find.sortField]; !known {
		return "", flowErrorf("Unknown Flow sort field")
	}
	if allowed, err := run.core.services.Permissions.Allowed(ctx, run.session, object+"."+find.sortField, PermissionRead); err != nil {
		return "", err
	} else if !allowed {
		return "", flowErrorf("Flow sort field is not readable")
	}
	return text(find.sortField) + direction + " NULLS LAST, r.id ASC", nil
}

// flowLogicSQL joins the conditions: All, Any, or numbers with AND, OR and brackets.
func flowLogicSQL(given Value, predicates []string) (string, error) {
	logic, isText := given.(string)
	switch {
	case len(predicates) == 0:
		return "TRUE", nil
	case !isText || logic == "All":
		return strings.Join(predicates, " AND "), nil
	case logic == "Any":
		return strings.Join(predicates, " OR "), nil
	}
	tokens := regexp.MustCompile(`(?i)\d+|AND|OR|\(|\)`).FindAllString(logic, -1)
	invalid := flowErrorf("Invalid Flow filter logic")
	if len(tokens) == 0 || !strings.EqualFold(strings.Join(tokens, ""), strings.Join(strings.Fields(logic), "")) {
		return "", invalid
	}
	at := 0
	next := func() string {
		if at < len(tokens) {
			at++
			return strings.ToUpper(tokens[at-1])
		}
		return ""
	}
	var either func() (string, error)
	atom := func() (string, error) {
		token := next()
		if token == "(" {
			inner, err := either()
			if err == nil && next() != ")" {
				err = invalid
			}
			return "(" + inner + ")", err
		}
		number, err := strconv.Atoi(token)
		if err != nil {
			return "", invalid
		}
		if number < 1 || number > len(predicates) {
			return "", flowErrorf("Flow filter logic references an unknown condition")
		}
		return predicates[number-1], nil
	}
	chain := func(word string, part func() (string, error)) (string, error) {
		joined, err := part()
		for err == nil && at < len(tokens) && strings.EqualFold(tokens[at], word) {
			at++
			var right string
			right, err = part()
			joined = "(" + joined + " " + word + " " + right + ")"
		}
		return joined, err
	}
	either = func() (string, error) {
		return chain("OR", func() (string, error) { return chain("AND", atom) })
	}
	joined, err := either()
	if err == nil && at != len(tokens) {
		err = invalid
	}
	return joined, err
}
