package engine

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

// The live UI's record lists, question for question as the main server
// answers them (listRecordsFor in server.ts, listInScope in record-engine.ts,
// QueryBuilder.ts): filters with their own logic, search, saved views,
// related lists, sorting and paging from the last row seen.

type listFilter struct {
	field, operator string
	text            string
	texts           []string // operator "in"
	many            bool
}

type listCursor struct {
	Field     *string `json:"field"`
	Direction string  `json:"direction"`
	Value     *string `json:"value"`
	ID        string  `json:"id"`
}

type listQuestion struct {
	limit, offset            int
	search                   string
	prefix                   bool
	filterField, filterValue *string
	filterOperator           string
	relatedField, relatedID  *string
	sortField, sortDirection string
	filters                  []listFilter
	logic, scope             string
	cursor                   *listCursor
	totals                   *listTotals // the totals over these records instead of the records
}

// listTotals: SUM, COUNT, MIN and MAX over every record of a list, in all or
// per group of one or more fields (RecordEngine.aggregate), for the reports.
type listTotals struct {
	columns []liveColumn
	groups  []liveGroup
	overall []any
	rows    []liveTotalRow
}

// listField is one field a list may filter or sort by, as SQL.
type listField struct {
	api, dataType, kind string // kind: a roll-up's is its source's
	value, text         string
	formula, returns    string
	lookup              string // a field of the record this lookup points at
	table, access       string
}

var (
	listOperators   = wordSet("eq ne lt lte gt gte contains startsWith matches includes excludes in isBlank isNotBlank")
	listText        = wordSet("text email phone url picklist")
	listUnusable    = wordSet("formula geolocation address encryptedtext")
	listCasts       = map[string]string{"number": "numeric", "currency": "numeric", "percent": "numeric", "date": "date", "datetime": "timestamptz", "boolean": "boolean"}
	listComparisons = map[string]string{"eq": "=", "ne": "<>", "lt": "<", "lte": "<=", "gt": ">", "gte": ">="}
	listNumber      = regexp.MustCompile(`^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$`)
	listLogicToken  = regexp.MustCompile(`(?i)\d+|AND|OR|\(|\)`)
	searchWord      = regexp.MustCompile(`[\p{L}\p{N}]+`)
	searchOperators = regexp.MustCompile(`(?i)(^|[\s"])-|(^|[\s"])or([\s"]|$)`)
	listPeriods     = func() map[string][2]string {
		today := "(now() AT TIME ZONE 'UTC')::date"
		start := func(unit string) string { return "date_trunc('" + unit + "', now() AT TIME ZONE 'UTC')::date" }
		periods := map[string][2]string{"@yesterday": {today + " - 1", today}, "@today": {today, today + " + 1"}, "@tomorrow": {today + " + 1", today + " + 2"}}
		for unit, length := range map[string]string{"week": "7 days", "month": "1 month", "year": "1 year"} {
			step := " interval '" + length + "'"
			periods["@last_"+unit] = [2]string{start(unit) + " -" + step, start(unit)}
			periods["@this_"+unit] = [2]string{start(unit), start(unit) + " +" + step}
			periods["@next_"+unit] = [2]string{start(unit) + " +" + step, start(unit) + " +" + step + " +" + step}
		}
		return periods
	}()
)

func parseListFilters(raw string) ([]listFilter, error) {
	var items []map[string]any
	if json.Unmarshal([]byte(raw), &items) != nil || items == nil || len(items) > 20 {
		return nil, uiInvalid("Invalid record filters")
	}
	filters := make([]listFilter, 0, len(items))
	for _, item := range items {
		filter := listFilter{}
		filter.field, _ = item["field"].(string)
		filter.operator, _ = item["operator"].(string)
		valid := uiFieldPattern.MatchString(filter.field) && listOperators[filter.operator]
		switch value := item["value"].(type) {
		case string:
			filter.text = value
		case []any:
			filter.many = true
			for _, one := range value {
				text, isText := one.(string)
				valid = valid && isText
				filter.texts = append(filter.texts, text)
			}
		default:
			valid = false
		}
		if !valid {
			return nil, uiInvalid("Invalid record filter")
		}
		if (filter.operator == "isBlank" || filter.operator == "isNotBlank") && (filter.many || filter.text != "") {
			return nil, uiInvalid("Blank filters require an empty value")
		}
		filters = append(filters, filter)
	}
	return filters, nil
}

func parseListQuestion(query url.Values) (*listQuestion, error) {
	question := &listQuestion{limit: 50, filterOperator: "Equals"}
	last := func(name string) (string, bool) {
		values, ok := query[name]
		if !ok || len(values) == 0 {
			return "", false
		}
		return values[len(values)-1], true
	}
	pointer := func(name string) *string {
		if text, ok := last(name); ok {
			return &text
		}
		return nil
	}
	number := func(name string, into *int) bool {
		text, ok := last(name)
		if !ok {
			return true
		}
		value, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
		if strings.TrimSpace(text) == "" {
			value, err = 0, nil
		}
		*into = int(value)
		return err == nil && value == float64(*into)
	}
	if !number("limit", &question.limit) || !number("offset", &question.offset) || question.limit < 1 || question.offset < 0 {
		return nil, uiInvalid("Invalid pagination")
	}
	if mode, ok := last("searchPrefix"); ok {
		if mode != "1" {
			return nil, uiInvalid("Invalid search mode")
		}
		question.prefix = true
	}
	direction, _ := last("sortDirection")
	question.sortDirection = strings.ToLower(direction)
	if _, given := last("sortDirection"); given && question.sortDirection != "asc" && question.sortDirection != "desc" {
		return nil, uiInvalid("Invalid sort direction")
	}
	if operator, ok := last("filterOperator"); ok {
		question.filterOperator = operator
	}
	if !slices.Contains([]string{"Equals", "Includes", "Excludes"}, question.filterOperator) {
		return nil, uiInvalid("Invalid record list filter operator")
	}
	question.search, _ = last("search")
	question.filterField, question.filterValue = pointer("filterField"), pointer("filterValue")
	question.relatedField, question.relatedID = pointer("relatedField"), pointer("relatedId")
	question.sortField, _ = last("sortField")
	filters, hasFilters := last("filters")
	logic, hasLogic := last("filterLogic")
	cursor, hasCursor := last("cursor")
	if (question.filterField == nil) != (question.filterValue == nil) || utf16Length(question.search) > 256 ||
		question.filterValue != nil && utf16Length(*question.filterValue) > 2000 ||
		utf16Length(filters) > 12000 || utf16Length(logic) > 256 || len(cursor) > 2048 {
		return nil, uiInvalid("Invalid record list query")
	}
	if hasFilters {
		var err error
		if question.filters, err = parseListFilters(filters); err != nil {
			return nil, err
		}
	}
	if question.logic = logic; hasLogic && len(question.filters) == 0 {
		return nil, uiInvalid("Filter logic requires filters")
	}
	if hasCursor {
		raw, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(cursor, "="))
		question.cursor = &listCursor{}
		if err != nil || json.Unmarshal(raw, question.cursor) != nil || !uuidPattern.MatchString(question.cursor.ID) ||
			question.cursor.Field != nil && !uiNamePattern.MatchString(*question.cursor.Field) ||
			question.cursor.Direction != "asc" && question.cursor.Direction != "desc" ||
			question.cursor.Value != nil && utf16Length(*question.cursor.Value) > 512 {
			return nil, uiInvalid("Invalid record cursor")
		}
	}
	return question, nil
}

func encodeListCursor(cursor listCursor) string {
	encoded, _ := json.Marshal(cursor)
	return base64.RawURLEncoding.EncodeToString(encoded)
}

// joinLogic places the conditions in "1 AND (2 OR 3)" (parseFilterLogic).
func joinLogic(logic string, conditions []string) (string, error) {
	invalid := uiInvalid("Invalid record filter logic")
	if strings.TrimSpace(logic) == "" {
		return "(" + strings.Join(conditions, ") AND (") + ")", nil
	}
	tokens := listLogicToken.FindAllString(logic, -1)
	squeezed := strings.Map(func(char rune) rune {
		if unicode.IsSpace(char) {
			return -1
		}
		return char
	}, logic)
	if !strings.EqualFold(strings.Join(tokens, ""), squeezed) {
		return "", invalid
	}
	at, used := 0, map[int]bool{}
	next := func(word string) bool { return at < len(tokens) && strings.EqualFold(tokens[at], word) }
	var either func() (string, error)
	one := func() (string, error) {
		if at >= len(tokens) {
			return "", uiInvalid("Invalid record filter reference")
		}
		token := tokens[at]
		at++
		if token == "(" {
			inner, err := either()
			if err != nil {
				return "", err
			}
			if !next(")") {
				return "", invalid
			}
			at++
			return "(" + inner + ")", nil
		}
		index, err := strconv.Atoi(token)
		if err != nil || index < 1 || index > len(conditions) {
			return "", uiInvalid("Invalid record filter reference")
		}
		if used[index] {
			return "", uiInvalid("Duplicate record filter reference")
		}
		used[index] = true
		return "(" + conditions[index-1] + ")", nil
	}
	chain := func(word string, part func() (string, error)) (string, error) {
		left, err := part()
		for err == nil && next(word) {
			at++
			var right string
			if right, err = part(); err == nil {
				left = "(" + left + " " + word + " " + right + ")"
			}
		}
		return left, err
	}
	either = func() (string, error) {
		return chain("OR", func() (string, error) { return chain("AND", one) })
	}
	joined, err := either()
	if err == nil && (at != len(tokens) || len(used) != len(conditions)) {
		err = invalid
	}
	return joined, err
}

// listCondition is one filter as SQL over md_records r and its values
// (compileRecordFilters).
func listCondition(builder *sqlBuilder, filter listFilter, fields map[string]*listField, sessionTenant string) (string, error) {
	blankTest := filter.operator == "isBlank" || filter.operator == "isNotBlank"
	if filter.field == "Id" {
		id := "r.id"
		if own := fields["Id"]; own != nil {
			id = own.value
		}
		switch {
		case blankTest:
			return strconv.FormatBool(filter.operator == "isNotBlank"), nil
		case filter.operator == "eq" || filter.operator == "ne":
			if filter.many {
				return "", uiInvalid("Invalid record Id filter")
			}
			if !uuidPattern.MatchString(filter.text) {
				return strconv.FormatBool(filter.operator == "ne"), nil
			}
			return id + " " + listComparisons[filter.operator] + " " + builder.bind(filter.text) + "::uuid", nil
		case filter.operator == "in":
			if len(filter.texts) == 0 || len(filter.texts) > 100 || slices.ContainsFunc(filter.texts, func(text string) bool { return !uuidPattern.MatchString(text) }) {
				return "", uiInvalid("Invalid record Id filter")
			}
			return id + " = ANY(" + builder.bind(filter.texts) + "::uuid[])", nil
		}
		return "", uiInvalid("Unsupported record Id filter operator")
	}
	field := fields[filter.field]
	if field == nil || field.value == "" && field.dataType != "formula" {
		return "", uiInvalid("Invalid list field")
	}
	if field.lookup != "" {
		related := *field
		related.lookup = ""
		inner, err := listCondition(builder, listFilter{field: field.api, operator: filter.operator, text: filter.text, texts: filter.texts, many: filter.many},
			map[string]*listField{field.api: &related}, sessionTenant)
		if err != nil {
			return "", err
		}
		// The multi-select test names the record: here it is the related one.
		inner = strings.ReplaceAll(inner, "r.", "rel.")
		return fmt.Sprintf(`EXISTS (SELECT 1 FROM md_records rel JOIN %q rv ON rv.tenant_id = rel.tenant_id AND rv.id = rel.id
  WHERE rel.tenant_id = r.tenant_id AND rel.id = %s AND rel.is_deleted = false AND rv.is_deleted = false AND %s AND (%s))`,
			field.table, field.lookup, field.access, inner), nil
	}
	if field.dataType == "formula" && listCasts[strings.ToLower(field.returns)] == "numeric" && field.formula != "" {
		formula, ok := numericFormulaSQL(field.formula, fields)
		if !ok {
			return "", uiInvalid("Invalid list field")
		}
		if blankTest {
			return "(" + formula + ") IS " + map[bool]string{true: "", false: "NOT "}[filter.operator == "isBlank"] + "NULL", nil
		}
		comparison := listComparisons[filter.operator]
		if comparison == "" || filter.many || !listNumber.MatchString(filter.text) {
			return "", uiInvalid("Invalid numeric list filter")
		}
		return "COALESCE((" + formula + ") " + comparison + " " + builder.bind(filter.text) + "::numeric, FALSE)", nil
	}
	if listUnusable[field.dataType] {
		return "", uiInvalid("Invalid list field")
	}
	cast := listCasts[field.kind]
	not := func(condition string) string { return "NOT COALESCE((" + condition + "), FALSE)" }
	if blankTest {
		filled := "COALESCE(" + field.text + ", '') <> ''"
		if filter.operator == "isBlank" {
			return not(filled), nil
		}
		return filled, nil
	}
	period, relative := listPeriods[filter.text]
	dated := cast == "date" || cast == "timestamptz"
	if !filter.many && strings.HasPrefix(filter.text, "@") && dated && !relative {
		return "", uiInvalid("Invalid relative date filter")
	}
	if !filter.many && dated && (relative || wholeDayText.MatchString(filter.text)) {
		// A plain day, or "this week", is a whole period in UTC.
		if listComparisons[filter.operator] == "" {
			return "", uiInvalid("Invalid date filter operator")
		}
		if !relative {
			day := builder.bind(filter.text) + "::date"
			period = [2]string{day, "(" + day + " + 1)"}
		}
		edge := func(sql string) string {
			if cast == "timestamptz" {
				return "(" + sql + ")::timestamp AT TIME ZONE 'UTC'"
			}
			return "(" + sql + ")::date"
		}
		start, end := edge(period[0]), edge(period[1])
		within := field.value + " >= " + start + " AND " + field.value + " < " + end
		return map[string]string{"eq": within, "ne": not(within), "lt": field.value + " < " + start, "lte": field.value + " < " + end,
			"gt": field.value + " >= " + end, "gte": field.value + " >= " + start}[filter.operator], nil
	}
	if relative && cast != "" {
		return "", uiInvalid("Relative dates require a date field")
	}
	if filter.operator == "in" {
		if !filter.many || len(filter.texts) == 0 || len(filter.texts) > 100 ||
			slices.ContainsFunc(filter.texts, func(text string) bool { return utf16Length(text) > 512 }) {
			return "", uiInvalid("Invalid IN filter values")
		}
		if cast != "" {
			return field.value + " = ANY(" + builder.bind(filter.texts) + "::text[]::" + cast + "[])", nil
		}
		return field.text + " = ANY(" + builder.bind(filter.texts) + "::text[])", nil
	}
	if filter.many || utf16Length(filter.text) > 2000 {
		return "", uiInvalid("Invalid record filter value")
	}
	switch filter.operator {
	case "includes", "excludes":
		if field.dataType != "multipicklist" {
			return "", uiInvalid("Includes requires a multi-select picklist")
		}
		wanted, valid := multiValues(filter.text)
		if !valid {
			return "", uiInvalid("Invalid multi-select filter values")
		}
		return multiMembership(builder, field.api, wanted, filter.operator == "includes"), nil
	case "matches", "contains", "startsWith":
		if !listText[field.dataType] {
			if filter.operator == "matches" {
				return "", uiInvalid("Wildcard criteria require a text field")
			}
			return "", uiInvalid("Text operators require a text field")
		}
		if filter.operator == "matches" {
			condition := field.text + " ILIKE " + builder.bind(excelWildcardToLike(filter.text)) + " ESCAPE '~'"
			if strings.ContainsAny(filter.text, "*?") {
				condition += " AND " + field.text + " <> ''"
			}
			return condition, nil
		}
		pattern := strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(filter.text) + "%"
		if filter.operator == "contains" {
			pattern = "%" + pattern
		}
		return field.text + " ILIKE " + builder.bind(pattern) + ` ESCAPE '\'`, nil
	}
	comparison := " " + strings.Replace(listComparisons[filter.operator], "<>", "=", 1) + " " + builder.bind(filter.text)
	condition := field.text + comparison + "::text"
	if cast != "" {
		condition = field.value + comparison + "::" + cast
	}
	if filter.operator == "ne" {
		return not(condition), nil
	}
	return condition, nil
}

func multiValues(text string) ([]string, bool) {
	values := strings.Split(text, ";")
	seen := map[string]bool{}
	for _, value := range values {
		if value == "" || utf16Length(value) > 512 || seen[value] {
			return nil, false
		}
		seen[value] = true
	}
	return values, len(values) <= 200
}

func multiMembership(builder *sqlBuilder, field string, wanted []string, includes bool) string {
	condition := `COALESCE((SELECT array_agg(mv.value ORDER BY mv.sort_order) FROM md_record_multi_values mv
  WHERE mv.tenant_id = r.tenant_id AND mv.record_id = r.id AND mv.object_api = r.object_api AND mv.field_api = ` + builder.bind(field) +
		`), ARRAY[]::text[]) @> ` + builder.bind(wanted) + "::text[]"
	if includes {
		return condition
	}
	return "NOT (" + condition + ")"
}

var formulaPart = regexp.MustCompile(`\s+|[0-9]+(?:\.[0-9]+)?|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?|[-+*/(),]`)

// numericFormulaSQL: a simple number formula over the record's own numbers
// (stock = opening + bought - sold) as SQL, so a list can filter by it.
func numericFormulaSQL(expression string, fields map[string]*listField) (sql string, ok bool) {
	parts := formulaPart.FindAllString(expression, -1)
	if strings.Join(parts, "") != expression {
		return "", false
	}
	var tokens []string
	for _, part := range parts {
		if strings.TrimSpace(part) != "" {
			tokens = append(tokens, part)
		}
	}
	at, failed := 0, false
	peek := func() string {
		if at < len(tokens) {
			return tokens[at]
		}
		return ""
	}
	take := func(want string) string {
		token := peek()
		if token == "" || want != "" && token != want {
			failed = true
		}
		at++
		return token
	}
	var sum func() string
	arguments := func() []string {
		take("(")
		list := []string{sum()}
		for !failed && peek() == "," {
			at++
			list = append(list, sum())
		}
		take(")")
		return list
	}
	var primary func() string
	primary = func() string {
		if failed {
			return ""
		}
		token := take("")
		if failed {
			return ""
		}
		switch {
		case token == "-":
			return "(-" + primary() + ")"
		case token == "(":
			inner := sum()
			take(")")
			return "(" + inner + ")"
		case token[0] >= '0' && token[0] <= '9':
			return token + "::numeric"
		}
		if peek() == "(" {
			values := arguments()
			switch name := strings.ToUpper(token); {
			case name == "BLANKVALUE" && len(values) == 2:
				return "COALESCE(" + values[0] + ", " + values[1] + ")"
			case name == "ROUND" && len(values) == 1:
				return "ROUND(" + values[0] + ", 0)"
			case name == "ROUND" && len(values) == 2:
				return "ROUND(" + values[0] + ", (" + values[1] + ")::integer)"
			case name == "ABS" && len(values) == 1:
				return "ABS(" + values[0] + ")"
			case name == "MIN" && len(values) >= 2:
				return "LEAST(" + strings.Join(values, ", ") + ")"
			case name == "MAX" && len(values) >= 2:
				return "GREATEST(" + strings.Join(values, ", ") + ")"
			}
			failed = true
			return ""
		}
		scope, name, dotted := strings.Cut(token, ".")
		if !dotted {
			name = scope
		}
		field := fields[name]
		if dotted && fields[scope] != nil || field == nil || field.lookup != "" || listCasts[field.kind] != "numeric" || field.value == "" {
			failed = true
			return ""
		}
		return field.value
	}
	term := func() string {
		left := primary()
		for !failed && (peek() == "*" || peek() == "/") {
			operator := take("")
			right := primary()
			if operator == "/" {
				right = "NULLIF(" + right + ", 0)"
			}
			left = "(" + left + " " + operator + " " + right + ")"
		}
		return left
	}
	sum = func() string {
		left := term()
		for !failed && (peek() == "+" || peek() == "-") {
			operator := take("")
			left = "(" + left + " " + operator + " " + term() + ")"
		}
		return left
	}
	sql = sum()
	return sql, !failed && at == len(tokens)
}

var formulaName = regexp.MustCompile(`[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?`)
var formulaWord = regexp.MustCompile(`(?i)^(BLANKVALUE|ROUND|ABS|MIN|MAX|TRUE|FALSE|NULL)$`)

func formulaSources(expression string) []string {
	var names []string
	for _, token := range formulaName.FindAllString(expression, -1) {
		if !formulaWord.MatchString(token) {
			if _, name, dotted := strings.Cut(token, "."); dotted {
				token = name
			}
			names = append(names, token)
		}
	}
	return names
}

// typedExpression reads a field as the type its data type compares as, also
// when it is stored as text (nativeTypedValueSql).
func (native *nativeObject) typedExpression(field, cast string) string {
	expression, meta, _ := native.fieldExpression(field)
	if cast == "" || meta.sqlType == cast {
		return expression
	}
	text, _ := native.textExpression(field)
	switch cast {
	case "date", "timestamptz":
		return `(CASE WHEN ` + text + ` ~ '^\d{4}-\d{2}-\d{2}' THEN (` + text + `)::` + cast + ` END)`
	case "numeric":
		return `(CASE WHEN ` + text + ` ~ '^\s*-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*\Z' THEN (` + text + `)::numeric END)`
	}
	return `(CASE WHEN lower(` + text + `) IN ('true','false','t','f') THEN (` + text + `)::boolean END)`
}

// recordSearch searches the records' own text fields through their text indexes, as the main
// server does (native-object-query.ts, recordSearchSql).
func (native *nativeObject) recordSearch(searched [][2]string, search string, prefix bool, query string, builder *sqlBuilder) (matches, score string) {
	found, words := searchWord.FindAllString(search, -1), []string{}
	if len(found) == 0 {
		return query + " IS NULL", "NULL::real"
	}
	if prefix || !searchOperators.MatchString(search) {
		for _, word := range found[:min(len(found), 12)] {
			words = append(words, builder.bind("%"+word+"%")+"::text")
		}
	}
	matched, scores := []string{}, []string{}
	for _, field := range searched {
		meta, known := native.fields[field[0]]
		if !known || len(field[1]) != 1 || !strings.Contains("ABCD", field[1]) {
			continue
		}
		text := fmt.Sprintf(`(nr.extras->>'%s')`, field[0])
		if meta.columnName != "" {
			if text = fmt.Sprintf(`nr.%q`, meta.columnName); meta.sqlType != "text" {
				text += "::text"
			}
		}
		parts := []string{}
		for _, word := range words {
			parts = append(parts, text+" ILIKE "+word)
		}
		match := "(" + strings.Join(append(parts, "to_tsvector('simple', "+text+") @@ "+query), " AND ") + ")"
		matched = append(matched, match)
		scores = append(scores, "CASE WHEN "+match+" THEN ts_rank_cd(setweight(to_tsvector('simple', "+text+"), '"+field[1]+"'), "+query+") END")
	}
	if len(matched) == 0 {
		return query + " IS NULL", "NULL::real"
	}
	return "(" + strings.Join(matched, " OR ") + ")", "GREATEST(" + strings.Join(scores, ", ") + ")"
}

// listFields are the object's own fields as SQL.
func (core *engineCore) listFields(ctx context.Context, session Session, native *nativeObject, rules *objectRules) (map[string]*listField, error) {
	fields := map[string]*listField{}
	for _, api := range rules.order {
		rule := rules.fields[api]
		field := &listField{api: api, dataType: rule.dataType, kind: rule.dataType, formula: rule.formulaExpression, returns: rule.formulaReturnType}
		if rule.dataType == "rollup" {
			field.kind = ""
			source, err := core.loadObjectRules(ctx, session, rule.rollupChildObject, false)
			if err != nil {
				return nil, err
			}
			if source != nil && source.fields[rule.rollupSourceField] != nil {
				field.kind = source.fields[rule.rollupSourceField].dataType
			}
		}
		if _, known := native.fields[api]; known {
			field.value = native.typedExpression(api, listCasts[field.kind])
			field.text, _ = native.textExpression(api)
		}
		fields[api] = field
	}
	for name, column := range map[string]string{"CreatedDate": "r.created_at", "LastModifiedDate": "r.updated_at"} {
		if fields[name] == nil {
			fields[name] = &listField{api: name, dataType: "datetime", kind: "datetime", value: column, text: column + "::text"}
		}
	}
	return fields, nil
}

func (core *engineCore) listRecords(ctx context.Context, session Session, object string, question *listQuestion) (*QueryResult, error) {
	rules, err := core.loadObjectRules(ctx, session, object, false)
	if err != nil {
		return nil, err
	}
	if rules == nil {
		return nil, uiInvalid("Unknown object")
	}
	readable, err := core.readableFields(ctx, session, object, rules.order)
	if err != nil {
		return nil, err
	}
	native, err := core.nativeMetadata(ctx, session.tenantID, object)
	if err != nil {
		return nil, err
	}
	fields, err := core.listFields(ctx, session, native, rules)
	if err != nil {
		return nil, err
	}
	permissions := core.services.Permissions
	notReadable := &Error{Code: CodePermissionDenied, Message: "Field is not readable"}
	usable := func(name string) (*listField, error) {
		field := fields[name]
		if rules.fields[name] == nil || listUnusable[field.dataType] {
			return nil, uiInvalid("Invalid list field")
		}
		if !readable[name] {
			return nil, notReadable
		}
		return field, nil
	}
	builder := &sqlBuilder{}
	tenant, objectParam, user := builder.bind(session.tenantID), builder.bind(object), ""
	// Bound only where used: Postgres refuses a parameter nobody reads.
	person := func() string {
		if user == "" {
			user = builder.bind(session.userID)
		}
		return user
	}
	var where []string
	if (question.relatedField == nil) != (question.relatedID == nil) {
		return nil, uiInvalid("Related list requires both relationship field and parent record")
	}
	var sortBy *listField
	if question.sortField != "" {
		if sortBy, err = usable(question.sortField); err != nil {
			return nil, err
		}
	}
	if question.filterField != nil {
		field, err := usable(*question.filterField)
		if err != nil {
			return nil, err
		}
		multiple := question.filterOperator != "Equals"
		switch {
		case multiple && field.dataType != "multipicklist":
			return nil, uiInvalid("Invalid record list filter operator")
		case multiple:
			wanted, valid := multiValues(*question.filterValue)
			allowed, err := core.picklistValuesInternal(ctx, session, object, rules.fields[field.api])
			if err != nil {
				return nil, err
			}
			if !valid || slices.ContainsFunc(wanted, func(value string) bool { return !slices.Contains(allowed, value) }) {
				return nil, uiInvalid("Invalid multi-select list filter")
			}
			where = append(where, multiMembership(builder, field.api, wanted, question.filterOperator == "Includes"))
		case listCasts[field.dataType] == "numeric":
			if !listNumber.MatchString(*question.filterValue) {
				return nil, uiInvalid("Invalid numeric list filter")
			}
			where = append(where, field.value+" = "+builder.bind(*question.filterValue)+"::numeric")
		default:
			where = append(where, field.text+" = "+builder.bind(*question.filterValue)+"::text")
		}
	} else if question.filterOperator != "Equals" {
		return nil, uiInvalid("Invalid record list filter operator")
	}
	if question.relatedField != nil {
		field := fields[*question.relatedField]
		if rules.fields[*question.relatedField] == nil || field.dataType != "reference" || !uuidPattern.MatchString(*question.relatedID) {
			return nil, uiInvalid("Invalid related-list relationship")
		}
		if !readable[field.api] {
			return nil, notReadable
		}
		parent := rules.fields[field.api].relatedObject
		if err := permissions.Require(ctx, session, parent, PermissionRead); err != nil {
			return nil, err
		}
		if err := permissions.RequireRecord(ctx, session, parent, *question.relatedID, PermissionRead); err != nil {
			return nil, err
		}
		where = append(where, field.text+" = "+builder.bind(strings.ToLower(*question.relatedID))+"::text")
	}
	if len(question.filters) > 0 {
		var conditions []string
		for _, filter := range question.filters {
			lookup, name, path := strings.Cut(filter.field, ".")
			switch {
			case path:
				field, err := core.lookupListField(ctx, session, rules, readable, native, lookup, name, tenant, person())
				if err != nil {
					return nil, err
				}
				fields[filter.field] = field
			case filter.field == "Id", rules.fields[filter.field] == nil && fields[filter.field] != nil:
			case !readable[filter.field]:
				return nil, notReadable
			default:
				if rule := rules.fields[filter.field]; rule.dataType == "formula" {
					for _, source := range formulaSources(rule.formulaExpression) {
						if rules.fields[source] != nil && !readable[source] {
							return nil, notReadable
						}
					}
				}
			}
			condition, err := listCondition(builder, filter, fields, session.tenantID)
			if err != nil {
				return nil, err
			}
			conditions = append(conditions, condition)
		}
		joined, err := joinLogic(question.logic, conditions)
		if err != nil {
			return nil, err
		}
		where = append(where, joined)
	}
	switch question.scope {
	case "", "all":
	case "my":
		where = append(where, "r.owner_id = "+person())
	case "my_team":
		where = append(where, "r.owner_id IN (SELECT user_id FROM md_reporting_users("+tenant+", "+person()+", 'descendants'))")
	case "queue":
		where = append(where, "r.owner_queue_id IS NOT NULL AND md_access_member("+tenant+", "+person()+", r.owner_queue_id)")
	default:
		return nil, uiInvalid("Invalid list view scope")
	}
	search := strings.TrimSpace(question.search)
	order, direction, sortKind, sortValue := "r.created_at", "asc", "timestamptz", "r.created_at"
	join := ""
	if search != "" {
		found, err := core.querierFor(ctx).query(ctx, `
SELECT s.field_api, s.weight FROM md_search_layout_fields s
LEFT JOIN md_object_manager_settings o ON o.tenant_id = s.tenant_id AND o.object_api = s.object_api
WHERE s.tenant_id = $1 AND s.object_api = $2 AND COALESCE(o.allow_search, true) ORDER BY s.field_api`, session.tenantID, object)
		if err != nil {
			return nil, err
		}
		function, term := "websearch_to_tsquery", search
		if question.prefix {
			words := searchWord.FindAllString(search, -1)
			for index := range words {
				words[index] += ":*"
			}
			function, term = "to_tsquery", strings.Join(words[:min(len(words), 12)], " & ")
		}
		searched := [][2]string{}
		for _, row := range found {
			if name := rowString(row, "field_api"); rules.fields[name] != nil && readable[name] {
				searched = append(searched, [2]string{name, rowString(row, "weight")})
			}
		}
		matches, score := native.recordSearch(searched, search, question.prefix, function+"('simple', "+builder.bind(term)+"::text)", builder)
		where = append(where, matches)
		if sortBy == nil {
			join = "CROSS JOIN LATERAL (SELECT " + score + " AS score) search_rank"
			sortValue, order, direction, sortKind = "search_rank.score", "search_rank.score", "desc", "numeric"
		}
	}
	if sortBy != nil {
		if direction = question.sortDirection; direction == "" {
			direction = "asc"
		}
		switch cast := listCasts[sortBy.kind]; {
		case cast != "":
			expression, _, _ := native.fieldExpression(sortBy.api)
			sortValue, sortKind = expression, cast
		case sortBy.dataType == "reference":
			sortValue, sortKind = sortBy.text, "text"
		default:
			sortValue, sortKind = "lower("+sortBy.text+")", "text"
		}
		order = sortValue
	}
	order += " " + strings.ToUpper(direction) + " NULLS LAST"
	access, err := core.recordAccess(ctx, builder, session, object)
	if err != nil {
		return nil, err
	}
	filter := "true"
	if len(where) > 0 {
		filter = "(" + strings.Join(where, ") AND (") + ")"
	}
	if question.totals != nil {
		return &QueryResult{}, core.listTotals(ctx, builder, native, rules, fields, readable, question.totals, func(selected, grouping string) string {
			return fmt.Sprintf(`
WITH authorized AS MATERIALIZED (
  SELECT r.id FROM md_records r JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
  WHERE r.tenant_id = %s AND r.object_api = %s AND r.is_deleted = false AND nr.is_deleted = false AND %s AND (%s)
)
SELECT %s FROM authorized a JOIN md_records r ON r.tenant_id = %s AND r.object_api = %s AND r.id = a.id
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id %s`, native.tableName, tenant, objectParam, filter, access,
				selected, tenant, objectParam, native.tableName, grouping)
		})
	}
	from, offset := "", question.offset
	if cursor := question.cursor; cursor != nil {
		field := ""
		if cursor.Field != nil {
			field = *cursor.Field
		}
		if field != question.sortField || cursor.Direction != direction {
			return nil, uiInvalid("Record cursor does not match the requested sort")
		}
		id := builder.bind(cursor.ID) + "::uuid"
		if cursor.Value == nil {
			from = "WHERE " + sortValue + " IS NULL AND r.id > " + id
		} else {
			value := builder.bind(*cursor.Value) + "::" + sortKind
			from = fmt.Sprintf("WHERE (%s %s %s OR %s IS NULL OR (%s = %s AND r.id > %s))",
				sortValue, map[string]string{"asc": ">", "desc": "<"}[direction], value, sortValue, sortValue, value, id)
		}
		offset = 0
	}
	source := fmt.Sprintf(`JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id`, native.tableName)
	rows, err := core.querierFor(ctx).query(ctx, fmt.Sprintf(`
WITH authorized AS MATERIALIZED (
  SELECT r.id FROM md_records r %s
  WHERE r.tenant_id = %s AND r.object_api = %s AND r.is_deleted = false AND nr.is_deleted = false AND %s AND (%s)
), totals AS (SELECT count(*) AS total_count FROM authorized
), page AS (
  SELECT r.id, to_jsonb(%s)#>>'{}' AS sort_text, row_number() OVER (ORDER BY %s, r.id) AS place
  FROM authorized a JOIN md_records r ON r.tenant_id = %s AND r.object_api = %s AND r.id = a.id %s %s %s
  ORDER BY %s, r.id LIMIT %s OFFSET %s
)
SELECT totals.total_count, page.sort_text, r.id, r.created_at, r.updated_at, COALESCE(r.owner_id, r.owner_queue_id) AS owner_id,
  r.record_type_id, nr.extras, nr.present_fields %s
FROM totals LEFT JOIN page ON true
LEFT JOIN md_records r ON r.tenant_id = %s AND r.object_api = %s AND r.id = page.id
LEFT JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
ORDER BY page.place`, source, tenant, objectParam, filter, access, sortValue, order, tenant, objectParam, source, join, from, order,
		builder.bind(min(question.limit, 100)), builder.bind(offset), native.selectColumns(), tenant, objectParam, native.tableName), builder.args...)
	if err != nil {
		return nil, err
	}
	result := &QueryResult{Records: []Record{}}
	var last *listCursor
	for _, row := range rows {
		result.Total = rowInt(row, "total_count")
		if row["id"] == nil {
			continue
		}
		result.Records = append(result.Records, native.assembleRecord(row))
		last = &listCursor{Direction: direction, ID: rowString(row, "id")}
		if text, ok := row["sort_text"].(string); ok {
			last.Value = &text
		}
		if question.sortField != "" {
			last.Field = &question.sortField
		}
	}
	if last != nil && (last.Value == nil || utf16Length(*last.Value) <= 512) {
		result.NextCursor = encodeListCursor(*last)
	}
	if err := core.showEncrypted(ctx, session, object, rules, result.Records...); err != nil {
		return nil, err
	}
	for index, record := range result.Records {
		if err := core.computeFormulaFields(ctx, session, object, rules, record, nil, readable); err != nil {
			return nil, err
		}
		result.Records[index] = stripUnreadableFields(record, readable)
	}
	return result, nil
}

// lookupListField is a field of the record a lookup points at (Product.Name):
// the lookup, the other object and its field must all be readable, and only
// records this person may see count.
func (core *engineCore) lookupListField(ctx context.Context, session Session, rules *objectRules, readable map[string]bool, native *nativeObject, lookup, name, tenant, user string) (*listField, error) {
	rule := rules.fields[lookup]
	if rule == nil || rule.dataType != "reference" || rule.relatedObject == "" {
		return nil, uiInvalid("Invalid list field")
	}
	notReadable := &Error{Code: CodePermissionDenied, Message: "Field is not readable"}
	if !readable[lookup] {
		return nil, notReadable
	}
	permissions := core.services.Permissions
	if err := permissions.Require(ctx, session, rule.relatedObject, PermissionRead); err != nil {
		return nil, err
	}
	if allowed, err := permissions.Allowed(ctx, session, rule.relatedObject+"."+name, PermissionRead); err != nil || !allowed {
		if err == nil {
			err = notReadable
		}
		return nil, err
	}
	relatedRules, err := core.loadObjectRules(ctx, session, rule.relatedObject, false)
	if err != nil {
		return nil, err
	}
	if relatedRules == nil || relatedRules.fields[name] == nil {
		return nil, uiInvalid("Invalid list field")
	}
	related, err := core.nativeMetadata(ctx, session.tenantID, rule.relatedObject)
	if err != nil {
		return nil, err
	}
	fields, err := core.listFields(ctx, session, related, relatedRules)
	if err != nil {
		return nil, err
	}
	field := *fields[name]
	link, _, known := native.fieldExpression(lookup)
	if !known || field.value == "" {
		return nil, uiInvalid("Invalid list field")
	}
	field.value, field.text = strings.ReplaceAll(field.value, "nr.", "rv."), strings.ReplaceAll(field.text, "nr.", "rv.")
	field.lookup, field.table = link, related.tableName
	// An object's name is letters, digits and _ only (nativeMetadata checked it).
	access, err := core.rowAccess(ctx, session, rule.relatedObject, "rel", tenant, user, func(name any) string { return "'" + fmt.Sprint(name) + "'" })
	if err != nil {
		return nil, err
	}
	// The row must also be of that object: a lookup can hold any record's Id.
	field.access = "rel.object_api = '" + rule.relatedObject + "' AND " + access
	return &field, nil
}

// savedView is a list the person made in the live app: its filters, order
// and whose records it shows (RecordListViewService.load).
func (core *engineCore) savedView(ctx context.Context, session Session, object, id string, question *listQuestion) error {
	if err := core.services.Permissions.Require(ctx, session, object, PermissionRead); err != nil {
		return err
	}
	if !uuidPattern.MatchString(id) {
		return uiInvalid("Invalid list view ID")
	}
	database := core.querierFor(ctx)
	views, err := database.query(ctx, `
SELECT v.scope, v.filter_logic, v.sort_field, v.sort_direction FROM md_list_views v
WHERE v.tenant_id = $1 AND v.object_api = $3 AND v.id = $4 AND (v.owner_id = $2 OR v.visibility = 'all'
  OR (v.visibility = 'groups' AND EXISTS (SELECT 1 FROM md_list_view_groups g WHERE g.tenant_id = v.tenant_id AND g.view_id = v.id
    AND md_access_member(g.tenant_id, $2, g.group_id))))`, session.tenantID, session.userID, object, id)
	if err != nil {
		return err
	}
	if len(views) == 0 {
		return &Error{Code: CodeNotFound, Message: "List view not found"}
	}
	view := views[0]
	question.scope = rowString(view, "scope")
	if question.sortField == "" {
		question.sortField = rowString(view, "sort_field")
	}
	if question.sortDirection == "" {
		question.sortDirection = rowString(view, "sort_direction")
	}
	if len(question.filters) == 0 {
		filters, err := database.query(ctx, `
SELECT f.field_api, f.operator, f.value_text, ARRAY(SELECT v.value_text FROM md_list_view_filter_values v
  WHERE v.tenant_id = f.tenant_id AND v.view_id = f.view_id AND v.filter_position = f.position ORDER BY v.position) AS list
FROM md_list_view_filters f WHERE f.tenant_id = $1 AND f.view_id = $2 ORDER BY f.position`, session.tenantID, id)
		if err != nil {
			return err
		}
		for _, row := range filters {
			filter := listFilter{field: rowString(row, "field_api"), operator: rowString(row, "operator"), text: rowString(row, "value_text")}
			if filter.operator == "in" {
				filter.text, filter.many, filter.texts = "", true, rowStrings(row, "list")
			}
			question.filters = append(question.filters, filter)
		}
	}
	if question.logic == "" {
		question.logic = rowString(view, "filter_logic")
	}
	return nil
}

// listTotals copies aggregateRows (record-engine.ts).
func (core *engineCore) listTotals(ctx context.Context, builder *sqlBuilder, native *nativeObject, rules *objectRules,
	fields map[string]*listField, readable map[string]bool, totals *listTotals, statement func(selected, grouping string) string) error {
	may := func(name string) error {
		if !readable[name] {
			return &Error{Code: CodePermissionDenied, Message: "Permission error: you cannot read " + name}
		}
		return nil
	}
	valueOf := func(name string) (string, string, error) {
		field := fields[name]
		if field != nil && rules.fields[name] == nil {
			return field.value, field.kind, nil // CreatedDate, LastModifiedDate
		}
		if field == nil {
			return "", "", uiInvalid("Unknown field " + name)
		}
		if err := may(name); err != nil {
			return "", "", err
		}
		if field.dataType == "formula" {
			sql, simple := numericFormulaSQL(field.formula, fields)
			if !simple || listCasts[strings.ToLower(field.returns)] != "numeric" {
				return "", "", uiInvalid("Totals cannot use the formula field " + name)
			}
			for _, source := range formulaSources(field.formula) {
				if rules.fields[source] != nil {
					if err := may(source); err != nil {
						return "", "", err
					}
				}
			}
			return sql, "number", nil
		}
		if field.value == "" {
			return "", "", uiInvalid("Totals cannot use the field " + name)
		}
		switch {
		case field.dataType == "rollup", listCasts[field.kind] == "numeric":
			return native.typedExpression(name, "numeric"), "number", nil
		case field.kind == "date":
			return native.typedExpression(name, "date"), "date", nil
		case field.kind == "datetime":
			return native.typedExpression(name, "timestamptz"), "datetime", nil
		}
		return field.text, "text", nil
	}
	var selected, places []string
	for index, group := range totals.groups {
		sql := "r.id::text"
		if group.bucket != "" {
			value, kind, err := valueOf(group.field)
			if err != nil {
				return err
			}
			local := "(" + value + ")::timestamp"
			if kind == "datetime" {
				zone := group.timeZone
				if zone == "" {
					zone = "UTC"
				}
				local = "(" + value + ") AT TIME ZONE " + builder.bind(zone) + "::text"
			} else if kind != "date" {
				return uiInvalid("A date bucket needs a Date or Date/Time field: " + group.field + " is not")
			}
			sql = "to_char(date_trunc('" + group.bucket + "', " + local + "), 'YYYY-MM-DD')"
		} else if group.field != "Id" {
			field := fields[group.field]
			if field == nil || rules.fields[group.field] == nil || field.text == "" || listUnusable[field.dataType] {
				return uiInvalid("Invalid totals grouping")
			}
			if err := may(group.field); err != nil {
				return err
			}
			sql = field.text
		}
		selected = append(selected, sql+" AS group_key"+strconv.Itoa(index))
		places = append(places, strconv.Itoa(index+1))
	}
	numeric := make([]bool, len(totals.columns))
	for index, column := range totals.columns {
		name := " AS a" + strconv.Itoa(index)
		if column.function == AggregateCount {
			selected, numeric[index] = append(selected, "count(*)::text"+name), true
			continue
		}
		value, kind, err := valueOf(column.field)
		if err != nil {
			return err
		}
		sql := map[AggregateFunction]string{AggregateSum: "sum", AggregateAverage: "avg", AggregateMin: "min", AggregateMax: "max"}[column.function]
		least := column.function == AggregateMin || column.function == AggregateMax
		switch {
		case kind == "number":
			numeric[index] = true
			selected = append(selected, fmt.Sprintf("COALESCE(%s(%s), 0)::text%s", sql, value, name))
		case !least:
			return uiInvalid(map[bool]string{true: "SUMIFS", false: "AVERAGEIFS"}[column.function == AggregateSum] + " needs a number field: " + column.field + " is not")
		case kind == "date":
			selected = append(selected, fmt.Sprintf("COALESCE(%s(%s)::text, '')%s", sql, value, name))
		case kind == "datetime":
			selected = append(selected, fmt.Sprintf(`COALESCE(to_char(%s(%s) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')%s`, sql, value, name))
		default:
			return uiInvalid(map[bool]string{true: "MINIFS", false: "MAXIFS"}[column.function == AggregateMin] + " needs a number or date field: " + column.field + " is not")
		}
	}
	grouping := ""
	if len(places) > 0 {
		grouping = "GROUP BY " + strings.Join(places, ", ")
	}
	rows, err := core.querierFor(ctx).query(ctx, statement(strings.Join(selected, ", "), grouping), builder.args...)
	if err != nil {
		return err
	}
	read := func(row map[string]any) []any {
		values := make([]any, len(totals.columns))
		for index := range values {
			text, _ := row["a"+strconv.Itoa(index)].(string)
			if values[index] = text; numeric[index] {
				number, _ := strconv.ParseFloat(text, 64)
				values[index] = number
			}
		}
		return values
	}
	if len(totals.groups) == 0 {
		totals.overall = read(rows[0])
		return nil
	}
	totals.overall = read(nil)
	for _, row := range rows {
		keys := make([]string, len(totals.groups))
		for index := range keys {
			keys[index] = toText(row["group_key"+strconv.Itoa(index)])
		}
		totals.rows = append(totals.rows, liveTotalRow{key: keys[0], keys: keys, values: read(row)})
	}
	return nil
}
