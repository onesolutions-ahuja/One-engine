package engine

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// Report runner: report-runner.ts, step for step. Records come from the list
// the live UI reads (listRecords) and totals from the same query (listTotals),
// so a report here says exactly what the main server's says. The in-memory
// store (tests) reads its records and adds them up.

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
	related  map[string]map[string]Record // object -> id -> record
	zone     string
	words    *collate.Collator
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

// reportFilter is one condition as the main runner writes it: the page's own
// list and totals read the same JSON (uiFilters, parseListFilters).
type reportFilter struct {
	Field    string `json:"field"`
	Operator string `json:"operator"`
	Value    any    `json:"value"`
}

func reportFiltersJSON(filters []reportFilter) string {
	if len(filters) == 0 {
		return ""
	}
	encoded, _ := json.Marshal(filters)
	return string(encoded)
}

func reportQuery(filters []reportFilter) url.Values {
	query := url.Values{}
	if text := reportFiltersJSON(filters); text != "" {
		query.Set("filters", text)
	}
	return query
}

// tree is the same conditions for the in-memory store, which compares typed values.
func (runner *reportRunner) tree(object string, filters []reportFilter) (*Filter, error) {
	filter, err := uiFilters(reportFiltersJSON(filters))
	if err != nil || filter == nil {
		return filter, err
	}
	for index, leaf := range filter.Children {
		if index >= len(filters) || leaf.Operator == FilterConstFalse {
			continue
		}
		steps, err := runner.path(object, filters[index].Field)
		if err != nil {
			return nil, err
		}
		kind := steps[len(steps)-1].kind
		if leaf.Field == "CreatedDate" { // what its records call it
			leaf.Field = "CreatedAt"
		}
		if text, ok := leaf.Value.(string); ok {
			leaf.Value = convertReportFilterValue(kind, text)
		}
		for at, value := range leaf.Values {
			if text, ok := value.(string); ok {
				leaf.Values[at] = convertReportFilterValue(kind, text)
			}
		}
	}
	return filter, nil
}

type reportPage struct {
	records []Record
	total   int
	cursor  string
}

// list is one page of records, as RecordEngine.list gives it.
func (runner *reportRunner) list(object string, filters []reportFilter, sortField, direction string, limit, offset int, cursor string) (*reportPage, error) {
	server := runner.server
	var result *QueryResult
	if server.core.postgres() {
		query := reportQuery(filters)
		query.Set("limit", strconv.Itoa(limit))
		if sortField != "" {
			query.Set("sortField", sortField)
			query.Set("sortDirection", direction)
		}
		if cursor != "" {
			query.Set("cursor", cursor)
		}
		question, err := parseListQuestion(query)
		if err != nil {
			return nil, err
		}
		if server.core.isSetupObject(object) {
			result, err = server.core.listSetupRecords(runner.ctx, runner.session, object, question)
		} else {
			result, err = server.core.listRecords(runner.ctx, runner.session, object, question)
		}
		if err != nil {
			return nil, err
		}
		if err := server.uiRecords(runner.ctx, runner.session, object, result.Records...); err != nil {
			return nil, err
		}
	} else {
		filter, err := runner.tree(object, filters)
		if err != nil {
			return nil, err
		}
		query := Query{Object: object, AllFields: true, Filter: filter, Limit: limit, Offset: offset}
		if sortField != "" {
			query.Sort = []SortField{{Field: sortField, Descending: direction == "desc"}}
		}
		found, err := server.services.Data.Query(runner.ctx, runner.session, query)
		if err != nil {
			return nil, err
		}
		result = &found
	}
	// Plain JSON values, as the main runner holds them.
	encoded, err := json.Marshal(result.Records)
	if err != nil {
		return nil, err
	}
	page := &reportPage{total: int(result.Total), cursor: result.NextCursor}
	if err := json.Unmarshal(encoded, &page.records); err != nil {
		return nil, err
	}
	if !server.core.postgres() && page.cursor == "" && offset+len(page.records) < page.total && len(page.records) > 0 {
		page.cursor = "more"
	}
	return page, nil
}

// loadRelated reads related records by Id, 100 at a time.
func (runner *reportRunner) loadRelated(object string, values []Value) (map[string]Record, error) {
	held := runner.related[object]
	if held == nil {
		held = map[string]Record{}
		runner.related[object] = held
	}
	var missing []string
	for _, value := range values {
		id, ok := value.(string)
		if _, known := held[id]; !ok || known || slices.Contains(missing, id) ||
			runner.server.core.postgres() && !reportUUIDPattern.MatchString(id) {
			continue
		}
		missing = append(missing, id)
	}
	for chunk := range slices.Chunk(missing, reportPageSize) {
		page, err := runner.list(object, []reportFilter{{"Id", "in", chunk}}, "", "", reportPageSize, 0, "")
		if err != nil {
			return nil, err
		}
		for _, id := range chunk {
			held[id] = nil
		}
		for _, record := range page.records {
			held[toText(record["Id"])] = record
		}
	}
	return held, nil
}

var reportUUIDPattern = regexp.MustCompile(`(?i)^[0-9a-f-]{36}$`)

// followPaths copies followPaths(): the value at the end of a
// lookup path for each row; a final lookup shows its record's name.
func (runner *reportRunner) followPaths(rows []Record, steps []reportPathStep) ([]Value, error) {
	values := make([]Value, len(rows))
	for index, row := range rows {
		values[index] = recordFieldValue(row, steps[0].field)
	}
	for index := 1; index < len(steps); index++ {
		records, err := runner.loadRelated(steps[index-1].target, values)
		if err != nil {
			return nil, err
		}
		for at, value := range values {
			id, ok := value.(string)
			if values[at] = nil; ok && records[id] != nil {
				values[at] = recordFieldValue(records[id], steps[index].field)
			}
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
	records, err := runner.loadRelated(last.target, values)
	if err != nil {
		return nil, err
	}
	for at, value := range values {
		id, ok := value.(string)
		values[at] = nil
		if !ok || records[id] == nil {
			continue
		}
		if values[at] = value; nameField != "" && records[id][nameField] != nil {
			values[at] = records[id][nameField]
		}
	}
	return values, nil
}

/* ---------------- filters ---------------- */

// blockFilters copies blockFilters(): the date range on the block's
// date field, then each filter (blank or * means all).
func (runner *reportRunner) blockFilters(block ReportBlock, dates reportDates, inputs map[string]string) ([]reportFilter, error) {
	filters := []reportFilter{}
	if dates.given && block.DateField != "" {
		steps, err := runner.path(block.Object, block.DateField)
		if err != nil {
			return nil, err
		}
		if len(steps) != 1 {
			return nil, reportFail("The date field must be a field of " + block.Object)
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
		if dates.from != "" {
			filters = append(filters, reportFilter{steps[0].field, "gte", bound(dates.from)})
		}
		if dates.to != "" {
			filters = append(filters, reportFilter{steps[0].field, "lt", bound(dates.to)})
		}
	}
	for _, filter := range block.Filters {
		value := filter.Value
		if filter.Input != "" {
			if given, ok := inputs[strings.ToLower(filter.Input)]; ok {
				value = given
			}
		}
		if filter.Operator != "isBlank" && filter.Operator != "isNotBlank" && (value == "" || value == "*") {
			continue
		}
		one, err := runner.oneFilter(block.Object, filter.Field, filter.Operator, value)
		if err != nil {
			return nil, err
		}
		filters = append(filters, one)
	}
	if len(filters) > 20 {
		return nil, reportFail("Too many filters on " + block.Object)
	}
	return filters, nil
}

// oneFilter copies oneFilter(): a field, or one lookup step, is the list's own
// condition; deeper, the matching records are found one level down first.
func (runner *reportRunner) oneFilter(object, path, operator, value string) (reportFilter, error) {
	none := reportFilter{"Id", "eq", "00000000-0000-4000-8000-000000000000"}
	steps, err := runner.path(object, path)
	if err != nil {
		return none, err
	}
	// The in-memory store does not follow a lookup itself.
	if len(steps) == 1 || len(steps) == 2 && runner.server.core.postgres() {
		if operator != "in" {
			return reportFilter{path, operator, value}, nil
		}
		items := []string{}
		for _, item := range strings.Split(value, ",") {
			if item = strings.TrimSpace(item); item != "" && len(items) < 100 {
				items = append(items, item)
			}
		}
		return reportFilter{path, operator, items}, nil
	}
	_, rest, _ := strings.Cut(path, ".")
	inner, err := runner.oneFilter(steps[0].target, rest, operator, value)
	if err != nil {
		return none, err
	}
	page, err := runner.list(steps[0].target, []reportFilter{inner}, "", "", reportPageSize, 0, "")
	if err != nil {
		return none, err
	}
	if page.total > reportPageSize {
		return none, reportFail("The filter on " + path + " matches more than " +
			strconv.Itoa(reportPageSize) + " records: make it narrower")
	}
	if len(page.records) == 0 {
		return none, nil // No match: a filter no record passes.
	}
	ids := make([]string, len(page.records))
	for index, record := range page.records {
		ids[index] = toText(record["Id"])
	}
	return reportFilter{steps[0].field, "in", ids}, nil
}

/* ---------------- totals ---------------- */

// reportPlan is one column's total: an average is asked as SUM and COUNT, so
// groups can be combined.
type reportPlan struct {
	kind string
	a, b int
}

// reportNumber is JS Number(value ?? 0) of a total: a date is not a number (NaN).
func reportNumber(value any) float64 {
	switch typed := value.(type) {
	case nil:
		return 0
	case float64:
		return typed
	case string:
		if text := strings.TrimSpace(typed); text == "" {
			return 0
		} else if number, err := strconv.ParseFloat(text, 64); err == nil {
			return number
		}
	}
	return math.NaN()
}

// reportJSON: JSON has no NaN; the main server writes null.
func reportJSON(number float64) any {
	if math.IsNaN(number) || math.IsInf(number, 0) {
		return nil
	}
	return number
}

func (runner *reportRunner) plan(block ReportBlock) ([]reportPlan, []liveColumn, error) {
	var asks []liveColumn
	plans := make([]reportPlan, len(block.Columns))
	at := func(function AggregateFunction, field string) int {
		asks = append(asks, liveColumn{function, field})
		return len(asks) - 1
	}
	for index, column := range block.Columns {
		field := ""
		if column.Field != "" {
			steps, err := runner.path(block.Object, column.Field)
			if err != nil {
				return nil, nil, err
			}
			if len(steps) != 1 {
				return nil, nil, reportFail("Totals use fields of " + block.Object + " itself: " + column.Field + " follows a lookup")
			}
			if (column.Summary == "SUM" || column.Summary == "AVG") && steps[0].kind != "number" {
				return nil, nil, reportFail(column.Field + " is not a number field, so it cannot be summed or averaged")
			}
			if (column.Summary == "MIN" || column.Summary == "MAX") && steps[0].kind != "number" && steps[0].kind != "date" && steps[0].kind != "datetime" {
				return nil, nil, reportFail(map[string]string{"MIN": "MINIFS", "MAX": "MAXIFS"}[column.Summary] +
					" needs a number or date field: " + column.Field + " is not")
			}
			field = steps[0].field
		}
		plan := reportPlan{kind: column.Summary, b: -1}
		switch column.Summary {
		case "COUNT":
			plan.a = at(AggregateCount, "")
		case "AVG":
			plan.a = at(AggregateSum, field)
			plan.b = at(AggregateCount, "")
		default:
			plan.a = at(liveGroupKinds[column.Summary], field)
		}
		plans[index] = plan
	}
	return plans, asks, nil
}

func reportFinish(raw []float64, plans []reportPlan) []float64 {
	values := make([]float64, len(plans))
	for index, plan := range plans {
		values[index] = raw[plan.a]
		if plan.kind == "AVG" {
			if values[index] = 0; raw[plan.b] != 0 {
				values[index] = raw[plan.a] / raw[plan.b]
			}
		}
	}
	return values
}

func reportCombine(into, add []float64, asks []liveColumn) {
	for at, ask := range asks {
		switch ask.function {
		case AggregateMin:
			into[at] = math.Min(into[at], add[at])
		case AggregateMax:
			into[at] = math.Max(into[at], add[at])
		default:
			into[at] += add[at]
		}
	}
}

type reportTotals struct {
	keys   []string
	values []float64
}

// totals asks the database, in all or per group.
func (runner *reportRunner) totals(object string, filters []reportFilter, asks []liveColumn, groups []liveGroup) ([]float64, []reportTotals, error) {
	numbers := func(values []any) []float64 {
		out := make([]float64, len(values))
		for index, value := range values {
			out[index] = reportNumber(value)
		}
		return out
	}
	var overall []any
	var rows []liveTotalRow
	if core := runner.server.core; core.postgres() {
		if core.isSetupObject(object) {
			return nil, nil, uiInvalid("Totals are not available for " + object)
		}
		question, err := parseListQuestion(reportQuery(filters))
		if err != nil {
			return nil, nil, err
		}
		question.totals = &listTotals{columns: asks, groups: groups}
		if _, err := core.listRecords(runner.ctx, runner.session, object, question); err != nil {
			return nil, nil, err
		}
		overall, rows = question.totals.overall, question.totals.rows
	} else {
		filter, err := runner.tree(object, filters)
		if err != nil {
			return nil, nil, err
		}
		if filter == nil {
			filter = &Filter{Operator: FilterAnd}
		}
		if overall, rows, err = runner.server.liveFormulaTotals(runner.ctx, runner.session, object, filter, asks, groups); err != nil {
			return nil, nil, err
		}
	}
	out := make([]reportTotals, len(rows))
	for index, row := range rows {
		out[index] = reportTotals{row.keys, numbers(row.values)}
	}
	return numbers(overall), out, nil
}

/* ---------------- order ---------------- */

// reportOrder compares two texts as the main runner does (localeCompare with
// numeric), one per run: a Collator is not shared.
func (runner *reportRunner) compare(left, right string) int {
	if runner.words == nil {
		runner.words = collate.New(language.AmericanEnglish, collate.Numeric)
	}
	return runner.words.CompareString(left, right)
}

func reportWords(value any) string {
	if value == nil {
		return ""
	}
	return jsString(value)
}

/* ---------------- run ---------------- */

type reportDates struct {
	from, to string
	given    bool
}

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
		server: server, ctx: withRequestCache(ctx), session: session, location: location, zone: timeZone,
		objects: map[string]*reportObjectMeta{},
		related: map[string]map[string]Record{},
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
		err = runner.runTable(definition, result, reportDates{rangeFrom, rangeTo, hasRange}, inputs, limit)
	} else if len(definition.Blocks) == 1 &&
		(definition.Blocks[0].GroupBy2 != "" || definition.Blocks[0].GroupBy3 != "" ||
			definition.Blocks[0].Across != "") {
		err = runner.runPivot(definition, result, reportDates{rangeFrom, rangeTo, hasRange}, inputs, limit)
	} else {
		err = runner.runSummary(definition, result, reportDates{rangeFrom, rangeTo, hasRange}, inputs, limit)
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

func (runner *reportRunner) runTable(definition ReportDefinition, result *ReportResult, dates reportDates, inputs map[string]string, limit int) error {
	block := definition.Blocks[0]
	filters, err := runner.blockFilters(block, dates, inputs)
	if err != nil {
		return err
	}
	paths := make([][]reportPathStep, len(block.Columns))
	columns := make([]ReportResultColumn, len(block.Columns))
	for index, column := range block.Columns {
		if paths[index], err = runner.path(block.Object, column.Field); err != nil {
			return err
		}
		label := column.Label
		if label == "" {
			label = reportPathLabel(paths[index])
		}
		columns[index] = ReportResultColumn{Key: "c" + strconv.Itoa(index), Label: label,
			Type: reportColumnType(paths[index][len(paths[index])-1].kind)}
	}
	// Sort by a column of this Object itself; others keep the database order.
	sortField := ""
	for index, column := range columns {
		if step := paths[index][0]; definition.SortBy == column.Key && len(paths[index]) == 1 && step.kind != "lookup" && step.field != "Id" {
			sortField = step.field
		}
	}
	records, total, cursor := []Record{}, 0, ""
	for first := true; first || cursor != "" && len(records) < limit && len(records) < total; first = false {
		page, err := runner.list(block.Object, filters, sortField, definition.SortDir,
			min(reportPageSize, limit-len(records)), len(records), cursor)
		if err != nil {
			return err
		}
		if first {
			total = page.total
		}
		records, cursor = append(records, page.records...), page.cursor
	}
	rows := make([]map[string]any, len(records))
	for index, record := range records {
		rows[index] = map[string]any{"_id": record["Id"]}
	}
	var asks []liveColumn
	var asked []string
	for index, steps := range paths {
		values, err := runner.followPaths(records, steps)
		if err != nil {
			return err
		}
		for at, value := range values {
			rows[at][columns[index].Key] = value
		}
		if columns[index].Type == "number" && len(steps) == 1 {
			asks, asked = append(asks, liveColumn{AggregateSum, steps[0].field}), append(asked, columns[index].Key)
		}
	}
	// Totals of the number columns of this Object, over every matching record.
	if len(asks) > 0 {
		sums, _, err := runner.totals(block.Object, filters, asks, nil)
		if err != nil {
			return err
		}
		for index, key := range asked {
			result.Totals[key] = reportJSON(sums[index])
		}
	}
	result.Columns, result.Rows, result.Total, result.Cut = columns, rows, total, total > len(rows)
	return nil
}

type reportGroup struct {
	key    string
	label  string
	values []float64
}

const reportNoGroup = "\x00all"
const maxReportGroups = 5000

// blockGroups copies blockGroups(): database totals per group for one block.
func (runner *reportRunner) blockGroups(definition ReportDefinition, block ReportBlock, filters []reportFilter) ([]reportGroup, []float64, error) {
	plans, asks, err := runner.plan(block)
	if err != nil {
		return nil, nil, err
	}
	overall, _, err := runner.totals(block.Object, filters, asks, nil)
	if err != nil {
		return nil, nil, err
	}
	totals := reportFinish(overall, plans)
	if block.GroupBy == "" {
		label := block.Label
		if label == "" {
			label = "Total"
		}
		return []reportGroup{{reportNoGroup, label, totals}}, totals, nil
	}
	steps, err := runner.path(block.Object, block.GroupBy)
	if err != nil {
		return nil, nil, err
	}
	first := steps[0]
	if definition.Bucket != "" && (len(steps) != 1 || first.kind != "date" && first.kind != "datetime") {
		return nil, nil, reportFail("Day, week or month grouping needs a date field of " + block.Object)
	}
	group := liveGroup{field: first.field, bucket: definition.Bucket}
	if group.bucket != "" && first.kind == "datetime" {
		group.timeZone = runner.zone
	}
	_, raw, err := runner.totals(block.Object, filters, asks, []liveGroup{group})
	if err != nil {
		return nil, nil, err
	}
	groups := []reportGroup{}
	if first.kind != "lookup" {
		for _, row := range raw {
			key := row.keys[0]
			label := key
			switch {
			case definition.Bucket != "":
				label = bucketLabel(key, definition.Bucket)
			case first.kind == "boolean":
				if key == "true" {
					label = "Yes"
				} else if key == "false" {
					label = "No"
				}
			case key == "":
				label = "(blank)"
			}
			groups = append(groups, reportGroup{key, label, reportFinish(row.values, plans)})
		}
		return groups, totals, nil
	}
	// Grouped by a lookup, or a value further along it: the database groups by
	// the lookup, then each group is named and combined here.
	if len(raw) > maxReportGroups {
		return nil, nil, reportFail(fmt.Sprintf("Grouping by %s gives more than %d groups: add filters", block.GroupBy, maxReportGroups))
	}
	ids := make([]Record, len(raw))
	for index, row := range raw {
		ids[index] = Record{first.field: row.keys[0]}
	}
	labels, err := runner.followPaths(ids, steps)
	if err != nil {
		return nil, nil, err
	}
	merged := map[string]int{}
	for index, row := range raw {
		label := reportWords(labels[index])
		if label == "" {
			label = "(blank)"
		}
		if at, held := merged[label]; held {
			reportCombine(groups[at].values, row.values, asks)
			continue
		}
		merged[label] = len(groups)
		groups = append(groups, reportGroup{label, label, slices.Clone(row.values)})
	}
	for index := range groups {
		groups[index].values = reportFinish(groups[index].values, plans)
	}
	return groups, totals, nil
}

var reportSummaryWords = map[string]string{"SUM": "Sum", "AVG": "Average", "MIN": "Min", "MAX": "Max"}

// columnName is what a total is called, and the kind of value it shows.
func (runner *reportRunner) columnName(block ReportBlock, column ReportColumn) (string, string, error) {
	if column.Field == "" {
		return "Count", "number", nil
	}
	steps, err := runner.path(block.Object, column.Field)
	if err != nil {
		return "", "", err
	}
	name, kind := "Count", "number"
	if column.Summary != "COUNT" {
		name = reportSummaryWords[column.Summary] + " of " + reportPathLabel(steps)
	}
	if column.Summary == "MIN" || column.Summary == "MAX" {
		kind = reportColumnType(steps[0].kind)
	}
	return name, kind, nil
}

func (runner *reportRunner) runSummary(definition ReportDefinition, result *ReportResult, dates reportDates, inputs map[string]string, limit int) error {
	grouped, groupLabel := false, ""
	for _, block := range definition.Blocks {
		if block.GroupBy == "" {
			continue
		}
		grouped = true
		steps, err := runner.path(block.Object, block.GroupBy)
		if err != nil {
			return err
		}
		if groupLabel == "" {
			groupLabel = reportPathLabel(steps)
		}
	}
	columns := []ReportResultColumn{}
	if grouped {
		if groupLabel == "" {
			groupLabel = "Group"
		}
		columns = append(columns, ReportResultColumn{Key: "group", Label: groupLabel, Type: "text", Block: -1})
	}
	byKey := map[string]map[string]any{}
	rows := []map[string]any{}
	for blockIndex, block := range definition.Blocks {
		filters, err := runner.blockFilters(block, dates, inputs)
		if err != nil {
			return err
		}
		groups, totals, err := runner.blockGroups(definition, block, filters)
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
		}
		for index, column := range block.Columns {
			name, kind, err := runner.columnName(block, column)
			if err != nil {
				return err
			}
			key, label := fmt.Sprintf("b%d_c%d", blockIndex, index), column.Label
			if label == "" {
				if label = name; len(definition.Blocks) > 1 {
					label = objectLabel + ": " + name
				}
			}
			columns = append(columns, ReportResultColumn{Key: key, Label: label, Type: kind, Block: blockIndex})
			result.Totals[key] = reportJSON(totals[index])
		}
		for _, group := range groups {
			key := group.key
			if !grouped {
				key = reportNoGroup
			}
			row := byKey[key]
			if row == nil {
				if row = map[string]any{"_key": key}; grouped {
					row["group"] = group.label
				}
				byKey[key] = row
				rows = append(rows, row)
			}
			for index := range block.Columns {
				row[fmt.Sprintf("b%d_c%d", blockIndex, index)] = reportJSON(group.values[index])
			}
		}
	}
	// A group one Object has and another has not shows 0 for the other.
	for _, row := range rows {
		for _, column := range columns {
			if _, ok := row[column.Key]; !ok && column.Key != "group" {
				if row[column.Key] = ""; column.Type == "number" {
					row[column.Key] = float64(0)
				}
			}
		}
	}
	sortKey := ""
	if grouped {
		sortKey = "_key"
	}
	for _, column := range columns {
		if definition.SortBy == column.Key {
			sortKey = definition.SortBy
		}
	}
	if sortKey != "" {
		direction := 1
		if definition.SortDir == "desc" {
			direction = -1
		}
		slices.SortStableFunc(rows, func(a, b map[string]any) int {
			left, leftNumber := a[sortKey].(float64)
			right, rightNumber := b[sortKey].(float64)
			if leftNumber && rightNumber {
				return cmp.Compare(left, right) * direction
			}
			return runner.compare(reportWords(a[sortKey]), reportWords(b[sortKey])) * direction
		})
	}
	result.Columns, result.Rows = columns, rows[:min(len(rows), limit)]
	result.Total, result.Cut = len(rows), len(rows) > limit
	return nil
}

/* ---------------- pivot ---------------- */

const maxPivotColumns = 60

type pivotDim struct {
	steps         []reportPathStep
	bucket, label string
}
type pivotName struct{ label, sortKey string }
type pivotNode struct {
	pivotName
	raw      []float64
	across   map[string][]float64
	children map[string]*pivotNode
	order    []*pivotNode
}

func (node *pivotNode) add(values []float64, across *pivotName, asks []liveColumn) {
	if node.raw == nil {
		node.raw = slices.Clone(values)
	} else {
		reportCombine(node.raw, values, asks)
	}
	if across == nil {
		return
	}
	if held := node.across[across.label]; held != nil {
		reportCombine(held, values, asks)
	} else {
		node.across[across.label] = slices.Clone(values)
	}
}

func newPivotNode(name pivotName) *pivotNode {
	return &pivotNode{pivotName: name, across: map[string][]float64{}, children: map[string]*pivotNode{}}
}

// runPivot copies runPivot(): the database groups by every field at once;
// names and buckets are then put on, equal names combined, and subtotals and
// totals added from the same numbers.
func (runner *reportRunner) runPivot(definition ReportDefinition, result *ReportResult, dates reportDates, inputs map[string]string, limit int) error {
	block := definition.Blocks[0]
	filters, err := runner.blockFilters(block, dates, inputs)
	if err != nil {
		return err
	}
	isDate := func(steps []reportPathStep) bool {
		return len(steps) == 1 && (steps[0].kind == "date" || steps[0].kind == "datetime")
	}
	var rows []pivotDim
	bucketed := false
	for _, path := range []string{block.GroupBy, block.GroupBy2, block.GroupBy3} {
		if path == "" {
			continue
		}
		steps, err := runner.path(block.Object, path)
		if err != nil {
			return err
		}
		dim := pivotDim{steps: steps, label: reportPathLabel(steps)}
		if definition.Bucket != "" && isDate(steps) {
			dim.bucket, bucketed = definition.Bucket, true
		}
		rows = append(rows, dim)
	}
	if definition.Bucket != "" && !bucketed {
		return reportFail("Day, week or month grouping needs a date row field of " + block.Object)
	}
	dims := slices.Clone(rows)
	var across *pivotDim
	if block.Across != "" {
		steps, err := runner.path(block.Object, block.Across)
		if err != nil {
			return err
		}
		if definition.AcrossBucket != "" && !isDate(steps) {
			return reportFail("Day, week or month grouping needs a date Columns field of " + block.Object)
		}
		across = &pivotDim{steps, definition.AcrossBucket, reportPathLabel(steps)}
		dims = append(dims, *across)
	}
	plans, asks, err := runner.plan(block)
	if err != nil {
		return err
	}
	by := make([]liveGroup, len(dims))
	for index, dim := range dims {
		if by[index] = (liveGroup{field: dim.steps[0].field, bucket: dim.bucket}); dim.bucket != "" && dim.steps[0].kind == "datetime" {
			by[index].timeZone = runner.zone
		}
	}
	_, groups, err := runner.totals(block.Object, filters, asks, by)
	if err != nil {
		return err
	}
	if len(groups) > maxReportGroups {
		return reportFail(fmt.Sprintf("This report has more than %d groups: add filters", maxReportGroups))
	}
	// Each field's value as people read it, and a key that puts dates in date order.
	named := make([]map[string]pivotName, len(dims))
	for at, dim := range dims {
		var raw []string
		named[at] = map[string]pivotName{}
		for _, group := range groups {
			if _, seen := named[at][group.keys[at]]; !seen {
				named[at][group.keys[at]] = pivotName{}
				raw = append(raw, group.keys[at])
			}
		}
		first := dim.steps[0]
		labels := make([]Value, len(raw))
		if first.kind == "lookup" {
			ids := make([]Record, len(raw))
			for index, id := range raw {
				ids[index] = Record{first.field: id}
			}
			if labels, err = runner.followPaths(ids, dim.steps); err != nil {
				return err
			}
		} else {
			for index, key := range raw {
				labels[index] = key
			}
		}
		for index, key := range raw {
			text := reportWords(labels[index])
			switch {
			case dim.bucket != "":
				text = bucketLabel(key, dim.bucket)
			case first.kind == "boolean" && len(dim.steps) == 1 && key == "true":
				text = "Yes"
			case first.kind == "boolean" && len(dim.steps) == 1 && key == "false":
				text = "No"
			}
			name := pivotName{text, strings.ToLower(text)}
			if text == "" {
				name = pivotName{"(blank)", "\uffff"}
			}
			if dim.bucket != "" || isDate(dim.steps) {
				name.sortKey = key
			}
			named[at][key] = name
		}
	}

	// Rows as a tree (each level holds its subtotal), and the values of each Columns value.
	root := newPivotNode(pivotName{})
	var acrossValues []pivotName
	for _, group := range groups {
		var column *pivotName
		if across != nil {
			name := named[len(rows)][group.keys[len(rows)]]
			column = &name
			if at := slices.IndexFunc(acrossValues, func(item pivotName) bool { return item.label == name.label }); at < 0 {
				acrossValues = append(acrossValues, name)
			} else {
				acrossValues[at] = name
			}
		}
		root.add(group.values, column, asks)
		node := root
		for level := range rows {
			name := named[level][group.keys[level]]
			child := node.children[name.label]
			if child == nil {
				child = newPivotNode(name)
				node.children[name.label] = child
				node.order = append(node.order, child)
			}
			child.add(group.values, column, asks)
			node = child
		}
	}
	slices.SortStableFunc(acrossValues, func(a, b pivotName) int { return runner.compare(a.sortKey, b.sortKey) })
	if len(acrossValues) > maxPivotColumns {
		return reportFail(fmt.Sprintf("%s has more than %d values for columns: group its dates by week or month, or add filters", across.label, maxPivotColumns))
	}

	// Result columns: the row fields, then each value per Columns value, then the row totals.
	showTotals := across == nil || definition.showTotals()
	groupKeys := []string{"group", "group2", "group3"}
	columns := []ReportResultColumn{}
	for level, dim := range rows {
		columns = append(columns, ReportResultColumn{Key: groupKeys[level], Label: dim.label, Type: "text", Block: -1})
	}
	type valueColumn struct{ label, kind string }
	values := make([]valueColumn, len(block.Columns))
	for index, column := range block.Columns {
		name, kind, err := runner.columnName(block, column)
		if err != nil {
			return err
		}
		if column.Label != "" {
			name = column.Label
		}
		values[index] = valueColumn{name, kind}
	}
	several := len(values) > 1
	for j, name := range acrossValues {
		for i, value := range values {
			label := name.label
			if several {
				label += " · " + value.label
			}
			columns = append(columns, ReportResultColumn{Key: fmt.Sprintf("x%d_c%d", j, i), Label: label, Type: value.kind})
		}
	}
	if showTotals {
		for i, value := range values {
			label := value.label
			if across != nil {
				if label = "Total"; several {
					label = "Total · " + value.label
				}
			}
			columns = append(columns, ReportResultColumn{Key: fmt.Sprintf("b0_c%d", i), Label: label, Type: value.kind})
		}
	}
	number := func(node *pivotNode) map[string]float64 {
		row, raw := map[string]float64{}, node.raw
		if raw == nil {
			raw = make([]float64, len(asks))
		}
		if showTotals {
			for i, value := range reportFinish(raw, plans) {
				row[fmt.Sprintf("b0_c%d", i)] = value
			}
		}
		for j, name := range acrossValues {
			done := make([]float64, len(values))
			if held := node.across[name.label]; held != nil {
				done = reportFinish(held, plans)
			}
			for i := range values {
				row[fmt.Sprintf("x%d_c%d", j, i)] = done[i]
			}
		}
		return row
	}
	fill := func(row map[string]any, node *pivotNode) map[string]any {
		for key, value := range number(node) {
			row[key] = reportJSON(value)
		}
		return row
	}

	// Sort each level on its own: by name (dates in date order), or by a value.
	sortKey, direction, byName := "", 1, 1
	for _, column := range columns {
		if column.Key == definition.SortBy && column.Block == 0 {
			sortKey = definition.SortBy
		}
	}
	if definition.SortDir == "desc" {
		direction = -1
	}
	if definition.SortBy == "group" {
		byName = direction
	}
	ordered := func(node *pivotNode) []*pivotNode {
		list, worth := slices.Clone(node.order), map[*pivotNode]float64{}
		if sortKey != "" {
			for _, child := range list {
				worth[child] = number(child)[sortKey]
			}
		}
		slices.SortStableFunc(list, func(a, b *pivotNode) int {
			if sortKey != "" {
				if order := cmp.Compare(worth[a], worth[b]) * direction; order != 0 {
					return order
				}
				return runner.compare(a.sortKey, b.sortKey)
			}
			return runner.compare(a.sortKey, b.sortKey) * byName
		})
		return list
	}
	out := []map[string]any{}
	var walk func(node *pivotNode, path []string)
	walk = func(node *pivotNode, path []string) {
		level := len(path)
		start := func(key string) map[string]any {
			row := map[string]any{"_key": key}
			for at, name := range path {
				row[groupKeys[at]] = name
			}
			return row
		}
		if level == len(rows) {
			out = append(out, fill(start(strings.Join(path, "\x1f")), node))
			return
		}
		for _, child := range ordered(node) {
			below := append(slices.Clone(path), child.label)
			walk(child, below)
			// A subtotal after each group that has groups under it.
			if definition.subtotals() && level+1 < len(rows) {
				row := start(strings.Join(below, "\x1f") + "\x1ftotal")
				row["_subtotal"], row[groupKeys[level]] = level+1, child.label+" total"
				out = append(out, fill(row, child))
			}
		}
	}
	if len(groups) > 0 {
		walk(root, nil)
	}
	levels := len(rows)
	result.Columns, result.Rows, result.Totals = columns, out[:min(len(out), limit)], fill(map[string]any{}, root)
	result.Total, result.Cut, result.Levels = len(out), len(out) > limit, &levels
	return nil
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
