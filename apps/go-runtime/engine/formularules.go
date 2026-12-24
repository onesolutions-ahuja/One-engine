package engine

import (
	"context"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// The formula rules of the live UI, in Go. Each rule is the one of
// formulaLibrary.ts (page buttons) and flow-formula-runtime.ts (formulas saved
// on an object); publishGoParity.test.ts runs every formula, alone and inside
// others, on both servers and compares the answers.

// --- values as JavaScript reads them ---

func jsNumberOf(value Value) float64 {
	switch typed := value.(type) {
	case nil:
		return 0
	case bool:
		if typed {
			return 1
		}
		return 0
	case string:
		text := strings.TrimSpace(typed)
		if text == "" {
			return 0
		}
		if strings.ContainsAny(text, "_pPnN") || strings.ContainsAny(text, "iI") {
			return math.NaN()
		}
		if len(text) > 2 && text[0] == '0' && strings.ContainsRune("xXoObB", rune(text[1])) {
			whole, err := strconv.ParseUint(text, 0, 64)
			if err != nil {
				return math.NaN()
			}
			return float64(whole)
		}
		number, err := strconv.ParseFloat(text, 64)
		if err != nil {
			return math.NaN()
		}
		return number
	}
	if number, ok := plainNumber(value); ok {
		return number
	}
	return math.NaN()
}

// plainNumber is a value that is a number, not text that looks like one.
func plainNumber(value Value) (float64, bool) {
	switch value.(type) {
	case nil, bool, string:
		return 0, false
	}
	number, err := toNumber(value)
	return number, err == nil
}

// jsText is String(value) with blank as "": true and false stay lower case.
func jsText(value Value) string {
	if flag, ok := value.(bool); ok {
		return strconv.FormatBool(flag)
	}
	return toText(value)
}

// jsNumberText writes a number as JavaScript does.
func jsNumberText(number float64) string {
	size := math.Abs(number)
	if number == 0 {
		return "0"
	}
	if size >= 1e21 || size < 1e-6 {
		text := strconv.FormatFloat(number, 'e', -1, 64)
		mantissa, exponent, _ := strings.Cut(text, "e")
		sign := exponent[:1]
		return mantissa + "e" + sign + strings.TrimLeft(exponent[1:], "0")
	}
	return strconv.FormatFloat(number, 'f', -1, 64)
}

func finiteNumber(number float64) (float64, error) {
	if math.IsNaN(number) || math.IsInf(number, 0) {
		return 0, fmt.Errorf("Formula result must be finite")
	}
	return number, nil
}

func finiteClean(number float64) (Value, error) {
	number, err := finiteNumber(number)
	if err != nil {
		return nil, err
	}
	return cleanNumber(number), nil
}

// formulaNumber is a number argument. Blank is 0 on a page; a formula saved
// on an object needs a real number (flow-formula-runtime.ts, numeric).
func (state *actionState) formulaNumber(value Value) (float64, error) {
	if text, ok := value.(string); value == nil || ok && strings.TrimSpace(text) == "" {
		if state.recordContext != nil {
			return 0, fmt.Errorf("Flow formula expected a finite number")
		}
		return 0, nil
	}
	if _, isBool := value.(bool); isBool {
		return 0, fmt.Errorf("Expected a finite number")
	}
	number := jsNumberOf(value)
	if math.IsNaN(number) || math.IsInf(number, 0) {
		return 0, fmt.Errorf("Expected a finite number")
	}
	return number, nil
}

// formulaTruth is the truth of a formula saved on an object; pages use truthy.
func formulaTruth(value Value) bool {
	if value == true || value == "true" {
		return true
	}
	number, ok := plainNumber(value)
	return ok && number == 1
}

func (state *actionState) truth(value Value) bool {
	if state.recordContext != nil {
		return formulaTruth(value)
	}
	return truthy(value)
}

// --- comparing ---

// formulaEquals is = as in Excel: "5" is 5, blank is 0 is "", text ignores
// upper and lower case.
func formulaEquals(left, right Value) bool {
	if isBlank(left) || isBlank(right) {
		other := left
		if isBlank(left) {
			other = right
		}
		number, isNumber := plainNumber(other)
		return isBlank(other) || other == false || isNumber && number == 0
	}
	_, leftBool := left.(bool)
	_, rightBool := right.(bool)
	if leftBool || rightBool {
		text := func(value Value) string { return strings.ToUpper(strings.TrimSpace(toText(value))) }
		return text(left) == text(right)
	}
	leftNumber, leftIs := plainNumber(left)
	rightNumber, rightIs := plainNumber(right)
	if leftIs || rightIs {
		number := func(value Value, plain float64, is bool) (float64, bool) {
			if is {
				return plain, !math.IsNaN(plain) && !math.IsInf(plain, 0)
			}
			if text, ok := value.(string); !ok || strings.TrimSpace(text) == "" {
				return 0, false
			}
			parsed := jsNumberOf(value)
			return parsed, !math.IsNaN(parsed) && !math.IsInf(parsed, 0)
		}
		a, aOK := number(left, leftNumber, leftIs)
		b, bOK := number(right, rightNumber, rightIs)
		return aOK && bOK && cleanNumber(a) == cleanNumber(b)
	}
	leftText, leftIsText := left.(string)
	rightText, rightIsText := right.(string)
	return leftIsText && rightIsText && strings.EqualFold(leftText, rightText)
}

// strictEquals is JavaScript's ===.
func strictEquals(left, right Value) bool {
	leftNumber, leftIs := plainNumber(left)
	rightNumber, rightIs := plainNumber(right)
	if leftIs || rightIs {
		return leftIs && rightIs && leftNumber == rightNumber
	}
	switch left.(type) {
	case nil, bool, string:
		return left == right
	}
	return false
}

func orderHolds(operator string, order int) bool {
	switch operator {
	case ">":
		return order > 0
	case ">=":
		return order >= 0
	case "<":
		return order < 0
	default:
		return order <= 0
	}
}

func numberOrder(left, right float64) int {
	if left < right {
		return -1
	}
	if left > right {
		return 1
	}
	return 0
}

// jsOrder is < <= > >= between two values as JavaScript compares them.
func jsOrder(operator string, left, right Value) bool {
	leftText, leftIsText := left.(string)
	rightText, rightIsText := right.(string)
	if leftIsText && rightIsText {
		return orderHolds(operator, strings.Compare(leftText, rightText))
	}
	a, b := jsNumberOf(left), jsNumberOf(right)
	return !math.IsNaN(a) && !math.IsNaN(b) && orderHolds(operator, numberOrder(a, b))
}

func isEquality(operator string) (equal, negated bool) {
	switch operator {
	case "=", "==":
		return true, false
	case "<>", "!=":
		return true, true
	}
	return false, false
}

func isOrder(operator string) bool {
	return operator == "<" || operator == "<=" || operator == ">" || operator == ">="
}

func hasWildcard(value Value) bool {
	text, ok := value.(string)
	if !ok {
		return false
	}
	for index := 0; index < len(text); index++ {
		if text[index] == '*' || text[index] == '?' ||
			text[index] == '~' && index+1 < len(text) && strings.IndexByte("*?~", text[index+1]) >= 0 {
			return true
		}
	}
	return false
}

func matchesWildcard(value, pattern Value) bool {
	text, ok := value.(string)
	wanted := toText(pattern)
	if !ok || text == "" && strings.ContainsAny(regexp.MustCompile(`~[*?~]`).ReplaceAllString(wanted, ""), "*?") {
		return false
	}
	return wildcardMatch(strings.ToLower(wanted), strings.ToLower(text))
}

// sharedBinary is the rule for values whose kind is only known now
// (evaluateFormulaDateBinary, then evaluateFormulaBinary).
func (state *actionState) sharedBinary(operator string, left, right Value, wildcard bool) (Value, error) {
	value, handled, err := state.dateBinary(operator, left, right)
	if err != nil || handled {
		return value, err
	}
	if equal, negated := isEquality(operator); equal {
		if wildcard && hasWildcard(right) {
			return matchesWildcard(left, right) != negated, nil
		}
		return formulaEquals(left, right) != negated, nil
	}
	if isOrder(operator) {
		leftText, leftIsText := left.(string)
		rightText, rightIsText := right.(string)
		if leftIsText && rightIsText {
			return orderHolds(operator, strings.Compare(leftText, rightText)), nil
		}
		a, aIs := plainNumber(left)
		b, bIs := plainNumber(right)
		return aIs && bIs && orderHolds(operator, numberOrder(a, b)), nil
	}
	number := func(value Value) (float64, error) {
		if text, ok := value.(string); value == nil || ok && strings.TrimSpace(text) == "" {
			return 0, nil
		}
		return state.formulaNumber(value)
	}
	a, err := number(left)
	if err != nil {
		return nil, err
	}
	b, err := number(right)
	if err != nil {
		return nil, err
	}
	return arithmetic(operator, a, b)
}

func arithmetic(operator string, left, right float64) (Value, error) {
	switch operator {
	case "+":
		return finiteClean(left + right)
	case "-":
		return finiteClean(left - right)
	case "*":
		return finiteClean(left * right)
	case "/":
		if right == 0 {
			return nil, fmt.Errorf("#DIV/0! (divided by zero)")
		}
		return finiteClean(left / right)
	case "%":
		return formulaMod(left, right)
	case "^":
		return finiteClean(math.Pow(left, right))
	}
	return nil, fmt.Errorf("unknown operator %q", operator)
}

// formulaMod is Excel's MOD: the result has the divisor's sign.
func formulaMod(value, divisor float64) (Value, error) {
	if divisor == 0 {
		return nil, fmt.Errorf("Formula modulo by zero")
	}
	return finiteClean(value - divisor*math.Floor(value/divisor))
}

// --- what a value is, as the page converter knows it (kindOf, generateCode.ts) ---

type valueKind string

const (
	kindAny      valueKind = "any"
	kindNumber   valueKind = "number"
	kindText     valueKind = "text"
	kindBoolean  valueKind = "boolean"
	kindDate     valueKind = "date"
	kindDateTime valueKind = "datetime"
)

var dataKinds = map[string]valueKind{"number": kindNumber, "currency": kindNumber, "percent": kindNumber,
	"integer": kindNumber, "decimal": kindNumber, "double": kindNumber, "boolean": kindBoolean, "checkbox": kindBoolean,
	"date": kindDate, "datetime": kindDateTime, "string": kindText, "text": kindText, "textarea": kindText,
	"longtext": kindText, "richtext": kindText, "email": kindText, "phone": kindText, "url": kindText,
	"picklist": kindText, "reference": kindText, "lookup": kindText, "masterdetail": kindText, "id": kindText,
	"encryptedtext": kindText, "autonumber": kindText, "longtextarea": kindText, "richtextarea": kindText,
	"picklistmultiselect": kindText, "multipicklist": kindText, "multiselectpicklist": kindText,
	"rollupsummary": kindNumber, "rollup": kindNumber, "time": kindText}

var systemKinds = map[string]valueKind{"Id": kindText, "Name": kindText, "OwnerId": kindText,
	"RecordTypeId": kindText, "CreatedAt": kindDateTime, "LastModifiedDate": kindDateTime, "CreatedDate": kindDateTime}

var functionKinds = func() map[string]valueKind {
	kinds := map[string]valueKind{}
	for kind, names := range map[valueKind]string{
		kindText: "TEXT LEFT RIGHT MID UPPER LOWER PROPER TRIM FORMAT SUBSTITUTE CONCATENATE",
		kindNumber: "ROUND ROUNDUP ROUNDDOWN ABS MAX MIN VALUE LEN INT MOD RANDBETWEEN CEILING FLOOR SUM HOUR MINUTE " +
			"SECOND DAY MONTH YEAR WEEKDAY FIND DISTANCE COUNTIFS SUMIFS AVERAGEIFS MINIFS MAXIFS",
		kindDate:     "TODAY DATE DATEVALUE",
		kindDateTime: "NOW",
		kindBoolean:  "ISBLANK ISNULL ISNUMBER ISPICKVAL CONTAINS BEGINS INCLUDES CONNECTED AND OR NOT",
	} {
		for _, name := range strings.Fields(names) {
			kinds[name] = kind
		}
	}
	return kinds
}()

func (kind valueKind) isDate() bool { return kind == kindDate || kind == kindDateTime }

func (state *actionState) fieldKind(ctx context.Context, object, field string) valueKind {
	if object != "" && state.core != nil {
		if rules, err := state.core.loadObjectRules(ctx, state.session, object, false); err == nil && rules != nil {
			if rule := rules.fields[field]; rule != nil {
				name := strings.Map(func(char rune) rune {
					if char >= 'a' && char <= 'z' {
						return char
					}
					return -1
				}, strings.ToLower(strings.SplitN(rule.dataType, "(", 2)[0]))
				if kind, ok := dataKinds[name]; ok {
					return kind
				}
				return kindAny
			}
		}
	}
	if kind, ok := systemKinds[field]; ok {
		return kind
	}
	return kindAny
}

// fieldReference is a field of a record the action holds (sc.Total) or of the
// tapped row: the Object it belongs to, when known.
func (state *actionState) fieldReference(node *exprNode) (object, field string, ok bool) {
	if node == nil || node.Kind != "reference" || state.recordContext != nil {
		return "", "", false
	}
	path := referencePath(node)
	if node.Scope == "event" {
		return "", "", len(path) == 2 && path[0] == "record"
	}
	if len(path) != 2 || node.Scope != "variable" && node.Scope != "object" {
		return "", "", false
	}
	if _, held := state.variables[path[0]]; held {
		return state.aliasObjects[path[0]], path[1], true
	}
	if state.inputs.Live != nil && state.inputs.Live.rowObject == path[0] {
		return path[0], path[1], true
	}
	return "", "", false
}

func (state *actionState) kindOf(ctx context.Context, node *exprNode) valueKind {
	if node == nil {
		return kindAny
	}
	if kind, known := state.kinds[node]; known {
		return kind
	}
	kind := state.findKind(ctx, node)
	if state.kinds == nil {
		state.kinds = map[*exprNode]valueKind{}
	}
	state.kinds[node] = kind
	return kind
}

var startsWithDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)

func (state *actionState) findKind(ctx context.Context, node *exprNode) valueKind {
	switch node.Kind {
	case "literal":
		switch typed := node.Value.(type) {
		case bool:
			return kindBoolean
		case string:
			if startsWithDate.MatchString(typed) {
				return kindAny
			}
			return kindText
		case nil:
			return kindAny
		}
		return kindNumber
	case "reference":
		if object, field, ok := state.fieldReference(node); ok {
			if field == "" {
				return kindAny
			}
			return state.fieldKind(ctx, object, field)
		}
		return kindAny
	case "unary":
		if strings.EqualFold(node.Operator, "NOT") {
			return kindBoolean
		}
		return kindNumber
	case "binary":
		operator := strings.ToUpper(node.Operator)
		if operator == "&" {
			return kindText
		}
		if equal, _ := isEquality(operator); equal || isOrder(operator) || operator == "AND" || operator == "OR" {
			return kindBoolean
		}
		left, right := state.kindOf(ctx, node.Left), state.kindOf(ctx, node.Right)
		if left.isDate() && !right.isDate() && (operator == "+" || operator == "-") {
			return left
		}
		return kindNumber
	case "call":
		argument := func(index int) valueKind {
			if index < len(node.Args) {
				return state.kindOf(ctx, node.Args[index])
			}
			return kindAny
		}
		switch node.Name {
		case "MINIFS", "MAXIFS":
			if len(node.Args) > 1 {
				object, objectOK := objectArgument(node.Args[0])
				field, fieldOK := nameArgument(node.Args[1])
				if objectOK && fieldOK {
					if kind := state.fieldKind(ctx, object, field); kind.isDate() {
						return kind
					}
				}
			}
			return kindNumber
		case "ADDDAYS", "ADDMONTHS":
			if kind := argument(0); kind.isDate() {
				return kind
			}
			return kindAny
		case "IF":
			yes, no := argument(1), argument(1)
			if len(node.Args) > 2 {
				no = argument(2)
			}
			if yes == no {
				return yes
			}
			return kindAny
		case "BLANKVALUE", "NULLVALUE":
			if kind := argument(0); kind != kindAny {
				return kind
			}
			return argument(1)
		}
		if kind, ok := functionKinds[node.Name]; ok {
			return kind
		}
	}
	return kindAny
}

// --- operators on a page (expression, generateCode.ts) ---

// evalNumber reads a value for maths: blank is 0, text that is no number is NaN.
func (state *actionState) evalNumber(ctx context.Context, node *exprNode) (float64, error) {
	switch {
	case node == nil:
		return 0, nil
	case node.Kind == "unary" && node.Operator == "-":
		number, err := state.evalNumber(ctx, node.Operand)
		return -number, err
	case node.Kind == "unary" && node.Operator == "+":
		return state.evalNumber(ctx, node.Operand)
	case node.Kind == "call" && node.Name == "IF" && len(node.Args) >= 2:
		chosen, err := state.chosenBranch(ctx, node)
		if err != nil {
			return 0, err
		}
		return state.evalNumber(ctx, chosen)
	case node.Kind == "call" && (node.Name == "BLANKVALUE" || node.Name == "NULLVALUE") && len(node.Args) == 2:
		value, err := state.evalRaw(ctx, node.Args[0])
		if err != nil {
			return 0, err
		}
		if value == nil || node.Name == "BLANKVALUE" && value == "" {
			return state.evalNumber(ctx, node.Args[1])
		}
		return jsNumberOf(value), nil
	}
	value, err := state.eval(ctx, node)
	if err != nil {
		return 0, err
	}
	return jsNumberOf(value), nil
}

// condition is a test on a page: a true/false value has to be true, anything
// else follows the page's truth rule.
func (state *actionState) condition(ctx context.Context, node *exprNode) (bool, error) {
	value, err := state.eval(ctx, node)
	if err != nil {
		return false, err
	}
	if state.recordContext == nil && state.kindOf(ctx, node) == kindBoolean {
		return value == true, nil
	}
	return state.truth(value), nil
}

func (state *actionState) chosenBranch(ctx context.Context, node *exprNode) (*exprNode, error) {
	yes, err := state.condition(ctx, node.Args[0])
	if err != nil {
		return nil, err
	}
	if yes {
		return node.Args[1], nil
	}
	if len(node.Args) > 2 {
		return node.Args[2], nil
	}
	return &exprNode{Kind: "literal", Value: false}, nil
}

func (state *actionState) evalBinary(ctx context.Context, node *exprNode) (Value, error) {
	operator := strings.ToUpper(node.Operator)
	if operator == "AND" || operator == "OR" {
		left, err := state.condition(ctx, node.Left)
		if err != nil || left == (operator == "OR") {
			return left, err
		}
		return state.condition(ctx, node.Right)
	}
	wildcard := node.Left != nil && node.Left.Kind == "reference" &&
		node.Left.Scope != "event" && node.Left.Scope != "state" && node.Left.Scope != "session"
	leftKind, rightKind := kindAny, kindAny
	onPage := state.recordContext == nil && state.rowFilter == nil
	if onPage {
		leftKind, rightKind = state.kindOf(ctx, node.Left), state.kindOf(ctx, node.Right)
		wildcard = wildcard && node.Right != nil && node.Right.Kind == "literal" &&
			strings.ContainsAny(toText(node.Right.Value), "*?~")
	}
	equal, negated := isEquality(operator)
	pair := func() (Value, Value, error) {
		left, err := state.eval(ctx, node.Left)
		if err != nil {
			return nil, nil, err
		}
		right, err := state.eval(ctx, node.Right)
		return left, right, err
	}
	if operator == "&" {
		left, right, err := pair()
		if err != nil {
			return nil, err
		}
		if state.recordContext != nil {
			return jsText(left) + jsText(right), nil
		}
		return toText(left) + toText(right), nil
	}
	if !onPage || equal && wildcard {
		left, right, err := pair()
		if err != nil {
			return nil, err
		}
		return state.sharedBinary(operator, left, right, wildcard)
	}
	if leftKind.isDate() || rightKind.isDate() {
		if (operator == "+" || operator == "-") && leftKind.isDate() && !rightKind.isDate() {
			left, err := state.eval(ctx, node.Left)
			if err != nil {
				return nil, err
			}
			days, err := state.evalNumber(ctx, node.Right)
			if err != nil {
				return nil, err
			}
			if operator == "-" {
				days = -days
			}
			return state.addDays(jsText(left), days)
		}
		left, right, err := pair()
		if err != nil {
			return nil, err
		}
		if equal || isOrder(operator) {
			if leftKind == kindDateTime && rightKind == kindDate {
				left = state.businessDay(left)
			}
			if rightKind == kindDateTime && leftKind == kindDate {
				right = state.businessDay(right)
			}
			if equal {
				return strictEquals(left, right) != negated, nil
			}
			return jsOrder(operator, left, right), nil
		}
		return state.sharedBinary(operator, left, right, false)
	}
	numbers := func() (float64, float64, error) {
		left, err := state.evalNumber(ctx, node.Left)
		if err != nil {
			return 0, 0, err
		}
		right, err := state.evalNumber(ctx, node.Right)
		return left, right, err
	}
	if equal {
		if leftKind == kindNumber && rightKind == kindNumber {
			left, right, err := numbers()
			return (left == right) != negated, err
		}
		if leftKind == kindBoolean && rightKind == kindBoolean {
			left, right, err := pair()
			return strictEquals(left, right) != negated, err
		}
		left, err := state.evalRaw(ctx, node.Left)
		if err != nil {
			return nil, err
		}
		right, err := state.evalRaw(ctx, node.Right)
		return formulaEquals(left, right) != negated, err
	}
	if isOrder(operator) && leftKind != kindNumber && rightKind != kindNumber {
		left, right, err := pair()
		return jsOrder(operator, left, right), err
	}
	left, right, err := numbers()
	if err != nil {
		return nil, err
	}
	if isOrder(operator) {
		return !math.IsNaN(left) && !math.IsNaN(right) && orderHolds(operator, numberOrder(left, right)), nil
	}
	return arithmetic(operator, left, right)
}

func (state *actionState) evalUnary(ctx context.Context, node *exprNode) (Value, error) {
	switch strings.ToUpper(node.Operator) {
	case "NOT":
		value, err := state.condition(ctx, node.Operand)
		return !value, err
	case "-", "+":
		if state.recordContext == nil {
			number, err := state.evalNumber(ctx, node.Operand)
			if node.Operator == "-" {
				number = -number
			}
			return number + 0, err // never -0
		}
		value, err := state.eval(ctx, node.Operand)
		if err != nil {
			return nil, err
		}
		number := 0.0
		if !isBlank(value) {
			if number, err = state.formulaNumber(value); err != nil {
				return nil, err
			}
		}
		if node.Operator == "-" {
			number = -number
		}
		return number + 0, nil
	default:
		return nil, fmt.Errorf("unknown unary operator %q", node.Operator)
	}
}

// --- dates (FormulaDate.ts) ---

const isoDay, isoInstant = "2006-01-02", "2006-01-02T15:04:05.000Z"

var (
	dayText     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	timeText    = regexp.MustCompile(`^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$`)
	instantText = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$`)
	errNoDate   = fmt.Errorf("Invalid formula date/time value")
)

func isFormulaDay(text string) bool {
	if !dayText.MatchString(text) || text[:4] == "0000" {
		return false
	}
	_, err := time.Parse(isoDay, text)
	return err == nil
}

// localInstant is a wall-clock time in a time zone; the earlier one when the
// clock shows it twice, an error when it is skipped.
func localInstant(year int, month time.Month, day, hour, minute, second, nano int, zone *time.Location) (time.Time, error) {
	wanted := time.Date(year, month, day, hour, minute, second, nano, time.UTC)
	if wanted.Year() != year || wanted.Month() != month || wanted.Day() != day || year < 1 || year > 9999 ||
		hour > 23 || minute > 59 || second > 59 {
		return time.Time{}, errNoDate
	}
	const clock = "2006-01-02T15:04:05.000"
	near := time.Date(year, month, day, hour, minute, second, nano, zone)
	for _, shift := range []time.Duration{-2 * time.Hour, -time.Hour, -30 * time.Minute, 0, 30 * time.Minute, time.Hour, 2 * time.Hour} {
		if at := near.Add(shift); at.In(zone).Format(clock) == wanted.Format(clock) {
			return at, nil
		}
	}
	return time.Time{}, fmt.Errorf("Formula local time does not exist in this time zone")
}

func parseInstant(text string, zone *time.Location) (time.Time, error) {
	if dayText.MatchString(text) {
		text += "T00:00"
	}
	match := instantText.FindStringSubmatch(text)
	if match == nil {
		return time.Time{}, errNoDate
	}
	part := func(index int) int {
		number, _ := strconv.Atoi(match[index])
		return number
	}
	thousandths, _ := strconv.Atoi((match[7] + "000")[:3])
	at, err := localInstant(part(1), time.Month(part(2)), part(3), part(4), part(5), part(6), thousandths*1e6, time.UTC)
	if err != nil {
		return time.Time{}, errNoDate
	}
	switch offset := match[8]; {
	case offset == "":
		return localInstant(part(1), time.Month(part(2)), part(3), part(4), part(5), part(6), thousandths*1e6, zone)
	case offset != "Z":
		hours, _ := strconv.Atoi(offset[1:3])
		minutes, _ := strconv.Atoi(offset[4:])
		if hours > 23 || minutes > 59 {
			return time.Time{}, errNoDate
		}
		shift := time.Duration(hours*60+minutes) * time.Minute
		if offset[0] == '+' {
			shift = -shift
		}
		at = at.Add(shift)
	}
	return at, nil
}

// dateParts reads a day, a time or a date-time as the clock of the time zone.
func dateParts(text string, zone *time.Location) (time.Time, error) {
	if isFormulaDay(text) {
		return time.Parse(isoDay, text)
	}
	if match := timeText.FindStringSubmatch(text); match != nil {
		return time.Parse("2006-01-02 15:04:05.000", "1970-01-01 "+wholeClock(match))
	}
	at, err := parseInstant(text, zone)
	return at.In(zone), err
}

func wholeClock(match []string) string {
	seconds := match[3]
	if seconds == "" {
		seconds = "00"
	}
	return match[1] + ":" + match[2] + ":" + seconds + "." + (match[4] + "000")[:3]
}

// businessDay is a date-time as its day in the time zone; a day stays as it is.
func (state *actionState) businessDay(value Value) Value {
	text := jsText(value)
	if text == "" || isFormulaDay(text) {
		return text
	}
	at, err := parseInstant(text, state.sessionLocation())
	if err != nil {
		return text[:min(len(text), 10)]
	}
	return at.In(state.sessionLocation()).Format(isoDay)
}

func wholeNumber(number float64, most float64) bool {
	return number == math.Trunc(number) && math.Abs(number) <= most
}

func inYears(at time.Time) bool { return at.Year() >= 1 && at.Year() <= 9999 }

func (state *actionState) addDays(text string, days float64) (Value, error) {
	if !wholeNumber(days, 36500) {
		return nil, fmt.Errorf("ADDDAYS requires a whole number between -36500 and 36500")
	}
	return state.moveDate(text, "ADDDAYS", func(at time.Time) time.Time { return at.AddDate(0, 0, int(days)) })
}

func (state *actionState) addMonths(text string, months float64) (Value, error) {
	if !wholeNumber(months, 1200) {
		return nil, fmt.Errorf("ADDMONTHS requires a whole number between -1200 and 1200")
	}
	return state.moveDate(text, "ADDMONTHS", func(at time.Time) time.Time {
		// The last day of a shorter month, never the start of the next one.
		first := time.Date(at.Year(), at.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, int(months), 0)
		last := first.AddDate(0, 1, -1).Day()
		return time.Date(first.Year(), first.Month(), min(at.Day(), last), 0, 0, 0, 0, time.UTC)
	})
}

func (state *actionState) moveDate(text, name string, move func(time.Time) time.Time) (Value, error) {
	zone := state.sessionLocation()
	if isFormulaDay(text) {
		at, _ := time.Parse(isoDay, text)
		if at = move(at); !inYears(at) {
			return nil, fmt.Errorf("%s date is out of range", name)
		}
		return at.Format(isoDay), nil
	}
	at, err := parseInstant(text, zone)
	if err != nil {
		return nil, err
	}
	at = at.In(zone)
	day := move(time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, time.UTC))
	if !inYears(day) {
		return nil, fmt.Errorf("%s date is out of range", name)
	}
	moved, err := localInstant(day.Year(), day.Month(), day.Day(), at.Hour(), at.Minute(), at.Second(), at.Nanosecond(), zone)
	if err != nil {
		return nil, err
	}
	return moved.UTC().Format(isoInstant), nil
}

type temporal struct {
	kind valueKind
	at   time.Time
}

func temporalOf(value Value, zone *time.Location) (*temporal, error) {
	text, ok := value.(string)
	if !ok {
		return nil, nil
	}
	if isFormulaDay(text) {
		at, err := time.Parse(isoDay, text)
		return &temporal{kindDate, at}, err
	}
	if len(text) < 11 || !startsWithDate.MatchString(text) || text[10] != 'T' {
		return nil, nil
	}
	at, err := parseInstant(text, zone)
	return &temporal{kindDateTime, at}, err
}

func (state *actionState) dateBinary(operator string, left, right Value) (Value, bool, error) {
	zone := state.sessionLocation()
	a, err := temporalOf(left, zone)
	if err != nil {
		return nil, false, err
	}
	b, err := temporalOf(right, zone)
	if err != nil {
		return nil, false, err
	}
	equal, negated := isEquality(operator)
	compares := equal || isOrder(operator)
	if a != nil && b != nil {
		if a.kind != b.kind {
			if !compares {
				return nil, false, fmt.Errorf("Date and DateTime values must use matching types")
			}
			for _, one := range []*temporal{a, b} {
				if one.kind == kindDateTime {
					day := one.at.In(zone)
					one.at = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC)
				}
			}
		}
		delta := float64(a.at.Sub(b.at).Milliseconds())
		if equal {
			return (delta == 0) != negated, true, nil
		}
		if compares {
			return orderHolds(operator, numberOrder(delta, 0)), true, nil
		}
		if operator == "-" {
			return delta / 86400000, true, nil
		}
		return nil, false, nil
	}
	move := func(one *temporal, days float64) (Value, bool, error) {
		if one.kind == kindDate {
			if !wholeNumber(days, 1<<53-1) {
				return nil, false, fmt.Errorf("Date arithmetic requires a whole number of days")
			}
			if at := one.at.AddDate(0, 0, int(days)); inYears(at) {
				return at.Format(isoDay), true, nil
			}
			return nil, false, fmt.Errorf("Formula date is out of range")
		}
		at := one.at.Add(time.Duration(days * float64(24*time.Hour)))
		if !inYears(at) {
			return nil, false, errNoDate
		}
		return at.UTC().Format(isoInstant), true, nil
	}
	if number, ok := plainNumber(right); a != nil && ok && (operator == "+" || operator == "-") {
		if operator == "-" {
			number = -number
		}
		return move(a, number)
	}
	if number, ok := plainNumber(left); b != nil && ok && operator == "+" {
		return move(b, number)
	}
	return nil, false, nil
}

// --- numbers (FormulaNumeric.ts) ---

// roundFormula rounds the number as it is written, so 1.005 to 2 digits is 1.01.
func roundFormula(value, digits float64, mode string) (float64, error) {
	scale := int(math.Trunc(digits))
	if math.IsNaN(value) || math.IsInf(value, 0) || scale > 100 || scale < -100 {
		return 0, fmt.Errorf("Invalid formula rounding precision")
	}
	if value == 0 {
		return 0, nil
	}
	mantissa, exponentText, _ := strings.Cut(strconv.FormatFloat(math.Abs(value), 'e', -1, 64), "e")
	exponent, _ := strconv.Atoi(exponentText)
	written := strings.Replace(mantissa, ".", "", 1)
	kept := exponent + 1 + scale
	if kept >= len(written) {
		return value, nil
	}
	first, dropped := byte('0'), written
	if kept >= 0 {
		first, dropped = written[kept], written[kept:]
	}
	coefficient := new(big.Int)
	if kept > 0 {
		coefficient.SetString(written[:kept], 10)
	}
	if mode == "ROUNDUP" && strings.Trim(dropped, "0") != "" || mode == "ROUND" && first >= '5' {
		coefficient.Add(coefficient, big.NewInt(1))
	}
	rounded, err := strconv.ParseFloat(coefficient.String()+"e"+strconv.Itoa(-scale), 64)
	if err != nil {
		return 0, err
	}
	if value < 0 && rounded != 0 {
		rounded = -rounded
	}
	return rounded, nil
}

// --- FORMAT (FormulaFormat.ts) ---

var formatNumberPattern = regexp.MustCompile(`^([^0#.,]*?)([#,]*0[0,]*)(?:\.(0+))?(%?)([^0#]*)$`)
var formatDateToken = regexp.MustCompile(`YYYY|YY|MMMM|MMM|MM|M|DD|D|HH|H|mm|ss`)

// formatValue is FORMAT(value, pattern): blank gives "", a negative number
// keeps its sign in front of any prefix (-£3.30), and a value that does not
// suit the pattern is its text.
func formatValue(value Value, pattern string, zone *time.Location) string {
	plain := jsText(value)
	if plain == "" || pattern == "" {
		return plain
	}
	if match := formatNumberPattern.FindStringSubmatch(pattern); match != nil {
		number := jsNumberOf(value)
		if _, isBool := value.(bool); isBool || strings.TrimSpace(plain) == "" || math.IsNaN(number) || math.IsInf(number, 0) {
			return plain
		}
		prefix, whole, percent, suffix := match[1], match[2], match[4], match[5]
		decimals := len(match[3])
		if percent != "" {
			number *= 100
		}
		rounded, err := roundFormula(number, float64(decimals), "ROUND")
		if err != nil {
			return plain
		}
		digits, fraction, _ := strings.Cut(strconv.FormatFloat(math.Abs(rounded), 'f', decimals, 64), ".")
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
	when, err := dateParts(strings.TrimSpace(plain), zone)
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
	for at := len(digits) - 3; at > 0; at -= 3 {
		digits = digits[:at] + "," + digits[at:]
	}
	return digits
}

// --- text ---

// properCase starts each word with a capital; a digit is part of its word.
func properCase(text string) string {
	runes, inWord := []rune(strings.ToLower(text)), false
	for index, char := range runes {
		letter := unicode.IsLetter(char)
		if letter && !inWord {
			runes[index] = unicode.ToUpper(char)
		}
		inWord = letter || unicode.IsNumber(char)
	}
	return string(runes)
}

// cut is Array.slice(from, to) with both ends inside the text.
func cut(runes []rune, from, to float64) string {
	size := float64(len(runes))
	from, to = math.Max(0, math.Min(from, size)), math.Max(0, math.Min(to, size))
	if to <= from {
		return ""
	}
	return string(runes[int(from):int(to)])
}

// --- collections (FormulaCollection.ts) ---

func collectionItems(into []Value, value Value, depth int) ([]Value, error) {
	list, nested := value.([]Value)
	if !nested {
		if text, ok := value.(string); value == nil || ok && strings.TrimSpace(text) == "" {
			return nil, fmt.Errorf("COLLECTION has a blank value at item %d", len(into)+1)
		}
		if len(into) >= 200 {
			return nil, fmt.Errorf("COLLECTION exceeds 200 entries; narrow source filters")
		}
		return append(into, value), nil
	}
	if depth >= 4 {
		return nil, fmt.Errorf("COLLECTION nesting exceeds four levels")
	}
	var err error
	for _, item := range list {
		if into, err = collectionItems(into, item, depth+1); err != nil {
			return nil, err
		}
	}
	return into, nil
}

// sumCollection adds the numbers of a collection; a caption or an Id is never
// an amount.
func sumCollection(value Value) (float64, error) {
	list, ok := value.([]Value)
	if !ok || len(list) > 200 {
		return 0, fmt.Errorf("SUM requires a bounded numeric collection")
	}
	total := 0.0
	for _, entry := range list {
		var amount Value = entry
		switch entry.(type) {
		case Record, map[string]Value:
			amount = fieldOf(entry, "value")
			if field := toText(fieldOf(entry, "criteriaField")); field != "" {
				if record := fieldOf(entry, "record"); record != nil {
					amount = fieldOf(record, field[strings.LastIndex(field, ".")+1:])
				}
			}
		}
		number, isNumber := plainNumber(amount)
		if !isNumber {
			return 0, fmt.Errorf("SUM requires finite numeric collection values")
		}
		total += number
	}
	return finiteNumber(total)
}

// --- places ---

func geolocation(latitude, longitude float64) (Value, error) {
	if latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 {
		return nil, fmt.Errorf("Invalid geolocation")
	}
	return Record{"latitude": latitude, "longitude": longitude}, nil
}

func (state *actionState) distance(first, second Value, unit string) (Value, error) {
	var at [2][2]float64
	for index, place := range []Value{first, second} {
		switch place.(type) {
		case Record, map[string]Value:
		default:
			return nil, fmt.Errorf("Invalid geolocation")
		}
		for side, name := range []string{"latitude", "longitude"} {
			number, err := state.formulaNumber(fieldOf(place, name))
			if err != nil {
				return nil, err
			}
			at[index][side] = number
		}
		if _, err := geolocation(at[index][0], at[index][1]); err != nil {
			return nil, err
		}
	}
	radians := func(degrees float64) float64 { return degrees * math.Pi / 180 }
	latitude, longitude := math.Sin(radians(at[1][0]-at[0][0])/2), math.Sin(radians(at[1][1]-at[0][1])/2)
	half := latitude*latitude + math.Cos(radians(at[0][0]))*math.Cos(radians(at[1][0]))*longitude*longitude
	kilometres := 6371.0088 * 2 * math.Atan2(math.Sqrt(half), math.Sqrt(1-half))
	switch strings.ToLower(unit) {
	case "km":
		return kilometres, nil
	case "mi":
		return kilometres / 1.609344, nil
	}
	return nil, fmt.Errorf("DISTANCE unit must be km or mi")
}
