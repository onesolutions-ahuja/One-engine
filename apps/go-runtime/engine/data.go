package engine

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// Data resolver (step 5). Shared queries from data.json run once,
// merged by the converter; QueryMany runs a page preload together and
// de-duplicates identical shared queries. Postgres mode builds one
// prepared statement per query over the native object table with the
// platform record-access predicate; memory mode evaluates the same
// filter tree in Go for tests and the sample.

type dataService struct {
	core *engineCore
}

func clampLimit(limit int) int {
	if limit <= 0 {
		return 50
	}
	if limit > 100 {
		return 100
	}
	return limit
}

func (service *dataService) Query(ctx context.Context, session Session, query Query) (QueryResult, error) {
	if query.Object == "" {
		return QueryResult{}, &Error{Code: CodeValidation, Message: "Query object is required"}
	}
	if service.core.isSetupObject(query.Object) {
		result, err := service.core.querySetup(ctx, session, query)
		if err != nil {
			return QueryResult{}, err
		}
		return *result, nil
	}
	// Shared-query reuse within one request: an identical q<n>
	// already executed (for example by page preload) is not run
	// again for a GETRECORD/FOREACH/TABLE read carrying its id.
	cache := requestCacheFrom(ctx)
	cacheKey := ""
	if cache != nil && query.ID != "" {
		cacheKey = sharedQueryCacheKey(session, query)
		if cached, ok := cache.lookup(cacheKey, query); ok {
			return cached, nil
		}
	}
	fields := queryFieldNames(query)
	// Formula fields are computed at read, never stored. Load the
	// field rules so requested (or AllFields) formula fields can be
	// computed from the full record before stripping.
	rules, err := service.core.loadObjectRules(ctx, session, query.Object, false)
	if err != nil {
		return QueryResult{}, err
	}
	var wantedFormulas map[string]bool
	if rules != nil && len(rules.formulaFields()) > 0 {
		wantedFormulas = map[string]bool{}
		for _, rule := range rules.formulaFields() {
			if query.AllFields {
				wantedFormulas[rule.api] = true
			}
		}
		for _, field := range fields {
			if rule := rules.fields[field]; rule != nil && rule.dataType == "formula" {
				wantedFormulas[field] = true
			}
		}
		if len(wantedFormulas) == 0 {
			wantedFormulas = nil
		}
	}
	readableFields := fields
	if query.AllFields && rules != nil {
		// AllFields fetches every readable field: readability must be
		// checked for the whole object, not just requested fields,
		// or stripping would drop every stored field.
		readableFields = rules.order
	}
	if wantedFormulas != nil {
		// Dependencies need readability too (unreadable reads null),
		// but only requested fields survive stripping.
		seen := map[string]bool{}
		for _, field := range readableFields {
			seen[field] = true
		}
		for _, field := range rules.order {
			if !seen[field] {
				readableFields = append(readableFields, field)
			}
		}
	}
	// Expression-test filters read record fields directly: check
	// readability for those too, so an unreadable field reads as
	// blank in the test instead of leaking through row presence.
	var expressionFields []string
	if filterHasExpressionTest(query.Filter) {
		expressionFields = expressionFilterFields(query.Filter)
		seen := map[string]bool{}
		for _, field := range readableFields {
			seen[field] = true
		}
		for _, field := range expressionFields {
			if !seen[field] {
				readableFields = append(append([]string{}, readableFields...), field)
				seen[field] = true
			}
		}
	}
	readable, err := service.core.readableFields(ctx, session, query.Object, readableFields)
	if err != nil {
		return QueryResult{}, err
	}
	var result QueryResult
	if len(expressionFields) > 0 || filterHasExpressionTest(query.Filter) {
		result, err = service.scanExpressionFilterCandidates(ctx, session,
			query, fields, rules, readable, expressionFields)
	} else if service.core.postgres() {
		result, err = service.queryPostgres(ctx, session, query, fields)
	} else {
		result, err = service.queryMemory(ctx, session, query)
	}
	if err != nil {
		return QueryResult{}, err
	}
	stripReadable := readable
	if (wantedFormulas != nil || len(expressionFields) > 0) && !query.AllFields {
		stripReadable = map[string]bool{}
		for _, field := range fields {
			stripReadable[field] = readable[field]
		}
		for field := range wantedFormulas {
			stripReadable[field] = readable[field]
		}
	}
	if err := service.core.showEncrypted(ctx, session, query.Object, rules, result.Records...); err != nil {
		return QueryResult{}, err
	}
	for index, record := range result.Records {
		if wantedFormulas != nil {
			if err := service.core.computeFormulaFields(ctx, session, query.Object, rules, record, wantedFormulas, readable); err != nil {
				return QueryResult{}, err
			}
		}
		result.Records[index] = stripUnreadableFields(record, stripReadable)
	}
	if cache != nil && cacheKey != "" {
		cache.store(cacheKey, result)
	}
	return result, nil
}

func queryFieldNames(query Query) []string {
	seen := map[string]bool{}
	var fields []string
	add := func(field string) {
		if field != "" && !seen[field] {
			seen[field] = true
			fields = append(fields, field)
		}
	}
	for _, field := range query.Fields {
		if len(field.RelationshipPath) == 0 {
			add(field.Field)
		}
	}
	if query.AllFields {
		// Field list comes from the record itself; permission
		// stripping uses the union found after fetch in QueryMany
		// page loads. Here AllFields still checks object read.
	}
	return fields
}

func (service *dataService) QueryMany(ctx context.Context, session Session, queries []NamedQuery) (map[string]QueryResult, error) {
	results, failed := service.QueryEach(ctx, session, queries)
	for _, named := range queries {
		if err := failed[named.Name]; err != nil {
			return nil, err
		}
	}
	return results, nil
}

// QueryEach is QueryMany for a page: a query that fails is named with its
// error and the others still give their rows.
func (service *dataService) QueryEach(ctx context.Context, session Session, queries []NamedQuery) (map[string]QueryResult, map[string]error) {
	results := make(map[string]QueryResult, len(queries))
	// De-duplicate identical shared queries: same id and same
	// evaluated filter/sort/limit runs once.
	type outcome struct {
		result QueryResult
		err    error
	}
	unique := map[string][]string{}
	var order []string
	representative := map[string]Query{}
	for _, named := range queries {
		key := named.Query.ID
		if key == "" {
			key = named.Name
		} else {
			encoded, _ := json.Marshal(named.Query)
			key = key + "|" + string(encoded) + "|" + filterFingerprint(named.Query.Filter)
		}
		if _, seen := unique[key]; !seen {
			order = append(order, key)
			representative[key] = named.Query
		}
		unique[key] = append(unique[key], named.Name)
	}
	outcomes := make(map[string]outcome, len(order))
	failed := map[string]error{}
	var wait sync.WaitGroup
	var mu sync.Mutex
	for _, key := range order {
		wait.Add(1)
		go func(key string) {
			defer wait.Done()
			result, err := service.Query(ctx, session, representative[key])
			mu.Lock()
			outcomes[key] = outcome{result: result, err: err}
			mu.Unlock()
		}(key)
	}
	wait.Wait()
	for _, key := range order {
		for _, name := range unique[key] {
			if err := outcomes[key].err; err != nil {
				failed[name] = err
				continue
			}
			results[name] = outcomes[key].result
		}
	}
	return results, failed
}

func (service *dataService) First(ctx context.Context, session Session, object string, criteria []Criterion) (Record, bool, error) {
	filter := &Filter{Operator: FilterAnd}
	for _, criterion := range criteria {
		operator := criterion.Operator
		if operator == "" {
			operator = FilterEqual
		}
		filter.Children = append(filter.Children, &Filter{
			Operator: operator, Field: criterion.Field,
			RelationshipPath: criterion.RelationshipPath, Value: criterion.Value,
		})
	}
	result, err := service.Query(ctx, session, Query{
		Object: object, AllFields: true, Filter: filter, Limit: 1,
	})
	if err != nil {
		return Record{}, false, err
	}
	if len(result.Records) == 0 {
		return Record{}, false, nil
	}
	return result.Records[0], true, nil
}

func (service *dataService) Aggregate(ctx context.Context, session Session, query AggregateQuery) (float64, error) {
	cache := requestCacheFrom(ctx)
	if cache != nil && query.ID != "" {
		key := sharedAggregateCacheKey(session, query)
		if value, ok := cache.lookupAggregate(key); ok {
			// Still permission-checked for this caller.
			if err := service.core.services.Permissions.Require(ctx, session, query.Object, PermissionRead); err != nil {
				return 0, err
			}
			return value, nil
		}
		value, err := service.aggregateUncached(ctx, session, query)
		if err == nil {
			cache.storeAggregate(key, value)
		}
		return value, err
	}
	return service.aggregateUncached(ctx, session, query)
}

func (service *dataService) aggregateUncached(ctx context.Context, session Session, query AggregateQuery) (float64, error) {
	if err := service.core.services.Permissions.Require(ctx, session, query.Object, PermissionRead); err != nil {
		return 0, err
	}
	if service.core.isSetupObject(query.Object) {
		return 0, uiInvalid("Totals are not available for " + query.Object)
	}
	filter := &Filter{Operator: FilterAnd}
	for _, criterion := range query.Criteria {
		operator := criterion.Operator
		if operator == "" {
			operator = FilterEqual
		}
		filter.Children = append(filter.Children, &Filter{
			Operator: operator, Field: criterion.Field,
			RelationshipPath: criterion.RelationshipPath, Value: criterion.Value,
		})
	}
	if service.core.postgres() {
		return service.aggregatePostgres(ctx, session, query, filter)
	}
	result, err := service.queryMemory(ctx, session, Query{
		Object: query.Object, AllFields: true, Filter: filter, Limit: 100,
	})
	if err != nil {
		return 0, err
	}
	// Memory mode aggregates over every matching record, not one page.
	all := service.core.memory.objectRecords(session.tenantID, query.Object)
	var values []float64
	count := 0
	for _, record := range all {
		if !service.core.memoryRecordAllowed(session, query.Object, record, PermissionRead) {
			continue
		}
		if !matchesFilter(record, filter) {
			continue
		}
		count++
		if number, ok := numberValue(record[query.ValueField.Field]); ok {
			values = append(values, number)
		}
	}
	_ = result
	return aggregateValues(query.Function, values, count), nil
}

func aggregateValues(function AggregateFunction, values []float64, count int) float64 {
	switch function {
	case AggregateCount:
		return float64(count)
	case AggregateSum, AggregateAverage:
		total := 0.0
		for _, value := range values {
			total += value
		}
		if function == AggregateAverage {
			if len(values) == 0 {
				return 0
			}
			return total / float64(len(values))
		}
		return total
	case AggregateMin:
		if len(values) == 0 {
			return 0
		}
		minimum := values[0]
		for _, value := range values {
			if value < minimum {
				minimum = value
			}
		}
		return minimum
	case AggregateMax:
		if len(values) == 0 {
			return 0
		}
		maximum := values[0]
		for _, value := range values {
			if value > maximum {
				maximum = value
			}
		}
		return maximum
	}
	return 0
}

func (service *dataService) PicklistValues(ctx context.Context, session Session, object string, field string) ([]string, error) {
	if err := service.core.services.Permissions.Require(ctx, session, object+"."+field, PermissionRead); err != nil {
		return nil, err
	}
	if !service.core.postgres() {
		return []string{}, nil
	}
	rows, err := service.core.querierFor(ctx).query(ctx, `
SELECT p.value FROM md_field_picklist_values p
WHERE p.tenant_id = $1 AND p.object_api = $2 AND p.field_api = $3
  AND NOT EXISTS (SELECT 1 FROM md_field_global_value_sets g
    WHERE g.tenant_id = p.tenant_id AND g.object_api = p.object_api AND g.field_api = p.field_api)
UNION
SELECT v.value FROM md_field_global_value_sets g
JOIN md_global_value_sets s ON s.tenant_id = g.tenant_id AND s.api_name = g.value_set_api
JOIN md_global_value_set_values v ON v.tenant_id = s.tenant_id AND v.value_set_id = s.id
WHERE g.tenant_id = $1 AND g.object_api = $2 AND g.field_api = $3 AND v.active
ORDER BY value`, session.tenantID, object, field)
	if err != nil {
		return nil, err
	}
	values := make([]string, 0, len(rows))
	for _, row := range rows {
		values = append(values, rowString(row, "value"))
	}
	return values, nil
}

// --- memory mode ---

func (service *dataService) queryMemory(ctx context.Context, session Session, query Query) (QueryResult, error) {
	var matched []Record
	for _, record := range service.core.memory.objectRecords(session.tenantID, query.Object) {
		if !service.core.memoryRecordAllowed(session, query.Object, record, PermissionRead) {
			continue
		}
		if query.Search != "" && !recordMatchesSearch(record, query.Search) {
			continue
		}
		if query.Filter != nil && !matchesFilter(record, query.Filter) {
			continue
		}
		matched = append(matched, record)
	}
	sortRecords(matched, query.Sort)
	total := int64(len(matched))
	start := query.Offset
	if query.Cursor != "" {
		if offset, err := decodeCursor(query.Cursor); err == nil {
			start = offset
		}
	}
	if start < 0 {
		start = 0
	}
	if start > len(matched) {
		start = len(matched)
	}
	limit := clampLimit(query.Limit)
	end := start + limit
	if end > len(matched) {
		end = len(matched)
	}
	page := matched[start:end]
	result := QueryResult{Records: page, Total: total}
	if end < len(matched) {
		result.NextCursor = encodeCursor(end)
	}
	if result.Records == nil {
		result.Records = []Record{}
	}
	return result, nil
}

func recordMatchesSearch(record Record, search string) bool {
	needle := strings.ToLower(search)
	for _, value := range record {
		if text, ok := value.(string); ok && strings.Contains(strings.ToLower(text), needle) {
			return true
		}
	}
	return false
}

func sortRecords(records []Record, sorts []SortField) {
	sort.SliceStable(records, func(i, j int) bool {
		for _, sortField := range sorts {
			left := records[i][sortField.Field]
			right := records[j][sortField.Field]
			comparison := compareValues(left, right)
			if comparison != 0 {
				if sortField.Descending {
					return comparison > 0
				}
				return comparison < 0
			}
		}
		leftID, _ := records[i]["Id"].(string)
		rightID, _ := records[j]["Id"].(string)
		return leftID < rightID
	})
}

func encodeCursor(offset int) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.Itoa(offset)))
}

func decodeCursor(cursor string) (int, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(string(decoded))
}

// matchesFilter evaluates a filter tree against one record, with the
// runtime blank rules: not-equal and is-blank match unset fields.
func matchesFilter(record Record, filter *Filter) bool {
	if filter == nil {
		return true
	}
	switch filter.Operator {
	case FilterConstTrue:
		return true
	case FilterConstFalse:
		return false
	case FilterAnd:
		for _, child := range filter.Children {
			if !matchesFilter(record, child) {
				return false
			}
		}
		return true
	case FilterOr:
		for _, child := range filter.Children {
			if matchesFilter(record, child) {
				return true
			}
		}
		return len(filter.Children) == 0
	case FilterNot:
		return filter.Child == nil || !matchesFilter(record, filter.Child)
	}
	value, present := record[filter.Field]
	if len(filter.RelationshipPath) > 0 {
		// One relationship hop in memory mode: the lookup field holds
		// a record or an id; only an embedded record can be read.
		if related, ok := record[filter.RelationshipPath[0]].(Record); ok {
			value, present = related[filter.Field]
		} else if related, ok := record[filter.RelationshipPath[0]].(map[string]any); ok {
			value, present = related[filter.Field]
		} else {
			present = false
		}
	}
	return matchesLeafValue(filter, value, present)
}

// matchesLeafValue applies one leaf operator to an already-resolved
// field value, with the runtime blank rules.
func matchesLeafValue(filter *Filter, value Value, present bool) bool {
	blank := !present || value == nil || value == ""
	switch filter.Operator {
	case FilterIsBlank:
		return blank
	case FilterIsNotBlank:
		return !blank
	case FilterEqual:
		if isBlankValue(filter.Value) {
			return blank
		}
		return present && valuesEqual(value, filter.Value)
	case FilterNotEqual:
		if isBlankValue(filter.Value) {
			return !blank
		}
		return blank || !valuesEqual(value, filter.Value)
	case FilterLess, FilterLessEqual, FilterGreater, FilterGreaterEq:
		if blank {
			return false
		}
		comparison := compareValues(value, filter.Value)
		switch filter.Operator {
		case FilterLess:
			return comparison < 0
		case FilterLessEqual:
			return comparison <= 0
		case FilterGreater:
			return comparison > 0
		default:
			return comparison >= 0
		}
	case FilterContains, FilterStartsWith, FilterMatches:
		text, _ := value.(string)
		needle, _ := filter.Value.(string)
		switch filter.Operator {
		case FilterContains:
			return strings.Contains(strings.ToLower(text), strings.ToLower(needle))
		case FilterStartsWith:
			return strings.HasPrefix(strings.ToLower(text), strings.ToLower(needle))
		default:
			return wildcardMatch(strings.ToLower(needle), strings.ToLower(text))
		}
	case FilterIncludes, FilterExcludes:
		text, _ := value.(string)
		needle, _ := filter.Value.(string)
		found := false
		for _, part := range strings.Split(text, ";") {
			if part == needle {
				found = true
			}
		}
		if filter.Operator == FilterIncludes {
			return found
		}
		return !found
	case FilterIn, FilterIncludesAny:
		options := filter.Values
		if len(options) == 0 {
			if list, ok := filter.Value.([]any); ok {
				options = list
			}
		}
		text, _ := value.(string)
		parts := strings.Split(text, ";")
		for _, option := range options {
			if valuesEqual(value, option) {
				return true
			}
			if filter.Operator == FilterIncludesAny {
				needle, _ := option.(string)
				for _, part := range parts {
					if part == needle {
						return true
					}
				}
			}
		}
		return false
	}
	return false
}

func isBlankValue(value Value) bool {
	return value == nil || value == ""
}

func numberValue(value Value) (float64, bool) {
	switch typed := value.(type) {
	case float64:
		return typed, true
	case float32:
		return float64(typed), true
	case int:
		return float64(typed), true
	case int64:
		return float64(typed), true
	case int32:
		return float64(typed), true
	case json.Number:
		number, err := typed.Float64()
		return number, err == nil
	case string:
		number, err := strconv.ParseFloat(strings.TrimSpace(typed), 64)
		return number, err == nil && strings.TrimSpace(typed) != ""
	case bool:
		if typed {
			return 1, true
		}
		return 0, true
	}
	return 0, false
}

// wildcardMatch is Excel-style matching: * any run, ? one character,
// ~ escapes the next character.
func wildcardMatch(pattern, text string) bool {
	var builder strings.Builder
	builder.WriteString("^")
	runes := []rune(pattern)
	for index := 0; index < len(runes); index++ {
		switch runes[index] {
		case '*':
			builder.WriteString(".*")
		case '?':
			builder.WriteString(".")
		case '~':
			if index+1 < len(runes) {
				index++
				builder.WriteString(regexp.QuoteMeta(string(runes[index])))
			}
		default:
			builder.WriteString(regexp.QuoteMeta(string(runes[index])))
		}
	}
	builder.WriteString("$")
	matched, err := regexp.MatchString(builder.String(), text)
	return err == nil && matched
}
