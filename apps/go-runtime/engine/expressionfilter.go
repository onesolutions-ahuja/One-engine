package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
)

// Expression-test filters (the converter's expression-test node):
// tests a server leaf filter cannot express because they read the
// record itself -- field-to-field (BLANKVALUE(@Product.StockLevel,0)
// <= BLANKVALUE(@Product.ReorderLevel,0)), a correlated aggregate
// (COUNTIFS(ProductVendor, Product, @Product.Id, ...) = 0), or a
// computed truth test. The web runtime blocks these outright (no
// rows); the formula plainly means "keep rows where this is true",
// so the resolver evaluates the converted expression per candidate
// record with the same evaluator action steps use.
//
// Candidate selection stays server-side and permission-scoped: the
// SQL/memory filter is the same tree with each expression-test
// relaxed to the constant that keeps it a superset (true in positive
// position, false under NOT), every candidate is then tested
// exactly, and only then are total and pagination applied -- so a
// page never shows a partial-page filter result. The scan is capped
// (expressionFilterScanCap); past it the query fails clearly instead
// of scanning a whole object on a page load.
//
// A test that reads no record field (a page test such as
// @ThisPage.cart.Value <> "", or a page-only aggregate) is folded to
// a constant at convert time and never reaches here.

const expressionFilterScanCap = 20000

func filterHasExpressionTest(filter *Filter) bool {
	if filter == nil {
		return false
	}
	if filter.Operator == FilterExpressionTest {
		return true
	}
	if filterHasExpressionTest(filter.Child) {
		return true
	}
	for _, child := range filter.Children {
		if filterHasExpressionTest(child) {
			return true
		}
	}
	return false
}

// relaxedFilter clones the tree with expression-tests replaced by
// the superset constant for their polarity: positive occurrences
// become true, occurrences under an odd number of NOTs become
// false (so NOT(false) still admits every candidate).
func relaxedFilter(filter *Filter, positive bool) *Filter {
	if filter == nil {
		return nil
	}
	if filter.Operator == FilterExpressionTest {
		if positive {
			return &Filter{Operator: FilterConstTrue}
		}
		return &Filter{Operator: FilterConstFalse}
	}
	clone := *filter
	clone.expression = nil
	clone.expressionValues = nil
	if filter.Child != nil {
		childPositive := positive
		if filter.Operator == FilterNot {
			childPositive = !positive
		}
		clone.Child = relaxedFilter(filter.Child, childPositive)
	}
	if len(filter.Children) > 0 {
		clone.Children = make([]*Filter, len(filter.Children))
		for index, child := range filter.Children {
			clone.Children[index] = relaxedFilter(child, positive)
		}
	}
	return &clone
}

// filterFingerprint identifies a filter tree for dedup/cache keys,
// including the unexported expression-test payload json.Marshal
// would otherwise drop (two page values, same shared query id).
func filterFingerprint(filter *Filter) string {
	if filter == nil {
		return ""
	}
	encoded, _ := json.Marshal(filter)
	if !filterHasExpressionTest(filter) {
		return string(encoded)
	}
	var extra strings.Builder
	var walk func(node *Filter)
	walk = func(node *Filter) {
		if node == nil {
			return
		}
		if node.Operator == FilterExpressionTest {
			expression, _ := json.Marshal(node.expression)
			values, _ := json.Marshal(node.expressionValues)
			fmt.Fprintf(&extra, "|expr:%s:%s:%s", node.expressionObject, expression, values)
		}
		walk(node.Child)
		for _, child := range node.Children {
			walk(child)
		}
	}
	walk(filter)
	return string(encoded) + extra.String()
}

// expressionRowDependent reports whether an expression-test reads
// the candidate record: an object-scope field reference
// (@Product.StockLevel; the web runtime ignores the prefix and
// reads the field off the component's own object), a bare field
// reference (@StockLevel), or a record reference. Aggregate name
// arguments (the object, value field and criteria fields of
// COUNTIFS/SUMIFS/...) are names, not reads, so only their criteria
// values count.
func expressionRowDependent(node *exprNode) bool {
	if node == nil {
		return false
	}
	switch node.Kind {
	case "reference":
		switch node.Scope {
		case "object", "record":
			return true
		case "variable":
			return len(referencePath(node)) > 0
		}
		return false
	case "unary":
		return expressionRowDependent(node.Operand)
	case "binary":
		return expressionRowDependent(node.Left) || expressionRowDependent(node.Right)
	case "call":
		switch node.Name {
		case "COUNTIFS", "SUMIFS", "AVERAGEIFS", "MINIFS", "MAXIFS":
			rest := node.Args
			if len(rest) > 0 {
				rest = rest[1:] // aggregate object name
			}
			if node.Name != "COUNTIFS" && len(rest) > 0 {
				rest = rest[1:] // value field name
			}
			for index := 1; index < len(rest); index += 2 {
				if expressionRowDependent(rest[index]) {
					return true
				}
			}
			return false
		case "TABLE":
			// evalTable reads only the object name argument.
			return false
		case "ISCHANGED", "PRIORVALUE":
			// No prior record exists in a filter; these read as
			// false / blank with or without a row.
			return false
		}
		for _, arg := range node.Args {
			if expressionRowDependent(arg) {
				return true
			}
		}
	}
	return false
}

// expressionFilterFields lists the record fields expression-tests
// in the tree read, so readability can be checked for them (an
// unreadable field reads as blank, never leaks through the test)
// and formula fields among them can be computed per candidate.
func expressionFilterFields(filter *Filter) []string {
	seen := map[string]bool{}
	var fields []string
	add := func(field string) {
		if field != "" && !seen[field] {
			seen[field] = true
			fields = append(fields, field)
		}
	}
	var walkExpr func(node *exprNode)
	walkExpr = func(node *exprNode) {
		if node == nil {
			return
		}
		switch node.Kind {
		case "reference":
			path := referencePath(node)
			switch node.Scope {
			case "object":
				if len(path) >= 2 {
					add(path[1])
				}
			case "record":
				if len(path) >= 1 {
					add(path[0])
				}
			case "variable":
				if len(path) >= 1 {
					add(path[0])
				}
			}
			return
		case "unary":
			walkExpr(node.Operand)
		case "binary":
			walkExpr(node.Left)
			walkExpr(node.Right)
		case "call":
			args := node.Args
			switch node.Name {
			case "COUNTIFS", "SUMIFS", "AVERAGEIFS", "MINIFS", "MAXIFS":
				if len(args) > 0 {
					args = args[1:]
				}
				if node.Name != "COUNTIFS" && len(args) > 0 {
					args = args[1:]
				}
				for index := 1; index < len(args); index += 2 {
					walkExpr(args[index])
				}
				return
			case "TABLE", "ISCHANGED", "PRIORVALUE":
				return
			}
			for _, arg := range args {
				walkExpr(arg)
			}
		}
	}
	var walkFilter func(node *Filter)
	walkFilter = func(node *Filter) {
		if node == nil {
			return
		}
		if node.Operator == FilterExpressionTest {
			walkExpr(node.expression)
		}
		walkFilter(node.Child)
		for _, child := range node.Children {
			walkFilter(child)
		}
	}
	walkFilter(filter)
	return fields
}

// rowFilterContext binds one candidate record into expression
// evaluation (see evalReference): @Object.Field and bare @Field
// read the record, @Object.Lookup.Field reads through the lookup.
type rowFilterContext struct {
	evaluator *expressionFilterEvaluator
	record    Record
}

type expressionFilterEvaluator struct {
	service  *dataService
	session  Session
	object   string
	rules    *objectRules
	readable map[string]bool
	// referenced formula fields to compute on each candidate copy.
	formulaFields map[string]bool
	// related records fetched through lookups, by lookup field and
	// id; a nil record means none or not readable (reads blank).
	related map[string]Record
}

func newExpressionFilterEvaluator(service *dataService, session Session,
	object string, rules *objectRules, readable map[string]bool,
	referencedFields []string) *expressionFilterEvaluator {
	evaluator := &expressionFilterEvaluator{
		service: service, session: session, object: object,
		rules: rules, readable: readable, related: map[string]Record{},
	}
	if rules != nil {
		for _, field := range referencedFields {
			if rule := rules.fields[field]; rule != nil && rule.dataType == "formula" {
				if evaluator.formulaFields == nil {
					evaluator.formulaFields = map[string]bool{}
				}
				evaluator.formulaFields[field] = true
			}
		}
	}
	return evaluator
}

// matches tests the whole filter tree against one candidate record.
// Leaf tests reuse matchesFilter; expression-tests evaluate with
// the record bound. AND/OR short-circuit.
func (evaluator *expressionFilterEvaluator) matches(
	ctx context.Context, filter *Filter, record Record) (bool, error) {
	if filter == nil {
		return true, nil
	}
	switch filter.Operator {
	case FilterConstTrue:
		return true, nil
	case FilterConstFalse:
		return false, nil
	case FilterAnd:
		for _, child := range filter.Children {
			matched, err := evaluator.matches(ctx, child, record)
			if err != nil || !matched {
				return matched, err
			}
		}
		return true, nil
	case FilterOr:
		for _, child := range filter.Children {
			matched, err := evaluator.matches(ctx, child, record)
			if err != nil || matched {
				return matched, err
			}
		}
		return len(filter.Children) == 0, nil
	case FilterNot:
		if filter.Child == nil {
			return true, nil
		}
		matched, err := evaluator.matches(ctx, filter.Child, record)
		return !matched, err
	case FilterExpressionTest:
		return evaluator.evalTest(ctx, filter, record)
	default:
		if len(filter.RelationshipPath) > 0 {
			// The candidate record holds only the lookup id; the
			// relaxed SQL filter already applied this leaf, but
			// under OR/NOT its exact truth still decides, so read
			// through the lookup instead of treating it as blank.
			lookup := filter.RelationshipPath[0]
			embedded := fieldOf(record, lookup)
			switch embedded.(type) {
			case Record, map[string]any:
				return matchesFilter(record, filter), nil
			}
			related, err := evaluator.relatedRecord(ctx, lookup, embedded)
			if err != nil {
				return false, err
			}
			if related == nil {
				return matchesLeafValue(filter, nil, false), nil
			}
			value, present := related[filter.Field]
			return matchesLeafValue(filter, value, present), nil
		}
		return matchesFilter(record, filter), nil
	}
}

func (evaluator *expressionFilterEvaluator) evalTest(
	ctx context.Context, filter *Filter, record Record) (bool, error) {
	if filter.expression == nil {
		return false, &Error{Code: CodeUnavailable,
			Message: "Expression-test filter has no expression"}
	}
	// Evaluate on a masked copy: unreadable fields read as blank
	// and computing formula fields never mutates the result row.
	evalRecord := make(Record, len(record))
	for key, value := range record {
		if systemRecordField(key) || evaluator.readable[key] {
			evalRecord[key] = value
		}
	}
	if len(evaluator.formulaFields) > 0 && evaluator.rules != nil {
		if err := evaluator.service.core.computeFormulaFields(ctx,
			evaluator.session, evaluator.object, evaluator.rules,
			evalRecord, evaluator.formulaFields, evaluator.readable); err != nil {
			return false, err
		}
		for field := range evaluator.formulaFields {
			if !evaluator.readable[field] {
				delete(evalRecord, field)
			}
		}
	}
	state := newActionState(evaluator.service.core, evaluator.session, nil,
		ActionInputs{Values: filter.expressionValues})
	state.rowFilter = &rowFilterContext{evaluator: evaluator, record: evalRecord}
	value, err := state.eval(ctx, filter.expression)
	if err != nil {
		var engineError *Error
		if errors.As(err, &engineError) {
			return false, err
		}
		return false, &Error{Code: CodeUnavailable,
			Message: "Unsupported filter expression: " + err.Error()}
	}
	return truthy(value), nil
}

func systemRecordField(field string) bool {
	switch field {
	case "Id", "CreatedAt", "CreatedDate", "LastModifiedDate",
		"OwnerId", "RecordTypeId", "IsDeleted":
		return true
	}
	return false
}

// knownField reports whether a bare reference names a field of the
// query object (metadata, a system field, or a value on the row).
func (evaluator *expressionFilterEvaluator) knownField(record Record, field string) bool {
	if systemRecordField(field) {
		return true
	}
	if evaluator.rules != nil && evaluator.rules.fields[field] != nil {
		return true
	}
	_, present := record[field]
	return present
}

// resolvePath reads path (field, or lookup then related fields) off
// the candidate record.
func (row *rowFilterContext) resolvePath(ctx context.Context, path []string) (Value, error) {
	if len(path) == 0 {
		return row.record, nil
	}
	value := fieldOf(row.record, path[0])
	if len(path) == 1 {
		return value, nil
	}
	switch value.(type) {
	case Record, map[string]any:
		return walkPath(value, path[1:]), nil
	}
	related, err := row.evaluator.relatedRecord(ctx, path[0], value)
	if err != nil || related == nil {
		return nil, err
	}
	return walkPath(related, path[1:]), nil
}

// relatedRecord fetches the record a lookup field points at, once
// per lookup and id across the whole candidate scan. A related
// record the user may not read reads as blank, matching the
// relationship leaf filter's access rules.
func (evaluator *expressionFilterEvaluator) relatedRecord(
	ctx context.Context, lookup string, value Value) (Record, error) {
	id, _ := value.(string)
	if id == "" || evaluator.rules == nil {
		return nil, nil
	}
	rule := evaluator.rules.fields[lookup]
	if rule == nil || rule.relatedObject == "" {
		return nil, nil
	}
	key := lookup + "\x00" + id
	if related, seen := evaluator.related[key]; seen {
		return related, nil
	}
	record, found, err := evaluator.service.First(ctx, evaluator.session,
		rule.relatedObject, []Criterion{{Field: "Id", Operator: FilterEqual, Value: id}})
	if err != nil {
		var engineError *Error
		if errors.As(err, &engineError) &&
			(engineError.Code == CodePermissionDenied || engineError.Code == CodeNotFound) {
			evaluator.related[key] = nil
			return nil, nil
		}
		return nil, err
	}
	if !found {
		evaluator.related[key] = nil
		return nil, nil
	}
	evaluator.related[key] = record
	return record, nil
}

// scanExpressionFilterCandidates fetches every candidate the
// relaxed filter admits (in the query's sort order), tests each
// against the exact tree, and paginates the matches.
func (service *dataService) scanExpressionFilterCandidates(
	ctx context.Context, session Session, query Query, fields []string,
	rules *objectRules, readable map[string]bool,
	referencedFields []string) (QueryResult, error) {
	evaluator := newExpressionFilterEvaluator(service, session,
		query.Object, rules, readable, referencedFields)
	candidateQuery := query
	candidateQuery.Filter = relaxedFilter(query.Filter, true)
	candidateQuery.Limit = 100
	candidateQuery.Offset = 0
	candidateQuery.Cursor = ""
	var matched []Record
	for {
		var page QueryResult
		var err error
		if service.core.postgres() {
			page, err = service.queryPostgres(ctx, session, candidateQuery, fields)
		} else {
			page, err = service.queryMemory(ctx, session, candidateQuery)
		}
		if err != nil {
			return QueryResult{}, err
		}
		if page.Total > expressionFilterScanCap {
			log.Printf("go-runtime: expression-test filter on %s needs scanning %d candidates (cap %d); refusing",
				query.Object, page.Total, expressionFilterScanCap)
			return QueryResult{}, &Error{Code: CodeUnavailable,
				Message: fmt.Sprintf("This filter needs checking %d %s records one by one, over the %d limit; narrow the other filters first",
					page.Total, query.Object, expressionFilterScanCap)}
		}
		for _, record := range page.Records {
			ok, err := evaluator.matches(ctx, query.Filter, record)
			if err != nil {
				return QueryResult{}, err
			}
			if ok {
				matched = append(matched, record)
			}
		}
		candidateQuery.Offset += len(page.Records)
		if len(page.Records) == 0 || candidateQuery.Offset >= int(page.Total) {
			break
		}
	}
	offset := query.Offset
	if query.Cursor != "" {
		if decoded, err := decodeCursor(query.Cursor); err == nil {
			offset = decoded
		}
	}
	if offset < 0 {
		offset = 0
	}
	if offset > len(matched) {
		offset = len(matched)
	}
	end := offset + clampLimit(query.Limit)
	if end > len(matched) {
		end = len(matched)
	}
	result := QueryResult{Records: matched[offset:end], Total: int64(len(matched))}
	if result.Records == nil {
		result.Records = []Record{}
	}
	if end < len(matched) {
		result.NextCursor = encodeCursor(end)
	}
	return result, nil
}
