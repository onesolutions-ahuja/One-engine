package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Postgres data path. Identifiers come only from validated native
// storage metadata (md_native_objects / md_native_fields); every
// value is a bound parameter. Record access uses the platform's own
// fast-path function with the full md_record_access fallback, exactly
// as the record engine lists records today.

type nativeField struct {
	columnName string // empty means the value lives in extras jsonb
	sqlType    string
	dataType   string
	system     bool // md_records system field (Id, OwnerId, ...), not in present_fields
}

type nativeObject struct {
	readAt    time.Time
	tableName string
	fields    map[string]nativeField
	// skipped holds fields whose metadata this runtime cannot use
	// (field name -> reason). One such field must not fail the whole
	// object: it is skipped and logged at load, and only a query or
	// write that actually needs that field fails (skippedFieldError).
	skipped map[string]string
	// columns: rights shown as records have these instead (setuprecords.go).
	columns map[string]nativeField
}

// skippedFieldError is the failure for a query/write that needs a
// field skipped at metadata load, or nil when the field was not
// skipped (truly unknown fields keep their existing validation error).
func (native *nativeObject) skippedFieldError(field string) error {
	if reason, ok := native.skipped[field]; ok {
		return &Error{Code: CodeUnavailable, Field: field,
			Message: "Field " + field + " is unavailable: " + reason}
	}
	return nil
}

var nativeTablePattern = regexp.MustCompile(`^md_object_[a-f0-9]{32}$`)
var nativeColumnPattern = regexp.MustCompile(`^f_[a-f0-9]{32}$`)
var fieldNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
var objectNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)

var nativeSQLTypes = map[string]bool{
	"text": true, "numeric": true, "boolean": true, "uuid": true,
	"date": true, "timestamptz": true, "text[]": true, "double precision[]": true,
}

const nativeMetaFor = 30 * time.Second

func (core *engineCore) nativeMetadata(ctx context.Context, tenantID, object string) (*nativeObject, error) {
	if !objectNamePattern.MatchString(object) {
		return nil, &Error{Code: CodeValidation, Message: "Invalid object name"}
	}
	key := tenantID + "/" + object
	// A field added in App Studio is known here within half a minute.
	if cached, ok := core.nativeMeta.Load(key); ok && time.Since(cached.(*nativeObject).readAt) < nativeMetaFor {
		return cached.(*nativeObject), nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT o.table_name, f.field_api, f.column_name, f.sql_type, f.data_type
FROM md_native_objects o
LEFT JOIN md_native_fields f
  ON f.tenant_id = o.tenant_id AND f.object_api = o.object_api
WHERE o.tenant_id = $1 AND o.object_api = $2
ORDER BY f.field_api`, tenantID, object)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &Error{Code: CodeNotFound, Message: "Object has no native table"}
	}
	native := &nativeObject{readAt: time.Now(), tableName: rowString(rows[0], "table_name"),
		fields: map[string]nativeField{}, skipped: map[string]string{}}
	if !nativeTablePattern.MatchString(native.tableName) {
		return nil, &Error{Code: CodeUnavailable, Message: "Native table metadata is invalid"}
	}
	for _, row := range rows {
		field := rowString(row, "field_api")
		if field == "" {
			continue
		}
		column := rowString(row, "column_name")
		sqlType := rowString(row, "sql_type")
		// One field with metadata this runtime does not understand
		// (a new sql_type, an unexpected column name, ...) is skipped
		// and logged, never a 503 for the whole object. Queries that
		// do not need the field keep working; one that does fails
		// with the reason via skippedFieldError.
		reason := ""
		switch {
		case !fieldNamePattern.MatchString(field):
			reason = "invalid field name in native metadata"
		case !nativeSQLTypes[sqlType]:
			reason = fmt.Sprintf("unsupported native sql_type %q", sqlType)
		case column != "" && !nativeColumnPattern.MatchString(column):
			reason = fmt.Sprintf("unexpected native column name %q", column)
		}
		if reason != "" {
			native.skipped[field] = reason
			log.Printf("go-runtime: skipping native field tenant=%s object=%s field=%s sql_type=%q column=%q: %s",
				tenantID, object, field, sqlType, column, reason)
			continue
		}
		native.fields[field] = nativeField{
			columnName: column, sqlType: sqlType, dataType: rowString(row, "data_type"),
		}
	}
	core.nativeMeta.Store(key, native)
	return native, nil
}

// systemFieldExpressions are the md_records system fields every
// object has (assembleRecord's shape), readable in filters, sorts
// and aggregates even though they are not native fields: criteria
// such as COUNTIFS(StaffMember, Id, ...) filter on Id.
var systemFieldExpressions = map[string]struct {
	expression string
	sqlType    string
}{
	"Id":               {"r.id", "uuid"},
	"CreatedAt":        {"r.created_at", "timestamptz"},
	"CreatedDate":      {"r.created_at", "timestamptz"},
	"LastModifiedDate": {"r.updated_at", "timestamptz"},
	"OwnerId":          {"COALESCE(r.owner_id, r.owner_queue_id)", "uuid"},
	"RecordTypeId":     {"r.record_type_id", "uuid"},
	"IsDeleted":        {"r.is_deleted", "boolean"},
}

// fieldExpression is the SQL expression reading one field from the
// native row alias nr, with the runtime's guarded casts for extras.
func (native *nativeObject) fieldExpression(field string) (string, nativeField, bool) {
	if native.columns != nil {
		meta, ok := native.columns[field]
		return meta.columnName, meta, ok
	}
	meta, ok := native.fields[field]
	if !ok {
		if system, isSystem := systemFieldExpressions[field]; isSystem {
			return system.expression, nativeField{sqlType: system.sqlType, system: true}, true
		}
		return "", meta, false
	}
	if meta.columnName != "" {
		return fmt.Sprintf(`nr.%q`, meta.columnName), meta, true
	}
	text := fmt.Sprintf(`(nr.extras->>'%s')`, field)
	switch meta.sqlType {
	case "numeric":
		return fmt.Sprintf(`CASE WHEN %s ~ '^\s*-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$' THEN %s::numeric END`, text, text), meta, true
	case "date", "timestamptz":
		return fmt.Sprintf(`CASE WHEN %s ~ '^\d{4}-\d{2}-\d{2}' THEN %s::%s END`, text, text, meta.sqlType), meta, true
	case "boolean":
		return fmt.Sprintf(`CASE WHEN %s IN ('true','false') THEN %s::boolean END`, text, text), meta, true
	case "uuid":
		return fmt.Sprintf(`CASE WHEN %s ~ '^[0-9a-fA-F-]{36}$' THEN %s::uuid END`, text, text), meta, true
	case "text[]", "double precision[]":
		jsonValue := fmt.Sprintf(`(nr.extras->'%s')`, field)
		return fmt.Sprintf(`CASE WHEN %s IS NULL OR jsonb_typeof(%s) = 'null' THEN NULL ELSE ARRAY(SELECT jsonb_array_elements_text(%s))::%s END`,
			jsonValue, jsonValue, jsonValue, meta.sqlType), meta, true
	default:
		return fmt.Sprintf(`NULLIF(%s, '')`, text), meta, true
	}
}

// readText is what md_record_field answers for a field of the object's own, for
// a row of its table under this alias; "" when the function has to be asked.
func (native *nativeObject) readText(alias, field string) string {
	if native == nil || native.columns != nil || !nativeTablePattern.MatchString(native.tableName) || !fieldNamePattern.MatchString(field) {
		return ""
	}
	meta, ok := native.fields[field]
	if !ok || field == "Id" || field == "OwnerId" || field == "RecordTypeId" {
		return ""
	}
	value := fmt.Sprintf(`%s.extras->>'%s'`, alias, field)
	if meta.columnName != "" {
		value = fmt.Sprintf(`%s.%q::text`, alias, meta.columnName)
	}
	return fmt.Sprintf(`(CASE WHEN '%s' = ANY(%s.present_fields) THEN %s END)`, field, alias, value)
}

// textExpression reads one field as text, as nativeValueSql(..., true) does.
func (native *nativeObject) textExpression(field string) (string, bool) {
	meta, ok := native.fields[field]
	if !ok {
		system, isSystem := systemFieldExpressions[field]
		return system.expression + "::text", isSystem
	}
	if meta.columnName != "" {
		return fmt.Sprintf(`nr.%q::text`, meta.columnName), true
	}
	return fmt.Sprintf(`(nr.extras->>'%s')`, field), true
}

// sqlBuilder accumulates bound parameters.
type sqlBuilder struct {
	args []any
}

func (builder *sqlBuilder) bind(value any) string {
	builder.args = append(builder.args, value)
	return "$" + strconv.Itoa(len(builder.args))
}

// filterSQL turns a filter tree into a predicate over md_records r
// joined to native nr. Relationship hops read through the platform
// md_record_field helper.
func (native *nativeObject) filterSQL(filter *Filter, builder *sqlBuilder, tenantID string) (string, error) {
	if filter == nil {
		return "true", nil
	}
	switch filter.Operator {
	case FilterConstTrue:
		return "true", nil
	case FilterConstFalse:
		return "false", nil
	case FilterExpressionTest:
		// Query relaxes expression-tests before candidate selection
		// and evaluates them per record; reaching SQL means a caller
		// bypassed that (an aggregate filter), so fail clearly.
		return "", &Error{Code: CodeUnavailable,
			Message: "Expression-test filters are evaluated per record by the data resolver, not in SQL"}
	case FilterAnd, FilterOr:
		if len(filter.Children) == 0 {
			return "true", nil
		}
		joiner := " AND "
		if filter.Operator == FilterOr {
			joiner = " OR "
		}
		parts := make([]string, 0, len(filter.Children))
		for _, child := range filter.Children {
			part, err := native.filterSQL(child, builder, tenantID)
			if err != nil {
				return "", err
			}
			parts = append(parts, "("+part+")")
		}
		return strings.Join(parts, joiner), nil
	case FilterNot:
		if filter.Child == nil {
			return "true", nil
		}
		part, err := native.filterSQL(filter.Child, builder, tenantID)
		if err != nil {
			return "", err
		}
		return "NOT (" + part + ")", nil
	}
	expression, meta, ok := native.leafExpression(filter, builder, tenantID)
	if !ok {
		if err := native.skippedFieldError(filter.Field); err != nil {
			return "", err
		}
		return "", &Error{Code: CodeValidation, Message: "Unknown field " + filter.Field, Field: filter.Field}
	}
	present := fmt.Sprintf(`'%s' = ANY(nr.present_fields)`, filter.Field)
	if len(filter.RelationshipPath) > 0 || meta.system {
		// System fields are never in present_fields; blank means
		// the md_records column itself is null (Id never is).
		present = expression + " IS NOT NULL"
	}
	switch filter.Operator {
	case FilterIsBlank:
		return "NOT (" + present + ")", nil
	case FilterIsNotBlank:
		return present, nil
	}
	// A value that is no id, number or date where the field holds one equals
	// no record (web: "none" in a drop-down); it is not a database error.
	if !blankOperatorValue(filter) && !valueFits(filter.Value, meta) {
		switch filter.Operator {
		case FilterEqual, FilterLess, FilterLessEqual, FilterGreater, FilterGreaterEq:
			return "false", nil
		case FilterNotEqual:
			return "true", nil
		}
	}
	// A plain day on a Date/Time field is the whole day in UTC, as in the
	// main server (QueryBuilder.ts): "= today" is every time of today.
	if day, ok := filter.Value.(string); ok && meta.sqlType == "timestamptz" && wholeDayText.MatchString(day) {
		// Bound only where used: Postgres refuses a parameter nobody reads.
		start := func() string { return "(" + builder.bind(day) + "::date)::timestamp AT TIME ZONE 'UTC'" }
		end := func() string { return "(" + builder.bind(day) + "::date + 1)::timestamp AT TIME ZONE 'UTC'" }
		switch filter.Operator {
		case FilterEqual:
			return fmt.Sprintf("(%s >= %s AND %s < %s)", expression, start(), expression, end()), nil
		case FilterNotEqual:
			return fmt.Sprintf("(NOT (%s) OR %s < %s OR %s >= %s)", present, expression, start(), expression, end()), nil
		case FilterLess:
			return fmt.Sprintf("%s < %s", expression, start()), nil
		case FilterLessEqual:
			return fmt.Sprintf("%s < %s", expression, end()), nil
		case FilterGreater:
			return fmt.Sprintf("%s >= %s", expression, end()), nil
		case FilterGreaterEq:
			return fmt.Sprintf("%s >= %s", expression, start()), nil
		}
	}
	switch filter.Operator {
	case FilterEqual:
		if isBlankValue(filter.Value) {
			return "NOT (" + present + ")", nil
		}
		return fmt.Sprintf("%s = %s", expression, builder.bindTyped(filter.Value, meta)), nil
	case FilterNotEqual:
		if isBlankValue(filter.Value) {
			return present, nil
		}
		return fmt.Sprintf("(NOT (%s) OR %s <> %s)", present, expression, builder.bindTyped(filter.Value, meta)), nil
	case FilterLess:
		return fmt.Sprintf("%s < %s", expression, builder.bindTyped(filter.Value, meta)), nil
	case FilterLessEqual:
		return fmt.Sprintf("%s <= %s", expression, builder.bindTyped(filter.Value, meta)), nil
	case FilterGreater:
		return fmt.Sprintf("%s > %s", expression, builder.bindTyped(filter.Value, meta)), nil
	case FilterGreaterEq:
		return fmt.Sprintf("%s >= %s", expression, builder.bindTyped(filter.Value, meta)), nil
	case FilterContains:
		return fmt.Sprintf("%s::text ILIKE %s", expression, builder.bind("%"+escapeLike(fmt.Sprint(filter.Value))+"%")), nil
	case FilterStartsWith:
		return fmt.Sprintf("%s::text ILIKE %s", expression, builder.bind(escapeLike(fmt.Sprint(filter.Value))+"%")), nil
	case FilterMatches:
		return fmt.Sprintf("%s::text ILIKE %s ESCAPE '~'", expression, builder.bind(excelWildcardToLike(fmt.Sprint(filter.Value)))), nil
	case FilterIncludes, FilterExcludes:
		predicate := fmt.Sprintf("EXISTS (SELECT 1 FROM md_record_multi_values mv WHERE mv.tenant_id = %s AND mv.record_id = r.id AND mv.field_api = %s AND mv.value = %s)",
			builder.bind(tenantID), builder.bind(filter.Field), builder.bind(fmt.Sprint(filter.Value)))
		if filter.Operator == FilterExcludes {
			return "NOT " + predicate, nil
		}
		return predicate, nil
	case FilterIn, FilterIncludesAny:
		options := filter.Values
		if len(options) == 0 {
			if list, ok := filter.Value.([]any); ok {
				options = list
			}
		}
		if len(options) == 0 {
			return "false", nil
		}
		if filter.Operator == FilterIncludesAny {
			texts := make([]string, len(options))
			for index, option := range options {
				texts[index] = fmt.Sprint(option)
			}
			return fmt.Sprintf("EXISTS (SELECT 1 FROM md_record_multi_values mv WHERE mv.tenant_id = %s AND mv.record_id = r.id AND mv.field_api = %s AND mv.value = ANY(%s::text[]))",
				builder.bind(tenantID), builder.bind(filter.Field), builder.bind(texts)), nil
		}
		placeholders := make([]string, 0, len(options))
		for _, option := range options {
			if valueFits(option, meta) {
				placeholders = append(placeholders, builder.bindTyped(option, meta))
			}
		}
		if len(placeholders) == 0 {
			return "false", nil
		}
		return fmt.Sprintf("%s IN (%s)", expression, strings.Join(placeholders, ", ")), nil
	}
	return "", &Error{Code: CodeValidation, Message: "Unsupported filter operator " + string(filter.Operator)}
}

// typeRelatedFilters copies a filter with the type of every field it reads
// through a lookup (Basket.Total). One it cannot tell stays text.
func (core *engineCore) typeRelatedFilters(ctx context.Context, session Session, object string, filter *Filter) (*Filter, error) {
	if filter == nil {
		return nil, nil
	}
	typed := *filter
	if filter.Child != nil {
		child, err := core.typeRelatedFilters(ctx, session, object, filter.Child)
		if err != nil {
			return nil, err
		}
		typed.Child = child
	}
	typed.Children = nil
	for _, one := range filter.Children {
		child, err := core.typeRelatedFilters(ctx, session, object, one)
		if err != nil {
			return nil, err
		}
		typed.Children = append(typed.Children, child)
	}
	if len(filter.RelationshipPath) == 0 {
		return &typed, nil
	}
	rules, err := core.loadObjectRules(ctx, session, object, false)
	if err != nil {
		return nil, err
	}
	if rules == nil || rules.fields[filter.RelationshipPath[0]] == nil {
		return &typed, nil
	}
	related := rules.fields[filter.RelationshipPath[0]].relatedObject
	if related == "" {
		return &typed, nil
	}
	relatedRules, err := core.loadObjectRules(ctx, session, related, false)
	if err != nil {
		return nil, err
	}
	if native, err := core.nativeMetadata(ctx, session.tenantID, related); err == nil {
		typed.related = native
	}
	if relatedRules != nil && relatedRules.fields[filter.Field] != nil {
		switch relatedRules.fields[filter.Field].dataType {
		case "number", "currency", "percent":
			typed.relatedType = "numeric"
		case "boolean":
			typed.relatedType = "boolean"
		case "date":
			typed.relatedType = "date"
		case "datetime":
			typed.relatedType = "timestamptz"
		}
	}
	return &typed, nil
}

func (native *nativeObject) leafExpression(filter *Filter, builder *sqlBuilder, tenantID string) (string, nativeField, bool) {
	if len(filter.RelationshipPath) > 0 {
		lookup := filter.RelationshipPath[0]
		if !fieldNamePattern.MatchString(lookup) || !fieldNamePattern.MatchString(filter.Field) {
			return "", nativeField{}, false
		}
		// md_record_field(tenant, record, field) is the platform's
		// own field reader; the related record id comes from the
		// lookup field, then its field is read the same way. The
		// cast is guarded, as the main runtime guards its related
		// reads with a uuid test: a lookup holding a code instead of
		// a record id (ProductLocation.Location = "STORE1") reads
		// as blank, not as a 500 invalid-uuid cast.
		expression := ""
		// The same read, written into the statement: the function finds the table and
		// runs a statement of its own for every row (1.4 s over 360 invoice lines on a till).
		if link, value := native.readText("nr", lookup), filter.related.readText("rv", filter.Field); link != "" && value != "" {
			expression = fmt.Sprintf(`(SELECT %s FROM %q rv WHERE rv.tenant_id = %s AND rv.id = CASE WHEN %s ~ '^[0-9a-fA-F-]{36}$' THEN (%s)::uuid END)`,
				value, filter.related.tableName, builder.bind(tenantID), link, link)
		} else {
			expression = fmt.Sprintf(
				"md_record_field(%s, CASE WHEN md_record_field(%s, r.id, %s) ~ '^[0-9a-fA-F-]{36}$' THEN md_record_field(%s, r.id, %s)::uuid END, %s)",
				builder.bind(tenantID), builder.bind(tenantID), builder.bind(lookup),
				builder.bind(tenantID), builder.bind(lookup), builder.bind(filter.Field))
		}
		switch filter.relatedType {
		case "numeric", "boolean", "date", "timestamptz":
			// Compared as what it is: 10 is more than 9, not less.
			return "NULLIF(" + expression + ", '')::" + filter.relatedType, nativeField{sqlType: filter.relatedType}, true
		}
		return expression, nativeField{sqlType: "text"}, true
	}
	return native.fieldExpression(filter.Field)
}

func (builder *sqlBuilder) bindTyped(value Value, meta nativeField) string {
	placeholder := builder.bind(databaseValue(value, meta))
	if meta.sqlType != "" {
		// Always cast: an untyped parameter inside to_jsonb() is a
		// polymorphic unknown and Postgres refuses it.
		return placeholder + "::" + meta.sqlType
	}
	return placeholder + "::text"
}

// blankOperatorValue: "= blank" and "<> blank" have their own meaning.
func blankOperatorValue(filter *Filter) bool {
	return isBlankValue(filter.Value) &&
		(filter.Operator == FilterEqual || filter.Operator == FilterNotEqual)
}

var (
	uuidText = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	dateText = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)

	wholeDayText = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// valueFits reports whether the database can read the value as the field's type.
func valueFits(value Value, meta nativeField) bool {
	switch meta.sqlType {
	case "uuid":
		return uuidText.MatchString(strings.TrimSpace(fmt.Sprint(value)))
	case "numeric":
		_, ok := numberValue(value)
		return ok
	case "date", "timestamptz":
		return dateText.MatchString(strings.TrimSpace(fmt.Sprint(value)))
	}
	return true
}

func databaseValue(value Value, meta nativeField) any {
	switch meta.sqlType {
	case "numeric":
		if number, ok := numberValue(value); ok {
			return strconv.FormatFloat(number, 'f', -1, 64)
		}
		return fmt.Sprint(value)
	case "boolean":
		if boolean, ok := value.(bool); ok {
			return boolean
		}
		return fmt.Sprint(value) == "true"
	case "text[]", "double precision[]":
		return value
	default:
		if text, ok := value.(string); ok {
			return text
		}
		return fmt.Sprint(value)
	}
}

func escapeLike(text string) string {
	replacer := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return replacer.Replace(text)
}

func excelWildcardToLike(pattern string) string {
	var builder strings.Builder
	runes := []rune(pattern)
	for index := 0; index < len(runes); index++ {
		switch runes[index] {
		case '*':
			builder.WriteByte('%')
		case '?':
			builder.WriteByte('_')
		case '~':
			// ~* ~? ~~ are the characters themselves, and so is a ~ alone.
			builder.WriteString("~")
			if index+1 < len(runes) && strings.ContainsRune("*?~", runes[index+1]) {
				index++
			}
			builder.WriteRune(runes[index])
		case '%', '_':
			builder.WriteByte('~')
			builder.WriteRune(runes[index])
		default:
			builder.WriteRune(runes[index])
		}
	}
	return builder.String()
}

// recordAccess is the record engine's read predicate (decidedRecordAccess in
// record-access-fast.ts). md_object_access_fast is asked once per user and
// object, not per row, and so are the object's record types: the main server
// asks md_rbac_allowed for the type of every row, which made a list of 2,000
// records take a quarter of a second. A type the object does not define is
// still asked row by row, so the answer is the same.
func (core *engineCore) recordAccess(ctx context.Context, builder *sqlBuilder, session Session, object string) (string, error) {
	return core.rowAccess(ctx, session, object, "r", builder.bind(session.tenantID), builder.bind(session.userID), builder.bind)
}

// rowAccess: recordAccess for the rows under this alias (rel: the records a
// lookup points at, relatedRecordAccess in record-access-fast.ts). text writes
// the object's name into the statement.
func (core *engineCore) rowAccess(ctx context.Context, session Session, object, alias, tenant, user string, text func(any) string) (string, error) {
	fast, err := core.objectAccessFast(ctx, session.tenantID, session.userID, object, PermissionRead)
	if err != nil {
		return "", err
	}
	if !fast {
		return fmt.Sprintf(`md_record_access(%s, %s, %s.id, 'read')`, tenant, user, alias), nil
	}
	types := fmt.Sprintf(`SELECT k.record_type_id FROM md_object_record_types k WHERE k.tenant_id = %s AND k.object_api = %s`,
		tenant, text(object))
	allowed := func(typeID string) string {
		return fmt.Sprintf(`md_rbac_allowed(%s, %s, 'RecordType:' || %s || '.' || %s, 'read')`, tenant, user, text(object), typeID)
	}
	row := alias + ".record_type_id"
	return fmt.Sprintf(`(%s IS NULL OR %s = ANY(ARRAY(%s AND %s))
  OR (%s <> ALL(ARRAY(%s)) AND %s))`, row, row, types, allowed("k.record_type_id"), row, types, allowed(row)), nil
}

// objectAccessFast asks the platform fast-path function once for
// this user, object and action.
func (core *engineCore) objectAccessFast(ctx context.Context, tenantID, userID, object string, action PermissionAction) (bool, error) {
	key := tenantID + "/" + userID + "/fast:" + object + "/" + string(action)
	if fast, ok := core.cachedDecision(key); ok {
		return fast, nil
	}
	round := core.decisionRound()
	rows, err := core.querierFor(ctx).query(ctx,
		`SELECT md_object_access_fast($1, $2, $3, $4) AS fast`, tenantID, userID, object, string(action))
	if err != nil {
		return false, err
	}
	if len(rows) == 0 {
		return false, nil
	}
	fast, _ := rows[0]["fast"].(bool)
	core.storeDecision(key, fast, round)
	return fast, nil
}

func (service *dataService) queryPostgres(ctx context.Context, session Session, query Query, fields []string) (QueryResult, error) {
	native, err := service.core.nativeMetadata(ctx, session.tenantID, query.Object)
	if err != nil {
		return QueryResult{}, err
	}
	// An explicitly requested field that was skipped at metadata
	// load fails here with the reason, instead of silently coming
	// back missing. (Formula fields are not in native metadata and
	// are not skipped, so they pass through to be computed.)
	for _, field := range fields {
		if err := native.skippedFieldError(field); err != nil {
			return QueryResult{}, err
		}
	}
	builder := &sqlBuilder{}
	tenantParam := builder.bind(session.tenantID)
	objectParam := builder.bind(query.Object)
	typedFilter, err := service.core.typeRelatedFilters(ctx, session, query.Object, query.Filter)
	if err != nil {
		return QueryResult{}, err
	}
	filterPredicate, err := native.filterSQL(typedFilter, builder, session.tenantID)
	if err != nil {
		return QueryResult{}, err
	}
	accessPredicate, err := service.core.recordAccess(ctx, builder, session, query.Object)
	if err != nil {
		return QueryResult{}, err
	}
	searchPredicate := "true"
	if query.Search != "" {
		// Search runs over configured search fields only, as today.
		searchPredicate = fmt.Sprintf(`EXISTS (SELECT 1 FROM md_search_layout_fields sf
  WHERE sf.tenant_id = %s AND sf.object_api = %s) AND nr.extras::text ILIKE %s`,
			builder.bind(session.tenantID), builder.bind(query.Object),
			builder.bind("%"+escapeLike(query.Search)+"%"))
	}
	orderBy := "r.created_at ASC, r.id ASC"
	if len(query.Sort) > 0 {
		parts := make([]string, 0, len(query.Sort)+1)
		for _, sortField := range query.Sort {
			expression, meta, ok := native.fieldExpression(sortField.Field)
			if !ok {
				if err := native.skippedFieldError(sortField.Field); err != nil {
					return QueryResult{}, err
				}
				return QueryResult{}, &Error{Code: CodeValidation, Message: "Unknown sort field " + sortField.Field}
			}
			if meta.sqlType == "text" {
				expression = "lower(" + expression + "::text)"
			}
			direction := "ASC"
			if sortField.Descending {
				direction = "DESC"
			}
			parts = append(parts, expression+" "+direction+" NULLS LAST")
		}
		parts = append(parts, "r.id ASC")
		orderBy = strings.Join(parts, ", ")
	}
	limit := clampLimit(query.Limit)
	offset := query.Offset
	if query.Cursor != "" {
		if decoded, err := decodeCursor(query.Cursor); err == nil {
			offset = decoded
		}
	}
	if offset < 0 {
		offset = 0
	}
	columns := native.selectColumns()
	sql := fmt.Sprintf(`
WITH authorized AS MATERIALIZED (
  SELECT r.id FROM md_records r
  JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
  WHERE r.tenant_id = %s AND r.object_api = %s
    AND r.is_deleted = false AND nr.is_deleted = false
    AND (%s) AND (%s) AND (%s)
), totals AS (SELECT count(*) AS total_count FROM authorized)
SELECT totals.total_count, r.id, r.created_at, r.updated_at,
  COALESCE(r.owner_id, r.owner_queue_id) AS owner_id, r.record_type_id,
  nr.extras, nr.present_fields %s
FROM totals
LEFT JOIN (
  SELECT a.id FROM authorized a
  JOIN md_records r ON r.tenant_id = %s AND r.object_api = %s AND r.id = a.id
  JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
  ORDER BY %s LIMIT %s OFFSET %s
) page ON true
LEFT JOIN md_records r ON r.tenant_id = %s AND r.object_api = %s AND r.id = page.id
LEFT JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
ORDER BY %s`,
		native.tableName, tenantParam, objectParam, filterPredicate, accessPredicate, searchPredicate,
		columns, tenantParam, objectParam, native.tableName, orderBy,
		builder.bind(limit), builder.bind(offset),
		tenantParam, objectParam, native.tableName, orderBy)
	rows, err := service.core.querierFor(ctx).query(ctx, sql, builder.args...)
	if err != nil {
		return QueryResult{}, err
	}
	result := QueryResult{Records: []Record{}}
	for _, row := range rows {
		result.Total = rowInt(row, "total_count")
		if row["id"] == nil {
			continue
		}
		result.Records = append(result.Records, native.assembleRecord(row))
	}
	if offset+len(result.Records) < int(result.Total) {
		result.NextCursor = encodeCursor(offset + len(result.Records))
	}
	return result, nil
}

// selectColumns lists typed columns aliased by field name.
func (native *nativeObject) selectColumns() string {
	var parts []string
	for field, meta := range native.fields {
		if meta.columnName != "" {
			parts = append(parts, fmt.Sprintf(`, nr.%q AS %q`, meta.columnName, "field:"+field))
		}
	}
	return strings.Join(parts, "")
}

// assembleRecord rebuilds the runtime record shape: system fields
// plus present fields only. Absent stays absent.
func (native *nativeObject) assembleRecord(row map[string]any) Record {
	record := Record{"Id": rowString(row, "id")}
	if createdAt, ok := row["created_at"].(time.Time); ok {
		record["CreatedAt"] = createdAt.UTC().Format(storedTime)
	}
	if updatedAt, ok := row["updated_at"].(time.Time); ok {
		record["LastModifiedDate"] = updatedAt.UTC().Format(storedTime)
	}
	if owner := rowString(row, "owner_id"); owner != "" {
		record["OwnerId"] = owner
	}
	if recordType := rowString(row, "record_type_id"); recordType != "" {
		record["RecordTypeId"] = recordType
	}
	present := map[string]bool{}
	switch values := row["present_fields"].(type) {
	case []string:
		for _, field := range values {
			present[field] = true
		}
	case []any:
		for _, value := range values {
			if field, ok := value.(string); ok {
				present[field] = true
			}
		}
	}
	extras := map[string]any{}
	switch raw := row["extras"].(type) {
	case []byte:
		_ = json.Unmarshal(raw, &extras)
	case map[string]any:
		extras = raw
	case string:
		_ = json.Unmarshal([]byte(raw), &extras)
	}
	for field := range present {
		meta, known := native.fields[field]
		value, found := extras[field]
		if known && meta.columnName != "" {
			if value, found = row["field:"+field]; !found || value == nil {
				continue
			}
			value = normalizeFieldValue(value, meta)
		}
		if meta.dataType == "geolocation" || meta.dataType == "address" {
			value, _ = compoundValue(meta.dataType, value)
		}
		if found {
			record[field] = value
		}
	}
	return record
}

// storedTime is how the platform hands out a stored time.
const storedTime = "2006-01-02T15:04:05.000Z"

func normalizeFieldValue(value any, meta nativeField) Value {
	switch typed := value.(type) {
	case time.Time:
		if meta.sqlType == "date" {
			return typed.Format("2006-01-02")
		}
		return typed.UTC().Format(storedTime)
	case []byte:
		return string(typed)
	default:
		return value
	}
}

func (service *dataService) aggregatePostgres(ctx context.Context, session Session, query AggregateQuery, filter *Filter) (float64, error) {
	native, err := service.core.nativeMetadata(ctx, session.tenantID, query.Object)
	if err != nil {
		return 0, err
	}
	builder := &sqlBuilder{}
	tenantParam := builder.bind(session.tenantID)
	objectParam := builder.bind(query.Object)
	filter, err = service.core.typeRelatedFilters(ctx, session, query.Object, filter)
	if err != nil {
		return 0, err
	}
	filterPredicate, err := native.filterSQL(filter, builder, session.tenantID)
	if err != nil {
		return 0, err
	}
	accessPredicate, err := service.core.recordAccess(ctx, builder, session, query.Object)
	if err != nil {
		return 0, err
	}
	aggregate := "count(*)"
	if query.Function != AggregateCount {
		expression, _, ok := native.fieldExpression(query.ValueField.Field)
		if !ok {
			if err := native.skippedFieldError(query.ValueField.Field); err != nil {
				return 0, err
			}
			return 0, &Error{Code: CodeValidation, Message: "Unknown aggregate field " + query.ValueField.Field}
		}
		function := map[AggregateFunction]string{
			AggregateSum: "sum", AggregateAverage: "avg",
			AggregateMin: "min", AggregateMax: "max",
		}[query.Function]
		aggregate = fmt.Sprintf("COALESCE(%s((%s)::numeric), 0)", function, expression)
	}
	sql := fmt.Sprintf(`
SELECT %s AS value FROM md_records r
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s
  AND r.is_deleted = false AND nr.is_deleted = false
  AND (%s) AND (%s)`,
		aggregate, native.tableName, tenantParam, objectParam, filterPredicate, accessPredicate)
	rows, err := service.core.querierFor(ctx).query(ctx, sql, builder.args...)
	if err != nil {
		return 0, err
	}
	if len(rows) == 0 {
		return 0, nil
	}
	number, _ := numberValue(rows[0]["value"])
	if text, ok := rows[0]["value"].(string); ok {
		number, _ = strconv.ParseFloat(text, 64)
	}
	return number, nil
}
