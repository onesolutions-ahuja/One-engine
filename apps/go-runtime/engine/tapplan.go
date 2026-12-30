package engine

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// Taps that show at once. A page gets, once, what its own actions and
// formulas do (the plan) and, with its data, the rows those actions read
// (the held sets). The app runs a tap on the held rows first and draws
// the result; the server then runs the real action and its answer
// replaces the drawing. Same idea as the published app's page code
// (pageCodeRuntime.ts, generateCode.ts noteSet).
//
// The plan holds no data and decides nothing: rights, rules and saves
// stay on the server. Rows come from DataService, so they are only what
// this person may read.

const heldSetLimit = 500

// shownRows marks a set held for the rows of an object the page lists.
const shownRows = "@shown:"

type tapCriterion struct {
	Field string    `json:"field"`
	Value *exprNode `json:"value"`
}

type tapSet struct {
	Key         string         `json:"key"`
	Object      string         `json:"object"`
	Criteria    []tapCriterion `json:"criteria,omitempty"`
	Parent      string         `json:"parent,omitempty"`
	ParentField string         `json:"parentField,omitempty"`
}

type tapFormula struct {
	Key       string    `json:"key"`
	Component string    `json:"component"`
	Property  string    `json:"property"`
	Scope     string    `json:"scope,omitempty"`
	Node      *exprNode `json:"node"`
}

type tapQuery struct {
	Object    string          `json:"object"`
	AllFields bool            `json:"allFields,omitempty"`
	Fields    []string        `json:"fields,omitempty"`
	Filter    json.RawMessage `json:"filter,omitempty"`
	Sort      []querySort     `json:"sort,omitempty"`
	Limit     int             `json:"limit,omitempty"`
	Scoped    bool            `json:"scoped,omitempty"`
	Fixed     bool            `json:"fixed,omitempty"`
}

// tapPlan is one page's plan, the same for everyone.
type tapPlan struct {
	Actions  map[string]map[string][]*step `json:"actions"`
	Formulas []tapFormula                  `json:"formulas"`
	Queries  map[string]tapQuery           `json:"queries"`
	Sets     []tapSet                      `json:"sets"`
	// Context: the page is about one record of this object.
	Context string `json:"context,omitempty"`

	objects     []string
	permissions []string
	company     []string
}

type tapPlans struct {
	mu    sync.Mutex
	pages map[string]*tapPlan
}

func (pkg *tenantPackage) tapPlan(page string) *tapPlan {
	pkg.taps.mu.Lock()
	defer pkg.taps.mu.Unlock()
	if plan := pkg.taps.pages[page]; plan != nil {
		return plan
	}
	plan := buildTapPlan(pkg, page)
	if pkg.taps.pages == nil {
		pkg.taps.pages = map[string]*tapPlan{}
	}
	pkg.taps.pages[page] = plan
	return plan
}

// tapPlanner walks a page's actions and formulas in saved order.
type tapPlanner struct {
	plan        *tapPlan
	setKeys     map[string]bool
	objects     map[string]bool
	permissions map[string]bool
	company     map[string]bool
}

// tapScope is what is known at one place of an action.
type tapScope struct {
	rowObject string
	// partial: the rows shown carry only some fields.
	partial bool
	aliases map[string]string    // record alias -> the set it is read from
	lets    map[string]*exprNode // LET name -> a value known before the tap
	locals  map[string]bool
}

func buildTapPlan(pkg *tenantPackage, page string) *tapPlan {
	planner := &tapPlanner{
		plan:    &tapPlan{Actions: map[string]map[string][]*step{}, Queries: map[string]tapQuery{}, Formulas: []tapFormula{}, Sets: []tapSet{}},
		setKeys: map[string]bool{}, objects: map[string]bool{},
		permissions: map[string]bool{}, company: map[string]bool{},
	}
	plan := planner.plan
	plan.Context = pkg.contextObject(page)
	for index := range pkg.data.Queries {
		shared := &pkg.data.Queries[index]
		if shared.Kind == "picklist" {
			continue
		}
		for _, key := range shared.Bindings {
			if !strings.HasPrefix(key, page+"/") || strings.Contains(key, "/actionFlows#") {
				continue
			}
			query := tapQuery{Object: shared.Object, AllFields: shared.AllFields, Sort: shared.Sort,
				Scoped: shared.AutoRecordScope, Fixed: shared.Context != ""}
			if string(shared.Filter) != "null" {
				query.Filter = shared.Filter
			}
			if shared.Limit != nil {
				query.Limit = *shared.Limit
			}
			for _, field := range shared.Fields {
				name, path := converterFieldPath(field.Field, field.RelationshipPath)
				if len(path) > 0 {
					name = path[0]
				}
				query.Fields = append(query.Fields, name)
			}
			plan.Queries[key] = query
			planner.objects[shared.Object] = true
			planner.noteFilter(shared.Filter)
		}
	}
	keys := make([]string, 0, len(pkg.functions.bindings))
	for key := range pkg.functions.bindings {
		if strings.HasPrefix(key, page+"/") {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	for _, key := range keys {
		parsed := pkg.functions.bindings[key]
		parts := strings.SplitN(key, "/", 3)
		if len(parts) != 3 {
			continue
		}
		events := map[string][]*step{}
		switch parsed.Kind {
		case "action-flows":
			for event, flow := range parsed.Events {
				if flow != nil {
					events[event] = flow.Steps
				}
			}
		case "action":
			events[""] = parsed.Steps
		}
		if len(events) == 0 {
			continue
		}
		plan.Actions[key] = events
		row := plan.Queries[parts[0]+"/"+parts[1]]
		names := make([]string, 0, len(events))
		for event := range events {
			names = append(names, event)
		}
		sort.Strings(names)
		for _, event := range names {
			planner.steps(events[event], &tapScope{rowObject: row.Object, partial: !row.AllFields,
				aliases: map[string]string{}, lets: map[string]*exprNode{}, locals: map[string]bool{}})
		}
	}
	for _, item := range pkg.pageBindings[page] {
		node := item.parsed.node()
		if node == nil {
			continue
		}
		plan.Formulas = append(plan.Formulas, tapFormula{Key: item.key, Component: item.component,
			Property: item.property, Scope: item.parsed.Scope, Node: node})
		planner.expression(node, &tapScope{aliases: map[string]string{}, lets: map[string]*exprNode{}, locals: map[string]bool{}})
	}
	sort.Slice(plan.Formulas, func(i, j int) bool { return plan.Formulas[i].Key < plan.Formulas[j].Key })
	plan.objects = sortedNames(planner.objects)
	plan.permissions = sortedNames(planner.permissions)
	plan.company = sortedNames(planner.company)
	return plan
}

func sortedNames(set map[string]bool) []string {
	names := make([]string, 0, len(set))
	for name := range set {
		if name != "" {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return names
}

// noteFilter collects what a saved list filter reads of the tenant.
func (planner *tapPlanner) noteFilter(raw json.RawMessage) {
	var tree any
	if len(raw) == 0 || json.Unmarshal(raw, &tree) != nil {
		return
	}
	var walk func(node any)
	walk = func(node any) {
		switch typed := node.(type) {
		case []any:
			for _, item := range typed {
				walk(item)
			}
		case map[string]any:
			if kind, _ := typed["kind"].(string); kind == "reference" || kind == "call" || kind == "binary" || kind == "unary" {
				var parsed exprNode
				encoded, _ := json.Marshal(typed)
				if json.Unmarshal(encoded, &parsed) == nil {
					planner.expression(&parsed, &tapScope{})
				}
				return
			}
			for _, item := range typed {
				walk(item)
			}
		}
	}
	walk(tree)
}

func (planner *tapPlanner) expression(node *exprNode, scope *tapScope) {
	if node == nil {
		return
	}
	if node.Kind == "reference" && node.Scope == "ThisTenant" {
		path := referencePath(node)
		if len(path) > 1 && strings.EqualFold(path[0], "Permission") {
			planner.permissions[strings.Join(path[1:], ".")] = true
		}
		if len(path) > 1 && strings.EqualFold(path[0], "Company") {
			planner.company[strings.ToLower(path[1])] = true
		}
	}
	if node.Kind == "call" {
		switch node.Name {
		case "COUNTIFS", "SUMIFS", "AVERAGEIFS", "MINIFS", "MAXIFS":
			if len(node.Args) > 0 {
				object, ok := objectArgument(node.Args[0])
				rest := node.Args[1:]
				if node.Name != "COUNTIFS" && len(rest) > 0 {
					rest = rest[1:]
				}
				if ok {
					var fields []stepFieldValue
					for index := 0; index+1 < len(rest); index += 2 {
						if name, named := nameArgument(rest[index]); named {
							fields = append(fields, stepFieldValue{Field: criterionName(rest[index], name, object), Value: rest[index+1]})
						}
					}
					planner.hold(object, fields, scope)
				}
				for index := 1; index < len(rest); index += 2 {
					planner.expression(rest[index], scope)
				}
			}
			return
		case "TABLE":
			return
		}
	}
	for _, child := range append([]*exprNode{node.Left, node.Right, node.Operand}, node.Args...) {
		planner.expression(child, scope)
	}
}

// criterionName keeps Lookup.Field apart from a plain field.
func criterionName(node *exprNode, name, object string) string {
	if node.Kind == "literal" {
		return name
	}
	if path := referencePath(node); len(path) > 1 && !strings.EqualFold(path[0], object) {
		return strings.Join(path, ".")
	}
	return name
}

func (planner *tapPlanner) steps(steps []*step, scope *tapScope) {
	for _, current := range steps {
		if current == nil {
			continue
		}
		for _, node := range append([]*exprNode{current.ID, current.Source, current.Message, current.Style, current.Size}, current.Values...) {
			planner.expression(node, scope)
		}
		for _, guard := range current.Guards {
			planner.expression(guard.Condition, scope)
		}
		for _, field := range current.Fields {
			planner.expression(field.Value, scope)
		}
		if current.Screen != nil {
			planner.expression(current.Screen.Record, scope)
		}
		switch current.Name {
		case "GETRECORD":
			planner.objects[current.Object] = true
			alias := current.Alias
			if alias == "" {
				alias = current.Object
			}
			scope.aliases[alias] = planner.hold(current.Object, current.Fields, scope)
			delete(scope.lets, alias)
			scope.locals[alias] = true
		case "FOREACH":
			if current.Source == nil {
				planner.objects[current.Object] = true
				scope.aliases[current.Alias] = planner.hold(current.Object, current.Fields, scope)
			}
			delete(scope.lets, current.Alias)
			scope.locals[current.Alias] = true
		case "UPDATERECORD", "DELETERECORD":
			planner.objects[current.Object] = true
			id := current.ID
			if id == nil && len(current.Values) > 0 {
				id = current.Values[0]
			}
			planner.hold(current.Object, []stepFieldValue{{Field: "Id", Value: id}}, scope)
			delete(scope.aliases, current.Alias)
		case "CREATERECORD":
			planner.objects[current.Object] = true
			delete(scope.aliases, current.Alias)
		case "LET":
			delete(scope.lets, current.Object)
			delete(scope.aliases, current.Object)
			if len(current.Values) > 0 {
				if known := scope.known(current.Values[0]); known != nil || scope.tappedRow(current.Values[0]) {
					scope.lets[current.Object] = scope.resolve(current.Values[0])
				}
			}
			scope.locals[current.Object] = true
		}
		planner.steps(current.Body, scope)
		planner.steps(current.ElseBody, scope)
	}
}

// resolve follows a LET name to the value it stands for.
func (scope *tapScope) resolve(node *exprNode) *exprNode {
	for hops := 0; node != nil && node.Kind == "reference" && hops < 5; hops++ {
		path := referencePath(node)
		if len(path) != 1 || scope.lets[path[0]] == nil {
			break
		}
		node = scope.lets[path[0]]
	}
	return node
}

// known returns the value when it can be worked out before the tap: from
// the page, the person and constants only.
func (scope *tapScope) known(node *exprNode) *exprNode {
	node = scope.resolve(node)
	if node == nil {
		return nil
	}
	switch node.Kind {
	case "literal":
		return node
	case "reference":
		switch node.Scope {
		case "ThisPage", "ThisTenant", "session":
			return node
		}
		return nil
	case "unary":
		operand := scope.known(node.Operand)
		if operand == nil {
			return nil
		}
		copied := *node
		copied.Operand = operand
		return &copied
	case "binary":
		left, right := scope.known(node.Left), scope.known(node.Right)
		if left == nil || right == nil {
			return nil
		}
		copied := *node
		copied.Left, copied.Right = left, right
		return &copied
	case "call":
		switch node.Name {
		case "COUNTIFS", "SUMIFS", "AVERAGEIFS", "MINIFS", "MAXIFS", "TABLE", "COLLECTION",
			"VERIFYPIN", "PINSTATUS", "CHANGEPIN", "CONNECTED", "RANDBETWEEN", "FLOW", "NOW", "TIMENOW":
			return nil
		}
		copied := *node
		copied.Args = make([]*exprNode, len(node.Args))
		for index, arg := range node.Args {
			if copied.Args[index] = scope.known(arg); copied.Args[index] == nil {
				return nil
			}
		}
		return &copied
	}
	return nil
}

func (scope *tapScope) tappedRow(node *exprNode) bool {
	node = scope.resolve(node)
	if node == nil || node.Kind != "reference" || node.Scope != "event" {
		return false
	}
	path := referencePath(node)
	return len(path) == 1 && strings.EqualFold(path[0], "recordId")
}

func readsPage(node *exprNode) bool {
	if node == nil {
		return false
	}
	if node.Kind == "reference" {
		return true
	}
	for _, child := range append([]*exprNode{node.Left, node.Right, node.Operand}, node.Args...) {
		if readsPage(child) {
			return true
		}
	}
	return false
}

// hold remembers which rows the page should hold for one read; it
// returns the set, "" when the read cannot be answered beforehand.
func (planner *tapPlanner) hold(object string, fields []stepFieldValue, scope *tapScope) string {
	if object == "" {
		return ""
	}
	set := tapSet{Object: object}
	for _, field := range fields {
		if strings.Contains(field.Field, ".") || field.Value == nil {
			continue
		}
		value := scope.resolve(field.Value)
		if value.Kind == "reference" {
			path := referencePath(value)
			if len(path) == 2 && strings.EqualFold(path[1], "Id") && scope.aliases[path[0]] != "" {
				from := scope.aliases[path[0]]
				if field.Field == "Id" {
					if planner.objectOf(from) == object {
						return from
					}
					continue
				}
				if set.Parent == "" {
					set.Parent, set.ParentField = from, field.Field
				}
				continue
			}
		}
		if set.Parent == "" && scope.rowObject != "" && scope.tappedRow(value) {
			if field.Field == "Id" && (object != scope.rowObject || !scope.partial) {
				continue
			}
			set.Parent, set.ParentField = shownRows+scope.rowObject, field.Field
			continue
		}
		if known := scope.known(value); known != nil {
			set.Criteria = append(set.Criteria, tapCriterion{Field: field.Field, Value: known})
		}
	}
	if set.Parent == "" {
		// Constants only (Status = "Open") would read every row there is.
		reads := false
		for _, criterion := range set.Criteria {
			reads = reads || readsPage(criterion.Value)
		}
		if !reads {
			return ""
		}
	}
	sort.Slice(set.Criteria, func(i, j int) bool { return set.Criteria[i].Field < set.Criteria[j].Field })
	encoded, _ := json.Marshal(set.Criteria)
	set.Key = object + "|" + string(encoded)
	if set.Parent != "" {
		set.Key += "|" + set.ParentField + "<" + set.Parent
	}
	if !planner.setKeys[set.Key] {
		planner.setKeys[set.Key] = true
		planner.objects[object] = true
		planner.plan.Sets = append(planner.plan.Sets, set)
	}
	return set.Key
}

func (planner *tapPlanner) objectOf(key string) string {
	for _, set := range planner.plan.Sets {
		if set.Key == key {
			return set.Object
		}
	}
	return ""
}

// ---- What goes to the page -----------------------------------------------

type tapObject struct {
	// Computed: the object's formula fields.
	Computed map[string]tapComputed `json:"computed,omitempty"`
	// Later: fields only a save fills in (numbers, defaults, totals of
	// child rows); a prediction must not read them as blank.
	Later []string `json:"later,omitempty"`
	// Related: lookup field -> the object it points at.
	Related map[string]string `json:"related,omitempty"`
}

type tapComputed struct {
	Type string    `json:"type"`
	Node *exprNode `json:"node"`
}

func (server *Server) handlePagePlan(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	ctx := withRequestCache(request.Context())
	page := request.PathValue("page")
	if loaded := pkg.pagePlan(page); loaded != nil {
		page = loaded.Page
	}
	plan := pkg.tapPlan(page)
	objects := map[string]tapObject{}
	for _, object := range plan.objects {
		rules, err := server.core.loadObjectRules(ctx, session, object, false)
		if err != nil || rules == nil {
			continue
		}
		info := tapObject{Computed: map[string]tapComputed{}, Related: map[string]string{}}
		for _, api := range rules.order {
			rule := rules.fields[api]
			switch {
			case rule.dataType == "formula" && rule.formulaExpression != "":
				if node, err := parseFormula(rule.formulaExpression); err == nil {
					info.Computed[api] = tapComputed{Type: strings.ToLower(rule.formulaReturnType), Node: node}
				} else {
					info.Later = append(info.Later, api)
				}
			case rule.dataType == "autonumber", rule.dataType == "rollup",
				rule.defaultFormula != "", rule.defaultValue != nil:
				info.Later = append(info.Later, api)
			}
			if rule.relatedObject != "" {
				info.Related[api] = rule.relatedObject
			}
		}
		objects[object] = info
	}
	state := newActionState(server.core, session, pkg, ActionInputs{})
	permissions := map[string]bool{}
	for _, name := range plan.permissions {
		allowed, err := state.evalPermissionReference(ctx, strings.Split(name, "."))
		permissions[strings.ToLower(name)] = err == nil && truthy(allowed)
	}
	company := map[string]Value{}
	if len(plan.company) > 0 {
		values := server.core.companyValues(ctx, session)
		for _, name := range plan.company {
			company[name] = values[name]
		}
		company["id"] = session.TenantID()
	}
	_, offset := time.Now().In(state.sessionLocation()).Zone()
	writeJSON(writer, http.StatusOK, map[string]any{
		"page": page, "version": pkg.app.Version, "plan": plan, "objects": objects,
		"person": map[string]any{
			"user": map[string]Value{
				"id": session.UserID(), "email": session.Email(), "name": session.DisplayName(),
				"displayname": session.DisplayName(), "timezone": session.TimeZone(), "locale": session.Locale(),
				"currency": session.CurrencyISOCode(), "currencyisocode": session.CurrencyISOCode(),
				"managerid": session.ManagerID(), "managername": session.ManagerName(),
				"staffid": session.StaffID(), "staffname": session.StaffName(),
				"profile": session.ProfileAPI(), "profileapi": session.ProfileAPI(),
			},
			"company": company, "permissions": permissions, "offsetMinutes": offset / 60,
		},
	})
}

type heldSet struct {
	Object   string           `json:"object"`
	Rows     []Record         `json:"rows"`
	Complete bool             `json:"complete"`
	Criteria map[string]Value `json:"criteria"`
	// Parent rows covered: the set answers only for these ids.
	ParentField string   `json:"parentField,omitempty"`
	Parents     []string `json:"parents,omitempty"`
	// Merge: the parents are only the rows listed now; earlier ones stay.
	Merge bool `json:"merge,omitempty"`
}

type heldRequest struct {
	Values map[string]Value `json:"values"`
	// Shown: the rows the page lists now, by object.
	Shown map[string][]string `json:"shown"`
}

// handlePageHeld answers all the rows a page holds. It is asked beside the
// page's own data, so the page never waits for it.
func (server *Server) handlePageHeld(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	var body heldRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	ctx := withRequestCache(request.Context())
	page := request.PathValue("page")
	if loaded := pkg.pagePlan(page); loaded != nil {
		page = loaded.Page
	}
	body.Values = server.fillPageValues(ctx, request, session, body.Values)
	for object, ids := range body.Shown {
		if len(ids) > heldSetLimit {
			body.Shown[object] = ids[:heldSetLimit]
		}
	}
	writeJSON(writer, http.StatusOK, map[string]any{"page": page, "version": pkg.app.Version,
		"held": server.heldFor(ctx, session, pkg, page, body.Values, nil, body.Shown, true, nil, nil)})
}

// heldFor reads the rows a page holds: whole for all of them, else the
// sets an action or a change can have moved. data and shown are the lists
// just answered.
func (server *Server) heldFor(ctx context.Context, session Session, pkg *tenantPackage, page string,
	values map[string]Value, data map[string]any, shown map[string][]string, whole bool,
	written map[string]bool, names []string) map[string]any {
	plan := pkg.tapPlan(page)
	sets := map[string]heldSet{}
	fresh := map[string]bool{}
	if shown == nil {
		shown = map[string][]string{}
	}
	for key, value := range data {
		result, ok := value.(QueryResult)
		if !ok {
			continue
		}
		if query, listed := plan.Queries[key]; listed {
			for _, record := range result.Records {
				if id := recordIDText(record); id != "" {
					shown[query.Object] = append(shown[query.Object], id)
				}
			}
		}
	}
	state := newActionState(server.core, session, pkg, ActionInputs{Values: values})
	for _, set := range plan.Sets {
		overShown := strings.HasPrefix(set.Parent, shownRows)
		wanted := whole || written[set.Object] || fresh[set.Parent]
		if !wanted && len(names) > 0 {
			encoded, _ := json.Marshal(set.Criteria)
			wanted = mentionsName(encoded, names)
		}
		if overShown {
			// Only for the rows this answer lists.
			ids := shown[strings.TrimPrefix(set.Parent, shownRows)]
			wanted = len(ids) > 0
		}
		if !wanted {
			continue
		}
		held := heldSet{Object: set.Object, Rows: []Record{}, Criteria: map[string]Value{}, Complete: true}
		filter := &Filter{Operator: FilterAnd}
		failed := false
		for _, criterion := range set.Criteria {
			value, err := state.eval(ctx, criterion.Value)
			if err != nil {
				failed = true
				break
			}
			held.Criteria[criterion.Field] = value
			filter.Children = append(filter.Children, &Filter{Operator: FilterEqual, Field: criterion.Field, Value: value})
		}
		if failed {
			continue
		}
		if set.Parent != "" {
			held.ParentField = set.ParentField
			if overShown {
				held.Parents = shown[strings.TrimPrefix(set.Parent, shownRows)]
				held.Merge = !whole
			} else {
				parent, ok := sets[set.Parent]
				if !ok {
					// The parent did not move, but its rows are needed.
					parent, ok = server.heldParent(ctx, session, pkg, page, plan, set.Parent, values)
				}
				if !ok || !parent.Complete {
					continue
				}
				for _, record := range parent.Rows {
					held.Parents = append(held.Parents, recordIDText(record))
				}
			}
			options := make([]Value, len(held.Parents))
			for index, id := range held.Parents {
				options[index] = id
			}
			filter.Children = append(filter.Children, &Filter{Operator: FilterIn, Field: set.ParentField, Values: options})
			if len(options) == 0 {
				sets[set.Key], fresh[set.Key] = held, true
				continue
			}
		}
		for offset := 0; ; {
			result, err := server.services.Data.Query(ctx, session, Query{Object: set.Object, AllFields: true,
				Filter: filter, Limit: 100, Offset: offset})
			if err != nil {
				// No right to read them, or no such field: the tap waits
				// for the server.
				failed = true
				break
			}
			held.Rows = append(held.Rows, result.Records...)
			offset += len(result.Records)
			if len(result.Records) == 0 || int64(offset) >= result.Total {
				break
			}
			if offset >= heldSetLimit {
				held.Complete = false
				break
			}
		}
		if failed {
			continue
		}
		sets[set.Key], fresh[set.Key] = held, true
	}
	// Lists that show the current sale: which sale that is.
	scopes := map[string]any{}
	for key, query := range plan.Queries {
		if _, answered := data[key]; !query.Scoped || !whole && !answered {
			continue
		}
		scope := map[string]Value{}
		if filter := server.currentParentFilter(ctx, session, query.Object, values); filter != nil {
			scope[filter.Field] = filter.Value
		}
		scopes[key] = scope
	}
	known := map[string]any{}
	for _, name := range []string{"Session", "Till", "Device"} {
		if value, ok := nestedValue(values, []string{"ThisPage", name}); ok {
			known[name] = value
		}
	}
	return map[string]any{"sets": sets, "scopes": scopes, "page": known}
}

// heldParent reads one set on its own.
func (server *Server) heldParent(ctx context.Context, session Session, pkg *tenantPackage, page string,
	plan *tapPlan, key string, values map[string]Value) (heldSet, bool) {
	for _, set := range plan.Sets {
		if set.Key != key || strings.HasPrefix(set.Parent, shownRows) {
			continue
		}
		var ids []Value
		filter := &Filter{Operator: FilterAnd}
		state := newActionState(server.core, session, pkg, ActionInputs{Values: values})
		for _, criterion := range set.Criteria {
			value, err := state.eval(ctx, criterion.Value)
			if err != nil {
				return heldSet{}, false
			}
			filter.Children = append(filter.Children, &Filter{Operator: FilterEqual, Field: criterion.Field, Value: value})
		}
		if set.Parent != "" {
			parent, ok := server.heldParent(ctx, session, pkg, page, plan, set.Parent, values)
			if !ok {
				return heldSet{}, false
			}
			for _, record := range parent.Rows {
				ids = append(ids, recordIDText(record))
			}
			if len(ids) == 0 {
				return heldSet{Object: set.Object, Complete: true}, true
			}
			filter.Children = append(filter.Children, &Filter{Operator: FilterIn, Field: set.ParentField, Values: ids})
		}
		result, err := server.services.Data.Query(ctx, session, Query{Object: set.Object, AllFields: true, Filter: filter, Limit: 100})
		return heldSet{Object: set.Object, Rows: result.Records, Complete: err == nil && result.Total <= int64(len(result.Records))}, err == nil
	}
	return heldSet{}, false
}
