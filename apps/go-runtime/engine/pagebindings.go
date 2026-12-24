package engine

import (
	"context"
	"encoding/json"
	"log"
	"strings"
)

// Page formulas. Every formula or data reference saved on a component
// setting is evaluated here and returned under its own binding key
// (page/component/property), so the client puts each answer in the
// setting it belongs to. A component's own rows come from its shared
// query (key page/component):
//   - a normal setting reads the first row, like the web record
//   - a setting the component reads once per row (binding scope "row":
//     card text, table and cart columns, list labels) is evaluated for
//     every row and carried on that row under rowPropertiesKey.
//
//   - the setting a component shows as its text or holds as its value
//     (scope "text" / "value") is also sent as page/component/@text or
//     @value
//   - a list formula (COLLECTION, TABLE) or a picklist field gives the
//     component its rows
//   - page/component/@field carries the rights on a linked field
//
// A formula that fails gives FORMULAERROR, never a failed page.

const rowPropertiesKey = "__props"

const formulaErrorText = "FORMULAERROR"

type pageBinding struct {
	key       string
	component string
	property  string
	parsed    *binding
}

// Inputs of the shared queries: they choose rows and are not values.
func queryInputProperty(property string) bool {
	switch property {
	case "filterFormula", "filters", "actionFlows", "selectorPicklistField",
		"objectApiName", "contextApiName":
		return true
	}
	return strings.HasPrefix(property, "event:")
}

func indexPageBindings(bindings map[string]*binding) map[string][]pageBinding {
	index := map[string][]pageBinding{}
	for key, parsed := range bindings {
		parts := strings.SplitN(key, "/", 3)
		if len(parts) != 3 || queryInputProperty(parts[2]) {
			continue
		}
		switch parsed.Kind {
		case "expression", "data-reference", "nested":
		default:
			continue
		}
		index[parts[0]] = append(index[parts[0]], pageBinding{
			key: key, component: parts[1], property: parts[2], parsed: parsed,
		})
	}
	return index
}

// listSettings give a component its rows, strongest first (web: the
// collection, then the picklist field, then the options formula).
var listSettings = []string{"collectionFormula", "selectorPicklistField", "selectorOptionsFormula", "textSource"}

// listRows turns a list answer into rows. A plain word has no record:
// the word is its own name and value.
func listRows(answer any) ([]Record, bool) {
	var items []Value
	switch list := answer.(type) {
	case []Value:
		items = list
	case []string:
		for _, word := range list {
			items = append(items, word)
		}
	default:
		return nil, false
	}
	rows := make([]Record, 0, len(items))
	for _, item := range items {
		switch entry := item.(type) {
		case Record:
			rows = append(rows, entry)
		case map[string]any:
			rows = append(rows, Record(entry))
		default:
			rows = append(rows, Record{"Name": toText(entry),
				"__collectionLabel": toText(entry), "__collectionValue": entry})
		}
	}
	return rows, true
}

// tableObject names the object of the first TABLE in a list formula.
func tableObject(node *exprNode) string {
	if node == nil {
		return ""
	}
	if node.Kind == "call" && node.Name == "TABLE" && len(node.Args) > 0 {
		object, _ := objectArgument(node.Args[0])
		return object
	}
	for _, child := range append([]*exprNode{node.Left, node.Right, node.Operand}, node.Args...) {
		if object := tableObject(child); object != "" {
			return object
		}
	}
	return ""
}

// linkedField is one input linked to an object field (boundField).
type linkedField struct {
	component string
	object    string
	field     string
}

func indexLinkedFields(pages []uiPage) map[string][]linkedField {
	type component struct {
		ID         string `json:"id"`
		Type       string `json:"type"`
		Properties struct {
			BoundField json.RawMessage `json:"boundField"`
		} `json:"properties"`
		Children []json.RawMessage `json:"children"`
	}
	index := map[string][]linkedField{}
	var walk func(page string, raw []json.RawMessage)
	walk = func(page string, raw []json.RawMessage) {
		for _, encoded := range raw {
			var item component
			if json.Unmarshal(encoded, &item) != nil {
				continue
			}
			switch item.Type {
			case "smart_text", "smart_textbox", "smart_toggle", "smart_selector", "smart_lookup":
				var bound string
				_ = json.Unmarshal(item.Properties.BoundField, &bound)
				if object, field, ok := strings.Cut(bound, "."); ok && object != "" && field != "" {
					index[page] = append(index[page], linkedField{item.ID, object, field})
				}
			}
			walk(page, item.Children)
		}
	}
	for index := range pages {
		var roots []json.RawMessage
		if json.Unmarshal(pages[index].Components, &roots) == nil {
			walk(pages[index].VariantKey, roots)
		}
	}
	return index
}

// resolveLinkedFields sends the person's rights on each linked field.
func (server *Server) resolveLinkedFields(ctx context.Context, session Session,
	pkg *tenantPackage, page string, data map[string]any) error {
	linked := pkg.linkedFields[page]
	if len(linked) == 0 {
		return nil
	}
	var checks []PermissionCheck
	for _, item := range linked {
		for _, action := range []PermissionAction{PermissionRead, PermissionCreate, PermissionEdit} {
			checks = append(checks, PermissionCheck{Resource: item.object + "." + item.field, Action: action})
		}
	}
	allowed, err := server.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return err
	}
	rules := map[string]*objectRules{}
	for index, item := range linked {
		objectRule, seen := rules[item.object]
		if !seen {
			objectRule, _ = server.core.loadObjectRules(ctx, session, item.object, false)
			rules[item.object] = objectRule
		}
		label, required := item.field, false
		if objectRule != nil {
			if rule := objectRule.fields[item.field]; rule != nil {
				if rule.label != "" {
					label = rule.label
				}
				required = rule.required
			}
		}
		// With a record open its edit right counts, else create.
		componentKey := page + "/" + item.component
		write := allowed[checks[index*3+1]]
		if result, loaded := data[componentKey].(QueryResult); loaded && len(result.Records) > 0 {
			write = allowed[checks[index*3+2]]
		}
		read := allowed[checks[index*3]]
		data[componentKey+"/@field"] = map[string]any{
			"label": label, "hidden": !read, "locked": read && !write,
			"required": required && read && write,
		}
	}
	return nil
}

func (parsed *binding) node() *exprNode {
	switch parsed.Kind {
	case "expression":
		return parsed.Expression
	case "data-reference":
		return parsed.Reference
	}
	return nil
}

// expressionReads reports whether the expression can change after an
// action: it reads one of the written objects through an aggregate or
// TABLE, or (page) reads a page value.
func expressionReads(node *exprNode, written map[string]bool, page bool) bool {
	if node == nil {
		return false
	}
	switch node.Kind {
	case "reference":
		switch node.Scope {
		case "ThisPage", "variable", "state", "event":
			return page
		}
		return false
	case "unary":
		return expressionReads(node.Operand, written, page)
	case "binary":
		return expressionReads(node.Left, written, page) ||
			expressionReads(node.Right, written, page)
	case "call":
		switch node.Name {
		case "COUNTIFS", "SUMIFS", "AVERAGEIFS", "MINIFS", "MAXIFS", "TABLE":
			if len(node.Args) > 0 {
				if object, ok := objectArgument(node.Args[0]); ok && written[object] {
					return true
				}
			}
		}
		for _, arg := range node.Args {
			if expressionReads(arg, written, page) {
				return true
			}
		}
	}
	return false
}

// pageRowContext gives formulas one row to read. Rows come from
// DataService, so unreadable fields are already gone; a lookup is
// followed with the session's own rights.
type pageRowContext struct {
	server     *Server
	session    Session
	evaluators map[string]*expressionFilterEvaluator
}

func (rows *pageRowContext) forRow(ctx context.Context, object string, record Record) *rowFilterContext {
	if record == nil {
		return nil
	}
	evaluator := rows.evaluators[object]
	if evaluator == nil {
		service, ok := rows.server.services.Data.(*dataService)
		if !ok {
			return nil
		}
		rules, err := service.core.loadObjectRules(ctx, rows.session, object, false)
		if err != nil {
			// The row's own fields still read without the metadata.
			rules = nil
		}
		evaluator = newExpressionFilterEvaluator(service, rows.session, object, rules, nil, nil)
		rows.evaluators[object] = evaluator
	}
	return &rowFilterContext{evaluator: evaluator, record: record}
}

func (server *Server) evaluatePageBinding(ctx context.Context, session Session,
	pkg *tenantPackage, item pageBinding, values map[string]Value, row *rowFilterContext) Value {
	state := newActionState(server.core, session, pkg, ActionInputs{Values: values})
	state.rowFilter = row
	value, err := state.bindingValue(ctx, item.parsed)
	if err != nil {
		log.Printf("go-runtime: formula %s: %v", item.key, err)
		return formulaErrorText
	}
	// COLLECTION(name, TABLE(...)) is one list of records.
	if list, ok := value.([]Value); ok {
		flat := make([]Value, 0, len(list))
		for _, entry := range list {
			if inner, nested := entry.([]Value); nested {
				flat = append(flat, inner...)
			} else {
				flat = append(flat, entry)
			}
		}
		return flat
	}
	return value
}

// resolvePageBindings evaluates the page's formulas into data. A nil
// written set evaluates all of them (page load); otherwise only those
// the action can have changed.
func (server *Server) resolvePageBindings(ctx context.Context, session Session,
	pkg *tenantPackage, page string, values map[string]Value,
	data map[string]any, written map[string]bool) {
	objects := pkg.queryObjects()
	// A record page or print template is about the record it was opened
	// with: parts without rows of their own read that record.
	contextObject := pkg.contextObject(page)
	var contextRecord Record
	if contextObject != "" {
		if id, ok := nestedValue(values, []string{"ThisPage", "Input", "recordId"}); ok && recordIDText(id) != "" {
			record, err := server.services.Records.Get(ctx, session, contextObject, recordIDText(id))
			if err != nil {
				log.Printf("go-runtime: page %s record: %v", page, err)
			}
			contextRecord = record
		}
	}
	byComponent := map[string][]pageBinding{}
	for _, item := range pkg.pageBindings[page] {
		byComponent[item.component] = append(byComponent[item.component], item)
	}
	// Each part of the page has its own answers, so they are worked out at
	// the same time and put together after.
	type pagePart struct {
		key   string
		items []pageBinding
		data  map[string]any
	}
	parts := make([]pagePart, 0, len(byComponent))
	for component, items := range byComponent {
		part := pagePart{key: page + "/" + component, items: items, data: map[string]any{}}
		for _, key := range append([]string{""}, listSettings...) {
			if key != "" {
				key = "/" + key
			}
			if value, sent := data[part.key+key]; sent {
				part.data[part.key+key] = value
			}
		}
		parts = append(parts, part)
	}
	inParallel(ctx, len(parts), func(index int) {
		componentKey, items, data := parts[index].key, parts[index].items, parts[index].data
		rows := &pageRowContext{server: server, session: session,
			evaluators: map[string]*expressionFilterEvaluator{}}
		result, loaded := data[componentKey].(QueryResult)
		wanted := items
		if written != nil && !loaded {
			wanted = nil
			needsRows := false
			for _, item := range items {
				if item.parsed.Kind == "nested" ||
					expressionReads(item.parsed.node(), written, len(values) > 0) {
					wanted = append(wanted, item)
					needsRows = needsRows || item.parsed.Scope == "row" ||
						expressionRowDependent(item.parsed.node())
				}
			}
			if len(wanted) == 0 {
				return
			}
			if needsRows {
				if rerun, ok := server.componentRows(ctx, session, pkg, componentKey, values); ok {
					result, loaded = rerun, true
					data[componentKey] = rerun
					wanted = items
				}
			}
		}
		object := objects[componentKey]
		// A list formula or picklist field is the component's rows.
		for _, setting := range listSettings {
			answer, sent := data[componentKey+"/"+setting]
			for _, item := range wanted {
				if item.property == setting && item.parsed.Scope != "row" {
					answer = server.evaluatePageBinding(ctx, session, pkg, item, values, nil)
					sent = true
					if named := tableObject(item.parsed.node()); named != "" {
						object = named
					}
				}
			}
			if !sent {
				continue
			}
			if setting == "textSource" && loaded {
				break
			}
			if listed, ok := listRows(answer); ok {
				result = QueryResult{Records: listed, Total: int64(len(listed))}
				loaded = true
				data[componentKey] = result
				break
			}
		}
		var first Record
		if loaded && len(result.Records) > 0 {
			first = result.Records[0]
		} else if object == "" && contextRecord != nil {
			object, first = contextObject, contextRecord
		}
		var perRow []pageBinding
		for _, item := range wanted {
			if item.parsed.Scope == "row" {
				if loaded {
					perRow = append(perRow, item)
				}
				continue
			}
			if item.property == "collectionFormula" || item.property == "selectorOptionsFormula" {
				continue // already the component's rows
			}
			value := server.evaluatePageBinding(ctx, session, pkg, item,
				values, rows.forRow(ctx, object, first))
			if item.property == "imageSource" && isBlank(value) {
				// The first of the first 20 rows that has an image.
				for index := 1; index < len(result.Records) && index < 20 && isBlank(value); index++ {
					value = server.evaluatePageBinding(ctx, session, pkg, item,
						values, rows.forRow(ctx, object, result.Records[index]))
				}
			}
			data[item.key] = value
			switch item.parsed.Scope {
			case "text":
				data[componentKey+"/@text"] = toText(value)
			case "value":
				data[componentKey+"/@value"] = value
			}
		}
		if len(perRow) == 0 {
			return
		}
		// A shared query result belongs to several components: the
		// answers go on a copy, never on the shared rows.
		constant := map[string]Value{}
		records := make([]Record, len(result.Records))
		for index, record := range result.Records {
			resolved := make(map[string]Value, len(perRow))
			for _, item := range perRow {
				if !expressionRowDependent(item.parsed.node()) {
					value, seen := constant[item.property]
					if !seen {
						value = server.evaluatePageBinding(ctx, session, pkg, item, values, nil)
						constant[item.property] = value
					}
					resolved[item.property] = value
					continue
				}
				resolved[item.property] = server.evaluatePageBinding(ctx, session, pkg,
					item, values, rows.forRow(ctx, object, record))
			}
			copied := make(Record, len(record)+1)
			for key, value := range record {
				copied[key] = value
			}
			copied[rowPropertiesKey] = resolved
			records[index] = copied
		}
		result.Records = records
		data[componentKey] = result
	})
	for _, part := range parts {
		for key, value := range part.data {
			data[key] = value
		}
	}
}

// componentRows reads one component's shared query again.
func (server *Server) componentRows(ctx context.Context, session Session,
	pkg *tenantPackage, componentKey string, values map[string]Value) (QueryResult, bool) {
	for index := range pkg.data.Queries {
		shared := &pkg.data.Queries[index]
		if shared.Kind == "picklist" {
			continue
		}
		for _, key := range shared.Bindings {
			if key != componentKey {
				continue
			}
			query, err := server.convertSharedQuery(ctx, shared, session, values)
			if err != nil {
				return QueryResult{}, false
			}
			result, err := server.services.Data.Query(ctx, session, query)
			return result, err == nil
		}
	}
	return QueryResult{}, false
}

// sells: the page's rows belong to its own sale (converter pageUses).
func (pkg *tenantPackage) sells(page string) bool {
	saved := pkg.pagesByKey[page]
	if saved == nil {
		return false
	}
	var decoded struct {
		Sells bool `json:"sells"`
	}
	_ = json.Unmarshal(saved.raw, &decoded)
	return decoded.Sells
}

// contextObject is the object a page's record is of ("" for an app page).
func (pkg *tenantPackage) contextObject(page string) string {
	saved := pkg.pagesByKey[page]
	if saved == nil {
		return ""
	}
	var decoded struct {
		Meta struct {
			TargetObject string `json:"targetObject"`
		} `json:"meta"`
	}
	_ = json.Unmarshal(saved.raw, &decoded)
	return decoded.Meta.TargetObject
}

func (pkg *tenantPackage) queryObjects() map[string]string {
	objects := map[string]string{}
	for _, shared := range pkg.data.Queries {
		for _, key := range shared.Bindings {
			objects[key] = shared.Object
		}
	}
	return objects
}
