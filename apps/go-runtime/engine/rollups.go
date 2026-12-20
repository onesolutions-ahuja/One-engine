package engine

import (
	"context"
	"fmt"
	"strconv"
	"strings"
)

// Roll-Up Summary fields, copying the main runtime: recalculated
// from live children whenever a child is created, updated (old and
// new parents), deleted or restored; empty COUNT/SUM read 0,
// MIN/MAX read null; the parent write is direct (no triggers,
// validation, history or parent permission), and ancestors recurse
// to a depth of 50.

type rollupParent struct {
	object string
	id     string
}

// rollupParentsForChild finds every rollup field whose child object
// is this object, and the parent ids the given child record (before
// and/or after) points at.
func (core *engineCore) rollupParentsForChild(ctx context.Context, session Session, childObject string, records ...Record) ([]rollupParent, error) {
	definitions, err := core.rollupDefinitionsForChild(ctx, session, childObject)
	if err != nil {
		return nil, err
	}
	seen := map[rollupParent]bool{}
	var parents []rollupParent
	for _, definition := range definitions {
		for _, record := range records {
			if record == nil {
				continue
			}
			parentID, _ := record[definition.rule.rollupRelationship].(string)
			if parentID == "" {
				continue
			}
			parent := rollupParent{object: definition.parentObject, id: parentID}
			if !seen[parent] {
				seen[parent] = true
				parents = append(parents, parent)
			}
		}
	}
	return parents, nil
}

type rollupDefinition struct {
	parentObject string
	rule         *fieldRule
}

// rollupDefinitionsForChild lists rollup fields aggregating this
// child object. Postgres reads md_field_definitions; memory reads
// package schema.
func (core *engineCore) rollupDefinitionsForChild(ctx context.Context, session Session, childObject string) ([]rollupDefinition, error) {
	if core.postgres() {
		columns, err := core.tableColumns(ctx, "md_field_definitions")
		if err != nil {
			return nil, err
		}
		if !columns["rollup_child_object"] {
			return nil, nil
		}
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT DISTINCT object_api FROM md_field_definitions
WHERE tenant_id = $1 AND data_type = 'rollup' AND rollup_child_object = $2
  AND deleted_at IS NULL`, session.tenantID, childObject)
		if err != nil {
			return nil, err
		}
		var definitions []rollupDefinition
		for _, row := range rows {
			parentObject := rowString(row, "object_api")
			rules, err := core.loadObjectRules(ctx, session, parentObject, false)
			if err != nil {
				return nil, err
			}
			if rules == nil {
				continue
			}
			for _, rule := range rules.rollupFields() {
				if rule.rollupChildObject == childObject {
					definitions = append(definitions, rollupDefinition{parentObject, rule})
				}
			}
		}
		return definitions, nil
	}
	var definitions []rollupDefinition
	seen := map[string]bool{}
	for _, pkg := range core.tenantPackages(session) {
		for object, schema := range pkg.data.Schema.Objects {
			if seen[object] {
				continue
			}
			seen[object] = true
			rules := core.memoryObjectRules(session, object)
			if rules == nil {
				continue
			}
			_ = schema
			for _, rule := range rules.rollupFields() {
				if rule.rollupChildObject == childObject {
					definitions = append(definitions, rollupDefinition{object, rule})
				}
			}
		}
	}
	return definitions, nil
}

// refreshRollups recalculates every rollup field on the given
// parents, then recurses to their own rollup parents.
func (core *engineCore) refreshRollups(ctx context.Context, session Session, parents []rollupParent, depth int) error {
	if len(parents) == 0 {
		return nil
	}
	if depth > 50 {
		return flowErrorf("Roll-Up Summary nesting limit exceeded")
	}
	var ancestors []rollupParent
	seenAncestor := map[rollupParent]bool{}
	for _, parent := range parents {
		rules, err := core.loadObjectRules(ctx, session, parent.object, false)
		if err != nil {
			return err
		}
		if rules == nil || len(rules.rollupFields()) == 0 {
			continue
		}
		values := map[string]Value{}
		for _, rule := range rules.rollupFields() {
			value, err := core.computeRollup(ctx, session, parent, rule)
			if err != nil {
				return err
			}
			values[rule.api] = value
		}
		if err := core.writeRollupValues(ctx, session, parent, values); err != nil {
			return err
		}
		// Ancestors: this parent as a child of its own parents.
		record, err := core.rawRecord(ctx, session, parent.object, parent.id)
		if err != nil {
			return err
		}
		if record != nil {
			grandparents, err := core.rollupParentsForChild(ctx, session, parent.object, record)
			if err != nil {
				return err
			}
			for _, grandparent := range grandparents {
				if !seenAncestor[grandparent] {
					seenAncestor[grandparent] = true
					ancestors = append(ancestors, grandparent)
				}
			}
		}
	}
	return core.refreshRollups(ctx, session, ancestors, depth+1)
}

// computeRollup aggregates live children of one parent.
func (core *engineCore) computeRollup(ctx context.Context, session Session, parent rollupParent, rule *fieldRule) (Value, error) {
	children, err := core.rollupChildren(ctx, session, parent, rule)
	if err != nil {
		return nil, err
	}
	operation := strings.ToUpper(rule.rollupOperation)
	var matched []Record
	for _, child := range children {
		if rollupFiltersMatch(rule, child) {
			matched = append(matched, child)
		}
	}
	switch operation {
	case "COUNT":
		return float64(len(matched)), nil
	case "SUM", "MIN", "MAX":
		var result *float64
		for _, child := range matched {
			number, ok := numberValue(child[rule.rollupSourceField])
			if !ok {
				continue
			}
			if result == nil {
				value := number
				result = &value
				continue
			}
			switch operation {
			case "SUM":
				*result += number
			case "MIN":
				if number < *result {
					*result = number
				}
			case "MAX":
				if number > *result {
					*result = number
				}
			}
		}
		if result == nil {
			if operation == "SUM" {
				return float64(0), nil
			}
			return nil, nil
		}
		return *result, nil
	}
	return nil, flowErrorf("Unsupported rollup operation %s", rule.rollupOperation)
}

func rollupFiltersMatch(rule *fieldRule, child Record) bool {
	if len(rule.rollupFilters) == 0 {
		return true
	}
	any := strings.EqualFold(rule.rollupFilterLogic, "Any")
	for _, filter := range rule.rollupFilters {
		matched := rollupFilterMatch(filter, child[filter.field])
		if any && matched {
			return true
		}
		if !any && !matched {
			return false
		}
	}
	return !any
}

func rollupFilterMatch(filter rollupFilter, value Value) bool {
	blank := value == nil || value == ""
	switch filter.operator {
	case "Is Null":
		return blank
	case "Is Not Null":
		return !blank
	case "Equals":
		return rollupValueText(value) == filter.value
	case "Not Equal To":
		// IS DISTINCT FROM: blank counts as not equal.
		return blank || rollupValueText(value) != filter.value
	case "Greater Than", "Less Than":
		number, ok := numberValue(value)
		if !ok {
			return false
		}
		limit, err := strconv.ParseFloat(filter.value, 64)
		if err != nil {
			return false
		}
		if filter.operator == "Greater Than" {
			return number > limit
		}
		return number < limit
	case "Contains":
		return strings.Contains(rollupValueText(value), filter.value)
	}
	return false
}

func rollupValueText(value Value) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case bool:
		if typed {
			return "true"
		}
		return "false"
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64)
	}
	return fmt.Sprint(value)
}

// rollupChildren reads live children pointing at the parent,
// unstripped (rollups are system calculations, not user reads).
func (core *engineCore) rollupChildren(ctx context.Context, session Session, parent rollupParent, rule *fieldRule) ([]Record, error) {
	if !core.postgres() {
		var children []Record
		for _, record := range core.memory.objectRecords(session.tenantID, rule.rollupChildObject) {
			if record[rule.rollupRelationship] == parent.id {
				children = append(children, record)
			}
		}
		return children, nil
	}
	native, err := core.nativeMetadata(ctx, session.tenantID, rule.rollupChildObject)
	if err != nil {
		return nil, err
	}
	builder := &sqlBuilder{}
	tenantParam := builder.bind(session.tenantID)
	objectParam := builder.bind(rule.rollupChildObject)
	parentParam := builder.bind(parent.id)
	relationship, known := native.fields[rule.rollupRelationship]
	if !known {
		return nil, flowErrorf("Rollup relationship field %s not found", rule.rollupRelationship)
	}
	var predicate string
	if relationship.columnName != "" {
		predicate = fmt.Sprintf("nr.%q::text = %s", relationship.columnName, parentParam)
	} else {
		predicate = fmt.Sprintf("nr.extras->>%s = %s", builder.bind(rule.rollupRelationship), parentParam)
	}
	sql := fmt.Sprintf(`
SELECT r.id, r.created_at, r.updated_at, COALESCE(r.owner_id, r.owner_queue_id) AS owner_id,
  r.record_type_id, nr.extras, nr.present_fields %s
FROM md_records r
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s AND r.is_deleted = false AND (%s)`,
		native.selectColumns(), native.tableName, tenantParam, objectParam, predicate)
	rows, err := core.querierFor(ctx).query(ctx, sql, builder.args...)
	if err != nil {
		return nil, err
	}
	children := make([]Record, 0, len(rows))
	for _, row := range rows {
		children = append(children, native.assembleRecord(row))
	}
	return children, nil
}

// writeRollupValues writes rollup results directly to the parent:
// no triggers, validation, history or parent permission, as main.
func (core *engineCore) writeRollupValues(ctx context.Context, session Session, parent rollupParent, values map[string]Value) error {
	if !core.postgres() {
		record, found := core.memory.getRecord(session.tenantID, parent.object, parent.id)
		if !found {
			return nil
		}
		for field, value := range values {
			if value == nil {
				delete(record, field)
			} else {
				record[field] = value
			}
		}
		core.memory.putRecord(session.tenantID, parent.object, record)
		return nil
	}
	native, err := core.nativeMetadata(ctx, session.tenantID, parent.object)
	if err != nil {
		return err
	}
	service := &recordService{core: core}
	known := map[string]Value{}
	extras := map[string]Value{}
	for field, value := range values {
		if _, ok := native.fields[field]; ok {
			known[field] = value
		} else {
			extras[field] = value
		}
	}
	return core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		if _, err := tx.exec(ctx, `
UPDATE md_records SET updated_at = now()
WHERE tenant_id = $1 AND object_api = $2 AND id = $3 AND is_deleted = false`,
			session.tenantID, parent.object, parent.id); err != nil {
			return err
		}
		if len(known) > 0 {
			if err := service.writeNativeFields(ctx, tx, native, session.tenantID, parent.id, known); err != nil {
				return err
			}
		}
		// Rollup fields may have no native column; store them in
		// extras with present_fields, as other untyped fields.
		for field, value := range extras {
			if value == nil {
				if _, err := tx.exec(ctx, fmt.Sprintf(`
UPDATE %q SET extras = COALESCE(extras, '{}'::jsonb) - $3,
  present_fields = ARRAY(SELECT f FROM unnest(COALESCE(present_fields, ARRAY[]::text[])) AS f WHERE f <> $3)
WHERE tenant_id = $1 AND id = $2`, native.tableName),
					session.tenantID, parent.id, field); err != nil {
					return err
				}
				continue
			}
			if _, err := tx.exec(ctx, fmt.Sprintf(`
UPDATE %q SET extras = COALESCE(extras, '{}'::jsonb) || jsonb_build_object($3::text, to_jsonb($4::numeric)),
  present_fields = CASE WHEN $3 = ANY(COALESCE(present_fields, ARRAY[]::text[]))
    THEN present_fields ELSE COALESCE(present_fields, ARRAY[]::text[]) || $3 END
WHERE tenant_id = $1 AND id = $2`, native.tableName),
				session.tenantID, parent.id, field, value); err != nil {
				return err
			}
		}
		return nil
	})
}

// rawRecord reads one live record unstripped, or nil when absent.
func (core *engineCore) rawRecord(ctx context.Context, session Session, object, recordID string) (Record, error) {
	if !core.postgres() {
		record, found := core.memory.getRecord(session.tenantID, object, recordID)
		if !found {
			return nil, nil
		}
		return record, nil
	}
	service := &recordService{core: core}
	record, err := service.priorRecord(ctx, session, object, recordID)
	if err == ErrNotFound {
		return nil, nil
	}
	return record, err
}

// initialiseRollups sets a new parent's rollup fields to their
// empty values (COUNT/SUM 0, MIN/MAX null) before insert.
func initialiseRollups(rules *objectRules, values map[string]Value) {
	if rules == nil {
		return
	}
	for _, rule := range rules.rollupFields() {
		if _, supplied := values[rule.api]; supplied {
			continue
		}
		switch strings.ToUpper(rule.rollupOperation) {
		case "COUNT", "SUM":
			values[rule.api] = float64(0)
		}
	}
}
