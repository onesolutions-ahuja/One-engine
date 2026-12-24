package engine

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Flow body execution, copying the main runtime's builder-graph
// interpreter (FlowEngineCore.advanceInterview): graph walk from
// Start, connector selection by label, fault connectors with
// savepoint rollback, 200-step cap, resources resolved on reference.
//
// Internal entry for record triggers (next task):
//
//	runFlowInternal(ctx, session, pkg, flow, inputs, record, prior, phase)
//
// phase is flowPhaseManual, flowPhaseBeforeSave, flowPhaseAfterSave
// or flowPhaseScheduled. record/prior are the trigger record ($Record
// / $Record__Prior); before-save Assignment to $Record.<Field>
// mutates the returned record. waiting=true means a Wait element
// scheduled a durable resume job and the flow has not finished.
// The caller owns the surrounding transaction for before/after-save;
// fault elements and Roll Back Records use nested savepoints.

type flowPhase string

const (
	flowPhaseManual        flowPhase = "manual"
	flowPhaseBeforeSave    flowPhase = "before-save"
	flowPhaseAfterSave     flowPhase = "after-save"
	flowPhaseScheduled     flowPhase = "scheduled"
	flowPhasePlatformEvent flowPhase = "platform-event"
)

const (
	flowStepCap       = 200
	flowCollectionCap = 200
	flowConditionCap  = 50
	flowDMLCap        = 200
	flowCallStackCap  = 16
)

var flowNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*$`)

// flowRun is one flow interview.
type flowRun struct {
	core    *engineCore
	session Session
	pkg     *tenantPackage
	flow    *packageFlow
	phase   flowPhase

	vars      map[string]Value
	resources map[string]*flowResource
	shapes    []flowShape
	record    Record // $Record (trigger/scheduled record)
	prior     Record // $Record__Prior
	mutated   Record // before-save $Record mutations
	object    string // trigger object, for $Record field permissions

	steps     int
	callStack []string
	loops     map[string]int  // Loop element: the item it takes next
	formulas  map[string]bool // formula resources being evaluated

	faultMessage Value
	faultCode    Value
	waiting      bool

	form  *flowForm        // a run the live UI started: it may stop at a form
	shown map[string]Value // the formulas the form shows

	person map[string]Record // $User, $Profile and $Organization, once read
}

// errFlowRollback signals a Roll Back Records element: the segment
// transaction rolls back and execution continues at nextElementID.
type errFlowRollback struct{ nextElementID string }

func (signal *errFlowRollback) Error() string { return "flow roll back records" }

// RunFlow runs one packaged flow by API name. Flow:<api> execute is
// checked inside; triggered flows cannot be manually executed.
func (service *flowService) RunFlow(ctx context.Context, session Session, flowAPI string, inputs map[string]Value) (map[string]Value, error) {
	if err := service.core.services.Permissions.Require(ctx, session, "Flow:"+flowAPI, PermissionExecute); err != nil {
		return nil, err
	}
	pkg := service.core.loader.currentByAPI(session.tenantID, session.appAPI)
	if pkg == nil {
		// Session may not carry the app (generated server code);
		// find the tenant package that carries this flow.
		for _, candidate := range service.core.loader.all() {
			if candidate.app.TenantID == session.tenantID && candidate.flowByAPI(flowAPI) != nil {
				pkg = candidate
				break
			}
		}
	}
	if pkg == nil {
		return nil, &Error{Code: CodeNotFound, Message: "App package is not loaded"}
	}
	flow := pkg.flowByAPI(flowAPI)
	if flow == nil {
		return nil, &Error{Code: CodeNotFound, Message: "Flow not found: " + flowAPI}
	}
	if !flow.isActive() || len(flow.Elements) == 0 {
		return nil, &Error{Code: CodeUnavailable, Message: "Flow is not active: " + flowAPI}
	}
	if flow.triggeredFlow() {
		return nil, flowErrorf("Triggered Flows cannot be manually executed")
	}
	outputs, _, _, err := service.core.runFlowInternal(ctx, session, pkg, flow, inputs, nil, nil, flowPhaseManual)
	return outputs, err
}

// runFlowInternal is the trigger/scheduled/manual entry point
// documented at the top of this file.
func (core *engineCore) runFlowInternal(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, inputs map[string]Value, record, prior Record, phase flowPhase) (outputs map[string]Value, mutated Record, waiting bool, err error) {
	run, err := core.newFlowRun(session, pkg, flow, inputs, record, prior, phase, nil)
	if err != nil {
		return nil, nil, false, err
	}
	return run.execute(ctx, "")
}

func (core *engineCore) newFlowRun(session Session, pkg *tenantPackage, flow *packageFlow, inputs map[string]Value, record, prior Record, phase flowPhase, callStack []string) (*flowRun, error) {
	if flow == nil || len(flow.Elements) == 0 {
		return nil, &Error{Code: CodeUnavailable, Message: "Flow definition has no executable Builder graph"}
	}
	if len(callStack) >= flowCallStackCap {
		return nil, flowErrorf("Recursive or excessively nested Flow invocation")
	}
	for _, apiName := range callStack {
		if strings.EqualFold(apiName, flow.APIName) {
			return nil, flowErrorf("Recursive or excessively nested Flow invocation")
		}
	}
	run := &flowRun{
		core: core, session: session, pkg: pkg, flow: flow, phase: phase,
		vars: map[string]Value{}, resources: map[string]*flowResource{},
		record: record, prior: prior, mutated: Record{},
		loops: map[string]int{}, formulas: map[string]bool{},
		callStack: append(append([]string{}, callStack...), flow.APIName),
	}
	if start := flow.startElement(); start != nil {
		run.object = cfgText(start.Config, "object")
	}
	if run.object == "" {
		run.object = cfgText(flow.StartConfig, "object")
	}
	for index := range flow.Resources {
		resource := &flow.Resources[index]
		if !flowNamePattern.MatchString(resource.Name) {
			return nil, flowErrorf("Flow resource names must be unique valid identifiers")
		}
		if _, exists := run.resources[resource.Name]; exists {
			return nil, flowErrorf("Flow resource names must be unique valid identifiers")
		}
		run.resources[resource.Name] = resource
	}
	shapes, err := flow.shapes()
	if err != nil {
		return nil, err
	}
	run.shapes = shapes
	for _, shape := range shapes {
		if run.resources[shape.name] == nil {
			run.resources[shape.name] = &flowResource{Name: shape.name, Type: shape.kind, DataType: shape.dataType}
		}
	}
	if err := run.applyInputs(inputs); err != nil {
		return nil, err
	}
	return run, nil
}

func (run *flowRun) applyInputs(inputs map[string]Value) error {
	if len(inputs) > 100 {
		return flowErrorf("Invalid Flow input: too many inputs")
	}
	for name, value := range inputs {
		resource := run.resources[name]
		if collection, ok := value.([]Value); ok {
			if resource == nil || !resource.AvailableForInput ||
				!strings.EqualFold(resource.Type, "Record Collection") || !resource.IsCollection {
				return flowErrorf("Flow input is not a declared Record Collection: %s", name)
			}
			if len(collection) > flowCollectionCap {
				return flowErrorf("Flow Record Collection input exceeds the 200-record limit: %s", name)
			}
			records, err := toRecordCollection(collection)
			if err != nil {
				return err
			}
			run.vars[name] = records
			continue
		}
		if records, ok := value.([]Record); ok {
			if resource == nil || !resource.AvailableForInput ||
				!strings.EqualFold(resource.Type, "Record Collection") || !resource.IsCollection {
				return flowErrorf("Flow input is not a declared Record Collection: %s", name)
			}
			if len(records) > flowCollectionCap {
				return flowErrorf("Flow Record Collection input exceeds the 200-record limit: %s", name)
			}
			run.vars[name] = records
			continue
		}
		if text, ok := value.(string); ok && len(text) > 4096 {
			return flowErrorf("Invalid Flow input: %s", name)
		}
		if value != nil {
			switch value.(type) {
			case string, float64, bool, Record:
			default:
				return flowErrorf("Invalid Flow input: %s", name)
			}
		}
		run.vars[name] = value
	}
	return nil
}

// execute walks the graph from Start (or a resume element) in
// segments: Roll Back Records ends a segment with rollback, Wait
// ends it with a durable job, everything else commits with the
// caller's transaction.
func (run *flowRun) execute(ctx context.Context, resumeElementID string) (map[string]Value, Record, bool, error) {
	currentID := resumeElementID
	if currentID == "" {
		start := run.flow.startElement()
		if start == nil {
			return nil, nil, false, flowErrorf("Invalid Screen Flow graph")
		}
		currentID = start.ID
	}
	for {
		var segmentErr error
		// What runs after this part must not use its transaction: that one is closed then.
		core := run.core
		err := core.services.Transactions.InTransaction(ctx, run.session, TransactionOptions{},
			func(tx Services) error {
				txCore := *run.core
				if txTransactions, ok := tx.Transactions.(*transactionService); ok {
					txCore = *txTransactions.core
				}
				txCore.services = tx
				segment := *run
				segment.core = &txCore
				nextID, err := segment.walk(ctx, currentID)
				*run = segment
				if err != nil {
					var rollback *errFlowRollback
					if errors.As(err, &rollback) {
						currentID = rollback.nextElementID
						segmentErr = err
					}
					return err
				}
				currentID = nextID
				return nil
			})
		run.core = core
		if segmentErr != nil {
			// Rolled back to the segment savepoint; variables and
			// loop state survive, as in the main runtime.
			continue
		}
		if err != nil {
			return nil, run.mutated, false, err
		}
		if run.waiting || run.form != nil && run.form.paused != nil {
			return nil, run.mutated, true, nil
		}
		outputs, err := run.collectOutputs(ctx)
		return outputs, run.mutated, false, err
	}
}

// walk runs elements until End, Wait or Roll Back Records.
func (run *flowRun) walk(ctx context.Context, currentID string) (string, error) {
	for {
		element := run.flow.elementByID(currentID)
		if element == nil {
			return "", flowErrorf("Invalid Flow graph target")
		}
		run.steps++
		if run.steps > flowStepCap {
			return "", flowErrorf("Flow interview exceeded maximum steps")
		}
		if err := run.checkPhase(element); err != nil {
			return "", err
		}
		if element.Type == "Screen" && run.form != nil {
			return currentID, run.showScreen(ctx, element)
		}
		selected, hasSelected, err := run.executeElementGuarded(ctx, element)
		if err != nil {
			var rollback *errFlowRollback
			if errors.As(err, &rollback) {
				return "", err
			}
			if fault := run.faultConnector(element); fault != nil && run.faultEligible(element) {
				run.faultMessage = err.Error()
				run.faultCode = flowFaultCode(err)
				run.noWayBack()
				currentID = fault.To
				continue
			}
			return "", err
		}
		if run.waiting {
			return currentID, nil
		}
		switch element.Type {
		case "Create Records", "CreateRecord", "Update Records", "Delete Records", "Subflow",
			"HTTP Callout", "Action", "Publish Platform Event":
			run.noWayBack()
		}
		if strings.EqualFold(element.Type, "End") {
			return currentID, nil
		}
		next, err := run.selectConnector(element, selected, hasSelected)
		if err != nil {
			return "", err
		}
		currentID = next.To
	}
}

// noWayBack forgets the forms shown before something was saved or sent: Back must not repeat it.
func (run *flowRun) noWayBack() {
	if run.form != nil {
		run.form.history = nil
	}
}

func flowFaultCode(err error) string {
	var engineError *Error
	if errors.As(err, &engineError) && engineError.Code != "" {
		return string(engineError.Code)
	}
	return "UNKNOWN"
}

func (run *flowRun) faultConnector(element *flowElement) *flowConnector {
	for index, connector := range run.flow.Connectors {
		if connector.From == element.ID && strings.EqualFold(connector.Kind, "fault") {
			return &run.flow.Connectors[index]
		}
	}
	return nil
}

// faultEligible copies the main runtime: data, subflow, action,
// HTTP (FAULT_PATH only, checked in the element) and publish errors
// route to a fault connector; assignment/decision/screen/wait/
// custom-error/rollback errors always propagate.
func (run *flowRun) faultEligible(element *flowElement) bool {
	switch element.Type {
	case "Get Records", "Create Records", "CreateRecord", "Update Records",
		"Delete Records", "Loop", "Collection Filter", "Collection Sort",
		"Transform", "Parse JSON", "Subflow", "Action",
		"Publish Platform Event", "Get Context", "Set Context",
		"Clear Context", "Get Available Slots":
		return true
	case "HTTP Callout":
		return strings.EqualFold(cfgText(element.Config, "onError"), "FAULT_PATH")
	}
	return false
}

// executeElementGuarded runs fault-eligible elements under a
// savepoint so a fault rolls back only that element.
func (run *flowRun) executeElementGuarded(ctx context.Context, element *flowElement) (string, bool, error) {
	if run.faultConnector(element) == nil || !run.faultEligible(element) {
		return run.executeElement(ctx, element)
	}
	var selected string
	var hasSelected bool
	core := run.core
	err := core.services.Transactions.InTransaction(ctx, run.session, TransactionOptions{},
		func(tx Services) error {
			txCore := *run.core
			if txTransactions, ok := tx.Transactions.(*transactionService); ok {
				txCore = *txTransactions.core
			}
			txCore.services = tx
			segment := *run
			segment.core = &txCore
			var err error
			selected, hasSelected, err = segment.executeElement(ctx, element)
			if err == nil {
				*run = segment
			}
			return err
		})
	run.core = core
	return selected, hasSelected, err
}

// checkPhase enforces before-save restrictions and screen bans.
func (run *flowRun) checkPhase(element *flowElement) error {
	if strings.EqualFold(element.Type, "Screen") {
		if run.phase == flowPhaseBeforeSave || run.phase == flowPhaseAfterSave ||
			run.flow.triggeredFlow() {
			return flowErrorf("Record-Triggered Flows cannot pause at a Screen")
		}
		if run.form == nil {
			return flowErrorf("Subflow did not complete synchronously")
		}
	}
	if run.phase != flowPhaseBeforeSave {
		return nil
	}
	switch element.Type {
	case "Start", "End", "Assignment", "Decision", "Custom Error",
		"Get Records", "Loop", "Collection Filter", "Collection Sort",
		"Transform":
		return nil
	case "Wait":
		return flowErrorf("Wait elements are not supported in before-save Record-Triggered Flows")
	case "Publish Platform Event":
		return flowErrorf("Publish Platform Event is not supported in before-save Record-Triggered Flows")
	case "Action", "Subflow", "HTTP Callout":
		return flowErrorf("Before-save Record-Triggered Flows support only read-only data elements, Assignment and Decision")
	default:
		return flowErrorf("Before-save Flows allow read-only data elements only")
	}
}

func (run *flowRun) selectConnector(element *flowElement, selected string, hasSelected bool) (*flowConnector, error) {
	var normal []flowConnector
	for _, connector := range run.flow.outgoing(element.ID) {
		if connector.Kind == "" || strings.EqualFold(connector.Kind, "normal") {
			normal = append(normal, connector)
		}
	}
	if hasSelected {
		for index := range normal {
			if normal[index].Label == selected || normal[index].Label == "Default" {
				return &normal[index], nil
			}
		}
		return nil, flowErrorf("Flow element has no supported outgoing connector")
	}
	for index := range normal {
		switch normal[index].Label {
		case "", "Default", "Next":
			return &normal[index], nil
		}
	}
	if len(normal) == 1 {
		return &normal[0], nil
	}
	return nil, flowErrorf("Flow element has no supported outgoing connector")
}

func (run *flowRun) collectOutputs(ctx context.Context) (map[string]Value, error) {
	outputs := map[string]Value{}
	for _, resource := range run.flow.Resources {
		if !resource.AvailableForOutput {
			continue
		}
		// Unset output variables are simply absent, as main.
		if _, set := run.vars[resource.Name]; !set {
			switch resource.Type {
			case "Formula", "Constant", "Choice", "Text Template":
			default:
				continue
			}
		}
		value, err := run.resolveResource(ctx, resource.Name)
		if err != nil {
			return nil, err
		}
		outputs[resource.Name] = value
	}
	return outputs, nil
}

type unknownFlowResource struct{ name string }

func (err *unknownFlowResource) Error() string {
	return "Unknown Flow resource: " + err.name
}

// --- config access ---------------------------------------------------------

func cfgText(config map[string]Value, key string) string {
	if value, ok := config[key].(string); ok {
		return value
	}
	return ""
}

func cfgBool(config map[string]Value, key string) bool {
	value, _ := config[key].(bool)
	return value
}

func cfgList(config map[string]Value, key string) []Value {
	if list, ok := config[key].([]Value); ok {
		return list
	}
	return nil
}

func cfgMap(value Value) map[string]Value {
	if mapped, ok := value.(map[string]Value); ok {
		return mapped
	}
	if record, ok := value.(Record); ok {
		return map[string]Value(record)
	}
	return nil
}

func cfgNumber(config map[string]Value, key string) (float64, bool) {
	switch value := config[key].(type) {
	case float64:
		return value, true
	case string:
		number, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		return number, err == nil
	}
	return 0, false
}

// --- value evaluation ------------------------------------------------------

// evalConfigValue evaluates one config value: plain scalar, exact
// reference string ({!Name}, {!Name.Field}, @Name), converted
// expression ({kind:"expression",expression:{...}} or a bare Expr
// node), or a literal list/object with evaluated leaves.
func (run *flowRun) evalConfigValue(ctx context.Context, value Value) (Value, error) {
	switch typed := value.(type) {
	case nil, bool, float64:
		return typed, nil
	case string:
		if name, path, ok := parseFlowReference(typed); ok {
			return run.resolveReference(ctx, name, path)
		}
		return typed, nil
	case []Value:
		evaluated := make([]Value, len(typed))
		for index, item := range typed {
			itemValue, err := run.evalConfigValue(ctx, item)
			if err != nil {
				return nil, err
			}
			evaluated[index] = itemValue
		}
		return evaluated, nil
	case map[string]Value:
		if node, ok := decodeExprNode(typed); ok {
			return run.evalExpr(ctx, node)
		}
		evaluated := make(map[string]Value, len(typed))
		for key, item := range typed {
			itemValue, err := run.evalConfigValue(ctx, item)
			if err != nil {
				return nil, err
			}
			evaluated[key] = itemValue
		}
		return evaluated, nil
	default:
		return nil, flowErrorf("Unsupported Flow expression value")
	}
}

// decodeExprNode recognises a converted expression wrapper or node.
func decodeExprNode(value map[string]Value) (*exprNode, bool) {
	kind, _ := value["kind"].(string)
	var raw json.RawMessage
	var err error
	switch kind {
	case "expression":
		raw, err = json.Marshal(value["expression"])
	case "literal", "reference", "unary", "binary", "call":
		raw, err = json.Marshal(value)
	default:
		return nil, false
	}
	if err != nil {
		return nil, false
	}
	node := &exprNode{}
	if err := json.Unmarshal(raw, node); err != nil {
		return nil, false
	}
	return node, true
}

var flowReferencePattern = regexp.MustCompile(`^(?:\{!|@)([A-Za-z_$][A-Za-z0-9_$]*)((?:\.[A-Za-z][A-Za-z0-9_]*)*)\}?$`)

// parseFlowReference parses an exact {!Name.Field} / @Name reference.
func parseFlowReference(text string) (string, []string, bool) {
	trimmed := strings.TrimSpace(text)
	match := flowReferencePattern.FindStringSubmatch(trimmed)
	if match == nil {
		return "", nil, false
	}
	if strings.HasPrefix(trimmed, "{!") && !strings.HasSuffix(trimmed, "}") {
		return "", nil, false
	}
	var path []string
	if match[2] != "" {
		path = strings.Split(strings.TrimPrefix(match[2], "."), ".")
	}
	return match[1], path, true
}

// evalExpr evaluates a converted expression with flow variables and
// $Record globals in scope.
func (run *flowRun) evalExpr(ctx context.Context, node *exprNode) (Value, error) {
	node, err := run.settleErrors(ctx, node)
	if err != nil {
		return nil, err
	}
	// Every name is looked up first, also in the part of an IF that is not used: a name the flow
	// does not know is an error, as in the main runtime.
	paths := map[string][]string{}
	collectExprPaths(node, paths)
	for _, name := range sortedPaths(paths) {
		if path := paths[name]; !strings.HasPrefix(path[0], "$") || path[0] == "$Record" || path[0] == "$Record__Prior" {
			if _, err := run.resolveReference(ctx, path[0], path[1:]); err != nil {
				return nil, err
			}
		}
	}
	value, err := run.evalSettled(ctx, node)
	if err != nil && strings.HasPrefix(err.Error(), "#DIV/0!") {
		err = flowErrorf("Division by zero")
	}
	return value, err
}

// settleErrors works out each IFERROR first, as only there may a name be unknown, and what is asked
// about the person.
func (run *flowRun) settleErrors(ctx context.Context, node *exprNode) (*exprNode, error) {
	if node == nil {
		return nil, nil
	}
	if node.Kind == "call" && strings.EqualFold(node.Name, "IFERROR") && len(node.Args) == 2 {
		value, err := run.evalExpr(ctx, node.Args[0])
		if err != nil {
			if value, err = run.evalExpr(ctx, node.Args[1]); err != nil {
				return nil, err
			}
		}
		return &exprNode{Kind: "literal", Value: value}, nil
	}
	if path := referencePath(node); node.Kind == "reference" && len(path) > 1 {
		switch path[0] {
		case "$User", "$Profile", "$Organization", "$Permission":
			value, err := run.resolveReference(ctx, path[0], path[1:])
			return &exprNode{Kind: "literal", Value: value}, err
		}
	}
	settled := *node
	var err error
	if settled.Left, err = run.settleErrors(ctx, node.Left); err != nil {
		return nil, err
	}
	if settled.Right, err = run.settleErrors(ctx, node.Right); err != nil {
		return nil, err
	}
	if settled.Operand, err = run.settleErrors(ctx, node.Operand); err != nil {
		return nil, err
	}
	settled.Args = make([]*exprNode, len(node.Args))
	for index, arg := range node.Args {
		if settled.Args[index], err = run.settleErrors(ctx, arg); err != nil {
			return nil, err
		}
	}
	return &settled, nil
}

func collectExprPaths(node *exprNode, into map[string][]string) {
	if node == nil {
		return
	}
	if node.Kind == "reference" {
		if path := referencePath(node); len(path) > 0 {
			into[strings.Join(path, ".")] = path
		}
	}
	collectExprPaths(node.Left, into)
	collectExprPaths(node.Right, into)
	collectExprPaths(node.Operand, into)
	for _, arg := range node.Args {
		collectExprPaths(arg, into)
	}
}

func sortedPaths(paths map[string][]string) []string {
	names := make([]string, 0, len(paths))
	for name := range paths {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func (run *flowRun) evalSettled(ctx context.Context, node *exprNode) (Value, error) {
	state := newActionState(run.core, run.session, run.pkg, ActionInputs{})
	for name, value := range run.vars {
		state.variables[name] = value
	}
	// Declared resources referenced by this expression that are not
	// plain variables (formula, constant, template) resolve on
	// demand into the variable map. Only referenced names resolve,
	// so a formula resource never resolves itself.
	referenced := map[string]bool{}
	collectExprReferences(node, referenced)
	for name := range referenced {
		if run.resources[name] == nil {
			continue
		}
		if _, exists := state.variables[name]; exists {
			continue
		}
		value, err := run.resolveResource(ctx, name)
		if err != nil {
			var unknown *unknownFlowResource
			if errors.As(err, &unknown) {
				continue
			}
			return nil, err
		}
		state.variables[name] = value
	}
	state.recordContext = &recordEvalContext{
		values: run.record, prior: run.prior, isNew: run.prior == nil,
		resolve: func(ctx context.Context, path []string) (Value, error) {
			if len(path) == 0 {
				return nil, nil
			}
			return run.resolveReference(ctx, path[0], path[1:])
		},
	}
	return state.eval(ctx, node)
}

func collectExprReferences(node *exprNode, into map[string]bool) {
	if node == nil {
		return
	}
	if node.Kind == "reference" {
		path := referencePath(node)
		if len(path) > 0 {
			into[path[0]] = true
		}
	}
	collectExprReferences(node.Left, into)
	collectExprReferences(node.Right, into)
	collectExprReferences(node.Operand, into)
	for _, arg := range node.Args {
		collectExprReferences(arg, into)
	}
}

// resolveResource returns one declared resource's current value. A constant or a text is worked out
// once and then kept until the next form or the end, as in the main runtime.
func (run *flowRun) resolveResource(ctx context.Context, name string) (Value, error) {
	resource := run.resources[name]
	if value, exists := run.vars[name]; exists {
		return value, nil
	}
	value, err := run.workOut(ctx, resource, name)
	if err == nil && !strings.EqualFold(resource.Type, "Formula") {
		run.vars[name] = value
	}
	return value, err
}

func (run *flowRun) workOut(ctx context.Context, resource *flowResource, name string) (Value, error) {
	if resource == nil {
		return nil, &unknownFlowResource{name: name}
	}
	switch {
	case strings.EqualFold(resource.Type, "Formula"):
		return run.evalFormulaResource(ctx, resource)
	case strings.EqualFold(resource.Type, "Constant") || strings.EqualFold(resource.Type, "Choice"):
		return coerceFlowConstant(resource)
	case strings.EqualFold(resource.Type, "Text Template"):
		text, ok := resource.Value.(string)
		if !ok || text == "" {
			if mapped := cfgMap(resource.Value); mapped != nil {
				if evaluated, err := run.evalConfigValue(ctx, resource.Value); err == nil {
					text, ok = evaluated.(string)
				}
			}
		}
		if !ok || text == "" {
			return nil, flowErrorf("Flow text template has no text: %s", name)
		}
		return run.interpolateTemplate(ctx, text)
	case strings.EqualFold(resource.Type, "Choice Set"):
		return resource.Value, nil
	default:
		// Variable / Record / Record Collection default is ignored;
		// unset means unknown, as the main runtime.
		return nil, &unknownFlowResource{name: name}
	}
}

func coerceFlowConstant(resource *flowResource) (Value, error) {
	switch strings.ToLower(resource.DataType) {
	case "number", "currency", "percent":
		number, err := toNumber(resource.Value)
		if err != nil || math.IsNaN(number) || math.IsInf(number, 0) {
			return nil, flowErrorf("Invalid Flow constant: %s", resource.Name)
		}
		return number, nil
	case "boolean", "checkbox":
		switch value := resource.Value.(type) {
		case bool:
			return value, nil
		case string:
			if strings.EqualFold(value, "true") {
				return true, nil
			}
			if strings.EqualFold(value, "false") {
				return false, nil
			}
		}
		return nil, flowErrorf("Invalid Flow constant: %s", resource.Name)
	default:
		return resource.Value, nil
	}
}

func (run *flowRun) evalFormulaResource(ctx context.Context, resource *flowResource) (Value, error) {
	if run.formulas[resource.Name] {
		return nil, flowErrorf("Circular Flow formula reference: %s", resource.Name)
	}
	if resource.Value == nil || resource.Value == "" {
		return nil, flowErrorf("Flow formula resource has no expression: %s", resource.Name)
	}
	run.formulas[resource.Name] = true
	defer delete(run.formulas, resource.Name)
	var value Value
	var err error
	if text, ok := resource.Value.(string); ok {
		node, parseErr := parseFormula(text)
		if parseErr != nil {
			return nil, parseErr
		}
		value, err = run.evalExpr(ctx, node)
	} else {
		value, err = run.evalConfigValue(ctx, resource.Value)
	}
	if err != nil {
		return nil, err
	}
	switch strings.ToLower(resource.DataType) {
	case "number", "currency", "percent":
		number, isNumber := value.(float64)
		if !isNumber || math.IsNaN(number) || math.IsInf(number, 0) {
			return nil, flowErrorf("Flow formula did not return a finite number: %s", resource.Name)
		}
		return number, nil
	case "boolean", "checkbox":
		boolean, ok := value.(bool)
		if !ok {
			return nil, flowErrorf("Flow formula did not return a Boolean: %s", resource.Name)
		}
		return boolean, nil
	}
	if _, isText := value.(string); value != nil && !isText {
		return nil, flowErrorf("Flow formula did not return text: %s", resource.Name)
	}
	return value, nil
}

// resolveReference resolves Name or Name.Field... including globals.
func (run *flowRun) resolveReference(ctx context.Context, name string, path []string) (Value, error) {
	switch name {
	case "$Record":
		return run.recordField(ctx, run.record, path, false)
	case "$Record__Prior":
		if run.phase == flowPhaseManual || run.phase == flowPhaseScheduled {
			// Main: only Record-Triggered; scheduled per-record has
			// no prior either.
			if run.prior == nil {
				return nil, flowErrorf("$Record__Prior is only available in Record-Triggered Flows")
			}
		}
		if run.prior == nil {
			return nil, nil
		}
		return run.recordField(ctx, run.prior, path, true)
	case "$Record__IsClone":
		if run.record != nil {
			if clone, ok := run.record["IsClone"].(bool); ok {
				return clone, nil
			}
		}
		return false, nil
	case "$RecordType":
		if run.phase == flowPhaseManual || run.phase == flowPhaseScheduled {
			return nil, flowErrorf("$RecordType is only available in Record-Triggered Flows")
		}
		recordType := Record{"Id": nil, "Name": nil, "DeveloperName": nil}
		if run.record != nil && run.record["RecordTypeId"] != nil {
			recordType["Id"] = run.record["RecordTypeId"]
		}
		return walkPath(recordType, path), nil
	case "$User", "$Profile", "$Organization":
		if run.core.postgres() && len(path) > 0 {
			return run.aboutPerson(ctx, name, path)
		}
	}
	switch name {
	case "$User":
		user := Record{
			"Id": run.session.userID, "Name": run.session.displayName,
			"Email": run.session.email, "TimeZone": run.session.timeZone,
			"Locale": run.session.locale, "CurrencyIsoCode": run.session.currencyISOCode,
			"ManagerId": run.session.managerID,
		}
		return walkPath(user, path), nil
	case "$Profile":
		profile := Record{"Id": nil, "Name": run.session.profileAPI, "DeveloperName": run.session.profileAPI}
		return walkPath(profile, path), nil
	case "$Organization":
		organization := Record{"Id": run.session.tenantID, "Name": nil}
		return walkPath(organization, path), nil
	case "$Permission":
		if len(path) == 0 {
			return false, nil
		}
		return run.core.services.Permissions.Allowed(ctx, run.session,
			"CustomPermission:"+strings.Join(path, "."), PermissionRead)
	case "$Flow":
		if len(path) == 1 && path[0] == "FaultMessage" {
			return run.faultMessage, nil
		}
		if len(path) == 1 && path[0] == "FaultCode" {
			return run.faultCode, nil
		}
		return nil, &unknownFlowResource{name: name}
	}
	value, err := run.resolveResource(ctx, name)
	if err != nil {
		return nil, err
	}
	if len(path) == 0 {
		return value, nil
	}
	record, ok := value.(Record)
	if !ok {
		if mapped := cfgMap(value); mapped != nil {
			record = Record(mapped)
			ok = true
		}
	}
	if !ok {
		return nil, flowErrorf("Flow field reference needs a single record")
	}
	fieldValue, exists := record[path[0]]
	if !exists {
		return nil, flowErrorf("Unknown Flow record field: %s", path[0])
	}
	return walkPath(fieldValue, path[1:]), nil
}

func (run *flowRun) recordField(ctx context.Context, record Record, path []string, prior bool) (Value, error) {
	if record == nil {
		return nil, nil
	}
	if len(path) == 0 {
		return record, nil
	}
	field := path[0]
	// Before-save mutations read back.
	if !prior && run.phase == flowPhaseBeforeSave {
		if value, exists := run.mutated[field]; exists {
			return walkPath(value, path[1:]), nil
		}
	}
	value, exists := record[field]
	if !exists {
		if prior {
			return nil, nil
		}
		return nil, flowErrorf("Unknown Flow record field: %s", field)
	}
	switch field {
	case "Id", "CreatedAt", "LastModifiedDate":
	default:
		if run.object != "" {
			allowed, err := run.core.services.Permissions.Allowed(ctx, run.session,
				run.object+"."+field, PermissionRead)
			if err != nil {
				return nil, err
			}
			if !allowed {
				return nil, ErrPermissionDenied
			}
		}
	}
	return walkPath(value, path[1:]), nil
}

var templateReferencePattern = regexp.MustCompile(`\{!([A-Za-z_$][A-Za-z0-9_$]*)((?:\.[A-Za-z][A-Za-z0-9_]*)*)\}`)

// interpolateTemplate expands {!Ref} in text; null becomes ”.
func (run *flowRun) interpolateTemplate(ctx context.Context, text string) (string, error) {
	var result strings.Builder
	last := 0
	for _, match := range templateReferencePattern.FindAllStringSubmatchIndex(text, -1) {
		result.WriteString(text[last:match[0]])
		name := text[match[2]:match[3]]
		var path []string
		if match[4] >= 0 && match[5] > match[4] {
			path = strings.Split(strings.TrimPrefix(text[match[4]:match[5]], "."), ".")
		}
		value, err := run.resolveReference(ctx, name, path)
		if err != nil {
			return "", err
		}
		switch value.(type) {
		case nil:
		case string, float64, bool:
			_, written, _ := flowScalarText(value)
			text, _ := written.(string)
			result.WriteString(text)
		default:
			return "", flowErrorf("Text template references a non-scalar resource")
		}
		last = match[1]
	}
	result.WriteString(text[last:])
	return result.String(), nil
}

func (run *flowRun) setVariable(name string, value Value) error {
	if !flowNamePattern.MatchString(name) {
		return flowErrorf("Invalid Flow variable name")
	}
	run.vars[name] = value
	return nil
}

func toRecordCollection(value Value) ([]Record, error) {
	switch typed := value.(type) {
	case []Record:
		if len(typed) > flowCollectionCap {
			return nil, flowErrorf("Flow record collection exceeds the 200-record limit")
		}
		return typed, nil
	case []Value:
		if len(typed) > flowCollectionCap {
			return nil, flowErrorf("Flow record collection exceeds the 200-record limit")
		}
		records := make([]Record, 0, len(typed))
		for _, item := range typed {
			record, ok := item.(Record)
			if !ok {
				if mapped := cfgMap(item); mapped != nil {
					record = Record(mapped)
					ok = true
				}
			}
			if !ok {
				return nil, flowErrorf("Flow record collection items must be records")
			}
			records = append(records, record)
		}
		return records, nil
	case nil:
		return []Record{}, nil
	default:
		return nil, flowErrorf("Loop source must be a record collection of at most 200 records")
	}
}

func recordsToValues(records []Record) []Value {
	values := make([]Value, len(records))
	for index, record := range records {
		values[index] = record
	}
	return values
}

func sortedKeys(mapped map[string]Value) []string {
	keys := make([]string, 0, len(mapped))
	for key := range mapped {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func flowRandomDigits(count int) (string, error) {
	digits := make([]byte, count)
	raw := make([]byte, count)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	for index, value := range raw {
		digits[index] = '0' + value%10
	}
	return string(digits), nil
}

var _ = fmt.Sprintf
var _ = time.Now

// executeFlowResume resumes a Wait-paused interview from its durable
// job payload, in one transaction.
func (core *engineCore) executeFlowResume(ctx context.Context, session Session, pkg *tenantPackage, resume *flowResume) error {
	flow := pkg.flowByAPI(resume.FlowAPI)
	if flow == nil || !flow.isActive() {
		return &Error{Code: CodeNotFound, Message: "Flow not found: " + resume.FlowAPI}
	}
	phase := flowPhase(resume.Phase)
	if phase == "" {
		phase = flowPhaseAfterSave
	}
	run, err := core.newFlowRun(session, pkg, flow, nil, resume.Record, resume.Prior, phase, nil)
	if err != nil {
		return err
	}
	for name, value := range resume.Variables {
		if list, ok := value.([]Value); ok {
			if records, err := toRecordCollection(list); err == nil {
				run.vars[name] = records
				continue
			}
		}
		run.vars[name] = value
	}
	run.object = resume.Object
	run.steps = resume.Steps
	run.faultMessage = resume.FaultMessage
	run.faultCode = resume.FaultCode
	for elementID, snapshot := range resume.LoopVariables {
		run.loops[elementID] = snapshot.Index
	}
	_, _, _, err = run.execute(ctx, resume.ElementID)
	return err
}
