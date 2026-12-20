package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// Data, subflow, HTTP and action elements. Record reads/writes go
// through the same Data/Record services as page actions, so
// permissions, sharing, defaults and validation all apply exactly
// as the main runtime's record engine applies them.

// flowFilter builds a Data filter tree from flow conditions. Entry
// conditions and Get Records share the shape; conditionLogic All/Any
// map to and/or, custom logic evaluates per record in memory for
// entry conditions and is rejected for queries it cannot express.
func (run *flowRun) flowFilter(ctx context.Context, conditions []flowCondition, logic string) (*Filter, error) {
	if len(conditions) == 0 {
		return nil, nil
	}
	if len(conditions) > flowConditionCap {
		return nil, flowErrorf("Flow record actions support at most 50 conditions")
	}
	leaves := make([]*Filter, 0, len(conditions))
	for _, condition := range conditions {
		field, _ := condition.field.(string)
		if field == "" || strings.Contains(field, ".") {
			return nil, flowErrorf("Invalid Flow record query")
		}
		leaf, err := run.flowConditionFilter(ctx, field, condition)
		if err != nil {
			return nil, err
		}
		leaves = append(leaves, leaf)
	}
	trimmed := strings.TrimSpace(logic)
	switch {
	case trimmed == "" || strings.EqualFold(trimmed, "All"):
		if len(leaves) == 1 {
			return leaves[0], nil
		}
		return &Filter{Operator: FilterAnd, Children: leaves}, nil
	case strings.EqualFold(trimmed, "Any"):
		if len(leaves) == 1 {
			return leaves[0], nil
		}
		return &Filter{Operator: FilterOr, Children: leaves}, nil
	default:
		return customLogicFilter(leaves, trimmed)
	}
}

func customLogicFilter(leaves []*Filter, logic string) (*Filter, error) {
	// Reuse the condition-logic grammar to build a filter tree.
	parser := &conditionLogicParser{text: logic, results: make([]bool, len(leaves))}
	filter, err := parseLogicFilter(parser, leaves)
	if err != nil {
		return nil, err
	}
	parser.skipSpace()
	if parser.position < len(parser.text) {
		return nil, flowErrorf("Invalid Flow filter logic")
	}
	return filter, nil
}

func parseLogicFilter(parser *conditionLogicParser, leaves []*Filter) (*Filter, error) {
	left, err := parseLogicFilterAnd(parser, leaves)
	if err != nil {
		return nil, err
	}
	for {
		parser.skipSpace()
		if !parser.matchWord("OR") {
			return left, nil
		}
		right, err := parseLogicFilterAnd(parser, leaves)
		if err != nil {
			return nil, err
		}
		left = &Filter{Operator: FilterOr, Children: []*Filter{left, right}}
	}
}

func parseLogicFilterAnd(parser *conditionLogicParser, leaves []*Filter) (*Filter, error) {
	left, err := parseLogicFilterPrimary(parser, leaves)
	if err != nil {
		return nil, err
	}
	for {
		parser.skipSpace()
		if !parser.matchWord("AND") {
			return left, nil
		}
		right, err := parseLogicFilterPrimary(parser, leaves)
		if err != nil {
			return nil, err
		}
		left = &Filter{Operator: FilterAnd, Children: []*Filter{left, right}}
	}
}

func parseLogicFilterPrimary(parser *conditionLogicParser, leaves []*Filter) (*Filter, error) {
	parser.skipSpace()
	if parser.position >= len(parser.text) {
		return nil, flowErrorf("Invalid Flow filter logic")
	}
	if parser.text[parser.position] == '(' {
		parser.position++
		filter, err := parseLogicFilter(parser, leaves)
		if err != nil {
			return nil, err
		}
		parser.skipSpace()
		if parser.position >= len(parser.text) || parser.text[parser.position] != ')' {
			return nil, flowErrorf("Invalid Flow filter logic")
		}
		parser.position++
		return filter, nil
	}
	start := parser.position
	for parser.position < len(parser.text) &&
		parser.text[parser.position] >= '0' && parser.text[parser.position] <= '9' {
		parser.position++
	}
	if start == parser.position {
		return nil, flowErrorf("Invalid Flow filter logic")
	}
	number, err := strconv.Atoi(parser.text[start:parser.position])
	if err != nil || number < 1 || number > len(leaves) {
		return nil, flowErrorf("Flow filter logic references an unknown condition")
	}
	return leaves[number-1], nil
}

func (run *flowRun) flowConditionFilter(ctx context.Context, field string, condition flowCondition) (*Filter, error) {
	operator := normalizeFlowOperator(condition.operator)
	if operator == "" {
		operator = "equals"
	}
	var value Value
	if condition.hasValue {
		evaluated, err := run.evalConfigValue(ctx, condition.value)
		if err != nil {
			return nil, err
		}
		switch evaluated.(type) {
		case nil, string, float64, bool:
			value = evaluated
		default:
			return nil, flowErrorf("Flow record condition values must be scalar")
		}
	}
	leaf := &Filter{Field: field, Value: value}
	switch operator {
	case "equals", "equal":
		if value == nil {
			leaf.Operator = FilterIsBlank
		} else {
			leaf.Operator = FilterEqual
		}
	case "notequals", "notequal":
		if value == nil {
			leaf.Operator = FilterIsNotBlank
		} else {
			leaf.Operator = FilterNotEqual
		}
	case "greaterthan", "greater":
		leaf.Operator = FilterGreater
	case "greaterthanorequalto", "greaterthanorequal":
		leaf.Operator = FilterGreaterEq
	case "lessthan", "less":
		leaf.Operator = FilterLess
	case "lessthanorequalto", "lessthanorequal":
		leaf.Operator = FilterLessEqual
	case "contains":
		leaf.Operator = FilterContains
	case "startswith":
		leaf.Operator = FilterStartsWith
	case "endswith":
		// No ends-with operator in the data resolver; wildcard match.
		leaf.Operator = FilterMatches
		if text, ok := value.(string); ok {
			leaf.Value = "*" + text
		}
	case "doesnotcontain", "notcontains":
		leaf.Operator = FilterExcludes
	case "isnull":
		leaf.Operator = FilterIsBlank
		leaf.Value = nil
	case "isnotnull":
		leaf.Operator = FilterIsNotBlank
		leaf.Value = nil
	default:
		return nil, flowErrorf("Unsupported Flow query operator: %s", condition.operator)
	}
	if value == nil && leaf.Operator != FilterIsBlank && leaf.Operator != FilterIsNotBlank {
		return nil, flowErrorf("Flow query comparison requires a value")
	}
	return leaf, nil
}

// queryFlowRecords pages through Data.Query (limit clamps at 100)
// up to the flow cap of 200.
func (run *flowRun) queryFlowRecords(ctx context.Context, object string, filter *Filter, sortField, sortOrder string, limit int) ([]Record, int64, error) {
	if limit > flowCollectionCap {
		limit = flowCollectionCap
	}
	var sortFields []SortField
	if sortField != "" {
		descending := false
		switch strings.ToLower(sortOrder) {
		case "", "ascending", "asc":
		case "descending", "desc":
			descending = true
		default:
			return nil, 0, flowErrorf("Invalid Flow sort order")
		}
		sortFields = []SortField{{Field: sortField, Descending: descending}}
	}
	var records []Record
	var total int64
	for len(records) < limit {
		pageLimit := limit - len(records)
		if pageLimit > 100 {
			pageLimit = 100
		}
		query := Query{
			Object: object, AllFields: true, Filter: filter,
			Sort: sortFields, Limit: pageLimit, Offset: len(records),
		}
		// AllFields stripping needs the field list; the package
		// schema carries it when the converter supplied one.
		if run.pkg != nil {
			if schemaObject, ok := run.pkg.data.Schema.Objects[object]; ok {
				for _, field := range schemaObject.Fields {
					query.Fields = append(query.Fields, FieldRef{Field: field})
				}
			}
		}
		result, err := run.core.services.Data.Query(ctx, run.session, query)
		if err != nil {
			return nil, 0, err
		}
		total = result.Total
		records = append(records, result.Records...)
		if len(result.Records) < pageLimit {
			break
		}
	}
	return records, total, nil
}

func (run *flowRun) elementGetRecords(ctx context.Context, element *flowElement) error {
	object := cfgText(element.Config, "object")
	if object == "" {
		return flowErrorf("Invalid Flow record query")
	}
	limit := 1
	switch raw := element.Config["recordLimit"].(type) {
	case string:
		if strings.EqualFold(raw, "all") {
			limit = flowCollectionCap
		} else if raw != "" {
			parsed, err := strconv.Atoi(raw)
			if err != nil || parsed < 1 || parsed > flowCollectionCap {
				return flowErrorf("Get Records limit must be between 1 and 200")
			}
			limit = parsed
		}
	case float64:
		if raw < 1 || raw > flowCollectionCap {
			return flowErrorf("Get Records limit must be between 1 and 200")
		}
		limit = int(raw)
	}
	conditions := parseFlowConditions(cfgList(element.Config, "conditions"))
	filter, err := run.flowFilter(ctx, conditions, cfgText(element.Config, "conditionLogic"))
	if err != nil {
		return err
	}
	if scope := cfgText(element.Config, "ownerScope"); scope != "" && scope != "all" {
		switch scope {
		case "own":
			ownerFilter := &Filter{Operator: FilterEqual, Field: "OwnerId", Value: run.session.userID}
			if filter == nil {
				filter = ownerFilter
			} else {
				filter = &Filter{Operator: FilterAnd, Children: []*Filter{filter, ownerFilter}}
			}
		default:
			return &Error{Code: CodeUnavailable, Message: "Get Records owner scope " + scope + " is not available in GO Publish yet"}
		}
	}
	records, _, err := run.queryFlowRecords(ctx, object, filter,
		cfgText(element.Config, "sortField"), cfgText(element.Config, "sortOrder"), limit)
	if err != nil {
		return err
	}
	if fields := cfgList(element.Config, "fields"); len(fields) > 0 {
		keep := map[string]bool{"Id": true, "CreatedAt": true, "LastModifiedDate": true, "OwnerId": true, "RecordTypeId": true}
		for _, field := range fields {
			if name, ok := field.(string); ok {
				keep[name] = true
			}
		}
		for index, record := range records {
			projected := Record{}
			for key, value := range record {
				if keep[key] {
					projected[key] = value
				}
			}
			records[index] = projected
		}
	}
	if cfgBool(element.Config, "requireNonEmpty") && len(records) == 0 {
		return flowErrorf("Required records are missing or unavailable")
	}
	output := cfgText(element.Config, "outputVariable")
	if output == "" {
		output = "record" + element.ID
	}
	if !flowNamePattern.MatchString(output) {
		return flowErrorf("Invalid Get Records output variable")
	}
	if limit == 1 {
		if len(records) == 0 {
			run.vars[output] = nil
		} else {
			run.vars[output] = records[0]
		}
		return nil
	}
	run.vars[output] = records
	return nil
}

// flowFieldValues evaluates [{field|apiName, value}] assignments.
func (run *flowRun) flowFieldValues(ctx context.Context, element *flowElement, kind string) (map[string]Value, error) {
	assignments := cfgList(element.Config, "fieldValues")
	if len(assignments) < 1 || len(assignments) > 100 {
		return nil, flowErrorf("%s Records requires between 1 and 100 field assignments", kind)
	}
	values := map[string]Value{}
	for _, item := range assignments {
		mapped := cfgMap(item)
		if mapped == nil {
			return nil, flowErrorf("Invalid Flow Field")
		}
		field := cfgText(mapped, "field")
		if field == "" {
			field = cfgText(mapped, "apiName")
		}
		if field == "" {
			return nil, flowErrorf("Invalid Flow Field")
		}
		value, err := run.evalConfigValue(ctx, mapped["value"])
		if err != nil {
			return nil, err
		}
		switch value.(type) {
		case nil, string, float64, bool:
		default:
			return nil, flowErrorf("%s Records values must be scalar", kind)
		}
		values[field] = value
	}
	return values, nil
}

func (run *flowRun) elementCreateRecords(ctx context.Context, element *flowElement) error {
	object := cfgText(element.Config, "object")
	if object == "" {
		object = cfgText(element.Config, "objectApi")
	}
	if object == "" {
		return flowErrorf("Invalid Flow Object")
	}
	resultVariable := cfgText(element.Config, "resultVariable")
	if strings.EqualFold(cfgText(element.Config, "recordSource"), "collection") {
		value, err := run.resolveResource(ctx, cfgText(element.Config, "collection"))
		if err != nil {
			return err
		}
		records, err := toRecordCollection(value)
		if err != nil {
			return err
		}
		created := make([]Record, 0, len(records))
		for _, record := range records {
			if len(record) > 100 {
				return flowErrorf("Create Records collection items may contain at most 100 fields")
			}
			values := map[string]Value{}
			for field, fieldValue := range record {
				if field == "Id" {
					continue
				}
				switch fieldValue.(type) {
				case nil, string, float64, bool:
					values[field] = fieldValue
				default:
					return flowErrorf("Invalid Create Records collection field: %s", field)
				}
			}
			saved, err := run.core.services.Records.Create(ctx, run.session, object, values)
			if err != nil {
				return err
			}
			created = append(created, saved)
		}
		if resultVariable != "" {
			return run.setVariable(resultVariable, created)
		}
		return nil
	}
	values, err := run.flowFieldValues(ctx, element, "Create")
	if err != nil {
		return err
	}
	saved, err := run.core.services.Records.Create(ctx, run.session, object, values)
	if err != nil {
		return err
	}
	run.vars["record"+element.ID] = saved
	if resultVariable != "" {
		id, _ := saved["Id"].(string)
		return run.setVariable(resultVariable, id)
	}
	return nil
}

// mutationTargets resolves Update/Delete targets as the main runtime.
func (run *flowRun) mutationTargets(ctx context.Context, element *flowElement) (string, []Record, error) {
	object := cfgText(element.Config, "object")
	if object == "" {
		return "", nil, flowErrorf("Invalid record mutation Object")
	}
	source := strings.ToLower(cfgText(element.Config, "recordSource"))
	var targets []Record
	switch source {
	case "collection":
		value, err := run.resolveResource(ctx, cfgText(element.Config, "collection"))
		if err != nil {
			return "", nil, err
		}
		records, err := toRecordCollection(value)
		if err != nil {
			return "", nil, err
		}
		targets = records
	case "record":
		value, err := run.resolveResource(ctx, cfgText(element.Config, "recordVariable"))
		if err != nil {
			return "", nil, err
		}
		record, ok := value.(Record)
		if !ok {
			if mapped := cfgMap(value); mapped != nil {
				record, ok = Record(mapped), true
			}
		}
		if !ok {
			return "", nil, flowErrorf("Record mutation requires a single record variable")
		}
		targets = []Record{record}
	default:
		if rawID, exists := element.Config["recordId"]; exists {
			value, err := run.evalConfigValue(ctx, rawID)
			if err != nil {
				return "", nil, err
			}
			if id, ok := value.(string); ok && id != "" {
				targets = []Record{{"Id": id}}
				break
			}
		}
		conditions := parseFlowConditions(cfgList(element.Config, "conditions"))
		if len(conditions) == 0 {
			return "", nil, flowErrorf("Record mutation requires an ID, record collection, or filter condition")
		}
		filter, err := run.flowFilter(ctx, conditions, cfgText(element.Config, "conditionLogic"))
		if err != nil {
			return "", nil, err
		}
		records, _, err := run.queryFlowRecords(ctx, object, filter, "", "", flowDMLCap)
		if err != nil {
			return "", nil, err
		}
		targets = records
	}
	if len(targets) > flowDMLCap {
		return "", nil, flowErrorf("Flow record mutation exceeds the 200-record limit")
	}
	return object, targets, nil
}

func (run *flowRun) elementUpdateRecords(ctx context.Context, element *flowElement) error {
	object, targets, err := run.mutationTargets(ctx, element)
	if err != nil {
		return err
	}
	recordSourced := strings.EqualFold(cfgText(element.Config, "fieldSource"), "record")
	var sharedValues map[string]Value
	if !recordSourced {
		sharedValues, err = run.flowFieldValues(ctx, element, "Update")
		if err != nil {
			return err
		}
	} else if source := strings.ToLower(cfgText(element.Config, "recordSource")); source != "record" && source != "collection" {
		return flowErrorf("Record-sourced updates require a record or collection target")
	}
	for _, target := range targets {
		id, _ := target["Id"].(string)
		if id == "" {
			return flowErrorf("Invalid Update Records target")
		}
		values := sharedValues
		if recordSourced {
			values = map[string]Value{}
			for field, value := range target {
				if field == "Id" {
					continue
				}
				switch value.(type) {
				case nil, string, float64, bool:
					values[field] = value
				default:
					return flowErrorf("Invalid Update Records field: %s", field)
				}
			}
			if len(values) < 1 || len(values) > 100 {
				return flowErrorf("Update Records needs between 1 and 100 fields")
			}
		}
		if _, err := run.core.services.Records.Update(ctx, run.session, object, id, values, UpdateOptions{}); err != nil {
			return err
		}
	}
	return nil
}

func (run *flowRun) elementDeleteRecords(ctx context.Context, element *flowElement) error {
	object, targets, err := run.mutationTargets(ctx, element)
	if err != nil {
		return err
	}
	for _, target := range targets {
		id, _ := target["Id"].(string)
		if id == "" {
			return flowErrorf("Invalid Delete Records target")
		}
		if err := run.core.services.Records.Delete(ctx, run.session, object, id); err != nil {
			return err
		}
	}
	return nil
}

// --- Subflow ---------------------------------------------------------------

func parseSubflowMappings(text string) ([][2]string, error) {
	if len(text) > 8192 {
		return nil, flowErrorf("Invalid Subflow resource mappings")
	}
	var mappings [][2]string
	seen := map[string]bool{}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		name, expression, found := strings.Cut(line, "=")
		name = strings.TrimSpace(name)
		expression = strings.TrimSpace(expression)
		if !found || name == "" || expression == "" || seen[name] {
			return nil, flowErrorf("Invalid Subflow resource mapping")
		}
		seen[name] = true
		mappings = append(mappings, [2]string{name, expression})
	}
	return mappings, nil
}

func flowScalarCategory(dataType string) string {
	switch strings.ToLower(dataType) {
	case "number", "currency", "percent":
		return "number"
	case "boolean", "checkbox":
		return "boolean"
	default:
		return "text"
	}
}

func flowScalarMatches(value Value, dataType string) bool {
	if value == nil {
		return true
	}
	switch flowScalarCategory(dataType) {
	case "number":
		_, ok := value.(float64)
		return ok
	case "boolean":
		_, ok := value.(bool)
		return ok
	default:
		_, ok := value.(string)
		return ok
	}
}

func (run *flowRun) elementSubflow(ctx context.Context, element *flowElement) error {
	flowAPI := cfgText(element.Config, "flowApiName")
	child := run.pkg.flowByAPI(flowAPI)
	if child == nil || !child.isActive() ||
		!strings.EqualFold(child.FlowType, "Autolaunched Flow") {
		return flowErrorf("Subflow must reference an active Autolaunched Flow")
	}
	if strings.EqualFold(child.APIName, run.flow.APIName) {
		return flowErrorf("Recursive Subflow invocation is not allowed")
	}
	if len(run.callStack) >= flowCallStackCap {
		return flowErrorf("Subflow nesting limit exceeded")
	}
	childResources := map[string]*flowResource{}
	for index := range child.Resources {
		childResources[child.Resources[index].Name] = &child.Resources[index]
	}
	inputs := map[string]Value{}
	inputMappings, err := parseSubflowMappings(cfgText(element.Config, "inputValues"))
	if err != nil {
		return err
	}
	for _, mapping := range inputMappings {
		resource := childResources[mapping[0]]
		if resource == nil || !resource.AvailableForInput {
			return flowErrorf("Subflow input is not enabled: %s", mapping[0])
		}
		value, err := run.evalConfigValue(ctx, mapping[1])
		if err != nil {
			return err
		}
		if !flowScalarMatches(value, resource.DataType) {
			return flowErrorf("Subflow input type does not match child resource: %s", mapping[0])
		}
		inputs[mapping[0]] = value
	}
	childRun, err := run.core.newFlowRun(run.session, run.pkg, child, inputs, nil, nil, flowPhaseManual, run.callStack)
	if err != nil {
		if strings.Contains(err.Error(), "Recursive") {
			return flowErrorf("Recursive Subflow invocation is not allowed")
		}
		return err
	}
	childRun.steps = run.steps
	outputs, _, waiting, err := childRun.execute(ctx, "")
	run.steps = childRun.steps
	if err != nil {
		return err
	}
	if waiting {
		return flowErrorf("Subflow did not complete synchronously")
	}
	outputMappings, err := parseSubflowMappings(cfgText(element.Config, "outputValues"))
	if err != nil {
		return err
	}
	for _, mapping := range outputMappings {
		resource := childResources[mapping[0]]
		if resource == nil || !resource.AvailableForOutput || !flowNamePattern.MatchString(mapping[1]) {
			return flowErrorf("Subflow output mapping is invalid: %s", mapping[0])
		}
		parent := run.resources[mapping[1]]
		if parent == nil || !strings.EqualFold(parent.Type, "Variable") ||
			!strings.EqualFold(parent.DataType, resource.DataType) {
			return flowErrorf("Subflow output resource types do not match: %s", mapping[0])
		}
		value, exists := outputs[mapping[0]]
		if !exists || !flowScalarMatches(value, resource.DataType) {
			return flowErrorf("Subflow output is missing or has an incompatible scalar type: %s", mapping[0])
		}
		run.vars[mapping[1]] = value
	}
	return nil
}

// --- HTTP Callout / Action -------------------------------------------------

// credentialNameFor resolves a flow credential reference to a name:
// converter-resolved name keys first, then id lookup in platform SQL.
func (run *flowRun) credentialNameFor(ctx context.Context, config map[string]Value) (string, error) {
	for _, key := range []string{"namedCredential", "namedCredentialName", "credentialName", "credential"} {
		if name := cfgText(config, key); name != "" {
			return name, nil
		}
	}
	id := cfgText(config, "namedCredentialId")
	if id == "" {
		return "", flowErrorf("HTTP Callout requires a tenant HTTPS Named Credential")
	}
	if !run.core.postgres() {
		// Memory mode keys credentials by name; an id-shaped
		// reference is the name in tests.
		return id, nil
	}
	rows, err := run.core.querierFor(ctx).query(ctx, `
SELECT name FROM md_named_credentials
WHERE tenant_id = $1 AND id = $2 AND enabled = true AND protocol = 'HTTPS'`,
		run.session.tenantID, id)
	if err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", flowErrorf("HTTP Callout requires a tenant HTTPS Named Credential")
	}
	name, _ := rows[0]["name"].(string)
	return name, nil
}

func (run *flowRun) elementHTTPCallout(ctx context.Context, element *flowElement) error {
	config := element.Config
	onError := strings.ToUpper(cfgText(config, "onError"))
	if onError == "" {
		onError = "FAIL"
	}
	if onError != "FAIL" && onError != "FAULT_PATH" && onError != "CONTINUE" {
		return flowErrorf("HTTP Callout error policy is invalid")
	}
	err := run.httpCallout(ctx, element)
	if err != nil && onError == "CONTINUE" {
		return nil
	}
	return err
}

func (run *flowRun) httpCallout(ctx context.Context, element *flowElement) error {
	config := element.Config
	method := strings.ToUpper(cfgText(config, "method"))
	if method == "" {
		method = "GET"
	}
	switch method {
	case "GET", "POST", "PUT", "PATCH", "DELETE":
	default:
		return flowErrorf("HTTP Callout method is not supported")
	}
	credentialName, err := run.credentialNameFor(ctx, config)
	if err != nil {
		return err
	}
	path, err := run.interpolateTemplate(ctx, cfgText(config, "path"))
	if err != nil {
		return flowErrorf("Unknown HTTP Callout resource")
	}
	if path == "" || strings.HasPrefix(path, "/") || strings.Contains(path, "\\") ||
		strings.Contains(path, "#") {
		return flowErrorf("HTTP Callout needs a safe relative path")
	}
	if len(path) > 2048 {
		return flowErrorf("HTTP Callout path exceeds size limit")
	}
	if queryText := cfgText(config, "queryParameters"); queryText != "" {
		query, err := run.httpMapping(ctx, queryText)
		if err != nil {
			return err
		}
		parts := []string{}
		for _, key := range sortedKeys(query) {
			if query[key] == nil {
				continue
			}
			switch query[key].(type) {
			case string, float64, bool:
				parts = append(parts, fmt.Sprintf("%s=%s", key, toText(query[key])))
			default:
				return flowErrorf("HTTP query mappings require scalar values")
			}
		}
		if len(parts) > 0 {
			separator := "?"
			if strings.Contains(path, "?") {
				separator = "&"
			}
			path += separator + strings.Join(parts, "&")
		}
	}
	body := ""
	if bodyText := cfgText(config, "body"); bodyText != "" {
		trimmed := strings.TrimSpace(bodyText)
		if strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[") {
			var document Value
			if err := json.Unmarshal([]byte(trimmed), &document); err != nil {
				return flowErrorf("Invalid HTTP mapping JSON")
			}
			resolved, err := run.resolveHTTPValue(ctx, document)
			if err != nil {
				return err
			}
			encoded, err := json.Marshal(resolved)
			if err != nil {
				return err
			}
			body = string(encoded)
		} else {
			body, err = run.interpolateTemplate(ctx, bodyText)
			if err != nil {
				return err
			}
		}
		if len(body) > 32768 {
			return flowErrorf("HTTP Callout body too large")
		}
	}
	idempotencyKey := cfgText(config, "idempotencyKey")
	if idempotencyKey != "" {
		idempotencyKey, err = run.interpolateTemplate(ctx, idempotencyKey)
		if err != nil {
			return flowErrorf("HTTP Callout idempotency resource must be scalar")
		}
		if len(idempotencyKey) > 200 {
			return flowErrorf("HTTP Callout idempotency key must be a short token")
		}
	} else {
		idempotencyKey = fmt.Sprintf("flow-%s-%s", run.flow.APIName, element.ID)
	}
	deliveryMode := strings.ToUpper(cfgText(config, "deliveryMode"))
	if deliveryMode == "DURABLE_ASYNC" {
		// Durable async: queue after commit, no outputs.
		if queue := postCommitFrom(ctx); queue != nil {
			core, session := run.core, run.session
			queue.addJob(func() error {
				service := &credentialService{core: core}
				_, err := service.callCredential(context.Background(), session,
					credentialName, method, path, body, nil, idempotencyKey, 65536)
				return err
			})
			return nil
		}
	}
	service := &credentialService{core: run.core}
	result, err := service.callCredential(ctx, run.session, credentialName, method, path, body, nil, idempotencyKey, 65536)
	if err != nil {
		return err
	}
	if variable := cfgText(config, "statusVariable"); variable != "" {
		if err := run.setVariable(variable, float64(result.Status)); err != nil {
			return err
		}
	}
	bodyText := ""
	switch typed := result.Body.(type) {
	case string:
		bodyText = typed
	case nil:
	default:
		encoded, _ := json.Marshal(typed)
		bodyText = string(encoded)
	}
	if variable := cfgText(config, "responseVariable"); variable != "" {
		if err := run.setVariable(variable, bodyText); err != nil {
			return err
		}
	}
	if mappingText := cfgText(config, "responseMapping"); mappingText != "" {
		var mapping map[string]string
		if err := json.Unmarshal([]byte(mappingText), &mapping); err != nil || len(mapping) > 50 {
			return flowErrorf("Invalid HTTP response mapping or response JSON")
		}
		var document Value
		if err := json.Unmarshal([]byte(bodyText), &document); err != nil {
			return flowErrorf("Invalid HTTP response mapping or response JSON")
		}
		names := make([]string, 0, len(mapping))
		for name := range mapping {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			resource := run.resources[name]
			if resource == nil || !strings.EqualFold(resource.Type, "Variable") {
				return flowErrorf("Invalid HTTP response output resource")
			}
			value, err := jsonPathValue(document, mapping[name])
			if err != nil {
				return flowErrorf("Invalid HTTP response mapping")
			}
			switch typed := value.(type) {
			case nil, float64, bool:
			case string:
				if len(typed) > 4096 {
					return flowErrorf("HTTP response resource must be a bounded scalar")
				}
			default:
				return flowErrorf("HTTP response resource must be a bounded scalar")
			}
			if !flowScalarMatches(value, resource.DataType) {
				return flowErrorf("HTTP response resource type mismatch: %s", name)
			}
			run.vars[name] = value
		}
	}
	return nil
}

func (run *flowRun) httpMapping(ctx context.Context, text string) (map[string]Value, error) {
	var document Value
	if err := json.Unmarshal([]byte(text), &document); err != nil {
		return nil, flowErrorf("Invalid HTTP mapping JSON")
	}
	mapped := cfgMap(document)
	if mapped == nil {
		return nil, flowErrorf("HTTP mapping must be an object")
	}
	resolved, err := run.resolveHTTPValue(ctx, mapped)
	if err != nil {
		return nil, err
	}
	return cfgMap(resolved), nil
}

func (run *flowRun) resolveHTTPValue(ctx context.Context, value Value) (Value, error) {
	switch typed := value.(type) {
	case string:
		if name, path, ok := parseFlowReference(typed); ok {
			return run.resolveReference(ctx, name, path)
		}
		return run.interpolateTemplate(ctx, typed)
	case []Value:
		if len(typed) > 100 {
			return nil, flowErrorf("HTTP mapping array limit exceeded")
		}
		resolved := make([]Value, len(typed))
		for index, item := range typed {
			itemValue, err := run.resolveHTTPValue(ctx, item)
			if err != nil {
				return nil, err
			}
			resolved[index] = itemValue
		}
		return resolved, nil
	case map[string]Value:
		if len(typed) > 100 {
			return nil, flowErrorf("HTTP mapping exceeds limits")
		}
		resolved := make(map[string]Value, len(typed))
		for key, item := range typed {
			itemValue, err := run.resolveHTTPValue(ctx, item)
			if err != nil {
				return nil, err
			}
			resolved[key] = itemValue
		}
		return resolved, nil
	default:
		return value, nil
	}
}

func (run *flowRun) elementAction(ctx context.Context, element *flowElement) error {
	actionType := cfgText(element.Config, "actionType")
	switch actionType {
	case "Generate 4-Digit Random OTP", "Generate 6-Digit Random OTP":
		output := cfgText(element.Config, "outputVariable")
		if !flowNamePattern.MatchString(output) {
			return flowErrorf("Generate Random OTP requires a valid output variable name")
		}
		count := 4
		if strings.HasPrefix(actionType, "Generate 6") {
			count = 6
		}
		otp, err := flowRandomDigits(count)
		if err != nil {
			return err
		}
		return run.setVariable(output, otp)
	case "Send Email", "Email Alert":
		return flowErrorf("SMTP-based Flow email actions are disabled; configure delivery with an HTTPS Named Credential and HTTP Callout")
	case "Outbound Message", "External Service Action":
		// Both deliver through a named credential; outbound is
		// durable-async POST with a structured body.
		config := map[string]Value{}
		for key, value := range element.Config {
			config[key] = value
		}
		if config["method"] == nil {
			config["method"] = "POST"
		}
		if config["path"] == nil {
			config["path"] = cfgText(config, "externalPath")
			if config["path"] == "" {
				config["path"] = "outbound"
			}
		}
		if actionType == "Outbound Message" {
			config["deliveryMode"] = "DURABLE_ASYNC"
			if cfgText(config, "body") == "" {
				return flowErrorf("Outbound Message requires a structured request body")
			}
		}
		clone := *element
		clone.Config = config
		return run.httpCallout(ctx, &clone)
	case "Custom Notification", "Create Task", "Post to Chatter",
		"Quick Actions", "Submit for Approval":
		return &Error{Code: CodeUnavailable,
			Message: "Flow action " + actionType + " is not available in GO Publish yet"}
	default:
		return flowErrorf("Unsupported Flow action: %s", actionType)
	}
}
