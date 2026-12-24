package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Element execution for the flow interpreter. Each element returns
// the connector label it selected (Decision/Loop), if any.

func (run *flowRun) executeElement(ctx context.Context, element *flowElement) (string, bool, error) {
	switch element.Type {
	case "Start", "End":
		return "", false, nil
	case "Assignment":
		return "", false, run.elementAssignment(ctx, element)
	case "Decision":
		selected, err := run.elementDecision(ctx, element)
		return selected, true, err
	case "Get Records":
		return "", false, run.elementGetRecords(ctx, element)
	case "Create Records", "CreateRecord":
		return "", false, run.elementCreateRecords(ctx, element)
	case "Update Records":
		return "", false, run.elementUpdateRecords(ctx, element)
	case "Delete Records":
		return "", false, run.elementDeleteRecords(ctx, element)
	case "Loop":
		selected, err := run.elementLoop(ctx, element)
		return selected, true, err
	case "Collection Filter":
		return "", false, run.elementCollectionFilter(ctx, element)
	case "Collection Sort":
		return "", false, run.elementCollectionSort(ctx, element)
	case "Transform":
		return "", false, run.elementTransform(ctx, element)
	case "Subflow":
		return "", false, run.elementSubflow(ctx, element)
	case "Wait":
		return "", false, run.elementWait(ctx, element)
	case "Custom Error":
		return "", false, run.elementCustomError(ctx, element)
	case "Roll Back Records":
		next, err := run.selectConnector(element, "", false)
		if err != nil {
			return "", false, err
		}
		return "", false, &errFlowRollback{nextElementID: next.To}
	case "Parse JSON":
		return "", false, run.elementParseJSON(ctx, element)
	case "HTTP Callout":
		return "", false, run.elementHTTPCallout(ctx, element)
	case "Action":
		return "", false, run.elementAction(ctx, element)
	case "Screen":
		// walk stops at a form before it gets here.
		return "", false, flowErrorf("Record-Triggered Flows cannot pause at a Screen")
	case "Get Context", "Set Context", "Clear Context":
		return "", false, run.elementBusinessContext(ctx, element)
	case "Get Available Slots":
		return "", false, run.elementAvailableSlots(ctx, element)
	case "Publish Platform Event":
		return "", false, run.elementPublishEvent(ctx, element)
	case "Orchestration Stage":
		selected, err := run.elementOrchestrationStage(ctx, element)
		return selected, err == nil && selected != "", err
	default:
		return "", false, flowErrorf("Unsupported Screen Flow action: %s", element.Type)
	}
}

// --- Assignment ------------------------------------------------------------

func (run *flowRun) elementAssignment(ctx context.Context, element *flowElement) error {
	variable := cfgText(element.Config, "variable")
	operator := cfgText(element.Config, "operator")
	if operator == "" {
		operator = "Assign"
	}
	if strings.HasPrefix(variable, "$Record.") {
		if run.phase != flowPhaseBeforeSave {
			return flowErrorf("Assignments to $Record fields require a before-save Record-Triggered Flow")
		}
		field := strings.TrimPrefix(variable, "$Record.")
		value, err := run.evalConfigValue(ctx, element.Config["value"])
		if err != nil {
			return err
		}
		switch value.(type) {
		case nil, string, float64, bool:
		default:
			return flowErrorf("Assignment value must be scalar")
		}
		run.mutated[field] = value
		return nil
	}
	if !flowNamePattern.MatchString(variable) {
		return flowErrorf("Invalid Flow variable name")
	}
	resource := run.resources[variable]
	if resource != nil && strings.EqualFold(resource.Type, "Record Collection") {
		return run.collectionAssignment(ctx, element, variable, operator)
	}
	value, err := run.evalConfigValue(ctx, element.Config["value"])
	if err != nil {
		return err
	}
	if operator == "Assign" {
		return run.setVariable(variable, value)
	}
	current, err := run.resolveResource(ctx, variable)
	if err != nil {
		return err
	}
	switch operator {
	case "Add", "Subtract", "Multiply", "Divide":
		left, leftOK := current.(float64)
		right, rightOK := value.(float64)
		if !leftOK || !rightOK {
			return flowErrorf("Numeric Flow assignment requires numeric values")
		}
		var result float64
		switch operator {
		case "Add":
			result = left + right
		case "Subtract":
			result = left - right
		case "Multiply":
			result = left * right
		case "Divide":
			if right == 0 {
				return flowErrorf("Flow assignment cannot divide by zero")
			}
			result = left / right
		}
		if math.IsNaN(result) || math.IsInf(result, 0) {
			return flowErrorf("Flow assignment result must be finite")
		}
		return run.setVariable(variable, result)
	case "Add At Beginning", "Add At End":
		left, leftOK := current.(string)
		right, rightOK := value.(string)
		if !leftOK || !rightOK {
			return flowErrorf("Text Flow assignment requires text values")
		}
		if operator == "Add At Beginning" {
			return run.setVariable(variable, right+left)
		}
		return run.setVariable(variable, left+right)
	default:
		return flowErrorf("Unsupported Flow assignment operator: %s", operator)
	}
}

func (run *flowRun) collectionAssignment(ctx context.Context, element *flowElement, variable, operator string) error {
	switch operator {
	case "Assign", "Add", "Add At Beginning", "Add At End", "Remove", "Remove All":
	default:
		return flowErrorf("Unsupported Flow collection assignment operator: %s", operator)
	}
	if operator == "Remove All" {
		return run.setVariable(variable, []Record{})
	}
	// Source must be a bare reference to a declared resource.
	sourceName := ""
	if text, ok := element.Config["value"].(string); ok {
		if name, path, isReference := parseFlowReference(text); isReference && len(path) == 0 {
			sourceName = name
		}
	}
	if sourceName == "" {
		if mapped := cfgMap(element.Config["value"]); mapped != nil {
			if node, ok := decodeExprNode(mapped); ok && node.Kind == "reference" {
				path := referencePath(node)
				if len(path) == 1 {
					sourceName = path[0]
				}
			}
		}
	}
	source := run.resources[sourceName]
	target := run.resources[variable]
	if source == nil || target == nil ||
		!strings.EqualFold(source.DataType, target.DataType) {
		return flowErrorf("Flow collection assignment source must match its target Object")
	}
	sourceValue, err := run.resolveResource(ctx, sourceName)
	if err != nil {
		return err
	}
	currentValue, _ := run.resolveResource(ctx, variable)
	current, _ := toRecordCollection(currentValue)
	if operator == "Assign" {
		if !strings.EqualFold(source.Type, "Record Collection") {
			return flowErrorf("Flow collection assignment source must match its target Object")
		}
		records, err := toRecordCollection(sourceValue)
		if err != nil {
			return err
		}
		return run.setVariable(variable, append([]Record{}, records...))
	}
	if !strings.EqualFold(source.Type, "Record") {
		return flowErrorf("Flow collection assignment source must match its target Object")
	}
	record, ok := sourceValue.(Record)
	if !ok {
		if mapped := cfgMap(sourceValue); mapped != nil {
			record, ok = Record(mapped), true
		}
	}
	if !ok {
		return flowErrorf("Flow collection assignment source must match its target Object")
	}
	switch operator {
	case "Add", "Add At End":
		current = append(current, record)
	case "Add At Beginning":
		current = append([]Record{record}, current...)
	case "Remove":
		for index, item := range current {
			if flowRecordsMatch(item, record) {
				current = append(current[:index], current[index+1:]...)
				break
			}
		}
	}
	if len(current) > flowCollectionCap {
		return flowErrorf("Flow record collection exceeds the 200-record limit")
	}
	return run.setVariable(variable, current)
}

func flowRecordsMatch(left, right Record) bool {
	leftID, leftOK := left["Id"].(string)
	rightID, rightOK := right["Id"].(string)
	if leftOK && rightOK && leftID != "" {
		return leftID == rightID
	}
	if len(left) != len(right) {
		return false
	}
	for key, value := range left {
		if !valuesEqual(value, right[key]) {
			return false
		}
	}
	return true
}

// --- Decision / conditions -------------------------------------------------

// flowCondition is one Decision/entry/filter condition.
type flowCondition struct {
	field      Value
	operator   string
	value      Value
	hasValue   bool
	priorValue Value
	hasPrior   bool
}

func parseFlowConditions(raw []Value) []flowCondition {
	conditions := make([]flowCondition, 0, len(raw))
	for _, item := range raw {
		mapped := cfgMap(item)
		if mapped == nil {
			continue
		}
		condition := flowCondition{
			field:    mapped["field"],
			operator: cfgText(mapped, "operator"),
		}
		if value, exists := mapped["value"]; exists {
			condition.value, condition.hasValue = value, true
		}
		if value, exists := mapped["priorValue"]; exists {
			condition.priorValue, condition.hasPrior = value, true
		}
		conditions = append(conditions, condition)
	}
	return conditions
}

func normalizeFlowOperator(operator string) string {
	normalized := strings.ToLower(strings.TrimSpace(operator))
	normalized = strings.ReplaceAll(normalized, " ", "")
	normalized = strings.ReplaceAll(normalized, "_", "")
	normalized = strings.ReplaceAll(normalized, "-", "")
	return normalized
}

// evalCondition evaluates one condition; leftOverride substitutes a
// record field value (entry conditions, collection filter).
func (run *flowRun) evalCondition(ctx context.Context, condition flowCondition, leftOverride *Value) (bool, error) {
	operator := normalizeFlowOperator(condition.operator)
	if operator == "" {
		operator = "equals"
	}
	var left Value
	var err error
	if leftOverride != nil {
		left = *leftOverride
	} else {
		left, err = run.evalConfigValue(ctx, condition.field)
		if err != nil {
			// Is Set / Was Set treat an unknown resource as unset.
			if operator == "isset" || operator == "wasset" {
				left = nil
			} else {
				return false, err
			}
		}
	}
	var right Value
	if condition.hasValue {
		right, err = run.evalConfigValue(ctx, condition.value)
		if err != nil {
			return false, err
		}
	}
	switch operator {
	case "equals", "equal":
		return strictEqual(left, right), nil
	case "notequals", "notequal":
		return !strictEqual(left, right), nil
	case "greaterthan", "greater":
		return numericCompare(left, right, func(a, b float64) bool { return a > b }), nil
	case "greaterthanorequalto", "greaterthanorequal":
		return numericCompare(left, right, func(a, b float64) bool { return a >= b }), nil
	case "lessthan", "less":
		return numericCompare(left, right, func(a, b float64) bool { return a < b }), nil
	case "lessthanorequalto", "lessthanorequal":
		return numericCompare(left, right, func(a, b float64) bool { return a <= b }), nil
	case "isnull":
		return left == nil || left == "", nil
	case "isnotnull":
		return !(left == nil || left == ""), nil
	case "contains":
		leftText, leftOK := left.(string)
		rightText, rightOK := right.(string)
		return leftOK && rightOK && strings.Contains(leftText, rightText), nil
	case "startswith":
		leftText, leftOK := left.(string)
		rightText, rightOK := right.(string)
		return leftOK && rightOK && strings.HasPrefix(leftText, rightText), nil
	case "endswith":
		leftText, leftOK := left.(string)
		rightText, rightOK := right.(string)
		return leftOK && rightOK && strings.HasSuffix(leftText, rightText), nil
	case "doesnotcontain", "notcontains":
		leftText, leftOK := left.(string)
		rightText, rightOK := right.(string)
		return leftOK && rightOK && !strings.Contains(leftText, rightText), nil
	case "isset":
		if leftOverride != nil {
			return left != nil, nil
		}
		return run.conditionIsSet(condition), nil
	case "wasset":
		if condition.hasPrior {
			prior, err := run.evalConfigValue(ctx, condition.priorValue)
			if err != nil {
				return false, err
			}
			return (prior == nil || prior == "") && !(left == nil || left == ""), nil
		}
		if leftOverride != nil {
			return left != nil, nil
		}
		return run.conditionIsSet(condition), nil
	case "ischanged":
		var prior Value
		switch {
		case condition.hasPrior:
			prior, err = run.evalConfigValue(ctx, condition.priorValue)
			if err != nil {
				return false, err
			}
		case condition.hasValue:
			prior = right
		default:
			// Record-triggered injection: prior from $Record__Prior.
			if field, ok := recordReferenceField(condition.field); ok && run.prior != nil {
				prior = run.prior[field]
			} else {
				return false, flowErrorf("Is Changed requires a prior value")
			}
		}
		return !strictEqual(left, prior), nil
	default:
		return false, flowErrorf("Unsupported Decision operator: %s", condition.operator)
	}
}

func recordReferenceField(value Value) (string, bool) {
	text, ok := value.(string)
	if !ok {
		return "", false
	}
	name, path, isReference := parseFlowReference(text)
	if isReference && name == "$Record" && len(path) == 1 {
		return path[0], true
	}
	return "", false
}

func (run *flowRun) conditionIsSet(condition flowCondition) bool {
	text, ok := condition.field.(string)
	if !ok {
		return true // literal counts as set
	}
	name, path, isReference := parseFlowReference(text)
	if !isReference {
		return true
	}
	if name == "$Record" {
		if run.record == nil || len(path) == 0 {
			return run.record != nil
		}
		_, exists := run.record[path[0]]
		return exists
	}
	value, err := run.resolveResource(context.Background(), name)
	if err != nil {
		return false
	}
	if len(path) == 0 {
		return true
	}
	record, ok := value.(Record)
	if !ok {
		return false
	}
	_, exists := record[path[0]]
	return exists
}

// strictEqual is the main runtime's === : no coercion.
func strictEqual(left, right Value) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	switch leftValue := left.(type) {
	case string:
		rightValue, ok := right.(string)
		return ok && leftValue == rightValue
	case float64:
		rightValue, ok := right.(float64)
		return ok && leftValue == rightValue
	case bool:
		rightValue, ok := right.(bool)
		return ok && leftValue == rightValue
	default:
		return false
	}
}

func numericCompare(left, right Value, compare func(a, b float64) bool) bool {
	leftNumber, leftOK := left.(float64)
	rightNumber, rightOK := right.(float64)
	return leftOK && rightOK && compare(leftNumber, rightNumber)
}

// evalConditions applies All/Any/custom condition logic.
func (run *flowRun) evalConditions(ctx context.Context, conditions []flowCondition, logic string, leftFor func(index int, condition flowCondition) (*Value, error)) (bool, error) {
	if len(conditions) > flowConditionCap {
		return false, flowErrorf("Flow record actions support at most 50 conditions")
	}
	results := make([]bool, len(conditions))
	for index, condition := range conditions {
		var left *Value
		if leftFor != nil {
			value, err := leftFor(index, condition)
			if err != nil {
				return false, err
			}
			left = value
		}
		result, err := run.evalCondition(ctx, condition, left)
		if err != nil {
			return false, err
		}
		results[index] = result
	}
	return applyConditionLogic(results, logic)
}

func applyConditionLogic(results []bool, logic string) (bool, error) {
	trimmed := strings.TrimSpace(logic)
	if trimmed == "" || strings.EqualFold(trimmed, "All") {
		for _, result := range results {
			if !result {
				return false, nil
			}
		}
		return true, nil
	}
	if strings.EqualFold(trimmed, "Any") {
		for _, result := range results {
			if result {
				return true, nil
			}
		}
		return false, nil
	}
	parser := &conditionLogicParser{text: trimmed, results: results}
	value, err := parser.parseOr()
	if err != nil {
		return false, err
	}
	parser.skipSpace()
	if parser.position < len(parser.text) {
		return false, flowErrorf("Invalid custom Decision logic")
	}
	return value, nil
}

type conditionLogicParser struct {
	text     string
	position int
	results  []bool
}

func (parser *conditionLogicParser) skipSpace() {
	for parser.position < len(parser.text) && parser.text[parser.position] == ' ' {
		parser.position++
	}
}

func (parser *conditionLogicParser) parseOr() (bool, error) {
	value, err := parser.parseAnd()
	if err != nil {
		return false, err
	}
	for {
		parser.skipSpace()
		if !parser.matchWord("OR") {
			return value, nil
		}
		right, err := parser.parseAnd()
		if err != nil {
			return false, err
		}
		value = value || right
	}
}

func (parser *conditionLogicParser) parseAnd() (bool, error) {
	value, err := parser.parsePrimary()
	if err != nil {
		return false, err
	}
	for {
		parser.skipSpace()
		if !parser.matchWord("AND") {
			return value, nil
		}
		right, err := parser.parsePrimary()
		if err != nil {
			return false, err
		}
		value = value && right
	}
}

func (parser *conditionLogicParser) parsePrimary() (bool, error) {
	parser.skipSpace()
	if parser.position >= len(parser.text) {
		return false, flowErrorf("Invalid custom Decision logic")
	}
	if parser.text[parser.position] == '(' {
		parser.position++
		value, err := parser.parseOr()
		if err != nil {
			return false, err
		}
		parser.skipSpace()
		if parser.position >= len(parser.text) || parser.text[parser.position] != ')' {
			return false, flowErrorf("Invalid custom Decision logic")
		}
		parser.position++
		return value, nil
	}
	start := parser.position
	for parser.position < len(parser.text) &&
		parser.text[parser.position] >= '0' && parser.text[parser.position] <= '9' {
		parser.position++
	}
	if start == parser.position {
		return false, flowErrorf("Invalid custom Decision logic")
	}
	number, err := strconv.Atoi(parser.text[start:parser.position])
	if err != nil || number < 1 || number > len(parser.results) {
		return false, flowErrorf("Custom Decision logic references an unknown condition")
	}
	return parser.results[number-1], nil
}

func (parser *conditionLogicParser) matchWord(word string) bool {
	if parser.position+len(word) > len(parser.text) {
		return false
	}
	if !strings.EqualFold(parser.text[parser.position:parser.position+len(word)], word) {
		return false
	}
	after := parser.position + len(word)
	if after < len(parser.text) {
		char := parser.text[after]
		if char >= 'A' && char <= 'Z' || char >= 'a' && char <= 'z' {
			return false
		}
	}
	parser.position = after
	return true
}

func (run *flowRun) elementDecision(ctx context.Context, element *flowElement) (string, error) {
	for _, item := range cfgList(element.Config, "outcomes") {
		outcome := cfgMap(item)
		if outcome == nil {
			continue
		}
		name := cfgText(outcome, "name")
		if name == "Default" {
			continue
		}
		conditions := parseFlowConditions(cfgList(outcome, "conditions"))
		if len(conditions) == 0 {
			continue
		}
		matched, err := run.evalConditions(ctx, conditions, cfgText(outcome, "conditionLogic"), nil)
		if err != nil {
			return "", err
		}
		if matched {
			if label := cfgText(outcome, "label"); label != "" {
				return label, nil
			}
			return name, nil
		}
	}
	return "Default", nil
}

// --- Loop / collections ----------------------------------------------------

func (run *flowRun) elementLoop(ctx context.Context, element *flowElement) (string, error) {
	records, isList := run.vars[cfgText(element.Config, "collection")].([]Record)
	if !isList || len(records) > flowCollectionCap {
		return "", flowErrorf("Loop source must be a record collection of at most 200 records")
	}
	step, first := 1, 0
	if cfgText(element.Config, "direction") == "Last to first" {
		step, first = -1, len(records)-1
	}
	index, started := run.loops[element.ID]
	if !started {
		index = first
	}
	if index < 0 || index >= len(records) {
		delete(run.loops, element.ID)
		return "After Last", nil
	}
	loopVariable := cfgText(element.Config, "loopVariable")
	if !flowNamePattern.MatchString(loopVariable) {
		return "", flowErrorf("Invalid Loop variable")
	}
	run.vars[loopVariable] = records[index]
	run.loops[element.ID] = index + step
	return "For Each", nil
}

func (run *flowRun) collectionSource(ctx context.Context, element *flowElement) ([]Record, string, error) {
	collectionName := cfgText(element.Config, "collection")
	outputName := cfgText(element.Config, "outputCollection")
	if !flowNamePattern.MatchString(outputName) {
		return nil, "", flowErrorf("Invalid collection output variable")
	}
	records, err := run.heldRecords(collectionName)
	return records, outputName, err
}

// heldRecords is a list the flow holds now.
func (run *flowRun) heldRecords(name string) ([]Record, error) {
	records, isList := run.vars[name].([]Record)
	if !isList || len(records) > flowCollectionCap {
		return nil, flowErrorf("Flow record collection must contain at most 200 records")
	}
	return records, nil
}

func (run *flowRun) elementCollectionFilter(ctx context.Context, element *flowElement) error {
	records, outputName, err := run.collectionSource(ctx, element)
	if err != nil {
		return err
	}
	conditions := parseFlowConditions(cfgList(element.Config, "conditions"))
	if len(conditions) == 0 {
		return flowErrorf("Collection Filter requires at least one condition")
	}
	filtered := []Record{}
	for _, record := range records {
		matched, err := run.evalConditions(ctx, conditions, cfgText(element.Config, "conditionLogic"),
			func(index int, condition flowCondition) (*Value, error) {
				field, _ := condition.field.(string)
				value := record[field]
				return &value, nil
			})
		if err != nil {
			return err
		}
		if matched {
			filtered = append(filtered, record)
		}
	}
	return run.setVariable(outputName, filtered)
}

func (run *flowRun) elementCollectionSort(ctx context.Context, element *flowElement) error {
	records, outputName, err := run.collectionSource(ctx, element)
	if err != nil {
		return err
	}
	sortField := cfgText(element.Config, "sortField")
	if sortField == "" {
		return flowErrorf("Invalid Collection Sort field")
	}
	descending := strings.EqualFold(cfgText(element.Config, "sortOrder"), "Descending")
	sorted := append([]Record{}, records...)
	var sortErr error
	sort.SliceStable(sorted, func(i, j int) bool {
		if sortErr != nil {
			return false
		}
		left, right := sorted[i][sortField], sorted[j][sortField]
		if left == nil || right == nil {
			return left != nil && right == nil // nulls last both ways
		}
		comparison := 0
		switch leftValue := left.(type) {
		case string:
			rightValue, ok := right.(string)
			if !ok {
				sortErr = flowErrorf("Collection Sort values must be matching text or numbers")
				return false
			}
			comparison = strings.Compare(leftValue, rightValue)
		case float64:
			rightValue, ok := right.(float64)
			if !ok {
				sortErr = flowErrorf("Collection Sort values must be matching text or numbers")
				return false
			}
			if leftValue < rightValue {
				comparison = -1
			} else if leftValue > rightValue {
				comparison = 1
			}
		default:
			sortErr = flowErrorf("Collection Sort values must be matching text or numbers")
			return false
		}
		if descending {
			return comparison > 0
		}
		return comparison < 0
	})
	if sortErr != nil {
		return sortErr
	}
	return run.setVariable(outputName, sorted)
}

func (run *flowRun) elementTransform(ctx context.Context, element *flowElement) error {
	records, outputName, err := run.collectionSource(ctx, element)
	if err != nil {
		return err
	}
	mappings := cfgList(element.Config, "mappings")
	if len(mappings) < 1 || len(mappings) > 100 {
		return flowErrorf("Transform requires between 1 and 100 field mappings")
	}
	type mapping struct{ source, target string }
	parsed := make([]mapping, 0, len(mappings))
	for _, item := range mappings {
		mapped := cfgMap(item)
		if mapped == nil {
			return flowErrorf("Invalid Transform mapping")
		}
		source, target := cfgText(mapped, "sourceField"), cfgText(mapped, "targetField")
		if source == "" || target == "" {
			return flowErrorf("Invalid Transform field mapping")
		}
		parsed = append(parsed, mapping{source, target})
	}
	transformed := make([]Record, 0, len(records))
	for _, record := range records {
		output := Record{}
		for _, entry := range parsed {
			if value, exists := record[entry.source]; exists {
				output[entry.target] = value
			} else {
				output[entry.target] = nil
			}
		}
		transformed = append(transformed, output)
	}
	return run.setVariable(outputName, transformed)
}

// --- Custom Error / Parse JSON / Wait --------------------------------------

func (run *flowRun) elementCustomError(ctx context.Context, element *flowElement) error {
	message := cfgText(element.Config, "errorMessage")
	if message == "" || len(message) > 1000 {
		return flowErrorf("Custom Error requires a message of at most 1000 characters")
	}
	location := cfgText(element.Config, "errorLocation")
	if location == "" {
		location = "Page"
	}
	if location != "Page" && location != "Field" {
		return flowErrorf("Custom Error location must be Page or Field")
	}
	fieldName := cfgText(element.Config, "fieldName")
	if location == "Field" && !flowNamePattern.MatchString(fieldName) {
		return flowErrorf("Custom Error field is invalid")
	}
	interpolated, err := run.interpolateTemplate(ctx, message)
	if err != nil {
		if strings.Contains(err.Error(), "non-scalar") {
			return flowErrorf("Custom Error message references a non-scalar resource")
		}
		return err
	}
	if interpolated == "" || len(interpolated) > 1000 {
		return flowErrorf("Custom Error message is empty or exceeds 1000 characters")
	}
	return &Error{Code: CodeValidation, Message: interpolated, Field: fieldName}
}

func (run *flowRun) elementParseJSON(ctx context.Context, element *flowElement) error {
	sourceValue, err := run.evalConfigValue(ctx, element.Config["source"])
	if err != nil {
		return err
	}
	source, ok := sourceValue.(string)
	if !ok || len(source) > 262144 {
		return flowErrorf("JSON source must be bounded Text")
	}
	var document Value
	if err := json.Unmarshal([]byte(source), &document); err != nil {
		return flowErrorf("Flow JSON source is invalid")
	}
	assignments := cfgList(element.Config, "assignments")
	if len(assignments) < 1 || len(assignments) > 50 {
		return flowErrorf("Parse JSON needs 1 to 50 mappings")
	}
	for _, item := range assignments {
		mapped := cfgMap(item)
		if mapped == nil {
			return flowErrorf("Invalid JSON field mapping")
		}
		path, output := cfgText(mapped, "path"), cfgText(mapped, "outputVariable")
		if output == "" || !flowNamePattern.MatchString(output) {
			return flowErrorf("Invalid JSON mapping")
		}
		value, err := jsonPathValue(document, path)
		if err != nil {
			return err
		}
		switch typed := value.(type) {
		case nil, float64, bool:
		case string:
			if len(typed) > 4096 {
				return flowErrorf("JSON selector text exceeds limit")
			}
		default:
			return flowErrorf("JSON selector expected a scalar value")
		}
		if err := run.setVariable(output, value); err != nil {
			return err
		}
	}
	return nil
}

func jsonPathValue(document Value, path string) (Value, error) {
	if path == "" || len(path) > 256 {
		return nil, flowErrorf("Invalid JSON selector path")
	}
	current := document
	for _, segment := range strings.Split(path, ".") {
		name := segment
		var indexes []int
		for {
			open := strings.Index(name, "[")
			if open < 0 {
				break
			}
			close := strings.Index(name[open:], "]")
			if close < 0 {
				return nil, flowErrorf("Invalid JSON selector path")
			}
			index, err := strconv.Atoi(name[open+1 : open+close])
			if err != nil || index < 0 || index > 999 {
				return nil, flowErrorf("Invalid JSON selector path")
			}
			indexes = append(indexes, index)
			name = name[:open] + name[open+close+1:]
		}
		if name != "" {
			mapped := cfgMap(current)
			if mapped == nil {
				return nil, nil
			}
			current = mapped[name]
		}
		for _, index := range indexes {
			list, ok := current.([]Value)
			if !ok || index >= len(list) {
				return nil, nil
			}
			current = list[index]
		}
	}
	return current, nil
}

// elementWait schedules the durable resume at the next element.
func (run *flowRun) elementWait(ctx context.Context, element *flowElement) error {
	if run.phase == flowPhaseBeforeSave {
		return flowErrorf("Wait requires a durable scheduler and is not supported in before-save Flows")
	}
	delay, err := flowWaitDelay(element.Config, time.Now())
	if err != nil {
		return err
	}
	next, err := run.selectConnector(element, "", false)
	if err != nil {
		return err
	}
	if run.form != nil {
		return run.waitForm(ctx, next.To, delay, false)
	}
	resume := &flowResume{
		FlowAPI:       run.flow.APIName,
		ElementID:     next.To,
		Phase:         string(run.phase),
		Variables:     run.snapshotVariables(),
		Record:        run.record,
		Prior:         run.prior,
		Object:        run.object,
		Steps:         run.steps,
		FaultMessage:  run.faultMessage,
		FaultCode:     run.faultCode,
		LoopVariables: run.snapshotLoops(),
	}
	payload := continuationPayload{
		ResumeStep: fmt.Sprintf("flow:%s:%s:%d", run.flow.APIName, element.ID, time.Now().UnixNano()),
		Session:    snapshotSession(run.session),
		App:        run.pkg.app,
		Flow:       resume,
	}
	if err := run.core.scheduleContinuationAt(ctx, payload, delay); err != nil {
		return err
	}
	run.waiting = true
	return nil
}

func (run *flowRun) snapshotVariables() map[string]Value {
	variables := make(map[string]Value, len(run.vars))
	for name, value := range run.vars {
		if records, ok := value.([]Record); ok {
			variables[name] = recordsToValues(records)
		} else {
			variables[name] = value
		}
	}
	return variables
}

func (run *flowRun) snapshotLoops() map[string]flowLoopSnapshot {
	loops := map[string]flowLoopSnapshot{}
	for elementID, index := range run.loops {
		loops[elementID] = flowLoopSnapshot{Index: index}
	}
	return loops
}

// flowWaitDelay copies the main Wait config rules.
func flowWaitDelay(config map[string]Value, now time.Time) (time.Duration, error) {
	waitType := cfgText(config, "waitType")
	if waitType == "" {
		waitType = "Duration"
	}
	switch waitType {
	case "Duration":
		amount, ok := cfgNumber(config, "amount")
		if !ok || amount <= 0 || amount > 365 {
			return 0, flowErrorf("Wait duration configuration is invalid")
		}
		unit := cfgText(config, "unit")
		if unit == "" {
			unit = "Hours"
		}
		var delay time.Duration
		switch unit {
		case "Minutes":
			delay = time.Duration(amount * float64(time.Minute))
		case "Hours":
			delay = time.Duration(amount * float64(time.Hour))
		case "Days":
			delay = time.Duration(amount * float64(24*time.Hour))
		default:
			return 0, flowErrorf("Wait duration configuration is invalid")
		}
		if delay <= 0 || delay > 365*24*time.Hour {
			return 0, flowErrorf("Wait time must be within the next 365 days")
		}
		return delay, nil
	case "Specific Time":
		dateTime := cfgText(config, "dateTime")
		timeZone := cfgText(config, "timeZone")
		if dateTime == "" || timeZone == "" || len(timeZone) > 100 {
			return 0, flowErrorf("Wait time configuration is invalid")
		}
		location, err := time.LoadLocation(timeZone)
		if err != nil {
			return 0, flowErrorf("Wait time configuration is invalid")
		}
		target, err := parseLocalWallTime(dateTime, location)
		if err != nil {
			return 0, err
		}
		delay := time.Until(target)
		_ = now
		if delay <= 0 || delay > 365*24*time.Hour {
			return 0, flowErrorf("Wait time must be within the next 365 days")
		}
		return delay, nil
	default:
		return 0, flowErrorf("Wait type is invalid")
	}
}

// parseLocalWallTime resolves YYYY-MM-DDTHH:mm in a zone, earliest
// instant when ambiguous, error when the wall time does not exist.
func parseLocalWallTime(dateTime string, location *time.Location) (time.Time, error) {
	parsed, err := time.ParseInLocation("2006-01-02T15:04", dateTime, location)
	if err != nil {
		parsed, err = time.ParseInLocation("2006-01-02T15:04:05", dateTime, location)
		if err != nil {
			return time.Time{}, flowErrorf("Wait date and time is invalid")
		}
	}
	if parsed.Format("2006-01-02T15:04") != dateTime[:16] {
		return time.Time{}, flowErrorf("Wait local time does not exist in this time zone")
	}
	// Ambiguous (fall-back): Go picks one; walk back while the same
	// wall time repeats to land on the earliest instant.
	earliest := parsed
	for offset := time.Hour; offset <= 3*time.Hour; offset += time.Hour {
		candidate := parsed.Add(-offset)
		if candidate.In(location).Format("2006-01-02T15:04") == dateTime[:16] {
			earliest = candidate
		}
	}
	return earliest, nil
}

// --- Business Context / Available Slots / Publish / Orchestration ---------

func (run *flowRun) elementBusinessContext(ctx context.Context, element *flowElement) error {
	contextAPI := cfgText(element.Config, "contextApiName")
	action := map[string]string{
		"Get Context": "get", "Set Context": "set", "Clear Context": "clear",
	}[element.Type]
	recordID := ""
	if action == "set" {
		value, err := run.evalConfigValue(ctx, element.Config["recordId"])
		if err != nil {
			return err
		}
		recordID, _ = value.(string)
	}
	selected, err := run.core.services.Flows.BusinessContext(ctx, run.session, action, contextAPI, recordID)
	if err != nil {
		return err
	}
	if action == "get" {
		output := cfgText(element.Config, "outputVariable")
		if !flowNamePattern.MatchString(output) {
			return flowErrorf("Select a Context output Variable")
		}
		var value Value
		if selected != "" {
			value = selected
		}
		return run.setVariable(output, value)
	}
	return nil
}

func (run *flowRun) elementAvailableSlots(ctx context.Context, element *flowElement) error {
	config := map[string]Value{}
	for key, value := range element.Config {
		evaluated, err := run.evalConfigValue(ctx, value)
		if err != nil {
			// Guard sub-objects and output names stay literal.
			config[key] = value
			continue
		}
		config[key] = evaluated
	}
	slots, err := run.core.services.Flows.AvailableSlots(ctx, run.session, config, nil)
	if err != nil {
		return err
	}
	mode := cfgText(element.Config, "mode")
	if mode == "" {
		mode = "list"
	}
	set := func(key string, value Value) error {
		name := cfgText(element.Config, key)
		if !flowNamePattern.MatchString(name) {
			return flowErrorf("Invalid available slots output variable")
		}
		return run.setVariable(name, value)
	}
	if mode == "validate" {
		if len(slots) == 0 {
			if err := set("startVariable", ""); err != nil {
				return err
			}
			if err := set("endVariable", ""); err != nil {
				return err
			}
			return set("validVariable", false)
		}
		if err := set("startVariable", slots[0]["Start"]); err != nil {
			return err
		}
		if err := set("endVariable", slots[0]["End"]); err != nil {
			return err
		}
		return set("validVariable", true)
	}
	var display, allowed []string
	for index, slot := range slots {
		clock, _ := slot["Time"].(string)
		display = append(display, fmt.Sprintf("%d. %s", index+1, clock))
		allowed = append(allowed, clock)
	}
	if err := set("outputVariable", strings.Join(display, ", ")); err != nil {
		return err
	}
	allowedText := ""
	if len(allowed) > 0 {
		allowedText = "|" + strings.Join(allowed, "|") + "|"
	}
	if err := set("allowedVariable", allowedText); err != nil {
		return err
	}
	return set("availableVariable", len(slots) > 0)
}

func (run *flowRun) elementPublishEvent(ctx context.Context, element *flowElement) error {
	if run.phase == flowPhasePlatformEvent {
		return flowErrorf("Publish Platform Event is not supported in Platform Event-Triggered Flows")
	}
	eventAPI := cfgText(element.Config, "eventApiName")
	mappings := cfgList(element.Config, "fieldValues")
	if !flowServiceNamePattern.MatchString(eventAPI) || len(mappings) > 100 {
		return flowErrorf("Invalid Publish Platform Event configuration")
	}
	values := map[string]Value{}
	for _, item := range mappings {
		mapping := cfgMap(item)
		field, _ := mapping["field"].(string)
		if !flowServiceNamePattern.MatchString(field) {
			return flowErrorf("Invalid Platform Event field mapping")
		}
		if _, exists := values[field]; exists {
			return flowErrorf("Invalid Platform Event field mapping")
		}
		value, err := run.evalConfigValue(ctx, mapping["value"])
		if err != nil {
			return err
		}
		values[field] = value
	}
	return run.core.services.Flows.PublishEvent(ctx, run.session, eventAPI, values)
}

func (run *flowRun) elementOrchestrationStage(ctx context.Context, element *flowElement) (string, error) {
	if !strings.Contains(strings.ToLower(run.flow.FlowType), "orchestration") {
		return "", flowErrorf("Approval stages require a Flow Orchestration")
	}
	values := map[string]Value{}
	for key, value := range element.Config {
		evaluated, err := run.evalConfigValue(ctx, value)
		if err != nil {
			values[key] = value
			continue
		}
		values[key] = evaluated
	}
	values["flowApiName"] = run.flow.APIName
	stage := cfgText(element.Config, "stageName")
	if stage == "" {
		stage = element.Label
	}
	if stage == "" {
		stage = run.flow.APIName + ":" + element.ID
	}
	outcome, err := run.core.services.Flows.OrchestrationStage(ctx, run.session, stage, values)
	if err != nil {
		if err == errOrchestrationWaiting {
			// Pause durably and resume at this element to re-check
			// the decision, as main waits on the approval stage.
			if run.form != nil {
				return "", run.waitForm(ctx, element.ID, time.Minute, true)
			}
			resume := &flowResume{
				FlowAPI: run.flow.APIName, ElementID: element.ID,
				Phase: string(run.phase), Variables: run.snapshotVariables(),
				Record: run.record, Prior: run.prior, Object: run.object,
				Steps: run.steps, FaultMessage: run.faultMessage,
				FaultCode: run.faultCode, LoopVariables: run.snapshotLoops(),
			}
			payload := continuationPayload{
				ResumeStep: fmt.Sprintf("flow:%s:%s:%d", run.flow.APIName, element.ID, time.Now().UnixNano()),
				Session:    snapshotSession(run.session),
				App:        run.pkg.app,
				Flow:       resume,
			}
			if scheduleErr := run.core.scheduleContinuationAt(ctx, payload, time.Minute); scheduleErr != nil {
				return "", scheduleErr
			}
			run.waiting = true
			return "", nil
		}
		return "", err
	}
	if output := cfgText(element.Config, "statusVariable"); output != "" {
		if err := run.setVariable(output, outcome); err != nil {
			return "", err
		}
	}
	return outcome, nil
}
