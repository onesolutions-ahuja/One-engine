// Package formula is the shared pure formula helpers for generated
// handlers, one copy for every tenant. Generated code imports
// github.com/onesolutions-ahuja/One-engine/apps/go-runtime/formula
// instead of carrying its own copy. No data, permission or
// credential access lives here; that stays in the engine services.
// Moved from go-codegen FORMULA_GO (Agent 3 proposal, owner
// approved 2026-12-20); exported names unchanged.
package formula

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// Values carries page inputs, variables and record aliases by name.
type Values map[string]any

// Record is one object record, field apiName -> value.
type Record map[string]any

// Get reads a dotted reference path from values; missing reads as nil.
func Get(values Values, path ...string) any {
	var current any = map[string]any(values)
	for _, part := range path {
		record, ok := current.(map[string]any)
		if !ok {
			if typed, ok := current.(Record); ok {
				record = map[string]any(typed)
			} else {
				return nil
			}
		}
		next, found := record[part]
		if !found {
			// Formulas match names in any case, as on the page.
			for name, value := range record {
				if strings.EqualFold(name, part) {
					next = value
					break
				}
			}
		}
		current = next
	}
	return current
}

// Bool reads a value as a formula boolean.
func Bool(value any) bool {
	switch typed := value.(type) {
	case bool:
		return typed
	case nil:
		return false
	case string:
		return typed != "" && !strings.EqualFold(typed, "false")
	default:
		return Number(value) != 0
	}
}

// Number reads a value as a formula number; blank reads as zero.
func Number(value any) float64 {
	switch typed := value.(type) {
	case float64:
		return typed
	case int:
		return float64(typed)
	case int64:
		return float64(typed)
	case bool:
		if typed {
			return 1
		}
		return 0
	case string:
		number, _ := strconv.ParseFloat(strings.TrimSpace(typed), 64)
		return number
	default:
		return 0
	}
}

// Int reads a value as a whole number.
func Int(value any) int { return int(Number(value)) }

// TextValue reads a value as display text.
func TextValue(value any) string {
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
	default:
		return fmt.Sprint(typed)
	}
}

// Records reads a collection value as records for FOREACH.
func Records(value any) []Record {
	switch typed := value.(type) {
	case []Record:
		return typed
	case []any:
		records := make([]Record, 0, len(typed))
		for _, item := range typed {
			if record, ok := item.(map[string]any); ok {
				records = append(records, Record(record))
			} else {
				records = append(records, Record{"Value": item})
			}
		}
		return records
	default:
		return nil
	}
}

func Add(left, right any) any      { return Number(left) + Number(right) }
func Subtract(left, right any) any { return Number(left) - Number(right) }
func Multiply(left, right any) any { return Number(left) * Number(right) }
func Divide(left, right any) any {
	if Number(right) == 0 {
		return nil
	}
	return Number(left) / Number(right)
}
func Mod(left, right any) any {
	if Number(right) == 0 {
		return nil
	}
	return math.Mod(Number(left), Number(right))
}
func Power(left, right any) any  { return math.Pow(Number(left), Number(right)) }
func Concat(left, right any) any { return TextValue(left) + TextValue(right) }
func Negate(value any) any       { return -Number(value) }
func Not(value any) any          { return !Bool(value) }
func And(args ...any) any {
	for _, arg := range args {
		if !Bool(arg) {
			return false
		}
	}
	return true
}
func Or(args ...any) any {
	for _, arg := range args {
		if Bool(arg) {
			return true
		}
	}
	return false
}
func Equal(left, right any) any {
	return TextValue(left) == TextValue(right) || Number(left) == Number(right) && left != nil && right != nil
}
func NotEqual(left, right any) any    { return !Bool(Equal(left, right)) }
func Less(left, right any) any        { return Number(left) < Number(right) }
func LessOrEqual(left, right any) any { return Number(left) <= Number(right) }
func Greater(left, right any) any     { return Number(left) > Number(right) }
func GreaterOrEqual(left, right any) any {
	return Number(left) >= Number(right)
}

// IfElse is lazy IF: only the taken branch runs.
func IfElse(condition any, then, otherwise func() any) any {
	if Bool(condition) {
		return then()
	}
	return otherwise()
}

// FirstRecord returns the first record, or nil.
func FirstRecord(value any) any {
	records := Records(value)
	if len(records) == 0 {
		return nil
	}
	return records[0]
}

// StartsWith / EndsWith are decision comparisons.
func StartsWith(left, right any) bool {
	text, prefix := TextValue(left), TextValue(right)
	return len(text) >= len(prefix) && text[:len(prefix)] == prefix
}

func EndsWith(left, right any) bool {
	text, suffix := TextValue(left), TextValue(right)
	return len(text) >= len(suffix) && text[len(text)-len(suffix):] == suffix
}

// RecordMaps converts a collection value to record field maps.
func RecordMaps(value any) []map[string]any {
	records := Records(value)
	maps := make([]map[string]any, 0, len(records))
	for _, record := range records {
		fields := map[string]any{}
		for key, fieldValue := range record {
			if key != "Id" {
				fields[key] = fieldValue
			}
		}
		maps = append(maps, fields)
	}
	return maps
}

// SortRecords copies and sorts records by one field (nulls last).
func SortRecords(value any, field string, descending bool) []Record {
	records := append([]Record{}, Records(value)...)
	sort.SliceStable(records, func(i, j int) bool {
		left, right := records[i][field], records[j][field]
		if left == nil {
			return false
		}
		if right == nil {
			return true
		}
		less := Number(left) < Number(right)
		if _, isText := left.(string); isText {
			less = TextValue(left) < TextValue(right)
		}
		if descending {
			return !less
		}
		return less
	})
	return records
}

// TransformRecords maps source fields to target fields per record.
func TransformRecords(value any, mappings map[string]string) []Record {
	out := []Record{}
	for _, record := range Records(value) {
		target := Record{}
		for sourceField, targetField := range mappings {
			target[targetField] = record[sourceField]
		}
		out = append(out, target)
	}
	return out
}

// ParseJSONValue extracts one scalar at a dotted/indexed JSON path.
func ParseJSONValue(source any, path string) any {
	var document any
	if err := json.Unmarshal([]byte(TextValue(source)), &document); err != nil {
		return nil
	}
	current := document
	for _, token := range strings.FieldsFunc(path, func(r rune) bool {
		return r == '.' || r == '[' || r == ']'
	}) {
		switch node := current.(type) {
		case map[string]any:
			current = node[token]
		case []any:
			index := Int(token)
			if index < 0 || index >= len(node) {
				return nil
			}
			current = node[index]
		default:
			return nil
		}
	}
	return current
}

// Collection flattens COLLECTION items into one list (max 200, as the
// runtime bounds it).
func Collection(items ...any) any {
	flat := []any{}
	var appendItem func(value any, depth int)
	appendItem = func(value any, depth int) {
		if nested, ok := value.([]any); ok && depth < 4 {
			for _, item := range nested {
				appendItem(item, depth+1)
			}
			return
		}
		if len(flat) < 200 {
			flat = append(flat, value)
		}
	}
	for _, item := range items {
		appendItem(item, 0)
	}
	return flat
}

// Table projects named fields from authorised rows already in values.
func Table(source any, columns ...string) any {
	records := Records(source)
	rows := make([]any, 0, len(records))
	for _, record := range records {
		row := map[string]any{}
		for _, column := range columns {
			row[column] = record[column]
		}
		rows = append(rows, row)
	}
	return rows
}

// SetState writes one STATE(key, value) into the page state values and
// returns the state map for the result, so the shell can persist it.
func SetState(values Values, key string, value any) any {
	state, _ := values["state"].(map[string]any)
	if state == nil {
		state = map[string]any{}
		values["state"] = state
	}
	state[key] = value
	return state
}

// RepeatLimit clamps REPEAT max times like the runtime (1..200).
func RepeatLimit(value any) int {
	limit := Int(value)
	if limit < 1 {
		limit = 1
	}
	if limit > 200 {
		limit = 200
	}
	return limit
}

// ---- pure formula functions (stub semantics; runtime copies the
// App Studio runtime exactly) ---------------------------------------------

func arg(args []any, index int) any {
	if index < len(args) {
		return args[index]
	}
	return nil
}

func IfError(args ...any) any {
	if arg(args, 0) == nil {
		return arg(args, 1)
	}
	return arg(args, 0)
}
func IsBlank(args ...any) any { return TextValue(arg(args, 0)) == "" }
func IsNull(args ...any) any  { return arg(args, 0) == nil }
func IsNumber(args ...any) any {
	_, err := strconv.ParseFloat(TextValue(arg(args, 0)), 64)
	return err == nil
}
func BlankValue(args ...any) any {
	if Bool(IsBlank(arg(args, 0))) {
		return arg(args, 1)
	}
	return arg(args, 0)
}
func NullValue(args ...any) any {
	if arg(args, 0) == nil {
		return arg(args, 1)
	}
	return arg(args, 0)
}
func Text(args ...any) any   { return TextValue(arg(args, 0)) }
func Format(args ...any) any { return TextValue(arg(args, 0)) }
func Value(args ...any) any  { return Number(arg(args, 0)) }
func Len(args ...any) any    { return float64(len([]rune(TextValue(arg(args, 0))))) }
func Char(args ...any) any   { return string(rune(Int(arg(args, 0)))) }
func Sum(args ...any) any {
	total := 0.0
	for _, value := range args {
		total += Number(value)
	}
	return total
}
func Lower(args ...any) any { return strings.ToLower(TextValue(arg(args, 0))) }
func Upper(args ...any) any { return strings.ToUpper(TextValue(arg(args, 0))) }
func Proper(args ...any) any {
	words := strings.Fields(TextValue(arg(args, 0)))
	for i, word := range words {
		runes := []rune(strings.ToLower(word))
		if len(runes) > 0 {
			runes[0] = unicode.ToUpper(runes[0])
		}
		words[i] = string(runes)
	}
	return strings.Join(words, " ")
}
func Left(args ...any) any {
	runes := []rune(TextValue(arg(args, 0)))
	count := Int(arg(args, 1))
	if count > len(runes) {
		count = len(runes)
	}
	if count < 0 {
		count = 0
	}
	return string(runes[:count])
}
func Right(args ...any) any {
	runes := []rune(TextValue(arg(args, 0)))
	count := Int(arg(args, 1))
	if count > len(runes) {
		count = len(runes)
	}
	if count < 0 {
		count = 0
	}
	return string(runes[len(runes)-count:])
}
func Mid(args ...any) any {
	runes := []rune(TextValue(arg(args, 0)))
	start := Int(arg(args, 1)) - 1
	if start < 0 {
		start = 0
	}
	if start > len(runes) {
		return ""
	}
	end := start + Int(arg(args, 2))
	if end > len(runes) {
		end = len(runes)
	}
	return string(runes[start:end])
}
func Find(args ...any) any {
	index := strings.Index(TextValue(arg(args, 1)), TextValue(arg(args, 0)))
	if index < 0 {
		return nil
	}
	return float64(index + 1)
}
func Substitute(args ...any) any {
	return strings.ReplaceAll(TextValue(arg(args, 0)), TextValue(arg(args, 1)), TextValue(arg(args, 2)))
}
func Trim(args ...any) any { return strings.TrimSpace(TextValue(arg(args, 0))) }
func Lpad(args ...any) any {
	text := TextValue(arg(args, 0))
	pad := TextValue(arg(args, 2))
	if pad == "" {
		pad = " "
	}
	for len([]rune(text)) < Int(arg(args, 1)) {
		text = pad + text
	}
	return text
}
func Rpad(args ...any) any {
	text := TextValue(arg(args, 0))
	pad := TextValue(arg(args, 2))
	if pad == "" {
		pad = " "
	}
	for len([]rune(text)) < Int(arg(args, 1)) {
		text += pad
	}
	return text
}
func ConcatAll(args ...any) any {
	var builder strings.Builder
	for _, value := range args {
		builder.WriteString(TextValue(value))
	}
	return builder.String()
}
func IntValue(args ...any) any { return math.Trunc(Number(arg(args, 0))) }
func Abs(args ...any) any      { return math.Abs(Number(arg(args, 0))) }
func Floor(args ...any) any    { return math.Floor(Number(arg(args, 0))) }
func Ceiling(args ...any) any  { return math.Ceil(Number(arg(args, 0))) }
func ModFn(args ...any) any    { return Mod(arg(args, 0), arg(args, 1)) }
func RandBetween(args ...any) any {
	// Deterministic stub: the runtime supplies real randomness.
	return Number(arg(args, 0))
}
func Contains(args ...any) any {
	return strings.Contains(TextValue(arg(args, 0)), TextValue(arg(args, 1)))
}
func Begins(args ...any) any {
	return strings.HasPrefix(TextValue(arg(args, 0)), TextValue(arg(args, 1)))
}
func IsPickVal(args ...any) any { return Equal(arg(args, 0), arg(args, 1)) }
func Includes(args ...any) any  { return Contains(args...) }
func Round(args ...any) any {
	places := math.Pow(10, Number(arg(args, 1)))
	return math.Round(Number(arg(args, 0))*places) / places
}
func RoundUp(args ...any) any {
	places := math.Pow(10, Number(arg(args, 1)))
	return math.Ceil(Number(arg(args, 0))*places) / places
}
func RoundDown(args ...any) any {
	places := math.Pow(10, Number(arg(args, 1)))
	return math.Floor(Number(arg(args, 0))*places) / places
}
func Min(args ...any) any {
	best := Number(arg(args, 0))
	for _, value := range args[1:] {
		best = math.Min(best, Number(value))
	}
	return best
}
func Max(args ...any) any {
	best := Number(arg(args, 0))
	for _, value := range args[1:] {
		best = math.Max(best, Number(value))
	}
	return best
}
func Today(args ...any) any { return time.Now().Format("2006-01-02") }
func Now(args ...any) any   { return time.Now().Format(time.RFC3339) }
func Date(args ...any) any {
	return fmt.Sprintf("%04d-%02d-%02d", Int(arg(args, 0)), Int(arg(args, 1)), Int(arg(args, 2)))
}
func DateValue(args ...any) any { return TextValue(arg(args, 0)) }
func TimeValue(args ...any) any { return TextValue(arg(args, 0)) }
func TimeNow(args ...any) any   { return time.Now().Format("15:04:05") }
func parseDay(value any) time.Time {
	day, _ := time.Parse("2006-01-02", TextValue(value))
	return day
}
func Day(args ...any) any     { return float64(parseDay(arg(args, 0)).Day()) }
func Month(args ...any) any   { return float64(int(parseDay(arg(args, 0)).Month())) }
func Year(args ...any) any    { return float64(parseDay(arg(args, 0)).Year()) }
func Hour(args ...any) any    { return float64(time.Now().Hour()) }
func Minute(args ...any) any  { return float64(time.Now().Minute()) }
func Second(args ...any) any  { return float64(time.Now().Second()) }
func Weekday(args ...any) any { return float64(int(parseDay(arg(args, 0)).Weekday())) }
func AddDays(args ...any) any {
	return parseDay(arg(args, 0)).AddDate(0, 0, Int(arg(args, 1))).Format("2006-01-02")
}
func AddMonths(args ...any) any {
	return parseDay(arg(args, 0)).AddDate(0, Int(arg(args, 1)), 0).Format("2006-01-02")
}
