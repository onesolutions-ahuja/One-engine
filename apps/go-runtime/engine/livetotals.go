package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Totals for the live UI, as the main server gives them (planTotals and
// pageCodeAggregates in page-code-runtime.ts, page-code-groups.ts): one
// statement for all totals with the same conditions, and one for a total
// per shown row. No match is 0 for a number and blank for a date.

const (
	liveMaxGroups      = 1000
	liveMaxFormulaRows = 10000
)

type liveColumn struct {
	function AggregateFunction
	field    string
}

type liveGroup struct {
	field, bucket, timeZone string
}

type liveTotalRow struct {
	key    string
	keys   []string // one per field grouped by
	values []any
}

func liveCriteria(pairs [][]json.RawMessage) (*Filter, error) {
	filter := &Filter{Operator: FilterAnd}
	for _, pair := range pairs {
		var name string
		var value any
		if len(pair) != 2 || json.Unmarshal(pair[0], &name) != nil || !uiFieldPattern.MatchString(name) ||
			json.Unmarshal(pair[1], &value) != nil {
			return nil, uiInvalid("Invalid criteria")
		}
		field, path := uiFieldPath(name)
		leaf, err := uiCriterion(field, path, value)
		if err != nil {
			return nil, err
		}
		filter.Children = append(filter.Children, leaf)
	}
	return filter, nil
}

// uiMayFilter: a condition tells about its field, so it needs the right to
// read it, also through a lookup.
func (server *Server) uiMayFilter(ctx context.Context, session Session, object string, filter *Filter) error {
	if filter == nil {
		return nil
	}
	var own []string
	related := map[string][]string{}
	var rules *objectRules
	for _, leaf := range filter.Children {
		if leaf.Field == "" {
			continue
		}
		if len(leaf.RelationshipPath) == 0 {
			if leaf.Field != "Id" {
				own = append(own, leaf.Field)
			}
			continue
		}
		if rules == nil {
			var err error
			if rules, err = server.core.loadObjectRules(ctx, session, object, false); err != nil {
				return err
			}
		}
		lookup := leaf.RelationshipPath[0]
		own = append(own, lookup)
		if rules != nil && rules.fields[lookup] != nil && leaf.Field != "Id" {
			parent := rules.fields[lookup].relatedObject
			related[parent] = append(related[parent], leaf.Field)
		}
	}
	related[object] = append(related[object], own...)
	for name, fields := range related {
		if name == "" || len(fields) == 0 {
			continue
		}
		readable, err := server.core.readableFields(ctx, session, name, fields)
		if err != nil {
			return err
		}
		for _, field := range fields {
			if _, system := systemFieldExpressions[field]; !readable[field] && !system {
				return &Error{Code: CodePermissionDenied, Message: "Field is not readable"}
			}
		}
	}
	return nil
}

// liveTotals answers a page's totals in the order asked. One that cannot be
// read says so in its own place; the others still come.
func (server *Server) liveTotals(ctx context.Context, session Session, items []json.RawMessage) ([]any, error) {
	if len(items) > liveMaxTotals {
		return nil, uiInvalid("Invalid aggregate request")
	}
	type member struct {
		index, column int
		key           string
	}
	type plan struct {
		object  string
		filter  *Filter
		group   *liveGroup
		columns []liveColumn
		members []member
	}
	column := func(plan *plan, wanted liveColumn) int {
		if wanted.function == AggregateCount {
			wanted.field = ""
		}
		at := slices.Index(plan.columns, wanted)
		if at < 0 {
			plan.columns, at = append(plan.columns, wanted), len(plan.columns)
		}
		return at
	}
	values, totals := make([]any, len(items)), make([]*uiTotal, len(items))
	broken := map[string]any{"error": "Invalid aggregate"}
	families := map[string][]int{}
	var order []string
	for index, raw := range items {
		var total uiTotal
		if json.Unmarshal(raw, &total) != nil || len(total.Criteria) > 20 || uiTotalKinds[total.Kind] == "" ||
			!uiNamePattern.MatchString(total.Object) ||
			uiTotalKinds[total.Kind] != AggregateCount && !uiNamePattern.MatchString(total.Field) {
			values[index] = broken
			continue
		}
		if _, err := liveCriteria(total.Criteria); err != nil {
			values[index] = map[string]any{"error": uiErrorText(err)}
			continue
		}
		totals[index] = &total
		// Totals that differ in one record Id only (one per shown row).
		for position, pair := range total.Criteria {
			var name, id string
			_ = json.Unmarshal(pair[0], &name)
			if strings.Contains(name, ".") || json.Unmarshal(pair[1], &id) != nil || !guestRecordPattern.MatchString(id) {
				continue
			}
			masked := slices.Clone(total.Criteria)
			masked[position] = []json.RawMessage{pair[0], json.RawMessage(`"*"`)}
			text, _ := json.Marshal([]any{total.Object, position, masked})
			if families[string(text)] == nil {
				order = append(order, string(text))
			}
			families[string(text)] = append(families[string(text)], index)
		}
	}
	slices.SortStableFunc(order, func(a, b string) int { return len(families[b]) - len(families[a]) })
	var plans []*plan
	planned := map[int]bool{}
	for _, family := range order {
		var free []int
		for _, index := range families[family] {
			if !planned[index] {
				free = append(free, index)
			}
		}
		if len(free) < 3 {
			continue
		}
		var parts []json.RawMessage
		var position int
		_ = json.Unmarshal([]byte(family), &parts)
		_ = json.Unmarshal(parts[1], &position)
		for chunk := range slices.Chunk(free, 100) {
			first := totals[chunk[0]]
			filter, err := liveCriteria(slices.Delete(slices.Clone(first.Criteria), position, position+1))
			if err != nil {
				return nil, err
			}
			group := &liveGroup{}
			_ = json.Unmarshal(first.Criteria[position][0], &group.field)
			next := &plan{object: first.Object, group: group, filter: filter}
			ids := &Filter{Operator: FilterIn, Field: group.field}
			for _, index := range chunk {
				var id string
				_ = json.Unmarshal(totals[index].Criteria[position][1], &id)
				if !slices.Contains(ids.Values, Value(id)) {
					ids.Values = append(ids.Values, id)
				}
				next.members = append(next.members, member{index: index, key: strings.ToLower(id),
					column: column(next, liveColumn{uiTotalKinds[totals[index].Kind], totals[index].Field})})
				planned[index] = true
			}
			filter.Children = append(filter.Children, ids)
			plans = append(plans, next)
		}
	}
	shared := map[string]*plan{}
	for index, total := range totals {
		if total == nil || planned[index] {
			continue
		}
		text, _ := json.Marshal([]any{total.Object, total.Criteria})
		one := shared[string(text)]
		if one == nil || len(one.columns) >= 50 {
			filter, err := liveCriteria(total.Criteria)
			if err != nil {
				return nil, err
			}
			one = &plan{object: total.Object, filter: filter}
			shared[string(text)] = one
			plans = append(plans, one)
		}
		one.members = append(one.members, member{index: index,
			column: column(one, liveColumn{uiTotalKinds[total.Kind], total.Field})})
	}
	failures, found := make([]error, len(plans)), make([][]liveTotalRow, len(plans))
	none := make([][]any, len(plans))
	inParallel(ctx, len(plans), func(at int) {
		none[at], found[at], failures[at] = server.liveAggregate(ctx, session, plans[at].object, plans[at].filter,
			plans[at].columns, plans[at].group)
	})
	for at, plan := range plans {
		groups := map[string][]any{}
		for _, row := range found[at] {
			groups[strings.ToLower(row.key)] = row.values
		}
		for _, member := range plan.members {
			if failures[at] != nil {
				values[member.index] = map[string]any{"error": uiErrorText(failures[at])}
				continue
			}
			answer := none[at]
			if plan.group != nil {
				if own, ok := groups[member.key]; ok {
					answer = own
				}
			}
			values[member.index] = answer[member.column]
		}
	}
	return values, nil
}

// liveAggregate runs one statement: the totals over every matching row this
// person may read, in all or per group. The first answer is the totals (the
// "no rows" answer when grouped).
func (server *Server) liveAggregate(ctx context.Context, session Session, object string, filter *Filter,
	columns []liveColumn, group *liveGroup) ([]any, []liveTotalRow, error) {
	core := server.core
	if core.isSetupObject(object) {
		return nil, nil, uiInvalid("Totals are not available for " + object)
	}
	if err := server.services.Permissions.Require(ctx, session, object, PermissionRead); err != nil {
		return nil, nil, err
	}
	if err := server.uiMayFilter(ctx, session, object, filter); err != nil {
		return nil, nil, err
	}
	fields := []string{}
	for _, column := range columns {
		if column.field != "" {
			fields = append(fields, column.field)
		}
	}
	if group != nil && group.field != "Id" {
		fields = append(fields, group.field)
	}
	readable, err := core.readableFields(ctx, session, object, fields)
	if err != nil {
		return nil, nil, err
	}
	for _, field := range fields {
		if _, system := systemFieldExpressions[field]; !readable[field] && !system {
			return nil, nil, &Error{Code: CodePermissionDenied, Message: "Permission error: you cannot read " + field}
		}
	}
	native, err := core.nativeMetadata(ctx, session.tenantID, object)
	if err != nil {
		return nil, nil, err
	}
	rules, err := core.loadObjectRules(ctx, session, object, false)
	if err != nil {
		return nil, nil, err
	}
	formulas := map[string]string{}
	if rules != nil {
		var sources map[string]*listField
		for _, column := range columns {
			rule := rules.fields[column.field]
			if rule == nil || rule.dataType != "formula" {
				continue
			}
			if sources == nil {
				if sources, err = core.listFields(ctx, session, native, rules); err != nil {
					return nil, nil, err
				}
			}
			// Added up by the database, as the main server does: a line with a blank in it has no value.
			sql, simple := numericFormulaSQL(rule.formulaExpression, sources)
			if !simple || listCasts[strings.ToLower(rule.formulaReturnType)] != "numeric" {
				groups := []liveGroup{}
				if group != nil {
					groups = append(groups, *group)
				}
				return server.liveFormulaTotals(ctx, session, object, filter, columns, groups)
			}
			hidden, err := core.readableFields(ctx, session, object, formulaSources(rule.formulaExpression))
			if err != nil {
				return nil, nil, err
			}
			for _, source := range formulaSources(rule.formulaExpression) {
				if rules.fields[source] != nil && !hidden[source] {
					return nil, nil, &Error{Code: CodePermissionDenied, Message: "Permission error: you cannot read " + source}
				}
			}
			formulas[column.field] = sql
		}
	}
	builder := &sqlBuilder{}
	tenant, name := builder.bind(session.tenantID), builder.bind(object)
	if filter, err = core.typeRelatedFilters(ctx, session, object, filter); err != nil {
		return nil, nil, err
	}
	matching, err := native.filterSQL(filter, builder, session.tenantID)
	if err != nil {
		return nil, nil, err
	}
	allowed, err := core.recordAccess(ctx, builder, session, object)
	if err != nil {
		return nil, nil, err
	}
	typed := func(field string) (string, string, error) {
		if sql := formulas[field]; sql != "" {
			return sql, "numeric", nil
		}
		expression, meta, ok := native.fieldExpression(field)
		if !ok {
			if err := native.skippedFieldError(field); err != nil {
				return "", "", err
			}
			return "", "", &Error{Code: CodeValidation, Message: "Unknown field " + field}
		}
		return expression, meta.sqlType, nil
	}
	selected, numeric := []string{}, make([]bool, len(columns))
	for index, column := range columns {
		if column.function == AggregateCount {
			selected, numeric[index] = append(selected, "count(*)::text"), true
			continue
		}
		expression, kind, err := typed(column.field)
		if err != nil {
			return nil, nil, err
		}
		sql := map[AggregateFunction]string{AggregateSum: "sum", AggregateAverage: "avg",
			AggregateMin: "min", AggregateMax: "max"}[column.function]
		least := column.function == AggregateMin || column.function == AggregateMax
		switch {
		case kind == "numeric":
			numeric[index] = true
			selected = append(selected, fmt.Sprintf("COALESCE(%s(%s), 0)::text", sql, expression))
		case least && kind == "date":
			selected = append(selected, fmt.Sprintf("COALESCE(%s(%s)::text, '')", sql, expression))
		case least && kind == "timestamptz":
			selected = append(selected, fmt.Sprintf(
				`COALESCE(to_char(%s(%s) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')`, sql, expression))
		default:
			return nil, nil, uiInvalid(column.field + " is not a number or date field: it has no total")
		}
	}
	key, grouping := "''", ""
	if group != nil {
		if group.field == "Id" {
			key = "r.id::text"
		} else {
			expression, kind, err := typed(group.field)
			if err != nil {
				return nil, nil, err
			}
			key = "(" + expression + ")::text"
			if group.bucket != "" {
				local := "(" + expression + ")::timestamp"
				if kind == "timestamptz" {
					zone := group.timeZone
					if zone == "" {
						zone = "UTC"
					}
					local = "(" + expression + ") AT TIME ZONE " + builder.bind(zone) + "::text"
				} else if kind != "date" {
					return nil, nil, uiInvalid("A date bucket needs a Date or Date/Time field: " + group.field + " is not")
				}
				key = "to_char(date_trunc('" + group.bucket + "', " + local + "), 'YYYY-MM-DD')"
			}
		}
		grouping = "GROUP BY 1"
	}
	for index := range selected {
		selected[index] += " AS a" + strconv.Itoa(index)
	}
	rows, err := core.querierFor(ctx).query(ctx, fmt.Sprintf(`
SELECT %s AS group_key, %s FROM md_records r
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s
  AND r.is_deleted = false AND nr.is_deleted = false
  AND (%s) AND (%s) %s`,
		key, strings.Join(selected, ", "), native.tableName, tenant, name, matching, allowed, grouping), builder.args...)
	if err != nil {
		return nil, nil, err
	}
	read := func(row map[string]any) []any {
		values := make([]any, len(columns))
		for index := range columns {
			text, _ := row["a"+strconv.Itoa(index)].(string)
			if numeric[index] {
				number, _ := strconv.ParseFloat(text, 64)
				values[index] = number
			} else {
				values[index] = text
			}
		}
		return values
	}
	if group == nil {
		return read(rows[0]), nil, nil
	}
	groups := make([]liveTotalRow, len(rows))
	for index, row := range rows {
		groups[index] = liveTotalRow{key: toText(row["group_key"]), values: read(row)}
	}
	return read(nil), groups, nil
}

// liveFormulaTotals adds up a formula field. Go works formulas out row by
// row, so the rows are read; too many is an error, never a wrong total.
func (server *Server) liveFormulaTotals(ctx context.Context, session Session, object string, filter *Filter,
	columns []liveColumn, groups []liveGroup) ([]any, []liveTotalRow, error) {
	type bucket struct {
		keys   []string
		count  int
		values [][]Value
	}
	add := map[string]*bucket{}
	var order []string
	cursor, seen := "", 0
	for {
		page, err := server.services.Data.Query(ctx, session, Query{Object: object, AllFields: true, Filter: filter,
			Limit: 100, Cursor: cursor})
		if err != nil {
			return nil, nil, err
		}
		if page.Total > liveMaxFormulaRows {
			// A till asks the platform instead (hereFirst).
			return nil, nil, &Error{Code: CodeUnavailable, Message: "This total uses a formula field over too many records; narrow its conditions"}
		}
		for _, row := range page.Records {
			names := make([]string, len(groups))
			for at, group := range groups {
				if names[at] = toText(row[group.field]); group.bucket != "" {
					names[at] = bucketStart(row[group.field], group)
				}
			}
			key := strings.Join(names, "\x1f")
			one := add[key]
			if one == nil {
				one = &bucket{keys: names, values: make([][]Value, len(columns))}
				add[key] = one
				order = append(order, key)
			}
			one.count++
			for index, column := range columns {
				if value := row[column.field]; column.field != "" && value != nil && value != "" {
					one.values[index] = append(one.values[index], value)
				}
			}
		}
		if seen += len(page.Records); page.NextCursor == "" || len(page.Records) == 0 || int64(seen) >= page.Total {
			break
		}
		cursor = page.NextCursor
	}
	total := func(one *bucket) []any {
		values := make([]any, len(columns))
		for index, column := range columns {
			values[index] = 0.0
			if one == nil {
				continue
			}
			numbers := []float64{}
			for _, value := range one.values[index] {
				if number, ok := numberValue(value); ok {
					numbers = append(numbers, number)
				}
			}
			if values[index] = aggregateValues(column.function, numbers, one.count); len(numbers) > 0 || len(one.values[index]) == 0 {
				continue
			}
			// The earliest or latest date.
			best := one.values[index][0]
			for _, value := range one.values[index] {
				if order := compareValues(value, best); order < 0 && column.function == AggregateMin || order > 0 && column.function == AggregateMax {
					best = value
				}
			}
			values[index] = toText(best)
		}
		return values
	}
	if len(groups) == 0 {
		return total(add[""]), nil, nil
	}
	found := make([]liveTotalRow, len(order))
	for index, key := range order {
		found[index] = liveTotalRow{key: key, keys: add[key].keys, values: total(add[key])}
	}
	return total(nil), found, nil
}

var liveGroupKinds = map[string]AggregateFunction{"COUNT": AggregateCount, "SUM": AggregateSum,
	"AVG": AggregateAverage, "MIN": AggregateMin, "MAX": AggregateMax}

// liveGroupsCall is a chart's total per bar, over every matching row.
func (server *Server) liveGroupsCall(request *http.Request, session Session) (any, error) {
	pkg, err := server.livePackage(request, session)
	if err != nil {
		return nil, err
	}
	var body struct {
		BuildID     string          `json:"buildId"`
		Object      string          `json:"object"`
		Kind        string          `json:"kind"`
		Field       string          `json:"field"`
		GroupBy     string          `json:"groupBy"`
		Bucket      string          `json:"bucket"`
		TimeZone    string          `json:"timeZone"`
		Filters     json.RawMessage `json:"filters"`
		FilterLogic string          `json:"filterLogic"`
		Filter      *struct {
			Field string `json:"field"`
			Value string `json:"value"`
		} `json:"filter"`
	}
	if err := readLiveJSON(request, &body); err != nil {
		return nil, uiInvalid("Invalid groups request")
	}
	if _, code := pkg.liveCode(body.BuildID); code == nil {
		return staleAnswer(map[string]any{"groups": []any{}}), nil
	}
	if body.Kind == "" {
		body.Kind = "SUM"
	}
	function, known := liveGroupKinds[strings.ToUpper(body.Kind)]
	_, zoneErr := time.LoadLocation(body.TimeZone)
	if !known || !uiNamePattern.MatchString(body.Object) || !uiNamePattern.MatchString(body.GroupBy) ||
		function != AggregateCount && !uiNamePattern.MatchString(body.Field) || zoneErr != nil ||
		body.Bucket != "" && body.Bucket != "day" && body.Bucket != "week" && body.Bucket != "month" ||
		body.Filter != nil && (!uiNamePattern.MatchString(body.Filter.Field) || len(body.Filter.Value) > 2000) {
		return nil, uiInvalid("Invalid groups request")
	}
	if body.FilterLogic != "" {
		// The page then adds up the rows it holds, as it does without a server.
		return nil, uiInvalid("This chart's filter logic is not available for totals on the Go server")
	}
	filter := &Filter{Operator: FilterAnd}
	if text := string(body.Filters); text != "" && text != "null" {
		if filter, err = uiFilters(text); err != nil {
			return nil, err
		}
	}
	if body.Filter != nil {
		filter.Children = append(filter.Children, &Filter{Operator: FilterEqual, Field: body.Filter.Field, Value: body.Filter.Value})
	}
	column := liveColumn{function: function}
	if function != AggregateCount {
		column.field = body.Field
	}
	_, rows, err := server.liveAggregate(withRequestCache(request.Context()), session, body.Object, filter,
		[]liveColumn{column}, &liveGroup{field: body.GroupBy, bucket: body.Bucket, timeZone: body.TimeZone})
	if err != nil {
		return nil, err
	}
	groups := []any{}
	for _, row := range rows[:min(len(rows), liveMaxGroups)] {
		groups = append(groups, map[string]any{"key": row.key, "value": row.values[0]})
	}
	return map[string]any{"ok": true, "groups": groups, "cut": len(rows) > liveMaxGroups}, nil
}

// bucketStart is the day, week (from Monday) or month a date falls in.
func bucketStart(value Value, group liveGroup) string {
	text := toText(value)
	at, err := time.Parse("2006-01-02", text)
	if err != nil {
		if at, err = time.Parse(time.RFC3339Nano, text); err != nil {
			return ""
		}
		if zone, err := time.LoadLocation(group.timeZone); err == nil {
			at = at.In(zone)
		}
	}
	switch group.bucket {
	case "month":
		at = at.AddDate(0, 0, 1-at.Day())
	case "week":
		at = at.AddDate(0, 0, -(int(at.Weekday())+6)%7)
	}
	return at.Format("2006-01-02")
}
