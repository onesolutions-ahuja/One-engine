package engine

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Record defaults, validation and formula fields, copying the main
// runtime's record engine:
//
//   - Defaults run on create only (clone and bulk create go through
//     Create). A formula default beats a literal default; a supplied
//     value, even null or "", beats both.
//   - Validation: type checks, required, restricted picklists,
//     reference targets, master-detail reparenting, then declarative
//     validation rules in sort order. A rule returning true means
//     the record is INVALID.
//   - Formula fields are computed at read, never stored; writing one
//     is a read-only error. An unreadable formula field is omitted;
//     an unreadable dependency reads as null.
//
// Postgres mode reads metadata from md_field_definitions,
// md_field_default_formulas and md_validation_rules. Memory mode
// reads the package schema when the converter carries definitions;
// without them it is a no-op, as before.

type fieldRule struct {
	api                string
	label              string
	dataType           string
	relatedObject      string
	required           bool
	defaultValue       *string
	defaultFormula     string
	formulaExpression  string
	formulaReturnType  string
	picklistRestricted bool
	picklistValues     []string // memory mode only; Postgres queries live
	relationshipType   string
	deleteBehavior     string
	trackHistory       bool
	rollupChildObject  string
	rollupRelationship string
	rollupOperation    string
	rollupSourceField  string
	rollupFilterLogic  string
	rollupFilters      []rollupFilter
	allowReparenting   bool
	autoNumberFormat   string
	autoNumberScope    string // the fields it is numbered separately for
	controllerField    string // the field a dependent picklist follows
	maxLength          *int
	precision          *int
	scale              *int
}

func (rule *fieldRule) displayLabel() string {
	if rule.label != "" {
		return rule.label
	}
	return rule.api
}

func (rule *fieldRule) readOnly() bool {
	switch rule.dataType {
	case "formula", "rollup", "autonumber":
		return true
	}
	return false
}

type validationRule struct {
	api          string
	label        string
	expression   string
	errorMessage string
	errorField   string
	sortOrder    int
}

type rollupFilter struct {
	field    string
	operator string
	value    string
}

type objectRules struct {
	fields            map[string]*fieldRule
	order             []string
	validation        []validationRule
	trackFieldHistory bool
	preventDelete     bool
}

func (rules *objectRules) rollupFields() []*fieldRule {
	var rollups []*fieldRule
	for _, api := range rules.order {
		if rule := rules.fields[api]; rule.dataType == "rollup" && rule.rollupChildObject != "" {
			rollups = append(rollups, rule)
		}
	}
	return rollups
}

func (rules *objectRules) formulaFields() []*fieldRule {
	var formulas []*fieldRule
	for _, api := range rules.order {
		if rule := rules.fields[api]; rule.dataType == "formula" && rule.formulaExpression != "" {
			formulas = append(formulas, rule)
		}
	}
	return formulas
}

// --- loading metadata ---

type cachedObjectRules struct {
	rules   *objectRules
	expires time.Time
}

// Postgres field metadata is cached briefly: it changes only when an
// admin edits fields, and page loads must not pay for it every time.
var objectRulesCache sync.Map // tenant/object -> cachedObjectRules

const objectRulesCacheTTL = 30 * time.Second

// loadObjectRules returns nil rules when the object carries no field
// metadata (memory mode without package definitions, or a Postgres
// object with no definitions); callers then skip defaults,
// validation and formula fields, exactly as before this port.
func (core *engineCore) loadObjectRules(ctx context.Context, session Session, object string, withValidation bool) (*objectRules, error) {
	if !core.postgres() {
		return core.memoryObjectRules(session, object), nil
	}
	key := session.tenantID + "/" + object
	if cached, ok := objectRulesCache.Load(key); ok {
		entry := cached.(cachedObjectRules)
		if time.Now().Before(entry.expires) && (!withValidation || entry.rules == nil || entry.rules.validation != nil) {
			return entry.rules, nil
		}
	}
	fieldColumns, err := core.tableColumns(ctx, "md_field_definitions")
	if err != nil {
		return nil, err
	}
	optional := func(column, alias string) string {
		if fieldColumns[column] {
			return "f." + column + " AS " + alias
		}
		return "NULL AS " + alias
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT f.api_name, f.label, f.data_type, f.related_object, f.required,
  f.default_value, f.formula_expression, f.formula_return_type,
  f.picklist_restricted, f.relationship_type, f.allow_reparenting,
  f.max_length, f.precision, f.scale, d.expression AS default_formula,
  `+optional("delete_behavior", "delete_behavior")+`,
  `+optional("track_history", "track_history")+`,
  `+optional("rollup_child_object", "rollup_child_object")+`,
  `+optional("rollup_relationship_field", "rollup_relationship_field")+`,
  `+optional("rollup_operation", "rollup_operation")+`,
  `+optional("rollup_source_field", "rollup_source_field")+`,
  `+optional("rollup_filter_logic", "rollup_filter_logic")+`,
  `+optional("auto_number_format", "auto_number_format")+`,
  `+optional("auto_number_scope_field", "auto_number_scope_field")+`,
  (SELECT c.controller_field_api FROM md_field_dependencies c
   WHERE c.tenant_id = f.tenant_id AND c.object_api = f.object_api AND c.field_api = f.api_name) AS controller_field
FROM md_field_definitions f
LEFT JOIN md_field_default_formulas d
  ON d.tenant_id = f.tenant_id AND d.object_api = f.object_api AND d.field_api = f.api_name
WHERE f.tenant_id = $1 AND f.object_api = $2 AND f.deleted_at IS NULL
ORDER BY f.api_name`, session.tenantID, object)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		objectRulesCache.Store(key, cachedObjectRules{nil, time.Now().Add(objectRulesCacheTTL)})
		return nil, nil
	}
	rules := &objectRules{fields: map[string]*fieldRule{}}
	for _, row := range rows {
		rule := &fieldRule{
			api: rowString(row, "api_name"), label: rowString(row, "label"),
			dataType: rowString(row, "data_type"), relatedObject: rowString(row, "related_object"),
			required: rowBool(row, "required"), defaultFormula: rowString(row, "default_formula"),
			formulaExpression:  rowString(row, "formula_expression"),
			formulaReturnType:  rowString(row, "formula_return_type"),
			picklistRestricted: rowBool(row, "picklist_restricted"),
			relationshipType:   rowString(row, "relationship_type"),
			deleteBehavior:     rowString(row, "delete_behavior"),
			trackHistory:       rowBool(row, "track_history"),
			rollupChildObject:  rowString(row, "rollup_child_object"),
			rollupRelationship: rowString(row, "rollup_relationship_field"),
			rollupOperation:    rowString(row, "rollup_operation"),
			rollupSourceField:  rowString(row, "rollup_source_field"),
			rollupFilterLogic:  rowString(row, "rollup_filter_logic"),
			allowReparenting:   rowBool(row, "allow_reparenting"),
			autoNumberFormat:   rowString(row, "auto_number_format"),
			autoNumberScope:    rowString(row, "auto_number_scope_field"),
			controllerField:    rowString(row, "controller_field"),
		}
		if value, ok := row["default_value"].(string); ok {
			rule.defaultValue = &value
		}
		rule.maxLength = rowIntPointer(row, "max_length")
		rule.precision = rowIntPointer(row, "precision")
		rule.scale = rowIntPointer(row, "scale")
		rules.fields[rule.api] = rule
		rules.order = append(rules.order, rule.api)
	}
	if withValidation {
		ruleRows, err := core.querierFor(ctx).query(ctx, `
SELECT api_name, label, expression, error_message, error_field_api, sort_order
FROM md_validation_rules
WHERE tenant_id = $1 AND object_api = $2 AND active = true
ORDER BY sort_order, api_name`, session.tenantID, object)
		if err != nil {
			return nil, err
		}
		rules.validation = []validationRule{}
		for _, row := range ruleRows {
			rules.validation = append(rules.validation, validationRule{
				api: rowString(row, "api_name"), label: rowString(row, "label"),
				expression: rowString(row, "expression"), errorMessage: rowString(row, "error_message"),
				errorField: rowString(row, "error_field_api"), sortOrder: int(rowInt(row, "sort_order")),
			})
		}
	}
	if err := core.loadObjectSettings(ctx, session, object, rules); err != nil {
		return nil, err
	}
	if len(rules.rollupFields()) > 0 {
		if err := core.loadRollupFilters(ctx, session, object, rules); err != nil {
			return nil, err
		}
	}
	objectRulesCache.Store(key, cachedObjectRules{rules, time.Now().Add(objectRulesCacheTTL)})
	return rules, nil
}

var tableColumnsCache sync.Map // table -> map[string]bool

// tableColumns lists a table's columns, cached: metadata tables gain
// columns over platform versions and older schemas must not break
// record writes.
func (core *engineCore) tableColumns(ctx context.Context, table string) (map[string]bool, error) {
	if cached, ok := tableColumnsCache.Load(table); ok {
		return cached.(map[string]bool), nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT column_name FROM information_schema.columns
WHERE table_schema = current_schema() AND table_name = $1`, table)
	if err != nil {
		return nil, err
	}
	columns := map[string]bool{}
	for _, row := range rows {
		columns[rowString(row, "column_name")] = true
	}
	tableColumnsCache.Store(table, columns)
	return columns, nil
}

func (core *engineCore) tableExists(ctx context.Context, table string) bool {
	columns, err := core.tableColumns(ctx, table)
	return err == nil && len(columns) > 0
}

// loadObjectSettings reads object-level flags when the columns exist.
func (core *engineCore) loadObjectSettings(ctx context.Context, session Session, object string, rules *objectRules) error {
	columns, err := core.tableColumns(ctx, "md_object_definitions")
	if err != nil || len(columns) == 0 {
		return err
	}
	var selections []string
	if columns["prevent_delete"] {
		selections = append(selections, "prevent_delete")
	}
	if len(selections) == 0 && !core.tableExists(ctx, "md_object_manager_settings") {
		return nil
	}
	if columns["prevent_delete"] {
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT prevent_delete FROM md_object_definitions
WHERE tenant_id = $1 AND api_name = $2`, session.tenantID, object)
		if err != nil {
			return err
		}
		if len(rows) > 0 {
			rules.preventDelete = rowBool(rows[0], "prevent_delete")
		}
	}
	if core.tableExists(ctx, "md_object_manager_settings") {
		settingsColumns, err := core.tableColumns(ctx, "md_object_manager_settings")
		if err == nil && settingsColumns["track_field_history"] {
			rows, err := core.querierFor(ctx).query(ctx, `
SELECT track_field_history FROM md_object_manager_settings
WHERE tenant_id = $1 AND object_api = $2`, session.tenantID, object)
			if err != nil {
				return err
			}
			if len(rows) > 0 {
				rules.trackFieldHistory = rowBool(rows[0], "track_field_history")
			}
		}
	}
	return nil
}

func (core *engineCore) loadRollupFilters(ctx context.Context, session Session, object string, rules *objectRules) error {
	if !core.tableExists(ctx, "md_field_rollup_filters") {
		return nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT rollup_field_api, filter_field_api, operator, value_text
FROM md_field_rollup_filters
WHERE tenant_id = $1 AND object_api = $2
ORDER BY rollup_field_api, sort_order`, session.tenantID, object)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if rule := rules.fields[rowString(row, "rollup_field_api")]; rule != nil {
			rule.rollupFilters = append(rule.rollupFilters, rollupFilter{
				field: rowString(row, "filter_field_api"), operator: rowString(row, "operator"),
				value: rowString(row, "value_text"),
			})
		}
	}
	return nil
}

func rowIntPointer(row map[string]any, column string) *int {
	if row[column] == nil {
		return nil
	}
	value := int(rowInt(row, column))
	return &value
}

// tenantPackages lists loaded packages for a tenant, session app
// first: triggers, rollups and relationships are tenant-wide in the
// main runtime, not per app.
func (core *engineCore) tenantPackages(session Session) []*tenantPackage {
	if core.loader == nil {
		return nil
	}
	var packages []*tenantPackage
	if pkg := core.loader.currentByAPI(session.tenantID, session.appAPI); pkg != nil {
		packages = append(packages, pkg)
	}
	for _, pkg := range core.loader.all() {
		if pkg.app.TenantID != session.tenantID {
			continue
		}
		seen := false
		for _, existing := range packages {
			if existing == pkg {
				seen = true
			}
		}
		if !seen {
			packages = append(packages, pkg)
		}
	}
	return packages
}

func (core *engineCore) memoryObjectRules(session Session, object string) *objectRules {
	var schema schemaObject
	found := false
	for _, pkg := range core.tenantPackages(session) {
		if candidate, ok := pkg.data.Schema.Objects[object]; ok && len(candidate.FieldDefinitions) > 0 {
			schema, found = candidate, true
			break
		}
	}
	if !found {
		return nil
	}
	rules := &objectRules{fields: map[string]*fieldRule{}, validation: []validationRule{},
		trackFieldHistory: schema.TrackFieldHistory, preventDelete: schema.PreventDelete}
	for _, definition := range schema.FieldDefinitions {
		if definition.APIName == "" {
			continue
		}
		restricted := true
		if definition.PicklistRestricted != nil {
			restricted = *definition.PicklistRestricted
		}
		rule := &fieldRule{
			api: definition.APIName, label: definition.Label, dataType: definition.DataType,
			relatedObject: definition.RelatedObject, required: definition.Required,
			defaultValue: definition.DefaultValue, defaultFormula: definition.DefaultFormula,
			formulaExpression: definition.FormulaExpression, formulaReturnType: definition.FormulaReturnType,
			picklistRestricted: restricted, picklistValues: definition.PicklistValues,
			relationshipType: definition.RelationshipType, deleteBehavior: definition.DeleteBehavior,
			trackHistory: definition.TrackHistory, rollupChildObject: definition.RollupChildObject,
			rollupRelationship: definition.RollupRelationship, rollupOperation: definition.RollupOperation,
			rollupSourceField: definition.RollupSourceField, rollupFilterLogic: definition.RollupFilterLogic,
			allowReparenting: definition.AllowReparenting,
			maxLength:        definition.MaxLength, precision: definition.Precision, scale: definition.Scale,
		}
		for _, filter := range definition.RollupFilters {
			rule.rollupFilters = append(rule.rollupFilters, rollupFilter{
				field: filter.Field, operator: filter.Operator, value: filter.Value})
		}
		if _, exists := rules.fields[rule.api]; !exists {
			rules.order = append(rules.order, rule.api)
		}
		rules.fields[rule.api] = rule
	}
	sort.Strings(rules.order)
	for _, rule := range schema.ValidationRules {
		if rule.Active != nil && !*rule.Active {
			continue
		}
		rules.validation = append(rules.validation, validationRule{
			api: rule.APIName, label: rule.Label, expression: rule.Expression,
			errorMessage: rule.ErrorMessage, errorField: rule.ErrorField, sortOrder: rule.SortOrder,
		})
	}
	sort.Slice(rules.validation, func(i, j int) bool {
		if rules.validation[i].sortOrder != rules.validation[j].sortOrder {
			return rules.validation[i].sortOrder < rules.validation[j].sortOrder
		}
		return rules.validation[i].api < rules.validation[j].api
	})
	return rules
}

// --- evaluating stored formulas against a record ---

// recordFormula is one evaluation context: the record values plus
// how references resolve (defaults, validation and formula fields
// differ on permissions and dependency handling).
type recordFormula struct {
	core    *engineCore
	session Session
	object  string
	rules   *objectRules
	values  Record
	prior   Record
	isNew   bool
	// resolveField, when set, overrides plain value lookup for an
	// own-object field (dependency resolution for defaults and
	// formula fields).
	resolveField func(ctx context.Context, field string) (Value, error)
	// strictReadPermissions: referenced fields need read permission
	// or the evaluation fails Permission denied (formula defaults).
	strictReadPermissions bool
	// unreadableAsNull: an unreadable dependency reads as null
	// (formula fields).
	unreadableAsNull bool
	readable         map[string]bool // precomputed own-object readability, may be nil
}

func (formula *recordFormula) evaluate(ctx context.Context, expression string) (Value, error) {
	node, err := parseFormula(expression)
	if err != nil {
		return nil, &Error{Code: CodeValidation, Message: err.Error()}
	}
	state := newActionState(formula.core, formula.session, nil, ActionInputs{})
	state.recordContext = &recordEvalContext{
		values: formula.values, prior: formula.prior, isNew: formula.isNew,
		resolve: formula.resolveReference,
	}
	return state.eval(ctx, node)
}

func (formula *recordFormula) resolveReference(ctx context.Context, path []string) (Value, error) {
	// Object.Field on the record's own object is the field itself, unless
	// the object has a lookup field with that same name.
	if len(path) > 1 && path[0] == formula.object && formula.rules.fields[path[0]] == nil {
		path = path[1:]
	}
	if len(path) == 0 {
		return nil, nil
	}
	field := path[0]
	if len(path) == 1 {
		if formula.strictReadPermissions {
			allowed, err := formula.core.services.Permissions.Allowed(ctx, formula.session,
				formula.object+"."+field, PermissionRead)
			if err != nil {
				return nil, err
			}
			if !allowed {
				return nil, ErrPermissionDenied
			}
		}
		if formula.unreadableAsNull && formula.readable != nil && !formula.readable[field] {
			if rule := formula.rules.fields[field]; rule == nil || rule.dataType != "formula" {
				return nil, nil
			}
		}
		if formula.resolveField != nil {
			return formula.resolveField(ctx, field)
		}
		return formula.values[field], nil
	}
	// One lookup hop: $Record.Relationship.Field. The relationship
	// field holds the target record id.
	rule := formula.rules.fields[field]
	if rule == nil || rule.relatedObject == "" {
		if formula.strictReadPermissions {
			return nil, ErrPermissionDenied
		}
		return nil, nil
	}
	targetID, _ := formula.values[field].(string)
	if targetID == "" {
		return nil, nil
	}
	target, err := formula.loadRelatedRecord(ctx, rule.relatedObject, targetID)
	if err != nil {
		return nil, err
	}
	if target == nil {
		if formula.strictReadPermissions {
			return nil, ErrPermissionDenied
		}
		return nil, nil
	}
	if formula.strictReadPermissions {
		allowed, err := formula.core.services.Permissions.Allowed(ctx, formula.session,
			rule.relatedObject+"."+path[1], PermissionRead)
		if err != nil {
			return nil, err
		}
		if !allowed {
			return nil, ErrPermissionDenied
		}
	}
	if formula.unreadableAsNull {
		allowed, err := formula.core.services.Permissions.Allowed(ctx, formula.session,
			rule.relatedObject+"."+path[1], PermissionRead)
		if err != nil {
			return nil, err
		}
		if !allowed {
			return nil, nil
		}
	}
	return walkPath(target[path[1]], path[2:]), nil
}

// loadRelatedRecord reads one related record the actor may read, or
// nil when it is missing or unreadable.
func (formula *recordFormula) loadRelatedRecord(ctx context.Context, object, recordID string) (Record, error) {
	if !formula.core.postgres() {
		record, found := formula.core.memory.getRecord(formula.session.tenantID, object, recordID)
		if !found || !formula.core.memoryRecordAllowed(formula.session, object, record, PermissionRead) {
			return nil, nil
		}
		return record, nil
	}
	native, err := formula.core.nativeMetadata(ctx, formula.session.tenantID, object)
	if err != nil {
		return nil, nil
	}
	builder := &sqlBuilder{}
	tenantParam := builder.bind(formula.session.tenantID)
	objectParam := builder.bind(object)
	idParam := builder.bind(recordID)
	access, err := formula.core.recordAccess(ctx, builder, formula.session, object)
	if err != nil {
		return nil, err
	}
	sql := fmt.Sprintf(`
SELECT r.id, r.created_at, r.updated_at, COALESCE(r.owner_id, r.owner_queue_id) AS owner_id,
  r.record_type_id, nr.extras, nr.present_fields %s
FROM md_records r
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s AND r.id = %s
  AND r.is_deleted = false AND (%s)`,
		native.selectColumns(), native.tableName, tenantParam, objectParam, idParam, access)
	rows, err := formula.core.querierFor(ctx).query(ctx, sql, builder.args...)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}
	return native.assembleRecord(rows[0]), nil
}

// --- defaults (create only) ---

func decodeLiteralDefault(rule *fieldRule) Value {
	text := *rule.defaultValue
	switch rule.dataType {
	case "number", "currency", "percent":
		if number, err := strconv.ParseFloat(strings.TrimSpace(text), 64); err == nil {
			return number
		}
		return text
	case "boolean":
		return strings.EqualFold(strings.TrimSpace(text), "true")
	default:
		return text
	}
}

// applyDefaults fills undefined fields on create. values is mutated;
// supplied keys (even null or "") are never overwritten.
func (core *engineCore) applyDefaults(ctx context.Context, session Session, object string, rules *objectRules, values map[string]Value) error {
	// Formula defaults first: they beat literal defaults, and a
	// formula reading another defaulted field resolves it depth-first.
	pending := map[string]*fieldRule{}
	for _, api := range rules.order {
		rule := rules.fields[api]
		if rule.defaultFormula == "" {
			continue
		}
		if _, supplied := values[api]; supplied {
			continue
		}
		switch rule.dataType {
		case "autonumber", "formula", "rollup", "encryptedtext", "reference":
			return &Error{Code: CodeValidation,
				Message: "Invalid formula default target: " + api, Field: api}
		}
		pending[api] = rule
	}
	resolved := map[string]bool{}
	var visiting []string
	var ensure func(ctx context.Context, field string) (Value, error)
	ensure = func(ctx context.Context, field string) (Value, error) {
		rule, isPending := pending[field]
		if !isPending || resolved[field] {
			return values[field], nil
		}
		for _, inStack := range visiting {
			if inStack == field {
				return nil, &Error{Code: CodeValidation,
					Message: "Cyclic formula default: " + field, Field: field}
			}
		}
		visiting = append(visiting, field)
		formula := &recordFormula{
			core: core, session: session, object: object, rules: rules,
			values: values, isNew: true, strictReadPermissions: true,
			resolveField: func(ctx context.Context, dependency string) (Value, error) {
				if _, isPending := pending[dependency]; isPending && !resolved[dependency] {
					return ensure(ctx, dependency)
				}
				return values[dependency], nil
			},
		}
		result, err := formula.evaluate(ctx, rule.defaultFormula)
		visiting = visiting[:len(visiting)-1]
		if err != nil {
			return nil, err
		}
		resolved[field] = true
		if result == nil && isBareRecordReference(rule.defaultFormula) {
			// Undefined: leave unset so the literal default applies.
			return nil, nil
		}
		switch result.(type) {
		case nil, string, float64, bool:
			values[field] = result
		default:
			return nil, &Error{Code: CodeValidation,
				Message: "Invalid formula default result: " + field, Field: field}
		}
		return values[field], nil
	}
	for _, api := range rules.order {
		if _, isPending := pending[api]; isPending {
			if _, err := ensure(ctx, api); err != nil {
				return err
			}
		}
	}
	// Literal defaults fill whatever is still undefined.
	for _, api := range rules.order {
		rule := rules.fields[api]
		if rule.defaultValue == nil || rule.readOnly() {
			continue
		}
		if _, supplied := values[api]; !supplied {
			values[api] = decodeLiteralDefault(rule)
		}
	}
	return nil
}

// isBareRecordReference reports whether the whole expression is one
// record reference, whose absent value means undefined rather than
// an explicit null.
func isBareRecordReference(expression string) bool {
	node, err := parseFormula(expression)
	return err == nil && node.Kind == "reference" && node.Scope == "record"
}

// --- validation ---

var (
	emailPattern = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
	phonePattern = regexp.MustCompile(`(?i)^\+?[0-9().\-\s]*(?:\s*(?:x|ext\.?|#)\s*\d+)?$`)
	urlPattern   = regexp.MustCompile(`(?i)^https?://[^\s]+$`)
	uuidPattern  = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	datePattern  = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}$`)
	timePattern  = regexp.MustCompile(`^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$`)
)

func validationError(message, field string) error {
	return &Error{Code: CodeValidation, Message: message, Field: field}
}

// emptyToNullTypes: "" becomes null before the required check.
func emptyToNull(dataType string) bool {
	switch dataType {
	case "currency", "percent", "number", "boolean", "date", "datetime", "time", "reference":
		return true
	}
	return false
}

// normalizeFieldValueForWrite checks one supplied value against its
// field type and returns the value to store, copying the main
// runtime's messages. Null passes here; required handles it.
func normalizeFieldValueForWrite(rule *fieldRule, value Value) (Value, error) {
	if value == "" && emptyToNull(rule.dataType) {
		return nil, nil
	}
	if value == nil {
		return nil, nil
	}
	switch rule.dataType {
	case "number", "currency", "percent":
		number, ok := numericValue(value)
		if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
			return nil, validationError("Invalid number field: "+rule.api, rule.api)
		}
		return normalizeNumber(rule, number)
	case "boolean":
		if _, ok := value.(bool); !ok {
			return nil, validationError("Invalid boolean field: "+rule.api, rule.api)
		}
		return value, nil
	case "date":
		text, ok := value.(string)
		if !ok || !datePattern.MatchString(text) {
			return nil, validationError("Invalid date field: "+rule.api, rule.api)
		}
		if _, err := time.Parse("2006-01-02", text); err != nil {
			return nil, validationError("Invalid date field: "+rule.api, rule.api)
		}
		return text, nil
	case "datetime":
		text, ok := value.(string)
		if !ok {
			return nil, validationError("Invalid datetime field: "+rule.api, rule.api)
		}
		parsed, err := parseDateTimeValue(text)
		if err != nil {
			return nil, validationError("Invalid datetime field: "+rule.api, rule.api)
		}
		return parsed.UTC().Format("2006-01-02T15:04:05.000Z"), nil
	case "time":
		text, ok := value.(string)
		if !ok {
			return nil, validationError("Invalid time field: "+rule.api, rule.api)
		}
		normalized, err := normalizeTimeText(text)
		if err != nil {
			return nil, validationError("Invalid time field: "+rule.api, rule.api)
		}
		return normalized, nil
	case "email":
		text, ok := value.(string)
		if !ok || !emailPattern.MatchString(text) {
			return nil, validationError("Invalid email field: "+rule.api, rule.api)
		}
		return text, nil
	case "phone":
		text, ok := value.(string)
		if !ok || len(text) > 40 || !strings.ContainsAny(text, "0123456789") || !phonePattern.MatchString(text) {
			return nil, validationError("Invalid phone field: "+rule.api, rule.api)
		}
		return text, nil
	case "url":
		text, ok := value.(string)
		if !ok || !urlPattern.MatchString(text) {
			return nil, validationError("Invalid URL field: "+rule.api, rule.api)
		}
		return text, nil
	case "picklist", "multipicklist":
		if _, ok := value.(string); !ok {
			return nil, validationError("Invalid picklist value: "+rule.api, rule.api)
		}
		return value, nil
	case "reference":
		text, ok := value.(string)
		if !ok || !uuidPattern.MatchString(text) {
			return nil, validationError("Invalid relationship: "+rule.api, rule.api)
		}
		return text, nil
	case "geolocation":
		return normalizePlace(rule, value)
	case "address":
		return normalizeAddress(rule, value)
	case "text", "textarea", "longtext", "richtext", "encryptedtext", "file", "image":
		text, ok := value.(string)
		if !ok {
			return nil, validationError("Invalid text field: "+rule.api, rule.api)
		}
		if rule.maxLength != nil && utf16Length(text) > *rule.maxLength {
			return nil, validationError("Invalid text length: "+rule.api, rule.api)
		}
		if rule.dataType == "richtext" {
			if text = sanitizeRichText(text); rule.maxLength != nil && utf16Length(text) > *rule.maxLength {
				return nil, validationError("Invalid text length: "+rule.api, rule.api)
			}
		}
		return text, nil
	default:
		return value, nil
	}
}

func numericValue(value Value) (float64, bool) {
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
	}
	return 0, false
}

func parseDateTimeValue(text string) (time.Time, error) {
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if parsed, err := time.Parse(layout, text); err == nil {
			return parsed, nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid datetime %q", text)
}

func normalizeTimeText(text string) (string, error) {
	match := timePattern.FindStringSubmatch(text)
	if match == nil {
		return "", fmt.Errorf("invalid time %q", text)
	}
	seconds := match[3]
	if seconds == "" {
		seconds = "00"
	}
	millis := (match[4] + "000")[:3]
	return fmt.Sprintf("%s:%s:%s.%s", match[1], match[2], seconds, millis), nil
}

// validateRecordWrite runs the full write validation for one create
// or update. values is mutated to the normalized values to store.
// merged is the record the validation rules see (values on create,
// prior overlaid with values on update); prior is nil on create.
func (core *engineCore) validateRecordWrite(ctx context.Context, session Session, object string, rules *objectRules, values map[string]Value, prior Record, creating bool) error {
	// Unknown, read-only and type checks, in field-name order so the
	// first error is deterministic.
	supplied := make([]string, 0, len(values))
	for field := range values {
		supplied = append(supplied, field)
	}
	sort.Strings(supplied)
	givenNull := map[string]bool{}
	for _, field := range supplied {
		givenNull[field] = values[field] == nil
		if field == "OwnerId" || field == "RecordTypeId" || field == "Id" {
			continue
		}
		rule, known := rules.fields[field]
		if !known {
			return validationError("Unknown field: "+field, field)
		}
		if rule.readOnly() {
			return validationError("Field is read-only: "+field, field)
		}
		normalized, err := normalizeFieldValueForWrite(rule, values[field])
		if err != nil {
			return err
		}
		values[field] = normalized
	}
	if core.postgres() {
		action := PermissionEdit
		if creating {
			action = PermissionCreate
		}
		if _, err := core.checkSystemFields(ctx, session, object, values, action); err != nil {
			return err
		}
	}
	// Restricted picklists, files and reference targets.
	for _, field := range supplied {
		rule, known := rules.fields[field]
		if !known {
			continue
		}
		value := values[field]
		switch rule.dataType {
		case "picklist", "multipicklist":
			if !rule.picklistRestricted || value == nil {
				continue
			}
			text, _ := value.(string)
			if err := core.checkPicklistValue(ctx, session, object, rule, text); err != nil {
				return err
			}
		case "image", "file":
			if text, given := value.(string); given && core.postgres() {
				if err := core.checkAsset(ctx, session, rule, text); err != nil {
					return err
				}
			}
		case "reference":
			if value == nil {
				continue
			}
			targetID, _ := value.(string)
			if err := core.checkReferenceTarget(ctx, session, rule, targetID); err != nil {
				return err
			}
			if !creating && prior != nil && isMasterDetail(rule) && !rule.allowReparenting {
				previous, _ := prior[field].(string)
				if previous != "" && previous != targetID {
					return validationError(
						"Master-Detail relationship does not allow reparenting: "+field, field)
				}
			}
		}
	}
	// Clearing a master-detail parent is reparenting too, as main.
	if !creating && prior != nil {
		for _, field := range supplied {
			rule, known := rules.fields[field]
			if !known || rule.dataType != "reference" || !isMasterDetail(rule) || rule.allowReparenting {
				continue
			}
			if values[field] == nil {
				if previous, _ := prior[field].(string); previous != "" {
					return validationError(
						"Master-Detail relationship does not allow reparenting: "+field, field)
				}
			}
		}
	}
	// Required, after defaults. Required text accepts "" (runtime
	// quirk, copied); "" already became null for the other types.
	for _, api := range rules.order {
		rule := rules.fields[api]
		if !rule.required || rule.readOnly() || api == "OwnerId" {
			continue
		}
		value, present := values[api]
		if creating && (!present || givenNull[api]) {
			return validationError(fmt.Sprintf("%s is required (Required field missing: %s)",
				rule.displayLabel(), api), api)
		}
		if present && value == nil {
			return validationError(fmt.Sprintf("%s is required (Required field cannot be null: %s)",
				rule.displayLabel(), api), api)
		}
	}
	if core.postgres() {
		if err := core.checkPicklistRules(ctx, session, object, rules, values, prior, creating); err != nil {
			return err
		}
		if err := core.checkLookupFilters(ctx, session, object, rules, values, prior); err != nil {
			return err
		}
	}
	// Declarative validation rules: true means invalid, first
	// failure wins, in sort order.
	if len(rules.validation) > 0 {
		merged := Record{}
		for field, value := range prior {
			merged[field] = value
		}
		for field, value := range values {
			merged[field] = value
		}
		formula := &recordFormula{
			core: core, session: session, object: object, rules: rules,
			values: merged, prior: prior, isNew: creating,
		}
		for _, rule := range rules.validation {
			result, err := formula.evaluate(ctx, rule.expression)
			if err != nil {
				return err
			}
			invalid, ok := result.(bool)
			if !ok {
				return validationError("Validation rule must return Checkbox: "+rule.api, rule.errorField)
			}
			if invalid {
				return validationError(rule.errorMessage, rule.errorField)
			}
		}
	}
	// Encrypted last: the rules above read what was typed.
	for _, field := range supplied {
		rule := rules.fields[field]
		if rule == nil || rule.dataType != "encryptedtext" || !core.postgres() {
			continue
		}
		if text, given := values[field].(string); given {
			sealed, err := core.encryptField(session, object, field, text)
			if err != nil {
				return err
			}
			values[field] = sealed
		}
	}
	return nil
}

func isMasterDetail(rule *fieldRule) bool {
	normalized := strings.ToLower(strings.ReplaceAll(rule.relationshipType, "-", ""))
	return normalized == "masterdetail"
}

func (core *engineCore) checkPicklistValue(ctx context.Context, session Session, object string, rule *fieldRule, text string) error {
	parts := strings.Split(text, ";")
	seen := map[string]bool{}
	for _, part := range parts {
		if part == "" || seen[part] {
			return validationError("Invalid picklist value: "+rule.api, rule.api)
		}
		seen[part] = true
	}
	allowed, err := core.picklistValuesInternal(ctx, session, object, rule)
	if err != nil {
		return err
	}
	allowedSet := map[string]bool{}
	for _, value := range allowed {
		allowedSet[value] = true
	}
	for _, part := range parts {
		if !allowedSet[part] {
			return validationError("Invalid picklist value: "+rule.api, rule.api)
		}
	}
	return nil
}

// picklistValuesInternal is PicklistValues without the field-read
// permission gate: write validation must not depend on read rights.
func (core *engineCore) picklistValuesInternal(ctx context.Context, session Session, object string, rule *fieldRule) ([]string, error) {
	if !core.postgres() {
		return rule.picklistValues, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT p.value FROM md_field_picklist_values p
WHERE p.tenant_id = $1 AND p.object_api = $2 AND p.field_api = $3
  AND NOT EXISTS (SELECT 1 FROM md_field_global_value_sets g
    WHERE g.tenant_id = p.tenant_id AND g.object_api = p.object_api AND g.field_api = p.field_api)
UNION
SELECT v.value FROM md_field_global_value_sets g
JOIN md_global_value_sets s ON s.tenant_id = g.tenant_id AND s.api_name = g.value_set_api
JOIN md_global_value_set_values v ON v.tenant_id = s.tenant_id AND v.value_set_id = s.id
WHERE g.tenant_id = $1 AND g.object_api = $2 AND g.field_api = $3 AND v.active
ORDER BY value`, session.tenantID, object, rule.api)
	if err != nil {
		return nil, err
	}
	values := make([]string, 0, len(rows))
	for _, row := range rows {
		values = append(values, rowString(row, "value"))
	}
	return values, nil
}

func (core *engineCore) checkReferenceTarget(ctx context.Context, session Session, rule *fieldRule, targetID string) error {
	invalid := validationError("Invalid relationship target: "+rule.api, rule.api)
	if rule.relatedObject == "" {
		return invalid
	}
	if !core.postgres() {
		if rule.relatedObject == "User" {
			if _, ok := core.memory.users[session.tenantID+"/"+targetID]; ok || targetID == session.userID {
				return nil
			}
			return invalid
		}
		record, found := core.memory.getRecord(session.tenantID, rule.relatedObject, targetID)
		if !found || !core.memoryRecordAllowed(session, rule.relatedObject, record, PermissionRead) {
			return invalid
		}
		return nil
	}
	if table := map[string]string{"User": "md_users", "PermissionSet": "md_permission_sets"}[rule.relatedObject]; table != "" {
		rows, err := core.querierFor(ctx).query(ctx, "SELECT 1 AS found FROM "+table+" WHERE tenant_id = $1 AND id = $2",
			session.tenantID, targetID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return invalid
		}
		return nil
	}
	builder := &sqlBuilder{}
	tenantParam := builder.bind(session.tenantID)
	objectParam := builder.bind(rule.relatedObject)
	idParam := builder.bind(targetID)
	access, err := core.recordAccess(ctx, builder, session, rule.relatedObject)
	if err != nil {
		return err
	}
	rows, err := core.querierFor(ctx).query(ctx, fmt.Sprintf(`
SELECT 1 AS found FROM md_records r
WHERE r.tenant_id = %s AND r.object_api = %s AND r.id = %s
  AND r.is_deleted = false AND (%s)`,
		tenantParam, objectParam, idParam, access), builder.args...)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return invalid
	}
	return nil
}

// --- formula fields (computed at read) ---

// computeFormulaFields adds the requested formula fields to one
// record in place. wanted nil means every formula field. readable
// gates dependencies (unreadable reads null) and the formula fields
// themselves are left for the caller's stripping.
func (core *engineCore) computeFormulaFields(ctx context.Context, session Session, object string, rules *objectRules, record Record, wanted map[string]bool, readable map[string]bool) error {
	formulas := rules.formulaFields()
	if len(formulas) == 0 {
		return nil
	}
	computed := map[string]Value{}
	var visiting []string
	var compute func(ctx context.Context, field string) (Value, error)
	compute = func(ctx context.Context, field string) (Value, error) {
		if value, done := computed[field]; done {
			return value, nil
		}
		rule := rules.fields[field]
		if rule == nil || rule.dataType != "formula" || rule.formulaExpression == "" {
			return record[field], nil
		}
		for _, inStack := range visiting {
			if inStack == field {
				return nil, validationError("Cyclic formula dependency: "+field, field)
			}
		}
		visiting = append(visiting, field)
		formula := &recordFormula{
			core: core, session: session, object: object, rules: rules,
			values: record, unreadableAsNull: true, readable: readable,
			resolveField: func(ctx context.Context, dependency string) (Value, error) {
				if dependencyRule := rules.fields[dependency]; dependencyRule != nil &&
					dependencyRule.dataType == "formula" {
					if readable != nil && !readable[dependency] {
						return nil, nil
					}
					return compute(ctx, dependency)
				}
				return record[dependency], nil
			},
		}
		result, err := formula.evaluate(ctx, rule.formulaExpression)
		visiting = visiting[:len(visiting)-1]
		if err != nil {
			return nil, err
		}
		coerced, err := coerceFormulaResult(rule, result)
		if err != nil {
			return nil, err
		}
		computed[field] = coerced
		return coerced, nil
	}
	for _, rule := range formulas {
		if wanted != nil && !wanted[rule.api] {
			continue
		}
		value, err := compute(ctx, rule.api)
		if err != nil {
			return err
		}
		record[rule.api] = value
	}
	return nil
}

func coerceFormulaResult(rule *fieldRule, result Value) (Value, error) {
	if result == nil {
		return nil, nil
	}
	switch strings.ToLower(rule.formulaReturnType) {
	case "number", "currency", "percent":
		number, err := toNumber(result)
		if err != nil || math.IsNaN(number) || math.IsInf(number, 0) {
			return nil, validationError("Formula did not return a finite number: "+rule.api, rule.api)
		}
		return number, nil
	case "checkbox", "boolean":
		return truthy(result), nil
	case "date":
		text := toText(result)
		if len(text) >= 10 && datePattern.MatchString(text[:10]) {
			return text[:10], nil
		}
		return text, nil
	case "datetime":
		if parsed, err := parseDateTimeValue(toText(result)); err == nil {
			return parsed.UTC().Format("2006-01-02T15:04:05.000Z"), nil
		}
		return toText(result), nil
	case "time":
		if normalized, err := normalizeTimeText(toText(result)); err == nil {
			return normalized, nil
		}
		return toText(result), nil
	default:
		if text, ok := result.(string); ok {
			return text, nil
		}
		return toText(result), nil
	}
}
