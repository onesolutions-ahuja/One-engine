package engine

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Report runner, copying report-runner.ts. Every record read goes
// through the engine Data service (the signed-in person's Object,
// field and record access), paging 100 at a time. Main groups and
// totals in the database; here grouped totals are computed in Go
// over the fetched matching records, bounded by reportScanCap: a
// grouped report matching more records fails clearly rather than
// returning wrong totals. Table totals use Data.Aggregate over all
// matching records (exact, no cap) unless the column is a formula
// field or a system-date/Id filter forces a scan, which is capped
// the same way.

type ReportResultColumn struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Type  string `json:"type"` // text | number | date | datetime | boolean
	Block int    `json:"block"`
}

type reportResultRange struct {
	Preset string `json:"preset"`
	From   string `json:"from"`
	To     string `json:"to"`
}

// ReportResult copies the main ReportResult shape. Levels is set
// only for pivot reports; subtotal rows carry _subtotal = level.
type ReportResult struct {
	Name       string               `json:"name"`
	Label      string               `json:"label"`
	Kind       string               `json:"kind"`
	ShowAs     string               `json:"showAs"`
	Columns    []ReportResultColumn `json:"columns"`
	Rows       []map[string]any     `json:"rows"`
	Totals     map[string]any       `json:"totals"`
	Total      int                  `json:"total"`
	Cut        bool                 `json:"cut"`
	Range      reportResultRange    `json:"range"`
	Inputs     map[string]string    `json:"inputs"`
	ShowTotals bool                 `json:"showTotals"`
	Levels     *int                 `json:"levels,omitempty"`
}

func reportFail(message string) error {
	return &Error{Code: CodeValidation, Message: message}
}

/* ---------------- dates (report-runner.ts) ---------------- */

var reportDatePresets = map[string]bool{
	"all": true, "today": true, "yesterday": true, "this_week": true,
	"last_week": true, "this_month": true, "last_month": true,
	"this_year": true, "last_year": true, "last_7_days": true,
	"last_30_days": true, "custom": true,
}

func parseYMD(text string) (int, int, int) {
	parts := strings.Split(text, "-")
	if len(parts) != 3 {
		return 0, 0, 0
	}
	year, _ := strconv.Atoi(parts[0])
	month, _ := strconv.Atoi(parts[1])
	day, _ := strconv.Atoi(parts[2])
	return year, month, day
}

func formatYMD(date time.Time) string { return date.Format("2006-01-02") }

func addReportDays(text string, days int) string {
	year, month, day := parseYMD(text)
	return formatYMD(time.Date(year, time.Month(month), day+days, 0, 0, 0, 0, time.UTC))
}

func addReportMonths(text string, months int) string {
	year, month, _ := parseYMD(text)
	return formatYMD(time.Date(year, time.Month(month+months), 1, 0, 0, 0, 0, time.UTC))
}

// reportDateRange is the preset range as [from, to) local dates;
// nil range means all dates. Copies reportDateRange().
func reportDateRange(preset, from, to string, location *time.Location, now time.Time) (string, string, bool, error) {
	today := now.In(location).Format("2006-01-02")
	year, month, day := parseYMD(today)
	weekday := (int(time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC).Weekday()) + 6) % 7
	monday := addReportDays(today, -weekday)
	monthStart := today[:8] + "01"
	yearStart := today[:5] + "01-01"
	switch preset {
	case "all":
		return "", "", false, nil
	case "today":
		return today, addReportDays(today, 1), true, nil
	case "yesterday":
		return addReportDays(today, -1), today, true, nil
	case "this_week":
		return monday, addReportDays(monday, 7), true, nil
	case "last_week":
		return addReportDays(monday, -7), monday, true, nil
	case "this_month":
		return monthStart, addReportMonths(monthStart, 1), true, nil
	case "last_month":
		return addReportMonths(monthStart, -1), monthStart, true, nil
	case "this_year":
		return yearStart, addReportMonths(yearStart, 12), true, nil
	case "last_year":
		return addReportMonths(yearStart, -12), yearStart, true, nil
	case "last_7_days":
		return addReportDays(today, -6), addReportDays(today, 1), true, nil
	case "last_30_days":
		return addReportDays(today, -29), addReportDays(today, 1), true, nil
	case "custom":
		if from == "" && to == "" {
			return "", "", false, nil
		}
		if from != "" && to != "" && from > to {
			return "", "", false, reportFail("The From date is after the To date")
		}
		end := ""
		if to != "" {
			end = addReportDays(to, 1)
		}
		return from, end, true, nil
	}
	return "", "", false, nil
}

// zonedMidnight is the instant local midnight of date starts in
// location, as ISO (daylight saving safe), copying zonedMidnight().
func zonedMidnight(date string, location *time.Location) string {
	year, month, day := parseYMD(date)
	return time.Date(year, time.Month(month), day, 0, 0, 0, 0, location).
		UTC().Format("2006-01-02T15:04:05Z")
}

var reportInputNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,39}$`)
var reportDatePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// parseReportInputs copies parseInputs(): at most 40 named scalar
// inputs, keyed lower-case.
func parseReportInputs(raw map[string]any) (map[string]string, error) {
	inputs := map[string]string{}
	count := 0
	for key, value := range raw {
		count++
		if count > 40 {
			break
		}
		if !reportInputNamePattern.MatchString(key) || value == nil {
			continue
		}
		var text string
		switch typed := value.(type) {
		case string:
			text = typed
		case float64:
			text = formatJSNumber(typed)
		case bool:
			text = strconv.FormatBool(typed)
		default:
			continue
		}
		if len(text) > 2000 {
			return nil, reportFail("Input " + key + " is too long")
		}
		inputs[strings.ToLower(key)] = text
	}
	return inputs, nil
}

/* ---------------- metadata catalog ---------------- */

type reportFieldMeta struct {
	apiName           string
	label             string
	dataType          string
	relatedObject     string
	formulaReturnType string
}

// kind copies kindOf() over the main display types, and also
// accepts the raw stored types (currency, reference, formula with
// a return type) Postgres and the package schema carry.
func (field *reportFieldMeta) kind() string {
	if field.relatedObject != "" {
		return "lookup"
	}
	dataType := strings.TrimSpace(field.dataType)
	lower := strings.ToLower(dataType)
	if lower == "formula" {
		switch strings.ToLower(field.formulaReturnType) {
		case "number", "currency", "percent":
			return "number"
		case "datetime", "date/time":
			return "datetime"
		case "date":
			return "date"
		case "checkbox", "boolean":
			return "boolean"
		}
		return "text"
	}
	if match := regexp.MustCompile(`(?i)^formula\(([^)]*)\)`).FindStringSubmatch(dataType); match != nil {
		inner := strings.ToLower(match[1])
		switch {
		case strings.HasPrefix(inner, "number"), strings.HasPrefix(inner, "currency"),
			strings.HasPrefix(inner, "percent"):
			return "number"
		case strings.HasPrefix(inner, "date/time"), strings.HasPrefix(inner, "datetime"):
			return "datetime"
		case inner == "date":
			return "date"
		case strings.HasPrefix(inner, "checkbox"), strings.HasPrefix(inner, "boolean"):
			return "boolean"
		}
		return "text"
	}
	switch {
	case regexp.MustCompile(`^(?:Number|Currency|Percent|Roll-Up Summary|number|currency|percent|rollup)\b`).MatchString(dataType):
		return "number"
	case regexp.MustCompile(`(?i)^(?:Date/Time|datetime)$`).MatchString(dataType):
		return "datetime"
	case regexp.MustCompile(`^(?:Date|date)$`).MatchString(dataType):
		return "date"
	case regexp.MustCompile(`(?i)^(?:Checkbox|boolean)$`).MatchString(dataType):
		return "boolean"
	}
	return "text"
}

type reportObjectMeta struct {
	apiName string
	label   string
	fields  map[string]*reportFieldMeta
}

type reportPathStep struct {
	object string
	field  string
	kind   string
	target string
	label  string
	meta   *reportFieldMeta
}

type reportRunner struct {
	server   *Server
	ctx      context.Context
	session  Session
	location *time.Location
	objects  map[string]*reportObjectMeta
	related  map[string]map[string]Record // object/field -> id -> record
	readable map[string]bool              // object.field -> readable
}

func (runner *reportRunner) object(name string) (*reportObjectMeta, error) {
	if meta, ok := runner.objects[strings.ToLower(name)]; ok {
		if meta == nil {
			return nil, reportFail("Object " + name + " is not available to you")
		}
		return meta, nil
	}
	meta, err := runner.loadObject(name)
	if err != nil {
		return nil, err
	}
	runner.objects[strings.ToLower(name)] = meta
	if meta == nil {
		return nil, reportFail("Object " + name + " is not available to you")
	}
	return meta, nil
}

// loadObject reads object/field metadata: Postgres
// md_object_definitions + md_field_definitions (the main
// definitions.list source), or the package schema in memory mode.
func (runner *reportRunner) loadObject(name string) (*reportObjectMeta, error) {
	if runner.server.core.postgres() {
		querier := runner.server.core.querierFor(runner.ctx)
		objects, err := querier.query(runner.ctx,
			`SELECT api_name,label FROM md_object_definitions
			 WHERE tenant_id=$1 AND lower(api_name)=lower($2) AND deleted_at IS NULL`,
			runner.session.tenantID, name)
		if err != nil {
			return nil, err
		}
		if len(objects) == 0 {
			return nil, nil
		}
		meta := &reportObjectMeta{
			apiName: rowString(objects[0], "api_name"),
			label:   rowString(objects[0], "label"),
			fields:  map[string]*reportFieldMeta{},
		}
		if meta.label == "" {
			meta.label = meta.apiName
		}
		fields, err := querier.query(runner.ctx,
			`SELECT api_name,label,data_type,related_object,formula_return_type
			 FROM md_field_definitions
			 WHERE tenant_id=$1 AND object_api=$2 AND deleted_at IS NULL
			 ORDER BY api_name`, runner.session.tenantID, meta.apiName)
		if err != nil {
			return nil, err
		}
		for _, row := range fields {
			field := &reportFieldMeta{
				apiName: rowString(row, "api_name"), label: rowString(row, "label"),
				dataType: rowString(row, "data_type"), relatedObject: rowString(row, "related_object"),
				formulaReturnType: rowString(row, "formula_return_type"),
			}
			if field.label == "" {
				field.label = field.apiName
			}
			meta.fields[field.apiName] = field
		}
		return meta, nil
	}
	for _, pkg := range runner.server.core.tenantPackages(runner.session) {
		for objectName, schema := range pkg.data.Schema.Objects {
			if !strings.EqualFold(objectName, name) {
				continue
			}
			meta := &reportObjectMeta{
				apiName: objectName, label: objectName,
				fields: map[string]*reportFieldMeta{},
			}
			for _, definition := range schema.FieldDefinitions {
				if definition.APIName == "" {
					continue
				}
				field := &reportFieldMeta{
					apiName: definition.APIName, label: definition.Label,
					dataType: definition.DataType, relatedObject: definition.RelatedObject,
					formulaReturnType: definition.FormulaReturnType,
				}
				if field.label == "" {
					field.label = field.apiName
				}
				meta.fields[field.apiName] = field
			}
			for _, fieldName := range schema.Fields {
				if _, ok := meta.fields[fieldName]; !ok {
					meta.fields[fieldName] = &reportFieldMeta{
						apiName: fieldName, label: fieldName, dataType: "text",
					}
				}
			}
			return meta, nil
		}
	}
	return nil, nil
}

// field copies Catalog.field(): system dates and Id first, then
// the object's own fields (exact spelling).
func (runner *reportRunner) field(object, name string) (reportPathStep, error) {
	if name == "CreatedDate" || name == "LastModifiedDate" {
		label := "Created date"
		if name == "LastModifiedDate" {
			label = "Last modified date"
		}
		return reportPathStep{object: object, field: name, kind: "datetime", label: label}, nil
	}
	if name == "Id" {
		return reportPathStep{object: object, field: "Id", kind: "text", label: "Id"}, nil
	}
	meta, err := runner.object(object)
	if err != nil {
		return reportPathStep{}, err
	}
	field := meta.fields[name]
	if field == nil {
		return reportPathStep{}, reportFail("Field " + object + "." + name + " is not available to you")
	}
	step := reportPathStep{
		object: meta.apiName, field: field.apiName, kind: field.kind(),
		label: field.label, meta: field,
	}
	if step.kind == "lookup" {
		step.target = field.relatedObject
	}
	return step, nil
}

// path copies Catalog.path(): up to three lookup steps, every step
// but the last a lookup.
func (runner *reportRunner) path(object, path string) ([]reportPathStep, error) {
	names := strings.Split(path, ".")
	steps := make([]reportPathStep, 0, len(names))
	at := object
	for index, name := range names {
		step, err := runner.field(at, name)
		if err != nil {
			return nil, err
		}
		steps = append(steps, step)
		if index < len(names)-1 {
			if step.kind != "lookup" {
				return nil, reportFail(path + ": " + name + " is not a lookup, so it cannot be followed")
			}
			at = step.target
		}
	}
	return steps, nil
}

func (runner *reportRunner) nameField(object string) (string, error) {
	meta, err := runner.object(object)
	if err != nil {
		return "", err
	}
	if meta.fields["Name"] != nil {
		return "Name", nil
	}
	return "", nil
}

// checkReadable enforces field readability for every step of a
// path: an unreadable column/filter/group errors with the main
// friendly message instead of silently reading blank. System
// fields follow record read access, as in main.
func (runner *reportRunner) checkReadable(steps []reportPathStep) error {
	for _, step := range steps {
		if step.field == "Id" || step.field == "CreatedDate" || step.field == "LastModifiedDate" {
			continue
		}
		key := step.object + "." + step.field
		if readable, ok := runner.readable[key]; ok {
			if !readable {
				return reportFail("Field is not readable")
			}
			continue
		}
		readable, err := runner.server.core.readableFields(runner.ctx, runner.session,
			step.object, []string{step.field})
		if err != nil {
			return err
		}
		runner.readable[key] = readable[step.field]
		if !readable[step.field] {
			return reportFail("Field is not readable")
		}
	}
	return nil
}

func reportColumnType(kind string) string {
	if kind == "lookup" {
		return "text"
	}
	return kind
}

func reportPathLabel(steps []reportPathStep) string {
	labels := make([]string, len(steps))
	for index, step := range steps {
		labels[index] = step.label
	}
	return strings.Join(labels, " › ")
}

/* ---------------- record reads ---------------- */

var reportUUIDPattern = regexp.MustCompile(`(?i)^[0-9a-f-]{36}$`)

// fetchRecords pages Data.Query 100 at a time until limit records
// (or all matching when limit <= 0), returning the matching total.
func (runner *reportRunner) fetchRecords(object string, filter *Filter, fields []string, sorts []SortField, limit int) ([]Record, int64, error) {
	refs := make([]FieldRef, 0, len(fields))
	seen := map[string]bool{}
	for _, field := range fields {
		if field == "" || field == "Id" || field == "CreatedDate" || field == "LastModifiedDate" || seen[field] {
			continue
		}
		seen[field] = true
		refs = append(refs, FieldRef{Field: field})
	}
	var records []Record
	var total int64
	for {
		pageLimit := reportPageSize
		if limit > 0 && limit-len(records) < pageLimit {
			pageLimit = limit - len(records)
		}
		if pageLimit <= 0 {
			break
		}
		result, err := runner.server.services.Data.Query(runner.ctx, runner.session, Query{
			Object: object, Fields: refs, Filter: filter, Sort: sorts,
			Limit: pageLimit, Offset: len(records),
		})
		if err != nil {
			return nil, 0, err
		}
		total = result.Total
		records = append(records, result.Records...)
		if len(result.Records) == 0 || int64(len(records)) >= total {
			break
		}
		if limit > 0 && len(records) >= limit {
			break
		}
	}
	if records == nil {
		records = []Record{}
	}
	return records, total, nil
}

// scanRecords fetches every matching record, failing clearly past
// the scan cap instead of computing totals over a part.
func (runner *reportRunner) scanRecords(object string, filter *Filter, fields []string) ([]Record, error) {
	records, total, err := runner.fetchRecords(object, filter, fields, nil, reportScanCap+1)
	if err != nil {
		return nil, err
	}
	if total > reportScanCap {
		return nil, reportFail(fmt.Sprintf(
			"This report matches more than %d records on %s: add filters to narrow it",
			reportScanCap, object))
	}
	return records, nil
}

// loadRelated reads related records by Id, 100 at a time through
// Data.Query (record access enforced), for one field.
func (runner *reportRunner) loadRelated(object, field string, ids []string) (map[string]Record, error) {
	key := object + "/" + field
	held := runner.related[key]
	if held == nil {
		held = map[string]Record{}
		runner.related[key] = held
	}
	seen := map[string]bool{}
	var missing []string
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		if runner.server.core.postgres() && !reportUUIDPattern.MatchString(id) {
			continue
		}
		if _, ok := held[id]; !ok {
			missing = append(missing, id)
		}
	}
	for start := 0; start < len(missing); start += reportPageSize {
		end := start + reportPageSize
		if end > len(missing) {
			end = len(missing)
		}
		chunk := missing[start:end]
		values := make([]Value, len(chunk))
		for index, id := range chunk {
			values[index] = id
		}
		var refs []FieldRef
		if field != "Id" && field != "CreatedDate" && field != "LastModifiedDate" {
			refs = []FieldRef{{Field: field}}
		}
		result, err := runner.server.services.Data.Query(runner.ctx, runner.session, Query{
			Object: object, Fields: refs, Limit: reportPageSize,
			Filter: &Filter{Operator: FilterIn, Field: "Id", Values: values},
		})
		if err != nil {
			return nil, err
		}
		for _, id := range chunk {
			held[id] = nil
		}
		for _, record := range result.Records {
			if id, ok := record["Id"].(string); ok {
				held[id] = record
			}
		}
	}
	return held, nil
}

func recordFieldValue(record Record, field string) Value {
	if value, ok := record[field]; ok {
		return value
	}
	// The engine record shape carries CreatedAt for CreatedDate.
	if field == "CreatedDate" {
		return record["CreatedAt"]
	}
	return nil
}

// followPaths copies followPaths(): the value at the end of a
// lookup path for each row; a final lookup shows its record's name.
func (runner *reportRunner) followPaths(rows []Record, steps []reportPathStep) ([]Value, error) {
	values := make([]Value, len(rows))
	for index, row := range rows {
		values[index] = recordFieldValue(row, steps[0].field)
	}
	for index := 1; index < len(steps); index++ {
		lookup := steps[index-1]
		ids := make([]string, 0, len(values))
		for _, value := range values {
			if id, ok := value.(string); ok {
				ids = append(ids, id)
			}
		}
		records, err := runner.loadRelated(lookup.target, steps[index].field, ids)
		if err != nil {
			return nil, err
		}
		for position, value := range values {
			id, ok := value.(string)
			if !ok {
				values[position] = nil
				continue
			}
			record := records[id]
			if record == nil {
				values[position] = nil
				continue
			}
			values[position] = recordFieldValue(record, steps[index].field)
		}
	}
	last := steps[len(steps)-1]
	if last.kind != "lookup" {
		return values, nil
	}
	nameField, err := runner.nameField(last.target)
	if err != nil {
		return nil, err
	}
	if nameField == "" {
		nameField = "Id"
	}
	ids := make([]string, 0, len(values))
	for _, value := range values {
		if id, ok := value.(string); ok {
			ids = append(ids, id)
		}
	}
	records, err := runner.loadRelated(last.target, nameField, ids)
	if err != nil {
		return nil, err
	}
	for position, value := range values {
		id, ok := value.(string)
		if !ok {
			values[position] = nil
			continue
		}
		record := records[id]
		if record == nil {
			values[position] = nil
			continue
		}
		if name := record[nameField]; name != nil {
			values[position] = name
		} else {
			values[position] = id
		}
	}
	return values, nil
}

/* ---------------- filters ---------------- */

// blockFilter is one block's record filter: the query filter plus
// post-filters the engine query cannot express (system-date and
// Id leaves, which main reads from md_records columns). A block
// with post-filters is scanned (capped) and filtered in Go.
type blockFilter struct {
	filter  *Filter
	post    []*Filter
	leaves  []*Filter // query leaves, for Aggregate criteria
	hasPost bool
}

func convertReportFilterValue(kind, value string) Value {
	switch kind {
	case "number":
		if number, err := strconv.ParseFloat(strings.TrimSpace(value), 64); err == nil {
			return number
		}
	case "boolean":
		switch strings.ToLower(strings.TrimSpace(value)) {
		case "true", "yes":
			return true
		case "false", "no":
			return false
		}
	}
	return value
}

// resolveFilter copies oneFilter(): a field or one lookup step is
// a query leaf (Postgres reads through the lookup); deeper paths
// first find the matching records one level down (at most 100).
// Memory mode resolves one-step paths the same way, because its
// filter tree cannot follow a lookup id.
func (runner *reportRunner) resolveFilter(object, path, operator, value string) (*Filter, error) {
	steps, err := runner.path(object, path)
	if err != nil {
		return nil, err
	}
	if err := runner.checkReadable(steps); err != nil {
		return nil, err
	}
	last := steps[len(steps)-1]
	leafValue := func() (Value, []Value) {
		if operator == "in" {
			var values []Value
			for _, item := range strings.Split(value, ",") {
				item = strings.TrimSpace(item)
				if item == "" {
					continue
				}
				values = append(values, convertReportFilterValue(last.kind, item))
				if len(values) >= 100 {
					break
				}
			}
			return values, values
		}
		return convertReportFilterValue(last.kind, value), nil
	}
	if len(steps) == 1 {
		converted, values := leafValue()
		return &Filter{
			Operator: FilterOperator(operator), Field: last.field,
			Value: converted, Values: values,
		}, nil
	}
	if len(steps) == 2 && runner.server.core.postgres() {
		converted, values := leafValue()
		return &Filter{
			Operator: FilterOperator(operator), Field: last.field,
			RelationshipPath: []string{steps[0].field},
			Value:            converted, Values: values,
		}, nil
	}
	head := steps[0]
	rest := strings.Join(strings.Split(path, ".")[1:], ".")
	inner, err := runner.resolveFilter(head.target, rest, operator, value)
	if err != nil {
		return nil, err
	}
	records, total, err := runner.fetchRecords(head.target, inner, nil, nil, reportPageSize)
	if err != nil {
		return nil, err
	}
	if total > reportPageSize {
		return nil, reportFail("The filter on " + path + " matches more than " +
			strconv.Itoa(reportPageSize) + " records: make it narrower")
	}
	if len(records) == 0 {
		// No match: a filter no record passes.
		return &Filter{Operator: FilterEqual, Field: "Id",
			Value: "00000000-0000-4000-8000-000000000000"}, nil
	}
	values := make([]Value, 0, len(records))
	for _, record := range records {
		values = append(values, record["Id"])
	}
	return &Filter{Operator: FilterIn, Field: head.field, Value: values, Values: values}, nil
}

// buildBlockFilter copies blockFilters(): the date range on the
// block's date field, then each filter (blank or * means all).
func (runner *reportRunner) buildBlockFilter(block ReportBlock, rangeFrom, rangeTo string, hasRange bool, inputs map[string]string) (*blockFilter, error) {
	built := &blockFilter{}
	var leaves []*Filter
	add := func(leaf *Filter) {
		if leaf.Field == "Id" || leaf.Field == "CreatedDate" || leaf.Field == "LastModifiedDate" {
			if len(leaf.RelationshipPath) == 0 {
				built.post = append(built.post, leaf)
				built.hasPost = true
				return
			}
		}
		leaves = append(leaves, leaf)
	}
	if hasRange && block.DateField != "" {
		steps, err := runner.path(block.Object, block.DateField)
		if err != nil {
			return nil, err
		}
		if len(steps) != 1 {
			return nil, reportFail("The date field must be a field of " + block.Object)
		}
		if err := runner.checkReadable(steps); err != nil {
			return nil, err
		}
		kind := steps[0].kind
		if kind != "date" && kind != "datetime" {
			return nil, reportFail(block.DateField + " is not a date field")
		}
		bound := func(date string) string {
			if kind == "date" {
				return date
			}
			return zonedMidnight(date, runner.location)
		}
		if rangeFrom != "" {
			add(&Filter{Operator: FilterGreaterEq, Field: steps[0].field, Value: bound(rangeFrom)})
		}
		if rangeTo != "" {
			add(&Filter{Operator: FilterLess, Field: steps[0].field, Value: bound(rangeTo)})
		}
	}
	for _, filter := range block.Filters {
		value := filter.Value
		if filter.Input != "" {
			if given, ok := inputs[strings.ToLower(filter.Input)]; ok {
				value = given
			}
		}
		if filter.Operator != "isBlank" && filter.Operator != "isNotBlank" &&
			(value == "" || value == "*") {
			continue
		}
		leaf, err := runner.resolveFilter(block.Object, filter.Field, filter.Operator, value)
		if err != nil {
			return nil, err
		}
		add(leaf)
	}
	if len(leaves)+len(built.post) > 20 {
		return nil, reportFail("Too many filters on " + block.Object)
	}
	built.leaves = leaves
	if len(leaves) > 0 {
		built.filter = &Filter{Operator: FilterAnd, Children: leaves}
	}
	return built, nil
}

// applyPostFilters keeps records passing the system-date/Id leaves.
func (built *blockFilter) applyPostFilters(records []Record) []Record {
	if !built.hasPost {
		return records
	}
	kept := records[:0]
	for _, record := range records {
		normalized := cloneRecord(record)
		if _, ok := normalized["CreatedDate"]; !ok {
			normalized["CreatedDate"] = record["CreatedAt"]
		}
		pass := true
		for _, leaf := range built.post {
			if !matchesFilter(normalized, leaf) {
				pass = false
				break
			}
		}
		if pass {
			kept = append(kept, record)
		}
	}
	return kept
}

// criteria turns query leaves into Aggregate criteria (table totals).
func (built *blockFilter) criteria() []Criterion {
	criteria := make([]Criterion, 0, len(built.leaves))
	for _, leaf := range built.leaves {
		criteria = append(criteria, Criterion{
			Field: leaf.Field, RelationshipPath: leaf.RelationshipPath,
			Operator: leaf.Operator, Value: leaf.Value,
		})
	}
	return criteria
}

/* ---------------- summary maths ---------------- */

// reportAsk is one raw total asked of a record set; an average is
// SUM and COUNT, so groups can be combined, as in main.
type reportAsk struct {
	kind  string // COUNT | SUM | MIN | MAX
	field string
}

type reportPlan struct {
	kind      string // the column summary
	a, b      int
	valueType string
}

func (runner *reportRunner) buildPlan(block ReportBlock) ([]reportPlan, []reportAsk, []string, error) {
	var asks []reportAsk
	var fields []string
	plans := make([]reportPlan, len(block.Columns))
	for index, column := range block.Columns {
		var step *reportPathStep
		if column.Field != "" {
			steps, err := runner.path(block.Object, column.Field)
			if err != nil {
				return nil, nil, nil, err
			}
			if len(steps) != 1 {
				return nil, nil, nil, reportFail("Totals use fields of " + block.Object +
					" itself: " + column.Field + " follows a lookup")
			}
			step = &steps[0]
			if column.Summary != "COUNT" {
				if err := runner.checkReadable(steps); err != nil {
					return nil, nil, nil, err
				}
			}
		}
		if (column.Summary == "SUM" || column.Summary == "AVG") &&
			(step == nil || step.kind != "number") {
			return nil, nil, nil, reportFail(column.Field +
				" is not a number field, so it cannot be summed or averaged")
		}
		if column.Summary == "MIN" || column.Summary == "MAX" {
			// Main aggregate: MIN/MAX need a number or date field.
			if step == nil || (step.kind != "number" && step.kind != "date" && step.kind != "datetime") {
				word := "MINIFS"
				if column.Summary == "MAX" {
					word = "MAXIFS"
				}
				return nil, nil, nil, reportFail(word + " needs a number or date field: " +
					column.Field + " is not")
			}
		}
		plan := reportPlan{kind: column.Summary, b: -1, valueType: "number"}
		if (column.Summary == "MIN" || column.Summary == "MAX") && step != nil {
			plan.valueType = reportColumnType(step.kind)
		}
		at := func(ask reportAsk) int {
			asks = append(asks, ask)
			if ask.field != "" {
				fields = append(fields, ask.field)
			}
			return len(asks) - 1
		}
		field := ""
		if step != nil {
			field = step.field
		}
		switch column.Summary {
		case "COUNT":
			plan.a = at(reportAsk{kind: "COUNT"})
		case "AVG":
			plan.a = at(reportAsk{kind: "SUM", field: field})
			plan.b = at(reportAsk{kind: "COUNT"})
		default:
			plan.a = at(reportAsk{kind: column.Summary, field: field})
		}
		plans[index] = plan
	}
	return plans, asks, fields, nil
}

// rawTotals computes the raw asks over one record set. MIN/MAX
// hold the extreme present value (nil when none); the rest are
// numbers. AVG's COUNT counts records, as in main.
func rawTotals(records []Record, asks []reportAsk) []any {
	raw := make([]any, len(asks))
	for index, ask := range asks {
		switch ask.kind {
		case "COUNT":
			raw[index] = float64(len(records))
		case "SUM":
			total := 0.0
			for _, record := range records {
				if number, ok := numberValue(recordFieldValue(record, ask.field)); ok {
					total += number
				}
			}
			raw[index] = total
		case "MIN", "MAX":
			var best Value
			for _, record := range records {
				value := recordFieldValue(record, ask.field)
				if value == nil || value == "" {
					continue
				}
				if best == nil ||
					(ask.kind == "MIN" && compareValues(value, best) < 0) ||
					(ask.kind == "MAX" && compareValues(value, best) > 0) {
					best = value
				}
			}
			raw[index] = best
		}
	}
	return raw
}

func combineRaw(into, add []any, asks []reportAsk) []any {
	if into == nil {
		return append([]any(nil), add...)
	}
	for index, ask := range asks {
		switch ask.kind {
		case "MIN", "MAX":
			current, next := into[index], add[index]
			if next == nil {
				continue
			}
			if current == nil ||
				(ask.kind == "MIN" && compareValues(next, current) < 0) ||
				(ask.kind == "MAX" && compareValues(next, current) > 0) {
				into[index] = next
			}
		default:
			left, _ := into[index].(float64)
			right, _ := add[index].(float64)
			into[index] = left + right
		}
	}
	return into
}

func finishRaw(raw []any, plans []reportPlan) []any {
	values := make([]any, len(plans))
	for index, plan := range plans {
		switch plan.kind {
		case "AVG":
			sum, _ := raw[plan.a].(float64)
			count, _ := raw[plan.b].(float64)
			if count != 0 {
				values[index] = sum / count
			} else {
				values[index] = float64(0)
			}
		case "MIN", "MAX":
			if raw[plan.a] != nil {
				values[index] = raw[plan.a]
			} else if plan.valueType == "number" {
				values[index] = float64(0)
			} else {
				values[index] = ""
			}
		default:
			number, _ := raw[plan.a].(float64)
			values[index] = number
		}
	}
	return values
}

var reportMonths = []string{"Jan", "Feb", "Mar", "Apr", "May", "Jun",
	"Jul", "Aug", "Sep", "Oct", "Nov", "Dec"}

func bucketLabel(key, bucket string) string {
	if !reportDatePattern.MatchString(key) {
		return key
	}
	year, month, day := parseYMD(key)
	if bucket == "month" {
		return reportMonths[month-1] + " " + strconv.Itoa(year)
	}
	label := strconv.Itoa(day) + " " + reportMonths[month-1] + " " + strconv.Itoa(year)
	if bucket == "week" {
		return "w/c " + label
	}
	return label
}

// bucketStart is the day/week(Monday)/month start of a local date.
func bucketStart(date, bucket string) string {
	switch bucket {
	case "month":
		return date[:8] + "01"
	case "week":
		year, month, day := parseYMD(date)
		weekday := (int(time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC).Weekday()) + 6) % 7
		return addReportDays(date, -weekday)
	default:
		return date
	}
}

// localDateOf reads a date/datetime value as a local YYYY-MM-DD.
func (runner *reportRunner) localDateOf(value Value) string {
	text, ok := value.(string)
	if !ok || len(text) < 10 {
		return ""
	}
	if len(text) == 10 {
		return text
	}
	if instant, err := time.Parse(time.RFC3339, text); err == nil {
		return instant.In(runner.location).Format("2006-01-02")
	}
	return text[:10]
}

// naturalCompare approximates JS localeCompare with numeric:true:
// case-insensitive, digit runs compared as numbers.
func naturalCompare(left, right string) int {
	leftRunes, rightRunes := []rune(strings.ToLower(left)), []rune(strings.ToLower(right))
	i, j := 0, 0
	for i < len(leftRunes) && j < len(rightRunes) {
		if isDigitRune(leftRunes[i]) && isDigitRune(rightRunes[j]) {
			startI, startJ := i, j
			for i < len(leftRunes) && isDigitRune(leftRunes[i]) {
				i++
			}
			for j < len(rightRunes) && isDigitRune(rightRunes[j]) {
				j++
			}
			leftNumber := strings.TrimLeft(string(leftRunes[startI:i]), "0")
			rightNumber := strings.TrimLeft(string(rightRunes[startJ:j]), "0")
			if len(leftNumber) != len(rightNumber) {
				if len(leftNumber) < len(rightNumber) {
					return -1
				}
				return 1
			}
			if leftNumber != rightNumber {
				return strings.Compare(leftNumber, rightNumber)
			}
			continue
		}
		if leftRunes[i] != rightRunes[j] {
			if leftRunes[i] < rightRunes[j] {
				return -1
			}
			return 1
		}
		i++
		j++
	}
	switch {
	case i < len(leftRunes):
		return 1
	case j < len(rightRunes):
		return -1
	}
	return 0
}

func isDigitRune(r rune) bool { return r >= '0' && r <= '9' }

/* ---------------- run ---------------- */

func (server *Server) runReport(ctx context.Context, session Session, definition ReportDefinition, rawInputs map[string]any, timeZone string, limit int) (*ReportResult, error) {
	if limit < 1 {
		limit = reportScreenRows
	}
	if limit > reportExportRows {
		limit = reportExportRows
	}
	inputs, err := parseReportInputs(rawInputs)
	if err != nil {
		return nil, err
	}
	location, err := time.LoadLocation(timeZone)
	if err != nil {
		return nil, reportFail("Invalid time zone")
	}
	runner := &reportRunner{
		server: server, ctx: ctx, session: session, location: location,
		objects:  map[string]*reportObjectMeta{},
		related:  map[string]map[string]Record{},
		readable: map[string]bool{},
	}
	// effectiveRange()
	preset := definition.DatePreset
	if given, ok := inputs["datepreset"]; ok && reportDatePresets[given] {
		preset = given
	} else if inputs["from"] != "" || inputs["to"] != "" {
		preset = "custom"
	}
	from := definition.DateFrom
	if given, ok := inputs["from"]; ok {
		from = given
	}
	to := definition.DateTo
	if given, ok := inputs["to"]; ok {
		to = given
	}
	for _, date := range []string{from, to} {
		if date != "" && !reportDatePattern.MatchString(date) {
			return nil, reportFail("Dates must be YYYY-MM-DD")
		}
	}
	rangeFrom, rangeTo, hasRange, err := reportDateRange(preset, from, to, location, time.Now())
	if err != nil {
		return nil, err
	}
	result := &ReportResult{
		Name: definition.Name, Label: definition.Label, Kind: definition.Kind,
		ShowAs: definition.ShowAs, ShowTotals: definition.showTotals(),
		Inputs: inputs, Totals: map[string]any{},
	}
	if hasRange {
		result.Range = reportResultRange{Preset: preset, From: rangeFrom}
		if rangeTo != "" {
			result.Range.To = addReportDays(rangeTo, -1)
		}
	} else {
		result.Range = reportResultRange{Preset: preset}
	}
	if len(definition.Blocks) == 0 {
		return nil, reportFail("Pick an Object for the report")
	}
	// Main's catalog resolves every block Object first: an unknown
	// Object is "Object X is not available to you", not a bare
	// permission error from the record read.
	for _, block := range definition.Blocks {
		if _, err := runner.object(block.Object); err != nil {
			return nil, err
		}
	}
	if definition.Kind == "table" {
		err = runner.runTable(definition, result, rangeFrom, rangeTo, hasRange, inputs, limit)
	} else if len(definition.Blocks) == 1 &&
		(definition.Blocks[0].GroupBy2 != "" || definition.Blocks[0].GroupBy3 != "" ||
			definition.Blocks[0].Across != "") {
		err = runner.runPivot(definition, result, rangeFrom, rangeTo, hasRange, inputs, limit)
	} else {
		err = runner.runSummary(definition, result, rangeFrom, rangeTo, hasRange, inputs, limit)
	}
	if err != nil {
		return nil, err
	}
	if result.Rows == nil {
		result.Rows = []map[string]any{}
	}
	if result.Columns == nil {
		result.Columns = []ReportResultColumn{}
	}
	return result, nil
}

func (runner *reportRunner) runTable(definition ReportDefinition, result *ReportResult, rangeFrom, rangeTo string, hasRange bool, inputs map[string]string, limit int) error {
	block := definition.Blocks[0]
	built, err := runner.buildBlockFilter(block, rangeFrom, rangeTo, hasRange, inputs)
	if err != nil {
		return err
	}
	paths := make([][]reportPathStep, len(block.Columns))
	columns := make([]ReportResultColumn, len(block.Columns))
	var fields []string
	for index, column := range block.Columns {
		steps, err := runner.path(block.Object, column.Field)
		if err != nil {
			return err
		}
		if err := runner.checkReadable(steps); err != nil {
			return err
		}
		paths[index] = steps
		label := column.Label
		if label == "" {
			label = reportPathLabel(steps)
		}
		columns[index] = ReportResultColumn{
			Key: "c" + strconv.Itoa(index), Label: label,
			Type: reportColumnType(steps[len(steps)-1].kind), Block: 0,
		}
		fields = append(fields, steps[0].field)
	}
	// Sort by a column of this Object itself; others keep the
	// database order, as in main.
	var sorts []SortField
	sortInGo := false
	if definition.SortBy != "" {
		for index, column := range columns {
			if column.Key != definition.SortBy {
				continue
			}
			if len(paths[index]) == 1 && paths[index][0].kind != "lookup" &&
				paths[index][0].field != "Id" {
				if paths[index][0].field == "CreatedDate" ||
					paths[index][0].field == "LastModifiedDate" {
					sortInGo = true
				} else {
					sorts = []SortField{{
						Field:      paths[index][0].field,
						Descending: definition.SortDir == "desc",
					}}
				}
			}
		}
	}
	// Totals of the number columns of this Object, over every
	// matching record: Data.Aggregate, unless a formula column or
	// a post-filter forces a scan.
	type numericColumn struct {
		index int
		field string
	}
	var numeric []numericColumn
	scanForTotals := built.hasPost || sortInGo
	for index, column := range columns {
		if column.Type == "number" && len(paths[index]) == 1 {
			numeric = append(numeric, numericColumn{index, paths[index][0].field})
			if meta := paths[index][0].meta; meta != nil &&
				strings.EqualFold(meta.dataType, "formula") {
				scanForTotals = true
			}
		}
	}
	var records []Record
	var total int64
	if scanForTotals {
		scanned, err := runner.scanRecords(block.Object, built.filter, fields)
		if err != nil {
			return err
		}
		records = built.applyPostFilters(scanned)
		total = int64(len(records))
		for _, item := range numeric {
			sum := 0.0
			for _, record := range records {
				if number, ok := numberValue(recordFieldValue(record, item.field)); ok {
					sum += number
				}
			}
			result.Totals[columns[item.index].Key] = sum
		}
		if sortInGo {
			field := ""
			for index, column := range columns {
				if column.Key == definition.SortBy {
					field = paths[index][0].field
				}
			}
			descending := definition.SortDir == "desc"
			sort.SliceStable(records, func(i, j int) bool {
				comparison := compareValues(
					recordFieldValue(records[i], field), recordFieldValue(records[j], field))
				if descending {
					return comparison > 0
				}
				return comparison < 0
			})
		}
		if len(records) > limit {
			records = records[:limit]
		}
	} else {
		fetched, fetchedTotal, err := runner.fetchRecords(block.Object, built.filter, fields, sorts, limit)
		if err != nil {
			return err
		}
		records, total = fetched, fetchedTotal
		for _, item := range numeric {
			value, err := runner.server.services.Data.Aggregate(runner.ctx, runner.session,
				AggregateQuery{
					Object: block.Object, Function: AggregateSum,
					ValueField: FieldRef{Field: item.field}, Criteria: built.criteria(),
				})
			if err != nil {
				return err
			}
			result.Totals[columns[item.index].Key] = value
		}
	}
	values := make([][]Value, len(paths))
	for index, steps := range paths {
		followed, err := runner.followPaths(records, steps)
		if err != nil {
			return err
		}
		values[index] = followed
	}
	rows := make([]map[string]any, len(records))
	for rowIndex, record := range records {
		row := map[string]any{"_id": record["Id"]}
		for index, column := range columns {
			row[column.Key] = values[index][rowIndex]
		}
		rows[rowIndex] = row
	}
	result.Columns = columns
	result.Rows = rows
	result.Total = int(total)
	result.Cut = total > int64(len(rows))
	return nil
}

type reportGroup struct {
	key    string
	label  string
	values []any
}

// blockGroups computes one block's group values and overall
// totals over its scanned matching records.
func (runner *reportRunner) blockGroups(definition ReportDefinition, block ReportBlock, built *blockFilter) ([]reportGroup, []any, error) {
	plans, asks, fields, err := runner.buildPlan(block)
	if err != nil {
		return nil, nil, err
	}
	var groupSteps []reportPathStep
	if block.GroupBy != "" {
		groupSteps, err = runner.path(block.Object, block.GroupBy)
		if err != nil {
			return nil, nil, err
		}
		if err := runner.checkReadable(groupSteps); err != nil {
			return nil, nil, err
		}
		fields = append(fields, groupSteps[0].field)
		if definition.Bucket != "" &&
			(len(groupSteps) != 1 ||
				(groupSteps[0].kind != "date" && groupSteps[0].kind != "datetime")) {
			return nil, nil, reportFail("Day, week or month grouping needs a date field of " + block.Object)
		}
	}
	records, err := runner.scanRecords(block.Object, built.filter, fields)
	if err != nil {
		return nil, nil, err
	}
	records = built.applyPostFilters(records)
	totals := finishRaw(rawTotals(records, asks), plans)
	if block.GroupBy == "" {
		label := block.Label
		if label == "" {
			label = "Total"
		}
		return []reportGroup{{key: "\x00all", label: label, values: totals}}, totals, nil
	}
	groupValues, err := runner.followPaths(records, groupSteps)
	if err != nil {
		return nil, nil, err
	}
	first := groupSteps[0]
	// Grouping by a lookup: main caps the raw lookup groups.
	if first.kind == "lookup" {
		distinct := map[string]bool{}
		for _, record := range records {
			if id, ok := recordFieldValue(record, first.field).(string); ok {
				distinct[id] = true
			}
		}
		if len(distinct) > 5000 {
			return nil, nil, reportFail("Grouping by " + block.GroupBy +
				" gives more than 5000 groups: add filters")
		}
	}
	type bucket struct {
		label   string
		records []Record
	}
	byKey := map[string]*bucket{}
	var order []string
	for index, record := range records {
		value := groupValues[index]
		var key, label string
		switch {
		case definition.Bucket != "":
			date := runner.localDateOf(value)
			if date == "" {
				key, label = "", ""
			} else {
				key = bucketStart(date, definition.Bucket)
				label = bucketLabel(key, definition.Bucket)
			}
		case first.kind == "lookup":
			if value == nil || value == "" {
				label = "(blank)"
			} else {
				label = jsString(value)
			}
			key = label
		case first.kind == "boolean" && len(groupSteps) == 1:
			if value == true {
				key, label = "true", "Yes"
			} else if value == false {
				key, label = "false", "No"
			} else {
				key, label = "", ""
			}
		default:
			if value == nil || value == "" {
				key, label = "", "(blank)"
			} else {
				key = jsString(value)
				label = key
			}
		}
		held := byKey[key]
		if held == nil {
			held = &bucket{label: label}
			byKey[key] = held
			order = append(order, key)
		}
		held.records = append(held.records, record)
	}
	groups := make([]reportGroup, 0, len(order))
	for _, key := range order {
		held := byKey[key]
		groups = append(groups, reportGroup{
			key: key, label: held.label,
			values: finishRaw(rawTotals(held.records, asks), plans),
		})
	}
	return groups, totals, nil
}

func (runner *reportRunner) runSummary(definition ReportDefinition, result *ReportResult, rangeFrom, rangeTo string, hasRange bool, inputs map[string]string, limit int) error {
	grouped := false
	groupLabel := ""
	for _, block := range definition.Blocks {
		if block.GroupBy != "" {
			grouped = true
			if groupLabel == "" {
				steps, err := runner.path(block.Object, block.GroupBy)
				if err != nil {
					return err
				}
				groupLabel = reportPathLabel(steps)
			}
		}
	}
	if grouped && groupLabel == "" {
		groupLabel = "Group"
	}
	var columns []ReportResultColumn
	if grouped {
		columns = append(columns, ReportResultColumn{
			Key: "group", Label: groupLabel, Type: "text", Block: -1,
		})
	}
	byKey := map[string]map[string]any{}
	var order []string
	multiple := len(definition.Blocks) > 1
	summaryWords := map[string]string{
		"SUM": "Sum", "AVG": "Average", "MIN": "Min", "MAX": "Max",
	}
	for blockIndex, block := range definition.Blocks {
		built, err := runner.buildBlockFilter(block, rangeFrom, rangeTo, hasRange, inputs)
		if err != nil {
			return err
		}
		groups, totals, err := runner.blockGroups(definition, block, built)
		if err != nil {
			return err
		}
		objectLabel := block.Label
		if objectLabel == "" {
			meta, err := runner.object(block.Object)
			if err != nil {
				return err
			}
			objectLabel = meta.label
			if objectLabel == "" {
				objectLabel = block.Object
			}
		}
		for index, column := range block.Columns {
			named := "Count"
			if column.Summary != "COUNT" {
				steps, err := runner.path(block.Object, column.Field)
				if err != nil {
					return err
				}
				named = summaryWords[column.Summary] + " of " + reportPathLabel(steps)
			}
			key := fmt.Sprintf("b%d_c%d", blockIndex, index)
			columnType := "number"
			if column.Summary == "MIN" || column.Summary == "MAX" {
				steps, err := runner.path(block.Object, column.Field)
				if err != nil {
					return err
				}
				columnType = reportColumnType(steps[0].kind)
			}
			label := column.Label
			if label == "" {
				if multiple {
					label = objectLabel + ": " + named
				} else {
					label = named
				}
			}
			columns = append(columns, ReportResultColumn{
				Key: key, Label: label, Type: columnType, Block: blockIndex,
			})
			result.Totals[key] = totals[index]
		}
		for _, group := range groups {
			key := group.key
			if !grouped {
				key = "\x00all"
			}
			row := byKey[key]
			if row == nil {
				row = map[string]any{"_key": key}
				if grouped {
					row["group"] = group.label
				}
				byKey[key] = row
				order = append(order, key)
			}
			for index := range block.Columns {
				row[fmt.Sprintf("b%d_c%d", blockIndex, index)] = group.values[index]
			}
		}
	}
	// A group one Object has and another has not shows 0 for the other.
	for _, row := range byKey {
		for _, column := range columns {
			if column.Key == "group" {
				continue
			}
			if _, ok := row[column.Key]; !ok {
				if column.Type == "number" {
					row[column.Key] = float64(0)
				} else {
					row[column.Key] = ""
				}
			}
		}
	}
	rows := make([]map[string]any, 0, len(order))
	for _, key := range order {
		rows = append(rows, byKey[key])
	}
	sortKey := ""
	if definition.SortBy != "" {
		for _, column := range columns {
			if column.Key == definition.SortBy {
				sortKey = definition.SortBy
			}
		}
	}
	if sortKey == "" && grouped {
		sortKey = "_key"
	}
	if sortKey != "" {
		direction := 1
		if definition.SortDir == "desc" {
			direction = -1
		}
		sort.SliceStable(rows, func(i, j int) bool {
			left, right := rows[i][sortKey], rows[j][sortKey]
			leftNumber, leftOK := left.(float64)
			rightNumber, rightOK := right.(float64)
			if leftOK && rightOK {
				return (leftNumber-rightNumber)*float64(direction) < 0
			}
			return naturalCompare(jsString(left), jsString(right))*direction < 0
		})
	}
	result.Columns = columns
	result.Total = len(rows)
	result.Cut = len(rows) > limit
	if len(rows) > limit {
		rows = rows[:limit]
	}
	result.Rows = rows
	return nil
}

/* ---------------- pivot ---------------- */

const maxPivotColumns = 60

type pivotDim struct {
	path   string
	steps  []reportPathStep
	bucket string
	label  string
}

type pivotNode struct {
	label    string
	sortKey  string
	raw      []any
	across   map[string][]any
	children map[string]*pivotNode
}

func (runner *reportRunner) runPivot(definition ReportDefinition, result *ReportResult, rangeFrom, rangeTo string, hasRange bool, inputs map[string]string, limit int) error {
	block := definition.Blocks[0]
	built, err := runner.buildBlockFilter(block, rangeFrom, rangeTo, hasRange, inputs)
	if err != nil {
		return err
	}
	isDate := func(steps []reportPathStep) bool {
		return len(steps) == 1 && (steps[0].kind == "date" || steps[0].kind == "datetime")
	}
	var rowPaths []string
	for _, path := range []string{block.GroupBy, block.GroupBy2, block.GroupBy3} {
		if path != "" {
			rowPaths = append(rowPaths, path)
		}
	}
	var rows []pivotDim
	for _, path := range rowPaths {
		steps, err := runner.path(block.Object, path)
		if err != nil {
			return err
		}
		if err := runner.checkReadable(steps); err != nil {
			return err
		}
		dim := pivotDim{path: path, steps: steps, label: reportPathLabel(steps)}
		if definition.Bucket != "" && isDate(steps) {
			dim.bucket = definition.Bucket
		}
		rows = append(rows, dim)
	}
	if definition.Bucket != "" {
		anyBucket := false
		for _, dim := range rows {
			if dim.bucket != "" {
				anyBucket = true
			}
		}
		if !anyBucket {
			return reportFail("Day, week or month grouping needs a date row field of " + block.Object)
		}
	}
	var across *pivotDim
	if block.Across != "" {
		steps, err := runner.path(block.Object, block.Across)
		if err != nil {
			return err
		}
		if err := runner.checkReadable(steps); err != nil {
			return err
		}
		if definition.AcrossBucket != "" && !isDate(steps) {
			return reportFail("Day, week or month grouping needs a date Columns field of " + block.Object)
		}
		across = &pivotDim{
			path: block.Across, steps: steps,
			bucket: definition.AcrossBucket, label: reportPathLabel(steps),
		}
	}
	dims := append([]pivotDim(nil), rows...)
	if across != nil {
		dims = append(dims, *across)
	}
	plans, asks, fields, err := runner.buildPlan(block)
	if err != nil {
		return err
	}
	for _, dim := range dims {
		fields = append(fields, dim.steps[0].field)
	}
	records, err := runner.scanRecords(block.Object, built.filter, fields)
	if err != nil {
		return err
	}
	records = built.applyPostFilters(records)

	// Each dimension's value per record, as people read it, with a
	// sort key that puts dates in date order.
	type namedValue struct{ label, sortKey string }
	dimValues := make([][]namedValue, len(dims))
	rawTuples := map[string]bool{}
	for dimIndex, dim := range dims {
		followed, err := runner.followPaths(records, dim.steps)
		if err != nil {
			return err
		}
		first := dim.steps[0]
		values := make([]namedValue, len(records))
		for index, value := range followed {
			var label, sortKey string
			switch {
			case dim.bucket != "":
				date := runner.localDateOf(value)
				if date == "" {
					label, sortKey = "(blank)", ""
				} else {
					start := bucketStart(date, dim.bucket)
					label, sortKey = bucketLabel(start, dim.bucket), start
				}
			case first.kind == "boolean" && len(dim.steps) == 1:
				if value == true {
					label = "Yes"
				} else if value == false {
					label = "No"
				}
				if label == "" {
					label, sortKey = "(blank)", "\uffff"
				} else {
					sortKey = strings.ToLower(label)
				}
			default:
				if value == nil || value == "" {
					label = "(blank)"
				} else {
					label = jsString(value)
				}
				if len(dim.steps) == 1 && (first.kind == "date" || first.kind == "datetime") {
					sortKey = jsString(value)
				} else if label == "(blank)" {
					sortKey = "\uffff"
				} else {
					sortKey = strings.ToLower(label)
				}
			}
			values[index] = namedValue{label: label, sortKey: sortKey}
		}
		dimValues[dimIndex] = values
	}
	for index, record := range records {
		parts := make([]string, len(dims))
		for dimIndex, dim := range dims {
			if dim.bucket != "" {
				parts[dimIndex] = dimValues[dimIndex][index].sortKey
			} else {
				parts[dimIndex] = jsString(recordFieldValue(record, dim.steps[0].field))
			}
		}
		rawTuples[strings.Join(parts, "\x1f")] = true
	}
	if len(rawTuples) > 5000 {
		return reportFail("This report has more than 5000 groups: add filters")
	}

	// Rows as a tree (each level holds its subtotal), and the
	// values of each Columns value.
	root := &pivotNode{across: map[string][]any{}, children: map[string]*pivotNode{}}
	acrossNames := map[string]string{}
	for index, record := range records {
		raw := rawTotals([]Record{record}, asks)
		var acrossName *namedValue
		if across != nil {
			named := dimValues[len(rows)][index]
			acrossName = &named
			if _, ok := acrossNames[named.label]; !ok {
				acrossNames[named.label] = named.sortKey
			}
		}
		touch := func(node *pivotNode) {
			node.raw = combineRaw(node.raw, raw, asks)
			if acrossName != nil {
				node.across[acrossName.label] = combineRaw(node.across[acrossName.label], raw, asks)
			}
		}
		touch(root)
		node := root
		for level := range rows {
			named := dimValues[level][index]
			child := node.children[named.label]
			if child == nil {
				child = &pivotNode{
					label: named.label, sortKey: named.sortKey,
					across: map[string][]any{}, children: map[string]*pivotNode{},
				}
				node.children[named.label] = child
			}
			touch(child)
			node = child
		}
	}
	acrossValues := make([]string, 0, len(acrossNames))
	for name := range acrossNames {
		acrossValues = append(acrossValues, name)
	}
	sort.Slice(acrossValues, func(i, j int) bool {
		return naturalCompare(acrossNames[acrossValues[i]], acrossNames[acrossValues[j]]) < 0
	})
	if len(acrossValues) > maxPivotColumns {
		return reportFail(across.label + " has more than " + strconv.Itoa(maxPivotColumns) +
			" values for columns: group its dates by week or month, or add filters")
	}

	// Result columns: row fields, each value per Columns value,
	// then the row totals.
	showTotals := definition.showTotals()
	groupKeys := []string{"group", "group2", "group3"}
	var columns []ReportResultColumn
	for level, dim := range rows {
		columns = append(columns, ReportResultColumn{
			Key: groupKeys[level], Label: dim.label, Type: "text", Block: -1,
		})
	}
	summaryWords := map[string]string{"SUM": "Sum", "AVG": "Average", "MIN": "Min", "MAX": "Max"}
	type valueColumn struct{ label, columnType string }
	values := make([]valueColumn, len(block.Columns))
	for index, column := range block.Columns {
		label := column.Label
		if label == "" {
			if column.Summary == "COUNT" {
				label = "Count"
			} else {
				steps, err := runner.path(block.Object, column.Field)
				if err != nil {
					return err
				}
				label = summaryWords[column.Summary] + " of " + reportPathLabel(steps)
			}
		}
		columnType := "number"
		if column.Summary == "MIN" || column.Summary == "MAX" {
			steps, err := runner.path(block.Object, column.Field)
			if err != nil {
				return err
			}
			columnType = reportColumnType(steps[0].kind)
		}
		values[index] = valueColumn{label: label, columnType: columnType}
	}
	several := len(values) > 1
	for j, name := range acrossValues {
		for i, value := range values {
			label := name
			if several {
				label = name + " · " + value.label
			}
			columns = append(columns, ReportResultColumn{
				Key: fmt.Sprintf("x%d_c%d", j, i), Label: label,
				Type: value.columnType, Block: 0,
			})
		}
	}
	if across == nil || showTotals {
		for i, value := range values {
			label := value.label
			if across != nil {
				if several {
					label = "Total · " + value.label
				} else {
					label = "Total"
				}
			}
			columns = append(columns, ReportResultColumn{
				Key: fmt.Sprintf("b0_c%d", i), Label: label,
				Type: value.columnType, Block: 0,
			})
		}
	}
	fill := func(row map[string]any, node *pivotNode) map[string]any {
		raw := node.raw
		if raw == nil {
			raw = rawTotals(nil, asks)
		}
		if across == nil || showTotals {
			for i, value := range finishRaw(raw, plans) {
				row[fmt.Sprintf("b0_c%d", i)] = value
			}
		}
		for j, name := range acrossValues {
			held := node.across[name]
			var done []any
			if held != nil {
				done = finishRaw(held, plans)
			}
			for i := range values {
				if done != nil {
					row[fmt.Sprintf("x%d_c%d", j, i)] = done[i]
				} else {
					row[fmt.Sprintf("x%d_c%d", j, i)] = float64(0)
				}
			}
		}
		return row
	}

	// Sort each level on its own: by name (dates in date order),
	// or by a value.
	sortKey := ""
	if definition.SortBy != "" {
		for _, column := range columns {
			if column.Key == definition.SortBy && column.Block == 0 {
				sortKey = definition.SortBy
			}
		}
	}
	direction := 1
	if definition.SortDir == "desc" {
		direction = -1
	}
	ordered := func(node *pivotNode) []*pivotNode {
		list := make([]*pivotNode, 0, len(node.children))
		for _, child := range node.children {
			list = append(list, child)
		}
		if sortKey != "" {
			valueOf := func(child *pivotNode) float64 {
				number, _ := fill(map[string]any{}, child)[sortKey].(float64)
				return number
			}
			sort.SliceStable(list, func(i, j int) bool {
				left, right := valueOf(list[i]), valueOf(list[j])
				if left != right {
					return (left-right)*float64(direction) < 0
				}
				return naturalCompare(list[i].sortKey, list[j].sortKey) < 0
			})
			return list
		}
		byName := 1
		if definition.SortBy == "group" {
			byName = direction
		}
		sort.SliceStable(list, func(i, j int) bool {
			return naturalCompare(list[i].sortKey, list[j].sortKey)*byName < 0
		})
		return list
	}
	var out []map[string]any
	subtotals := definition.subtotals()
	var walk func(node *pivotNode, path []string)
	walk = func(node *pivotNode, path []string) {
		level := len(path)
		if level == len(rows) {
			row := map[string]any{"_key": strings.Join(path, "\x1f")}
			for at, name := range path {
				row[groupKeys[at]] = name
			}
			out = append(out, fill(row, node))
			return
		}
		for _, child := range ordered(node) {
			walk(child, append(append([]string(nil), path...), child.label))
			if subtotals && level+1 < len(rows) {
				row := map[string]any{
					"_key":      strings.Join(append(append([]string(nil), path...), child.label), "\x1f") + "\x1ftotal",
					"_subtotal": level + 1,
				}
				for at, name := range path {
					row[groupKeys[at]] = name
				}
				row[groupKeys[level]] = child.label + " total"
				out = append(out, fill(row, child))
			}
		}
	}
	if len(records) > 0 {
		walk(root, nil)
	}
	result.Columns = columns
	result.Totals = fill(map[string]any{}, root)
	result.Total = len(out)
	result.Cut = len(out) > limit
	if len(out) > limit {
		out = out[:limit]
	}
	result.Rows = out
	levels := len(rows)
	result.Levels = &levels
	return nil
}
