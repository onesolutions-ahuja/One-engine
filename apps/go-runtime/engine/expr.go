package engine

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"
	"time"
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
	// aliasObjects is the Object of each held record (GETRECORD ... AS), and
	// kinds what each formula part gives, for the page's rules (kindOf).
	aliasObjects map[string]string
	kinds        map[*exprNode]valueKind
	outsideSeen  int // callouts and pauses reached so far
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

// cleanNumber drops floating-point noise: ten decimal places are kept.
func cleanNumber(number float64) float64 {
	if math.IsNaN(number) || math.IsInf(number, 0) || number == math.Trunc(number) {
		return number
	}
	clean, err := strconv.ParseFloat(strconv.FormatFloat(number, 'f', 10, 64), 64)
	if err != nil {
		return number
	}
	return clean + 0 // never -0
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
	return jsNumberText(number)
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

// eval reads a value as a page uses it: a blank field of a record is "".
func (state *actionState) eval(ctx context.Context, node *exprNode) (Value, error) {
	value, err := state.evalRaw(ctx, node)
	if err != nil {
		return nil, err
	}
	if value == nil {
		if _, _, isField := state.fieldReference(node); isField {
			return "", nil
		}
	}
	if number, ok := value.(float64); ok && number == 0 {
		return 0.0, nil // never -0
	}
	return value, nil
}

// evalRaw reads a value as it is: a blank field stays blank (nil).
func (state *actionState) evalRaw(ctx context.Context, node *exprNode) (Value, error) {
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
		chosen, err := state.chosenBranch(ctx, node)
		if err != nil {
			return nil, err
		}
		return state.eval(ctx, chosen)
	case "IFERROR":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		value, err := state.eval(ctx, node.Args[0])
		if err != nil && !errors.Is(err, errNeedsInput) {
			return state.eval(ctx, node.Args[1])
		}
		return value, err
	case "BLANKVALUE", "NULLVALUE":
		if err := argCount(node, 2, 2); err != nil {
			return nil, err
		}
		value, err := state.evalRaw(ctx, node.Args[0])
		if err != nil {
			return nil, err
		}
		if value == nil || name == "BLANKVALUE" && value == "" {
			return state.eval(ctx, node.Args[1])
		}
		return value, nil
	case "ISBLANK", "ISNULL":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		value, err := state.evalRaw(ctx, node.Args[0])
		if err != nil {
			return nil, err
		}
		return value == nil || name == "ISBLANK" && value == "", nil
	case "NOT":
		if err := argCount(node, 1, 1); err != nil {
			return nil, err
		}
		value, err := state.condition(ctx, node.Args[0])
		return !value, err
	case "AND", "OR":
		if err := argCount(node, 1, -1); err != nil {
			return nil, err
		}
		for _, arg := range node.Args {
			value, err := state.condition(ctx, arg)
			if err != nil || value == (name == "OR") {
				return value, err
			}
		}
		return name == "AND", nil
	case "MIN", "MAX":
		if err := argCount(node, 1, -1); err != nil {
			return nil, err
		}
		best := 0.0
		for index, arg := range node.Args {
			var number float64
			var err error
			if state.recordContext == nil && state.kindOf(ctx, arg) == kindNumber {
				if number, err = state.evalNumber(ctx, arg); err == nil {
					number, err = finiteNumber(number)
				}
			} else {
				var value Value
				if value, err = state.eval(ctx, arg); err == nil {
					number, err = state.formulaNumber(value)
				}
			}
			if err != nil {
				return nil, err
			}
			if index == 0 || name == "MIN" && number < best || name == "MAX" && number > best {
				best = number
			}
		}
		return best, nil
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
			// A blank item (an empty page value) is no item.
			if text, ok := value.(string); value == nil || ok && strings.TrimSpace(text) == "" {
				continue
			}
			if items, err = collectionItems(items, value, 0); err != nil {
				return nil, err
			}
		}
		return items, nil
	case "VERIFYPIN":
		return state.evalVerifyPIN(ctx, node)
	case "CHANGEPIN":
		return state.evalChangePIN(ctx, node)
	case "PINSTATUS":
		return state.evalPINStatus(ctx, node)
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
	filter := &Filter{Operator: FilterAnd}
	page := state.inputs.Live != nil && state.core.postgres()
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
		if page {
			leaf, err := uiCriterion(field, path, value)
			if err != nil {
				return nil, err
			}
			filter.Children = append(filter.Children, leaf)
			continue
		}
		query.Criteria = append(query.Criteria, Criterion{
			Field: field, RelationshipPath: path, Operator: FilterEqual, Value: value,
		})
	}
	if page && query.Function == AggregateCount && state.core.isSetupObject(object) { // rights are counted as a list
		found, err := state.core.querySetup(ctx, state.session, Query{Object: object, Filter: filter, Limit: 1})
		if err != nil {
			return nil, err
		}
		return float64(found.Total), nil
	}
	if page { // the live UI's own totals: exact numbers, and a date stays a date
		server := &Server{core: state.core, services: state.core.services}
		totals, _, err := server.liveAggregate(ctx, state.session, object, filter,
			[]liveColumn{{query.Function, query.ValueField.Field}}, nil)
		if err != nil {
			return nil, err
		}
		return totals[0], nil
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

func (state *actionState) evalFunction(node *exprNode, args []Value) (Value, error) {
	text := func(index int) string {
		if index < len(args) {
			return jsText(args[index])
		}
		return ""
	}
	limits := functionArguments[node.Name]
	if limits == [2]int{} {
		return nil, fmt.Errorf("unknown formula function %s", node.Name)
	}
	if err := argCount(node, limits[0], limits[1]); err != nil {
		return nil, err
	}
	// The number arguments of this function, in order; the rest is text.
	var numbers [3]float64
	for index, at := range numberArguments[node.Name] {
		if at < len(args) {
			number, err := state.formulaNumber(args[at])
			if err != nil {
				return nil, err
			}
			numbers[index] = number
		}
	}
	first, second, third := numbers[0], numbers[1], numbers[2]
	zone := state.sessionLocation()

	switch node.Name {
	case "ISNUMBER":
		if text, ok := args[0].(string); ok {
			number := jsNumberOf(text)
			return strings.TrimSpace(text) != "" && !math.IsNaN(number) && !math.IsInf(number, 0), nil
		}
		number, ok := plainNumber(args[0])
		return ok && !math.IsNaN(number) && !math.IsInf(number, 0), nil
	case "TEXT":
		if len(args) == 2 {
			return formatValue(args[0], text(1), zone), nil
		}
		return toText(args[0]), nil
	case "FORMAT":
		return formatValue(args[0], text(1), zone), nil
	case "VALUE":
		return first, nil
	case "LEN":
		return float64(len([]rune(text(0)))), nil
	case "CHAR":
		code := math.Trunc(first)
		if code < 1 || code > 1114111 {
			return nil, fmt.Errorf("CHAR needs a character code from 1 to 1114111")
		}
		return string(rune(int(code))), nil
	case "LOWER":
		return strings.ToLower(text(0)), nil
	case "UPPER":
		return strings.ToUpper(text(0)), nil
	case "PROPER":
		return properCase(text(0)), nil
	case "LEFT", "RIGHT":
		runes, count := []rune(text(0)), math.Max(0, math.Trunc(first))
		if len(args) == 1 {
			count = 1
		}
		if node.Name == "LEFT" {
			return cut(runes, 0, count), nil
		}
		return cut(runes, float64(len(runes))-count, float64(len(runes))), nil
	case "MID":
		from := math.Max(1, math.Trunc(first)) - 1
		return cut([]rune(text(0)), from, from+math.Max(0, math.Trunc(second))), nil
	case "FIND":
		needle, haystack := []rune(text(0)), []rune(text(1))
		for index := int(math.Max(0, math.Min(math.Trunc(first)-1, 1e9))); index <= len(haystack)-len(needle); index++ {
			if string(haystack[index:index+len(needle)]) == string(needle) {
				return float64(index + 1), nil
			}
		}
		return 0.0, nil
	case "SUBSTITUTE":
		if text(1) == "" {
			return text(0), nil
		}
		return strings.ReplaceAll(text(0), text(1), text(2)), nil
	case "TRIM":
		return strings.Join(strings.Fields(text(0)), " "), nil
	case "LPAD", "RPAD":
		size, runes := int(math.Max(0, math.Min(1000, math.Trunc(first)))), []rune(text(0))
		if len(runes) >= size {
			return string(runes[:size]), nil
		}
		pad := []rune(" ")
		if text(2) != "" {
			pad = []rune(text(2))
		}
		filled := make([]rune, size-len(runes))
		for index := range filled {
			filled[index] = pad[index%len(pad)]
		}
		if node.Name == "LPAD" {
			return string(filled) + string(runes), nil
		}
		return string(runes) + string(filled), nil
	case "CONCAT", "CONCATENATE":
		joined := ""
		for _, arg := range args {
			joined += toText(arg)
		}
		return joined, nil
	case "CONTAINS":
		return strings.Contains(text(0), text(1)), nil
	case "BEGINS":
		return strings.HasPrefix(text(0), text(1)), nil
	case "ISPICKVAL":
		return text(0) == text(1), nil
	case "INCLUDES":
		for _, part := range strings.Split(text(0), ";") {
			if part != "" && part == text(1) {
				return true, nil
			}
		}
		return false, nil
	case "SUM":
		if len(args) == 1 {
			return sumCollection(args[0])
		}
		total := 0.0
		for _, arg := range args {
			var number float64
			var err error
			if _, list := arg.([]Value); list {
				number, err = sumCollection(arg)
			} else {
				number, err = state.formulaNumber(arg)
			}
			if err != nil {
				return nil, err
			}
			total += number
		}
		return finiteClean(total)
	case "ROUND", "ROUNDUP", "ROUNDDOWN":
		return roundFormula(first, second, node.Name)
	case "ABS":
		return math.Abs(first), nil
	case "INT", "FLOOR":
		return math.Floor(first), nil
	case "CEILING":
		return math.Ceil(first), nil
	case "MOD":
		return formulaMod(first, second)
	case "RANDBETWEEN":
		low, high := math.Ceil(first), math.Floor(second)
		if high < low {
			return nil, fmt.Errorf("RANDBETWEEN needs low <= high")
		}
		if high-low+1 > 1<<32 {
			return nil, fmt.Errorf("RANDBETWEEN range is too large")
		}
		draw, err := rand.Int(rand.Reader, big.NewInt(int64(high-low)+1))
		if err != nil {
			return nil, err
		}
		return low + float64(draw.Int64()), nil
	case "DATE":
		day := fmt.Sprintf("%04d-%02d-%02d", int(first), int(second), int(third))
		if !isFormulaDay(day) {
			return nil, fmt.Errorf("Invalid DATE arguments")
		}
		return day, nil
	case "DATEVALUE":
		if isFormulaDay(text(0)) {
			return text(0), nil
		}
		at, err := parseInstant(text(0), zone)
		if err != nil {
			return nil, err
		}
		return at.In(zone).Format(isoDay), nil
	case "TODAY":
		return time.Now().In(zone).Format(isoDay), nil
	case "NOW": // to the minute, as agreed; TIMENOW keeps the seconds
		return time.Now().UTC().Truncate(time.Minute).Format(isoInstant), nil
	case "TIMENOW":
		return time.Now().In(zone).Format("15:04:05.000"), nil
	case "TIMEVALUE":
		if match := timeText.FindStringSubmatch(text(0)); match != nil {
			return wholeClock(match), nil
		}
		at, err := parseInstant(text(0), zone)
		if err != nil {
			return nil, err
		}
		return at.In(zone).Format("15:04:05.000"), nil
	case "DAY", "MONTH", "YEAR", "WEEKDAY", "HOUR", "MINUTE", "SECOND":
		at, err := dateParts(text(0), zone)
		if err != nil {
			return nil, err
		}
		return float64(map[string]int{"DAY": at.Day(), "MONTH": int(at.Month()), "YEAR": at.Year(),
			"WEEKDAY": int(at.Weekday()) + 1, // 1 = Sunday
			"HOUR":    at.Hour(), "MINUTE": at.Minute(), "SECOND": at.Second()}[node.Name]), nil
	case "ADDDAYS":
		return state.addDays(text(0), first)
	case "ADDMONTHS":
		return state.addMonths(text(0), first)
	case "GEOLOCATION":
		return geolocation(first, second)
	case "DISTANCE":
		return state.distance(args[0], args[1], text(2))
	}
	return nil, fmt.Errorf("unknown formula function %s", node.Name)
}

// functionArguments is how many arguments each function takes.
var functionArguments = map[string][2]int{"ISNUMBER": {1, 1}, "TEXT": {1, 2}, "FORMAT": {2, 2}, "VALUE": {1, 1},
	"LEN": {1, 1}, "CHAR": {1, 1}, "LOWER": {1, 1}, "UPPER": {1, 1}, "PROPER": {1, 1}, "LEFT": {1, 2}, "RIGHT": {1, 2},
	"MID": {3, 3}, "FIND": {2, 3}, "SUBSTITUTE": {3, 3}, "TRIM": {1, 1}, "LPAD": {2, 3}, "RPAD": {2, 3},
	"CONCAT": {1, 20}, "CONCATENATE": {1, 20}, "CONTAINS": {2, 2}, "BEGINS": {2, 2}, "ISPICKVAL": {2, 2},
	"INCLUDES": {2, 2}, "SUM": {1, 30}, "ROUND": {1, 2}, "ROUNDUP": {1, 2}, "ROUNDDOWN": {1, 2}, "ABS": {1, 1},
	"INT": {1, 1}, "FLOOR": {1, 1}, "CEILING": {1, 1}, "MOD": {2, 2}, "RANDBETWEEN": {2, 2}, "DATE": {3, 3},
	"DATEVALUE": {1, 1}, "TODAY": {0, 0xff}, "NOW": {0, 0xff}, "TIMENOW": {0, 0xff}, "TIMEVALUE": {1, 1},
	"DAY": {1, 1}, "MONTH": {1, 1}, "YEAR": {1, 1}, "WEEKDAY": {1, 1}, "HOUR": {1, 1}, "MINUTE": {1, 1},
	"SECOND": {1, 1}, "ADDDAYS": {2, 2}, "ADDMONTHS": {2, 2}, "GEOLOCATION": {2, 2}, "DISTANCE": {3, 3}}

// numberArguments is which arguments are numbers.
var numberArguments = map[string][]int{"VALUE": {0}, "CHAR": {0}, "LEFT": {1}, "RIGHT": {1}, "MID": {1, 2},
	"FIND": {2}, "LPAD": {1}, "RPAD": {1}, "ROUND": {0, 1}, "ROUNDUP": {0, 1}, "ROUNDDOWN": {0, 1}, "ABS": {0},
	"INT": {0}, "FLOOR": {0}, "CEILING": {0}, "MOD": {0, 1}, "RANDBETWEEN": {0, 1}, "DATE": {0, 1, 2},
	"ADDDAYS": {1}, "ADDMONTHS": {1}, "GEOLOCATION": {0, 1}}
