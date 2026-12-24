package engine

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// This file evaluates converted formula expressions (functions.json)
// on the server, copying the App Studio runtime's value rules:
//
//   - Truthiness: false only for false, nil, 0, NaN, "", "0" and
//     "FALSE" (any case, trimmed). Everything else is true.
//   - Blank is nil or "".
//   - Equality: blank, "", 0 and false are all equal; "5" equals 5;
//     text compares case-insensitively.
//   - Arithmetic treats blank as 0 and cleans results to 10 decimal
//     places; dividing or taking modulo by zero is an error.
//
// Unknown functions, reference scopes and malformed nodes return a
// clear error naming the problem; nothing here panics on bad package
// data.

// exprNode is one converted expression node.
type exprNode struct {
	Kind     string // literal | reference | unary | binary | call
	Value    Value  // literal only
	Scope    string // reference only
	Path     []string
	Raw      string
	Operator string // unary and binary
	Left     *exprNode
	Right    *exprNode
	Operand  *exprNode // unary
	Name     string    // call only, upper case
	Category string    // call only: universal | data
	Args     []*exprNode
}

func (node *exprNode) UnmarshalJSON(data []byte) error {
	var raw struct {
		Kind     string          `json:"kind"`
		Value    json.RawMessage `json:"value"`
		Scope    string          `json:"scope"`
		Path     []string        `json:"path"`
		Raw      string          `json:"raw"`
		Operator string          `json:"operator"`
		Left     *exprNode       `json:"left"`
		Right    *exprNode       `json:"right"`
		Name     string          `json:"name"`
		Category string          `json:"category"`
		Args     []*exprNode     `json:"args"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	node.Kind = raw.Kind
	node.Scope = raw.Scope
	node.Path = raw.Path
	node.Raw = raw.Raw
	node.Operator = raw.Operator
	node.Left = raw.Left
	node.Right = raw.Right
	node.Name = strings.ToUpper(raw.Name)
	node.Category = raw.Category
	node.Args = raw.Args
	switch raw.Kind {
	case "literal":
		if len(raw.Value) > 0 {
			var value Value
			if err := json.Unmarshal(raw.Value, &value); err != nil {
				return err
			}
			node.Value = value
		}
	case "unary":
		if len(raw.Value) > 0 {
			operand := &exprNode{}
			if err := json.Unmarshal(raw.Value, operand); err != nil {
				return err
			}
			node.Operand = operand
		}
	}
	return nil
}

// MarshalJSON writes the converted node shape back, so WAIT
// continuations can store remaining steps in the scheduled job.
func (node *exprNode) MarshalJSON() ([]byte, error) {
	raw := map[string]any{"kind": node.Kind}
	if node.Value != nil {
		raw["value"] = node.Value
	}
	if node.Scope != "" {
		raw["scope"] = node.Scope
	}
	if len(node.Path) > 0 {
		raw["path"] = node.Path
	}
	if node.Raw != "" {
		raw["raw"] = node.Raw
	}
	if node.Operator != "" {
		raw["operator"] = node.Operator
	}
	if node.Left != nil {
		raw["left"] = node.Left
	}
	if node.Right != nil {
		raw["right"] = node.Right
	}
	if node.Operand != nil {
		raw["value"] = node.Operand
	}
	if node.Name != "" {
		raw["name"] = node.Name
	}
	if node.Category != "" {
		raw["category"] = node.Category
	}
	if len(node.Args) > 0 {
		raw["args"] = node.Args
	}
	return json.Marshal(raw)
}

// actionState is one action or binding evaluation: variables set by
// LET and aliases, plus the effects collected so far.
type actionState struct {
	core      *engineCore
	session   Session
	pkg       *tenantPackage
	inputs    ActionInputs
	variables map[string]Value
	effects   []Effect
	needs     *NeedsInput
	created   []CreatedRecord
	pdfs      int
	// boxes names each message box of the running steps (boxNames).
	boxes         map[*step]string
	bindingKey    string
	event         string
	continuation  bool
	waitRemaining []*step
	waitDelay     time.Duration
	waitRequest   *WaitRequest
	// recordContext is set only when evaluating stored record
	// formulas (formula fields, formula defaults, validation rules).
	recordContext *recordEvalContext
	// rowFilter is set only when evaluating an expression-test
	// filter against one candidate record.
	rowFilter *rowFilterContext
}

// recordEvalContext resolves $Record and bare field references, and
// ISNEW / ISCHANGED / PRIORVALUE, for one record being read or saved.
type recordEvalContext struct {
	values  Record // current (merged on update) values
	prior   Record // before this save; nil on create
	isNew   bool
	resolve func(ctx context.Context, path []string) (Value, error)
}

func newActionState(core *engineCore, session Session, pkg *tenantPackage, inputs ActionInputs) *actionState {
	return &actionState{
		core:      core,
		session:   session,
		pkg:       pkg,
		inputs:    inputs,
		variables: map[string]Value{},
	}
}

// --- value rules -----------------------------------------------------------

func isBlank(value Value) bool {
	return value == nil || value == ""
}

func truthy(value Value) bool {
	switch typed := value.(type) {
	case nil:
		return false
	case bool:
		return typed
	case float64:
		return typed != 0 && !math.IsNaN(typed)
	case float32:
		return typed != 0 && !math.IsNaN(float64(typed))
	case int:
		return typed != 0
	case int64:
		return typed != 0
	case json.Number:
		number, err := typed.Float64()
		return err == nil && number != 0 && !math.IsNaN(number)
	case string:
		trimmed := strings.TrimSpace(typed)
		return trimmed != "" && trimmed != "0" && !strings.EqualFold(trimmed, "FALSE")
	default:
		return true
	}
}

// toNumber converts a value the way arithmetic does: blank is 0,
// booleans are 1 and 0, numeric text parses, anything else errors.
func toNumber(value Value) (float64, error) {
	switch typed := value.(type) {
	case nil:
		return 0, nil
	case bool:
		if typed {
			return 1, nil
		}
		return 0, nil
	case float64:
		return typed, nil
	case float32:
		return float64(typed), nil
	case int:
		return float64(typed), nil
	case int64:
		return float64(typed), nil
	case json.Number:
		return typed.Float64()
	case string:
		trimmed := strings.TrimSpace(typed)
		if trimmed == "" {
			return 0, nil
		}
		number, err := strconv.ParseFloat(trimmed, 64)
		if err != nil {
			return 0, fmt.Errorf("%q is not a number", typed)
		}
		return number, nil
	default:
		return 0, fmt.Errorf("%T is not a number", value)
	}
}

// numberOrBlank reports the numeric reading of a value for equality:
// blank and false read as 0, numeric text reads as its number, and
// non-numeric text has no numeric reading.
func numberOrBlank(value Value) (float64, bool) {
	switch typed := value.(type) {
	case string:
		trimmed := strings.TrimSpace(typed)
		if trimmed == "" {
			return 0, true
		}
		if strings.EqualFold(trimmed, "TRUE") {
			return 1, true
		}
		if strings.EqualFold(trimmed, "FALSE") {
			return 0, true
		}
		number, err := strconv.ParseFloat(trimmed, 64)
		return number, err == nil
	default:
		number, err := toNumber(value)
		return number, err == nil
	}
}

func valuesEqual(left, right Value) bool {
	if isBlank(left) && isBlank(right) {
		return true
	}
	leftNumber, leftNumeric := numberOrBlank(left)
	rightNumber, rightNumeric := numberOrBlank(right)
	if leftNumeric && rightNumeric {
		// Only compare numerically when at least one side is really a
		// number, boolean or blank; two numeric texts also compare
		// numerically ("5" = "5.0"), matching the runtime.
		return leftNumber == rightNumber
	}
	leftText, leftIsText := left.(string)
	rightText, rightIsText := right.(string)
	if leftIsText && rightIsText {
		return strings.EqualFold(leftText, rightText)
	}
	// Records and collections compare by content.
	leftJSON, leftErr := json.Marshal(left)
	rightJSON, rightErr := json.Marshal(right)
	return leftErr == nil && rightErr == nil && string(leftJSON) == string(rightJSON)
}

// compareValues orders two values: numerically when both read as
// numbers (blank is 0), otherwise as case-insensitive text.
func compareValues(left, right Value) int {
	leftNumber, leftNumeric := numberOrBlank(left)
	rightNumber, rightNumeric := numberOrBlank(right)
	if leftNumeric && rightNumeric {
		switch {
		case leftNumber < rightNumber:
			return -1
		case leftNumber > rightNumber:
			return 1
		default:
			return 0
		}
	}
	return strings.Compare(strings.ToLower(toText(left)), strings.ToLower(toText(right)))
}

func cleanNumber(number float64) float64 {
	if math.IsNaN(number) || math.IsInf(number, 0) {
		return number
	}
	return math.Round(number*1e10) / 1e10
}

// toText is the runtime's text reading: booleans are TRUE and FALSE,
// blank is "", numbers drop trailing zeros.
func toText(value Value) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case bool:
		if typed {
			return "TRUE"
		}
		return "FALSE"
	case string:
		return typed
	case float64:
		return formatNumber(typed)
	case float32:
		return formatNumber(float64(typed))
	case int:
		return strconv.Itoa(typed)
	case int64:
		return strconv.FormatInt(typed, 10)
	case json.Number:
		return typed.String()
	default:
		encoded, err := json.Marshal(value)
		if err != nil {
			return fmt.Sprintf("%v", value)
		}
		return string(encoded)
	}
}

func formatNumber(number float64) string {
	if math.IsNaN(number) {
		return "NaN"
	}
	if math.IsInf(number, 1) {
		return "Infinity"
	}
	if math.IsInf(number, -1) {
		return "-Infinity"
	}
	if number == math.Trunc(number) && math.Abs(number) < 1e15 {
		return strconv.FormatInt(int64(number), 10)
	}
	return strconv.FormatFloat(cleanNumber(number), 'f', -1, 64)
}

// fieldOf reads one field from a record or map, case-insensitively
// when the exact key is absent. Missing reads as blank.
func fieldOf(value Value, field string) Value {
	switch typed := value.(type) {
	case Record:
		if found, ok := typed[field]; ok {
			return found
		}
		for key, found := range typed {
			if strings.EqualFold(key, field) {
				return found
			}
		}
	case map[string]Value:
		return fieldOf(Record(typed), field)
	case []Value:
		if index, err := strconv.Atoi(field); err == nil && index >= 0 && index < len(typed) {
			return typed[index]
		}
	}
	return nil
}

func walkPath(value Value, path []string) Value {
	for _, segment := range path {
		if value == nil {
			return nil
		}
		value = fieldOf(value, segment)
	}
	return value
}

// --- evaluation ------------------------------------------------------------

func (state *actionState) eval(ctx context.Context, node *exprNode) (Value, error) {
	if node == nil {
		return nil, nil
	}
	switch node.Kind {
	case "literal":
		return node.Value, nil
	case "reference":
		return state.evalReference(ctx, node)
	case "unary":
		return state.evalUnary(ctx, node)
	case "binary":
		return state.evalBinary(ctx, node)
	case "call":
		return state.evalCall(ctx, node)
	default:
		return nil, fmt.Errorf("unknown expression kind %q", node.Kind)
	}
}

func (state *actionState) evalUnary(ctx context.Context, node *exprNode) (Value, error) {
	value, err := state.eval(ctx, node.Operand)
	if err != nil {
		return nil, err
	}
	switch strings.ToUpper(node.Operator) {
	case "NOT":
		return !truthy(value), nil
	case "-", "+":
		number, err := toNumber(value)
		if err != nil {
			return nil, err
		}
		if node.Operator == "-" {
			number = -number
		}
		return cleanNumber(number), nil
	default:
		return nil, fmt.Errorf("unknown unary operator %q", node.Operator)
	}
}

func (state *actionState) evalBinary(ctx context.Context, node *exprNode) (Value, error) {
	operator := strings.ToUpper(node.Operator)
	// AND and OR short-circuit.
	if operator == "AND" || operator == "OR" {
		left, err := state.eval(ctx, node.Left)
		if err != nil {
			return nil, err
		}
		if operator == "AND" && !truthy(left) {
			return false, nil
		}
		if operator == "OR" && truthy(left) {
			return true, nil
		}
		right, err := state.eval(ctx, node.Right)
		if err != nil {
			return nil, err
		}
		return truthy(right), nil
	}
	left, err := state.eval(ctx, node.Left)
	if err != nil {
		return nil, err
	}
	right, err := state.eval(ctx, node.Right)
	if err != nil {
		return nil, err
	}
	switch operator {
	case "=", "==":
		return valuesEqual(left, right), nil
	case "<>", "!=":
		return !valuesEqual(left, right), nil
	case ">":
		return compareValues(left, right) > 0, nil
	case ">=":
		return compareValues(left, right) >= 0, nil
	case "<":
		return compareValues(left, right) < 0, nil
	case "<=":
		return compareValues(left, right) <= 0, nil
	case "&":
		return toText(left) + toText(right), nil
	case "+", "-", "*", "/", "%", "^":
		leftNumber, err := toNumber(left)
		if err != nil {
			return nil, err
		}
		rightNumber, err := toNumber(right)
		if err != nil {
			return nil, err
		}
		var result float64
		switch operator {
		case "+":
			result = leftNumber + rightNumber
		case "-":
			result = leftNumber - rightNumber
		case "*":
			result = leftNumber * rightNumber
		case "/":
			if rightNumber == 0 {
				return nil, fmt.Errorf("division by zero")
			}
			result = leftNumber / rightNumber
		case "%":
			if rightNumber == 0 {
				return nil, fmt.Errorf("modulo by zero")
			}
			result = math.Mod(leftNumber, rightNumber)
		case "^":
			result = math.Pow(leftNumber, rightNumber)
		}
		return cleanNumber(result), nil
	default:
		return nil, fmt.Errorf("unknown operator %q", node.Operator)
	}
}

// referencePath drops a leading segment that repeats the scope name:
// the converter writes @ThisPage.Cart.Value as scope ThisPage with
// path [ThisPage Cart Value].
func referencePath(node *exprNode) []string {
	path := node.Path
	if len(path) > 1 && strings.EqualFold(path[0], node.Scope) {
		return path[1:]
	}
	return path
}

func (state *actionState) inputValue(keys ...string) (Value, bool) {
	for _, key := range keys {
		if value, ok := state.inputs.Values[key]; ok {
			return value, true
		}
	}
	for _, key := range keys {
		if value, ok := state.inputs.Answers[key]; ok {
			return value, true
		}
	}
	for _, key := range keys {
		if value, ok := nestedValue(state.inputs.Values, strings.Split(key, ".")); ok {
			return value, true
		}
	}
	return nil, false
}

func (state *actionState) evalReference(ctx context.Context, node *exprNode) (Value, error) {
	path := referencePath(node)
	joined := strings.Join(path, ".")
	switch node.Scope {
	case "record":
		if state.rowFilter != nil {
			return state.rowFilter.resolvePath(ctx, path)
		}
		if state.recordContext == nil || state.recordContext.resolve == nil {
			return nil, fmt.Errorf("record reference @%s has no record context", node.Raw)
		}
		return state.recordContext.resolve(ctx, path)
	case "variable":
		if len(path) == 0 {
			return nil, nil
		}
		// In an expression-test filter a bare @Field names a field
		// of the candidate record (the converter's fieldSide rule);
		// anything else keeps the variable/input reading.
		if state.rowFilter != nil &&
			state.rowFilter.evaluator.knownField(state.rowFilter.record, path[0]) {
			return state.rowFilter.resolvePath(ctx, path)
		}
		if value, ok := state.variables[path[0]]; ok {
			return walkPath(value, path[1:]), nil
		}
		if value, ok := state.inputValue(joined, path[0]); ok {
			return value, nil
		}
		return nil, nil
	case "object":
		if len(path) == 0 {
			return nil, nil
		}
		// In an expression-test filter @Object.Field reads the
		// candidate record; the web runtime ignores the prefix and
		// reads the field off the component's own object, so any
		// object-scope field reference is a row read here.
		if state.rowFilter != nil {
			if len(path) == 1 {
				if strings.EqualFold(path[0], state.rowFilter.evaluator.object) {
					return state.rowFilter.record, nil
				}
			} else {
				return state.rowFilter.resolvePath(ctx, path[1:])
			}
		}
		if value, ok := state.variables[path[0]]; ok {
			return walkPath(value, path[1:]), nil
		}
		if value, ok := state.inputValue(joined); ok {
			return value, nil
		}
		return nil, nil
	case "ThisPage":
		if len(path) >= 2 && strings.EqualFold(path[0], "Session") && strings.EqualFold(path[1], "Id") {
			return state.session.PageSessionID(), nil
		}
		if value, ok := state.inputValue("ThisPage."+joined, joined); ok {
			return value, nil
		}
		if state.inputs.Live != nil && len(path) == 2 {
			return state.inputs.Live.unset(state.inputs.Values, path[1]), nil
		}
		return nil, nil
	case "ThisTenant":
		return state.evalTenantReference(ctx, path)
	case "session":
		// @session.Id is the page session, same as
		// @ThisPage.Session.Id; other session values come from inputs.
		if strings.EqualFold(joined, "Id") || strings.EqualFold(joined, "Session.Id") {
			return state.session.PageSessionID(), nil
		}
		if value, ok := state.inputValue(node.Scope+"."+joined, joined); ok {
			return value, nil
		}
		return nil, nil
	case "event", "state", "navigate", "filter":
		if value, ok := state.inputValue(node.Scope+"."+joined, joined); ok {
			return value, nil
		}
		return nil, nil
	case "Pages", "Reports":
		// Other pages and reports have no server-side value.
		return nil, nil
	default:
		return nil, fmt.Errorf("unknown reference scope %q (@%s)", node.Scope, node.Raw)
	}
}

func (state *actionState) evalTenantReference(ctx context.Context, path []string) (Value, error) {
	if len(path) < 2 {
		return nil, nil
	}
	subject, field := path[0], path[1]
	switch {
	case strings.EqualFold(subject, "User"):
		switch strings.ToLower(field) {
		case "id":
			return state.session.UserID(), nil
		case "email":
			return state.session.Email(), nil
		case "name", "displayname":
			return state.session.DisplayName(), nil
		case "timezone":
			return state.session.TimeZone(), nil
		case "locale":
			return state.session.Locale(), nil
		case "currency", "currencyisocode":
			return state.session.CurrencyISOCode(), nil
		case "managerid":
			return state.session.ManagerID(), nil
		case "managername":
			return state.session.ManagerName(), nil
		case "staffid":
			return state.session.StaffID(), nil
		case "staffname":
			return state.session.StaffName(), nil
		case "profile", "profileapi":
			return state.session.ProfileAPI(), nil
		default:
			return nil, nil
		}
	case strings.EqualFold(subject, "Company"):
		if strings.EqualFold(field, "Id") {
			return state.session.TenantID(), nil
		}
		return state.companyValue(ctx, field), nil
	case strings.EqualFold(subject, "Permission"):
		return state.evalPermissionReference(ctx, path[1:])
	default:
		return nil, nil
	}
}

// companyValue reads @ThisTenant.Company.Field, once per request.
func (state *actionState) companyValue(ctx context.Context, field string) Value {
	if state.core == nil || (state.core.database == nil && state.core.memory == nil) {
		return nil
	}
	cache := requestCacheFrom(ctx)
	if cache == nil {
		return state.core.companyValues(ctx, state.session)[strings.ToLower(field)]
	}
	cache.mu.Lock()
	company := cache.company
	cache.mu.Unlock()
	if company == nil {
		company = state.core.companyValues(ctx, state.session)
		cache.mu.Lock()
		cache.company = company
		cache.mu.Unlock()
	}
	return company[strings.ToLower(field)]
}

var permissionRights = map[string]PermissionAction{
	"create":    PermissionCreate,
	"read":      PermissionRead,
	"edit":      PermissionEdit,
	"delete":    PermissionDelete,
	"viewall":   PermissionViewAll,
	"modifyall": PermissionModifyAll,
	"manage":    PermissionManage,
	"execute":   PermissionExecute,
	"send":      PermissionSend,
}

func (state *actionState) evalPermissionReference(ctx context.Context, path []string) (Value, error) {
	if state.core == nil || state.core.services.Permissions == nil {
		return nil, &Error{Code: CodeUnavailable, Message: "Permission checks are not available"}
	}
	if len(path) == 0 {
		return false, nil
	}
	// @ThisTenant.Permission.Cart.Create is the object right;
	// @ThisTenant.Permission.Till_ManagerOverride is a custom
	// permission, exactly as the runtime reads them.
	if len(path) >= 2 {
		if action, ok := permissionRights[strings.ToLower(path[len(path)-1])]; ok {
			resource := strings.Join(path[:len(path)-1], ".")
			return state.core.services.Permissions.Allowed(ctx, state.session, resource, action)
		}
	}
	resource := "CustomPermission:" + strings.Join(path, ".")
	return state.core.services.Permissions.Allowed(ctx, state.session, resource, PermissionRead)
}

// --- formula functions -----------------------------------------------------

func (state *actionState) evalArgs(ctx context.Context, node *exprNode) ([]Value, error) {
	values := make([]Value, 0, len(node.Args))
	for _, arg := range node.Args {
		value, err := state.eval(ctx, arg)
		if err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, nil
}

func argCount(node *exprNode, minimum, maximum int) error {
	if len(node.Args) < minimum || (maximum >= 0 && len(node.Args) > maximum) {
		if maximum < 0 {
			return fmt.Errorf("%s expects at least %d arguments, got %d", node.Name, minimum, len(node.Args))
		}
		return fmt.Errorf("%s expects %d-%d arguments, got %d", node.Name, minimum, maximum, len(node.Args))
	}
	return nil
}

func (state *actionState) evalCall(ctx context.Context, node *exprNode) (Value, error) {
	name := node.Name
	// Lazy and special forms first: these must not evaluate every
	// argument up front.
	switch name {
	case "IF":
		if err := argCount(node, 2, 3); err != nil {
			return nil, err
		}
		condition, err := state.eval(ctx, node.Args[0])
		if err != nil {
			return nil, err
		}
		if truthy(condition) {
			return state.eval(ctx, node.Args[1])
		}
		if len(node.Args) == 3 {
			return state.eval(ctx, node.Args[2])
		}
		return nil, nil
	case "IFERROR":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		value, err := state.eval(ctx, node.Args[0])
		if err != nil {
			return state.eval(ctx, node.Args[1])
		}
		return value, nil
	case "BLANKVALUE", "NULLVALUE":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		value, err := state.eval(ctx, node.Args[0])
		if err != nil {
			return nil, err
		}
		blank := isBlank(value)
		if name == "NULLVALUE" {
			blank = value == nil
		}
		if blank {
			return state.eval(ctx, node.Args[1])
		}
		return value, nil
	case "AND", "OR":
		if err := argCount(node, 1, -1); err != nil {
			return nil, err
		}
		for _, arg := range node.Args {
			value, err := state.eval(ctx, arg)
			if err != nil {
				return nil, err
			}
			if name == "AND" && !truthy(value) {
				return false, nil
			}
			if name == "OR" && truthy(value) {
				return true, nil
			}
		}
		return name == "AND", nil
	case "COUNTIFS", "SUMIFS", "AVERAGEIFS", "MINIFS", "MAXIFS":
		return state.evalAggregate(ctx, node)
	case "TABLE":
		return state.evalTable(ctx, node)
	case "COLLECTION":
		if err := argCount(node, 1, -1); err != nil {
			return nil, err
		}
		items := []Value{}
		for _, arg := range node.Args[1:] {
			value, err := state.eval(ctx, arg)
			if err != nil {
				return nil, err
			}
			if !isBlank(value) {
				items = append(items, value)
			}
		}
		return items, nil
	case "VERIFYPIN":
		return state.evalVerifyPIN(ctx, node)
	case "CONNECTED":
		return state.evalConnected(ctx, node)
	case "TENANT":
		// Tenant settings are not carried in the package.
		return nil, nil
	case "FLOW":
		return nil, fmt.Errorf("FLOW cannot be used as a value; run it as an action step")
	case "ISNEW":
		if state.recordContext != nil {
			return state.recordContext.isNew, nil
		}
		// No prior record context exists server-side, so a record is
		// always new, never changed, with no prior value.
		return true, nil
	case "ISCHANGED":
		if state.recordContext == nil {
			return false, nil
		}
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		field, ok := nameArgument(node.Args[0])
		if !ok {
			return nil, fmt.Errorf("ISCHANGED expects a field reference")
		}
		if state.recordContext.isNew {
			return true, nil
		}
		return !valuesEqual(state.recordContext.values[field],
			state.recordContext.prior[field]), nil
	case "PRIORVALUE":
		if state.recordContext == nil {
			return nil, nil
		}
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		field, ok := nameArgument(node.Args[0])
		if !ok {
			return nil, fmt.Errorf("PRIORVALUE expects a field reference")
		}
		return state.recordContext.prior[field], nil
	}

	args, err := state.evalArgs(ctx, node)
	if err != nil {
		return nil, err
	}
	return state.evalFunction(node, args)
}

// nameArgument reads an object or field name from an unevaluated
// argument: a literal string, or a reference whose last path segment
// is the name (Cart.Total, @Total).
func nameArgument(node *exprNode) (string, bool) {
	if node == nil {
		return "", false
	}
	switch node.Kind {
	case "literal":
		name, ok := node.Value.(string)
		return name, ok && name != ""
	case "reference":
		path := referencePath(node)
		if len(path) == 0 {
			return "", false
		}
		return path[len(path)-1], true
	default:
		return "", false
	}
}

// criterionArgument reads the field a COUNTIFS/SUMIFS pair tests: a field
// of the object, or Lookup.Field for a field of the linked record.
func criterionArgument(node *exprNode, object string) (string, []string, bool) {
	name, ok := nameArgument(node)
	if !ok {
		return "", nil, false
	}
	path := strings.Split(name, ".")
	if node.Kind == "reference" {
		path = referencePath(node)
	}
	if len(path) > 1 && path[0] == object {
		path = path[1:]
	}
	if len(path) < 2 {
		return path[0], nil, true
	}
	return path[len(path)-1], []string{path[len(path)-2]}, true
}

func objectArgument(node *exprNode) (string, bool) {
	if node == nil {
		return "", false
	}
	switch node.Kind {
	case "literal":
		name, ok := node.Value.(string)
		return name, ok && name != ""
	case "reference":
		path := referencePath(node)
		if len(path) == 0 {
			return "", false
		}
		return path[0], true
	default:
		return "", false
	}
}

func (state *actionState) evalAggregate(ctx context.Context, node *exprNode) (Value, error) {
	if state.core == nil || state.core.services.Data == nil {
		return nil, &Error{Code: CodeUnavailable, Message: node.Name + " data is not available"}
	}
	functions := map[string]AggregateFunction{
		"COUNTIFS":   AggregateCount,
		"SUMIFS":     AggregateSum,
		"AVERAGEIFS": AggregateAverage,
		"MINIFS":     AggregateMin,
		"MAXIFS":     AggregateMax,
	}
	if len(node.Args) == 0 {
		return nil, fmt.Errorf("%s expects an object as its first argument", node.Name)
	}
	object, ok := objectArgument(node.Args[0])
	if !ok {
		return nil, fmt.Errorf("%s object argument is not an object name", node.Name)
	}
	query := AggregateQuery{ID: "aggregate", Object: object, Function: functions[node.Name]}
	rest := node.Args[1:]
	if node.Name != "COUNTIFS" {
		if len(rest) == 0 {
			return nil, fmt.Errorf("%s expects a value field after the object", node.Name)
		}
		field, ok := nameArgument(rest[0])
		if !ok {
			return nil, fmt.Errorf("%s value field argument is not a field name", node.Name)
		}
		query.ValueField = FieldRef{Field: field}
		rest = rest[1:]
	}
	if len(rest)%2 != 0 {
		return nil, fmt.Errorf("%s expects field and value pairs", node.Name)
	}
	for index := 0; index < len(rest); index += 2 {
		field, path, ok := criterionArgument(rest[index], object)
		if !ok {
			return nil, fmt.Errorf("%s criteria field is not a field name", node.Name)
		}
		value, err := state.eval(ctx, rest[index+1])
		if err != nil {
			return nil, err
		}
		query.Criteria = append(query.Criteria, Criterion{
			Field: field, RelationshipPath: path, Operator: FilterEqual, Value: value,
		})
	}
	result, err := state.core.services.Data.Aggregate(ctx, state.session, query)
	if err != nil {
		return nil, err
	}
	return cleanNumber(result), nil
}

func (state *actionState) evalTable(ctx context.Context, node *exprNode) (Value, error) {
	if state.core == nil || state.core.services.Data == nil {
		return nil, &Error{Code: CodeUnavailable, Message: "TABLE data is not available"}
	}
	if len(node.Args) == 0 {
		return nil, fmt.Errorf("TABLE expects an object as its first argument")
	}
	object, ok := objectArgument(node.Args[0])
	if !ok {
		return nil, fmt.Errorf("TABLE object argument is not an object name")
	}
	result, err := state.core.services.Data.Query(ctx, state.session, Query{
		ID: "table:" + object, Object: object, AllFields: true, Limit: 200,
	})
	if err != nil {
		return nil, err
	}
	records := make([]Value, 0, len(result.Records))
	for _, record := range result.Records {
		records = append(records, record)
	}
	return records, nil
}

func (state *actionState) evalVerifyPIN(ctx context.Context, node *exprNode) (Value, error) {
	if err := argCount(node, 1, 2); err != nil {
		return nil, err
	}
	if state.core == nil || state.core.services.Permissions == nil {
		return nil, &Error{Code: CodeUnavailable, Message: "PIN checks are not available"}
	}
	args, err := state.evalArgs(ctx, node)
	if err != nil {
		return nil, err
	}
	userID, pin := "", toText(args[0])
	if len(args) == 2 {
		userID, pin = toText(args[0]), toText(args[1])
	}
	return state.core.services.Permissions.VerifyPIN(ctx, state.session, userID, pin)
}

func (state *actionState) evalConnected(ctx context.Context, node *exprNode) (Value, error) {
	if err := argCount(node, 1, 1); err != nil {
		return nil, err
	}
	if state.core == nil || state.core.services.Credentials == nil {
		return nil, &Error{Code: CodeUnavailable, Message: "Connection checks are not available"}
	}
	wanted, err := state.eval(ctx, node.Args[0])
	if err != nil {
		return nil, err
	}
	names, err := state.core.services.Credentials.ConnectedNames(ctx, state.session)
	if err != nil {
		return nil, err
	}
	for _, name := range names {
		if strings.EqualFold(name, toText(wanted)) {
			return true, nil
		}
	}
	return false, nil
}

// sessionLocation is the session timezone, falling back to UTC.
func (state *actionState) sessionLocation() *time.Location {
	if name := state.session.TimeZone(); name != "" {
		if location, err := time.LoadLocation(name); err == nil {
			return location
		}
	}
	return time.UTC
}

func parseDateValue(value Value) (time.Time, bool, error) {
	text := strings.TrimSpace(toText(value))
	if text == "" {
		return time.Time{}, false, fmt.Errorf("blank is not a date")
	}
	for _, layout := range []string{"2006-01-02", "2006/01/02", "02/01/2006", "02-01-2006"} {
		if parsed, err := time.ParseInLocation(layout, text, time.UTC); err == nil {
			return parsed, true, nil
		}
	}
	if parsed, err := time.Parse(time.RFC3339, text); err == nil {
		return parsed, false, nil
	}
	for _, layout := range []string{"2006-01-02 15:04:05", "2006-01-02T15:04:05", "2006-01-02 15:04"} {
		if parsed, err := time.ParseInLocation(layout, text, time.UTC); err == nil {
			return parsed, false, nil
		}
	}
	return time.Time{}, false, fmt.Errorf("%q is not a date", text)
}

func parseTimeValue(value Value) (time.Time, error) {
	text := strings.TrimSpace(toText(value))
	for _, layout := range []string{"15:04:05", "15:04", "3:04 PM", "3:04:05 PM"} {
		if parsed, err := time.ParseInLocation(layout, text, time.UTC); err == nil {
			return parsed, nil
		}
	}
	parsed, _, err := parseDateValue(value)
	return parsed, err
}

func numberArgs(node *exprNode, args []Value) ([]float64, error) {
	numbers := make([]float64, 0, len(args))
	for _, arg := range args {
		if list, ok := arg.([]Value); ok {
			for _, item := range list {
				number, err := toNumber(item)
				if err != nil {
					return nil, fmt.Errorf("%s: %w", node.Name, err)
				}
				numbers = append(numbers, number)
			}
			continue
		}
		number, err := toNumber(arg)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", node.Name, err)
		}
		numbers = append(numbers, number)
	}
	return numbers, nil
}

func roundHalfAway(number float64, digits int) float64 {
	scale := math.Pow(10, float64(digits))
	return cleanNumber(math.Round(number*scale) / scale)
}

func (state *actionState) evalFunction(node *exprNode, args []Value) (Value, error) {
	name := node.Name
	text := func(index int) string {
		if index < len(args) {
			return toText(args[index])
		}
		return ""
	}
	number := func(index int) (float64, error) {
		if index >= len(args) {
			return 0, nil
		}
		return toNumber(args[index])
	}

	switch name {
	case "NOT":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		return !truthy(args[0]), nil
	case "ISBLANK":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		return isBlank(args[0]), nil
	case "ISNULL":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		return args[0] == nil, nil
	case "ISNUMBER":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		if _, isBool := args[0].(bool); isBool || isBlank(args[0]) {
			return false, nil
		}
		_, err := toNumber(args[0])
		return err == nil, nil
	case "TEXT":
		if err := argCount(node, 1, 2); err != nil {
			return nil, err
		}
		if len(args) == 2 && text(1) != "" {
			return formatValue(args[0], text(1)), nil
		}
		return toText(args[0]), nil
	case "FORMAT":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		return formatValue(args[0], text(1)), nil
	case "VALUE":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		parsed, err := toNumber(args[0])
		if err != nil {
			return nil, err
		}
		return cleanNumber(parsed), nil
	case "LEN":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		return float64(len([]rune(text(0)))), nil
	case "CHAR":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		code, err := number(0)
		if err != nil {
			return nil, err
		}
		return string(rune(int(code))), nil
	case "LOWER":
		return strings.ToLower(text(0)), nil
	case "UPPER":
		return strings.ToUpper(text(0)), nil
	case "PROPER":
		return properCase(text(0)), nil
	case "LEFT", "RIGHT":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		count, err := number(1)
		if err != nil {
			return nil, err
		}
		runes := []rune(text(0))
		take := int(count)
		if take < 0 {
			take = 0
		}
		if take > len(runes) {
			take = len(runes)
		}
		if name == "LEFT" {
			return string(runes[:take]), nil
		}
		return string(runes[len(runes)-take:]), nil
	case "MID":
		if err := argCount(node, 3, 3); err != nil {
			return nil, err
		}
		start, err := number(1)
		if err != nil {
			return nil, err
		}
		length, err := number(2)
		if err != nil {
			return nil, err
		}
		runes := []rune(text(0))
		from := int(start) - 1
		if from < 0 {
			from = 0
		}
		if from > len(runes) {
			return "", nil
		}
		to := from + int(length)
		if to > len(runes) {
			to = len(runes)
		}
		if to < from {
			to = from
		}
		return string(runes[from:to]), nil
	case "FIND":
		if err := argCount(node, 2, 3); err != nil {
			return nil, err
		}
		haystack := []rune(text(1))
		start := 0
		if len(args) == 3 {
			from, err := number(2)
			if err != nil {
				return nil, err
			}
			start = int(from) - 1
			if start < 0 {
				start = 0
			}
		}
		if start > len(haystack) {
			return float64(0), nil
		}
		index := strings.Index(string(haystack[start:]), text(0))
		if index < 0 {
			return float64(0), nil
		}
		return float64(start + len([]rune(string(haystack[start:])[:index])) + 1), nil
	case "SUBSTITUTE":
		if err := argCount(node, 3, 4); err != nil {
			return nil, err
		}
		if len(args) == 3 {
			return strings.ReplaceAll(text(0), text(1), text(2)), nil
		}
		occurrence, err := number(3)
		if err != nil {
			return nil, err
		}
		return substituteOccurrence(text(0), text(1), text(2), int(occurrence)), nil
	case "TRIM":
		return strings.Join(strings.Fields(text(0)), " "), nil
	case "LPAD", "RPAD":
		if err := argCount(node, 2, 3); err != nil {
			return nil, err
		}
		length, err := number(1)
		if err != nil {
			return nil, err
		}
		pad := " "
		if len(args) == 3 && text(2) != "" {
			pad = text(2)
		}
		value := text(0)
		for len([]rune(value)) < int(length) {
			if name == "LPAD" {
				value = pad + value
			} else {
				value += pad
			}
		}
		runes := []rune(value)
		if len(runes) > int(length) && int(length) >= 0 {
			if name == "LPAD" {
				runes = runes[len(runes)-int(length):]
			} else {
				runes = runes[:int(length)]
			}
			value = string(runes)
		}
		return value, nil
	case "CONCAT", "CONCATENATE":
		var builder strings.Builder
		for _, arg := range args {
			builder.WriteString(toText(arg))
		}
		return builder.String(), nil
	case "CONTAINS":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		return strings.Contains(strings.ToLower(text(0)), strings.ToLower(text(1))), nil
	case "BEGINS":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		return strings.HasPrefix(strings.ToLower(text(0)), strings.ToLower(text(1))), nil
	case "ISPICKVAL":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		return valuesEqual(args[0], args[1]), nil
	case "INCLUDES":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		for _, part := range strings.Split(text(0), ";") {
			if strings.EqualFold(strings.TrimSpace(part), strings.TrimSpace(text(1))) {
				return true, nil
			}
		}
		return false, nil
	case "SUM", "MIN", "MAX":
		if err := argCount(node, 1, -1); err != nil {
			return nil, err
		}
		numbers, err := numberArgs(node, args)
		if err != nil {
			return nil, err
		}
		if len(numbers) == 0 {
			return float64(0), nil
		}
		result := numbers[0]
		if name == "SUM" {
			result = 0
			for _, value := range numbers {
				result += value
			}
		} else {
			for _, value := range numbers[1:] {
				if name == "MIN" && value < result {
					result = value
				}
				if name == "MAX" && value > result {
					result = value
				}
			}
		}
		return cleanNumber(result), nil
	case "ROUND", "ROUNDUP", "ROUNDDOWN":
		if err := argCount(node, 1, 2); err != nil {
			return nil, err
		}
		value, err := number(0)
		if err != nil {
			return nil, err
		}
		digits := 0
		if len(args) == 2 {
			parsed, err := number(1)
			if err != nil {
				return nil, err
			}
			digits = int(parsed)
		}
		scale := math.Pow(10, float64(digits))
		switch name {
		case "ROUND":
			return roundHalfAway(value, digits), nil
		case "ROUNDUP":
			return cleanNumber(math.Copysign(math.Ceil(math.Abs(value)*scale), value) / scale), nil
		default:
			return cleanNumber(math.Copysign(math.Floor(math.Abs(value)*scale), value) / scale), nil
		}
	case "ABS":
		value, err := number(0)
		if err != nil {
			return nil, err
		}
		return cleanNumber(math.Abs(value)), nil
	case "INT":
		value, err := number(0)
		if err != nil {
			return nil, err
		}
		return cleanNumber(math.Trunc(value)), nil
	case "FLOOR":
		value, err := number(0)
		if err != nil {
			return nil, err
		}
		return cleanNumber(math.Floor(value)), nil
	case "CEILING":
		value, err := number(0)
		if err != nil {
			return nil, err
		}
		return cleanNumber(math.Ceil(value)), nil
	case "MOD":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		dividend, err := number(0)
		if err != nil {
			return nil, err
		}
		divisor, err := number(1)
		if err != nil {
			return nil, err
		}
		if divisor == 0 {
			return nil, fmt.Errorf("MOD by zero")
		}
		return cleanNumber(math.Mod(dividend, divisor)), nil
	case "RANDBETWEEN":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		low, err := number(0)
		if err != nil {
			return nil, err
		}
		high, err := number(1)
		if err != nil {
			return nil, err
		}
		lowest, highest := int64(math.Ceil(low)), int64(math.Floor(high))
		if highest < lowest {
			return nil, fmt.Errorf("RANDBETWEEN high is below low")
		}
		draw, err := rand.Int(rand.Reader, big.NewInt(highest-lowest+1))
		if err != nil {
			return nil, err
		}
		return float64(lowest + draw.Int64()), nil
	case "DATE":
		if err := argCount(node, 3, 3); err != nil {
			return nil, err
		}
		year, err := number(0)
		if err != nil {
			return nil, err
		}
		month, err := number(1)
		if err != nil {
			return nil, err
		}
		day, err := number(2)
		if err != nil {
			return nil, err
		}
		date := time.Date(int(year), time.Month(int(month)), int(day), 0, 0, 0, 0, time.UTC)
		if date.Year() != int(year) || int(date.Month()) != int(month) || date.Day() != int(day) {
			return nil, fmt.Errorf("DATE(%v, %v, %v) is not a real date", year, month, day)
		}
		return date.Format("2006-01-02"), nil
	case "DATEVALUE":
		parsed, _, err := parseDateValue(args[0])
		if err != nil {
			return nil, err
		}
		return parsed.Format("2006-01-02"), nil
	case "TODAY":
		return time.Now().In(state.sessionLocation()).Format("2006-01-02"), nil
	case "NOW":
		return time.Now().In(state.sessionLocation()).Truncate(time.Minute).Format(time.RFC3339), nil
	case "TIMENOW":
		return time.Now().In(state.sessionLocation()).Format("15:04:05"), nil
	case "TIMEVALUE":
		parsed, err := parseTimeValue(args[0])
		if err != nil {
			return nil, err
		}
		return parsed.Format("15:04:05"), nil
	case "DAY", "MONTH", "YEAR", "WEEKDAY":
		parsed, _, err := parseDateValue(args[0])
		if err != nil {
			return nil, err
		}
		switch name {
		case "DAY":
			return float64(parsed.Day()), nil
		case "MONTH":
			return float64(int(parsed.Month())), nil
		case "YEAR":
			return float64(parsed.Year()), nil
		default:
			return float64(int(parsed.Weekday()) + 1), nil // 1 = Sunday
		}
	case "HOUR", "MINUTE", "SECOND":
		parsed, err := parseTimeValue(args[0])
		if err != nil {
			return nil, err
		}
		switch name {
		case "HOUR":
			return float64(parsed.Hour()), nil
		case "MINUTE":
			return float64(parsed.Minute()), nil
		default:
			return float64(parsed.Second()), nil
		}
	case "ADDDAYS", "ADDMONTHS":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		parsed, dateOnly, err := parseDateValue(args[0])
		if err != nil {
			return nil, err
		}
		count, err := number(1)
		if err != nil {
			return nil, err
		}
		if name == "ADDDAYS" {
			parsed = parsed.AddDate(0, 0, int(count))
		} else {
			parsed = parsed.AddDate(0, int(count), 0)
		}
		if dateOnly {
			return parsed.Format("2006-01-02"), nil
		}
		return parsed.Format(time.RFC3339), nil
	case "GEOLOCATION":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		latitude, err := number(0)
		if err != nil {
			return nil, err
		}
		longitude, err := number(1)
		if err != nil {
			return nil, err
		}
		return Record{"latitude": latitude, "longitude": longitude}, nil
	case "DISTANCE":
		if err := argCount(node, 2, 3); err != nil {
			return nil, err
		}
		kilometres, err := distanceKilometres(args[0], args[1])
		if err != nil {
			return nil, err
		}
		if len(args) == 3 && strings.HasPrefix(strings.ToLower(text(2)), "mi") {
			return cleanNumber(kilometres * 0.621371192), nil
		}
		return cleanNumber(kilometres), nil
	default:
		return nil, fmt.Errorf("unknown formula function %s", name)
	}
}

func properCase(text string) string {
	runes := []rune(strings.ToLower(text))
	startOfWord := true
	for index, char := range runes {
		if unicode.IsLetter(char) || unicode.IsDigit(char) {
			if startOfWord {
				runes[index] = unicode.ToUpper(char)
			}
			startOfWord = false
		} else {
			startOfWord = true
		}
	}
	return string(runes)
}

func substituteOccurrence(text, old, replacement string, occurrence int) string {
	if old == "" || occurrence < 1 {
		return text
	}
	from := 0
	for count := 1; ; count++ {
		index := strings.Index(text[from:], old)
		if index < 0 {
			return text
		}
		if count == occurrence {
			at := from + index
			return text[:at] + replacement + text[at+len(old):]
		}
		from += index + len(old)
	}
}

func distanceKilometres(first, second Value) (float64, error) {
	latitude1, err := toNumber(fieldOf(first, "latitude"))
	if err != nil {
		return 0, fmt.Errorf("DISTANCE first location has no latitude")
	}
	longitude1, err := toNumber(fieldOf(first, "longitude"))
	if err != nil {
		return 0, fmt.Errorf("DISTANCE first location has no longitude")
	}
	latitude2, err := toNumber(fieldOf(second, "latitude"))
	if err != nil {
		return 0, fmt.Errorf("DISTANCE second location has no latitude")
	}
	longitude2, err := toNumber(fieldOf(second, "longitude"))
	if err != nil {
		return 0, fmt.Errorf("DISTANCE second location has no longitude")
	}
	const earthRadiusKm = 6371.0
	toRadians := func(degrees float64) float64 { return degrees * math.Pi / 180 }
	deltaLatitude := toRadians(latitude2 - latitude1)
	deltaLongitude := toRadians(longitude2 - longitude1)
	haversine := math.Sin(deltaLatitude/2)*math.Sin(deltaLatitude/2) +
		math.Cos(toRadians(latitude1))*math.Cos(toRadians(latitude2))*
			math.Sin(deltaLongitude/2)*math.Sin(deltaLongitude/2)
	return 2 * earthRadiusKm * math.Asin(math.Sqrt(haversine)), nil
}

// The platform's own two pattern kinds (FormulaFormat.ts): Excel style
// numbers and date/time tokens. MM is the month, mm the minutes.
var formatNumberPattern = regexp.MustCompile(`^([^0#.,]*)([#,]*0[0,]*)(?:\.(0+))?(%?)([^0#]*)$`)
var formatDateToken = regexp.MustCompile(`YYYY|YY|MMMM|MMM|MM|M|DD|D|HH|H|mm|ss`)

// formatValue is FORMAT(value, pattern), exactly as the web page works it
// out: blank gives "", a negative number keeps its sign in front of any
// prefix (-£3.30), and a value that does not suit the pattern is its text.
func formatValue(value Value, pattern string) string {
	plain := toText(value)
	if plain == "" || pattern == "" {
		return plain
	}
	if match := formatNumberPattern.FindStringSubmatch(pattern); match != nil {
		number, err := toNumber(value)
		if err != nil || math.IsNaN(number) || math.IsInf(number, 0) {
			return plain
		}
		prefix, whole, percent, suffix := match[1], match[2], match[4], match[5]
		decimals := len(match[3])
		if percent != "" {
			number *= 100
		}
		rounded := roundHalfAway(number, decimals)
		text := strconv.FormatFloat(math.Abs(rounded), 'f', decimals, 64)
		digits, fraction, _ := strings.Cut(text, ".")
		if least := strings.Count(whole, "0"); len(digits) < least {
			digits = strings.Repeat("0", least-len(digits)) + digits
		}
		if strings.Contains(whole, ",") {
			digits = groupThousands(digits)
		}
		if fraction != "" {
			digits += "." + fraction
		}
		sign := ""
		if rounded < 0 {
			sign = "-"
		}
		return sign + prefix + digits + percent + suffix
	}
	if !formatDateToken.MatchString(pattern) {
		return plain
	}
	when, err := parseTimeValue(value)
	if err != nil {
		return plain
	}
	return formatDateToken.ReplaceAllStringFunc(pattern, func(token string) string {
		switch token {
		case "YYYY":
			return fmt.Sprintf("%04d", when.Year())
		case "YY":
			return fmt.Sprintf("%02d", when.Year()%100)
		case "MMMM":
			return when.Month().String()
		case "MMM":
			return when.Month().String()[:3]
		case "MM":
			return fmt.Sprintf("%02d", int(when.Month()))
		case "M":
			return strconv.Itoa(int(when.Month()))
		case "DD":
			return fmt.Sprintf("%02d", when.Day())
		case "D":
			return strconv.Itoa(when.Day())
		case "HH":
			return fmt.Sprintf("%02d", when.Hour())
		case "H":
			return strconv.Itoa(when.Hour())
		case "mm":
			return fmt.Sprintf("%02d", when.Minute())
		default:
			return fmt.Sprintf("%02d", when.Second())
		}
	})
}

func groupThousands(digits string) string {
	if len(digits) <= 3 {
		return digits
	}
	var groups []string
	for len(digits) > 3 {
		groups = append([]string{digits[len(digits)-3:]}, groups...)
		digits = digits[:len(digits)-3]
	}
	groups = append([]string{digits}, groups...)
	return strings.Join(groups, ",")
}
