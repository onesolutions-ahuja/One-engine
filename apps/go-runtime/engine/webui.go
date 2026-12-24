package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// The calls of a published TS app (Publish GO), under /api/go/ui. They take
// and answer exactly what the main server's /api routes do for the same app
// (server.ts records routes, serverActionRuntime.ts, live-changes.ts), so
// the TS app is the same code on both. Rights, rules, triggers and saves are
// the engine's own services. Sign-in, PDFs and messages stay on /api: the
// two servers share the same sign-in tables.

const (
	uiPrefix        = "/api/go/ui"
	uiMaxWrites     = 500
	uiMaxReads      = 50
	uiMaxTotals     = 25
	uiReadsAtOnce   = 4
	uiHeartbeat     = 15 * time.Second
	uiReadableFor   = time.Minute
	uiMaxWriteBytes = 256000
)

var (
	uiNamePattern  = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
	uiFieldPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}(?:\.[A-Za-z][A-Za-z0-9_]{0,79})?$`)
	uiPagePattern  = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,120}$`)
	uiEventPattern = regexp.MustCompile(`^[A-Za-z0-9_]{1,300}$`)
	uiBatchPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
)

func (server *Server) registerUIRoutes(mux *http.ServeMux) {
	handle := func(route string, run func(*http.Request, Session) (any, error)) {
		method, path, _ := strings.Cut(route, " ")
		mux.HandleFunc(method+" "+uiPrefix+path, server.requireSession(
			func(writer http.ResponseWriter, request *http.Request, session Session) {
				answer, err := run(request, session)
				if err != nil {
					writeUIError(writer, err)
					return
				}
				if answer == nil {
					writer.WriteHeader(http.StatusNoContent)
					return
				}
				writeJSON(writer, http.StatusOK, answer)
			}))
	}
	handle("POST /records-batch", server.uiRecordsBatch)
	handle("POST /records-transaction", server.uiRecordsTransaction)
	handle("GET /records/{object}", func(request *http.Request, session Session) (any, error) {
		return server.uiList(withRequestCache(request.Context()), session, request.PathValue("object"), request.URL.Query())
	})
	handle("GET /records/{object}/aggregate", func(request *http.Request, session Session) (any, error) {
		query := request.URL.Query()
		return server.uiSum(request.Context(), session, request.PathValue("object"), query.Get("field"), query.Get("filters"))
	})
	handle("GET /records/{object}/typed-aggregate/{field}", func(request *http.Request, session Session) (any, error) {
		return server.uiSum(request.Context(), session, request.PathValue("object"), request.PathValue("field"), "")
	})
	handle("POST /records/{object}", server.uiCreate)
	handle("PATCH /records/{object}/{id}", server.uiUpdate)
	handle("DELETE /records/{object}/{id}", server.uiDelete)
	handle("POST /apps/{app}/actions", server.uiAction)
	handle("POST /till-device/current", server.uiTill)
	mux.HandleFunc("GET "+uiPrefix+"/live-changes", server.requireSession(server.uiLive))
}

// writeUIError answers {"error": "words"}, as the main server does.
func writeUIError(writer http.ResponseWriter, err error) {
	recorder := &uiErrorWriter{header: http.Header{}}
	writeError(recorder, err)
	writeJSON(writer, recorder.status, map[string]any{"error": uiErrorText(err)})
}

type uiErrorWriter struct {
	header http.Header
	status int
}

func (recorder *uiErrorWriter) Header() http.Header            { return recorder.header }
func (recorder *uiErrorWriter) WriteHeader(status int)         { recorder.status = status }
func (recorder *uiErrorWriter) Write(data []byte) (int, error) { return len(data), nil }

func uiErrorText(err error) string {
	var known *Error
	if errors.As(err, &known) && known.Message != "" {
		return known.Message
	}
	return "The request failed"
}

func uiInvalid(message string) error { return &Error{Code: CodeValidation, Message: message} }

func uiObject(name string) error {
	if !uiNamePattern.MatchString(name) {
		return uiInvalid("Invalid object name")
	}
	return nil
}

// --- reads ---

type uiFilter struct {
	Field    string          `json:"field"`
	Operator string          `json:"operator"`
	Value    json.RawMessage `json:"value"`
}

var uiOperators = map[string]FilterOperator{
	"eq": FilterEqual, "ne": FilterNotEqual, "lt": FilterLess, "lte": FilterLessEqual,
	"gt": FilterGreater, "gte": FilterGreaterEq, "contains": FilterContains,
	"startsWith": FilterStartsWith, "matches": FilterMatches, "includes": FilterIncludes,
	"excludes": FilterExcludes, "in": FilterIn, "isBlank": FilterIsBlank, "isNotBlank": FilterIsNotBlank,
}

func uiFieldPath(field string) (string, []string) {
	if lookup, name, ok := strings.Cut(field, "."); ok {
		return name, []string{lookup}
	}
	return field, nil
}

func uiFilters(raw string) (*Filter, error) {
	if raw == "" {
		return nil, nil
	}
	if len(raw) > 12000 {
		return nil, uiInvalid("Invalid record filters")
	}
	var list []uiFilter
	if err := json.Unmarshal([]byte(raw), &list); err != nil || len(list) > 20 {
		return nil, uiInvalid("Invalid record filters")
	}
	all := &Filter{Operator: FilterAnd}
	for _, item := range list {
		operator, known := uiOperators[item.Operator]
		if !known || !uiFieldPattern.MatchString(item.Field) {
			return nil, uiInvalid("Invalid record filter")
		}
		field, path := uiFieldPath(item.Field)
		leaf := &Filter{Operator: operator, Field: field, RelationshipPath: path}
		var text string
		var texts []string
		switch {
		case json.Unmarshal(item.Value, &text) == nil:
			leaf.Value = text
			if operator == FilterIn {
				leaf.Values = []Value{text}
			}
		case json.Unmarshal(item.Value, &texts) == nil:
			if operator != FilterIn {
				return nil, uiInvalid("Invalid record filter")
			}
			for _, one := range texts {
				leaf.Values = append(leaf.Values, one)
			}
			if len(leaf.Values) == 0 {
				leaf = &Filter{Operator: FilterConstFalse}
			}
		default:
			return nil, uiInvalid("Invalid record filter")
		}
		all.Children = append(all.Children, leaf)
	}
	return all, nil
}

func (server *Server) uiList(ctx context.Context, session Session, object string, query url.Values) (any, error) {
	if err := uiObject(object); err != nil {
		return nil, err
	}
	// Anything this list does not know is refused, never ignored: a filter
	// left out would show more rows than were asked for.
	for name := range query {
		switch name {
		case "limit", "offset", "filters", "cursor", "sortField", "sortDirection":
		default:
			return nil, uiInvalid("Invalid record list query")
		}
	}
	filter, err := uiFilters(query.Get("filters"))
	if err != nil {
		return nil, err
	}
	read := Query{Object: object, AllFields: true, Filter: filter, Limit: 50, Cursor: query.Get("cursor")}
	if text := query.Get("limit"); text != "" {
		if read.Limit, err = strconv.Atoi(text); err != nil || read.Limit < 1 {
			return nil, uiInvalid("Invalid pagination")
		}
	}
	if text := query.Get("offset"); text != "" {
		if read.Offset, err = strconv.Atoi(text); err != nil || read.Offset < 0 {
			return nil, uiInvalid("Invalid pagination")
		}
	}
	if field := query.Get("sortField"); field != "" {
		if !uiNamePattern.MatchString(field) {
			return nil, uiInvalid("Invalid sort field")
		}
		read.Sort = []SortField{{Field: field, Descending: query.Get("sortDirection") == "desc"}}
	}
	if err := server.services.Permissions.Require(ctx, session, object, PermissionRead); err != nil {
		return nil, err
	}
	result, err := server.services.Data.Query(ctx, session, read)
	if err != nil {
		return nil, err
	}
	if result.Records == nil {
		result.Records = []Record{}
	}
	if err := server.uiRecords(ctx, session, object, result.Records...); err != nil {
		return nil, err
	}
	answer := map[string]any{"records": result.Records, "total": result.Total}
	if result.NextCursor != "" {
		answer["nextCursor"] = result.NextCursor
	}
	return answer, nil
}

// uiRecords writes dates as the main server does ("2026-12-24T00:00:00.000Z"),
// so the page's own formulas and comparisons read the same text from both.
func (server *Server) uiRecords(ctx context.Context, session Session, object string, records ...Record) error {
	rules, err := server.core.loadObjectRules(ctx, session, object, false)
	if err != nil {
		return err
	}
	for _, record := range records {
		for field, value := range record {
			kind := ""
			if rules != nil && rules.fields[field] != nil {
				kind = rules.fields[field].dataType
			}
			if field == "CreatedAt" || field == "LastModifiedDate" {
				kind = "datetime"
			}
			if kind == "date" || kind == "datetime" {
				record[field] = uiTime(value)
			}
		}
	}
	return nil
}

func uiTime(value Value) Value {
	at, ok := value.(time.Time)
	if text, isText := value.(string); isText {
		for _, layout := range []string{time.RFC3339Nano, "2006-01-02"} {
			if parsed, err := time.Parse(layout, text); err == nil {
				at, ok = parsed, true
				break
			}
		}
	}
	if !ok {
		return value
	}
	return at.UTC().Format("2006-01-02T15:04:05.000Z")
}

func (server *Server) uiSum(ctx context.Context, session Session, object, field, filters string) (any, error) {
	if err := uiObject(object); err != nil {
		return nil, err
	}
	if !uiNamePattern.MatchString(field) {
		return nil, uiInvalid("Invalid aggregate request")
	}
	filter, err := uiFilters(filters)
	if err != nil {
		return nil, err
	}
	total, err := server.uiAggregate(ctx, session, object, field, AggregateSum, filter)
	if err != nil {
		return nil, err
	}
	return map[string]any{"sum": total}, nil
}

func (server *Server) uiAggregate(ctx context.Context, session Session, object, field string, function AggregateFunction, filter *Filter) (float64, error) {
	if field != "" {
		// A total tells about its field: it needs the right to read it.
		readable, err := server.core.readableFields(ctx, session, object, []string{field})
		if err != nil {
			return 0, err
		}
		if !readable[field] {
			return 0, &Error{Code: CodePermissionDenied, Message: "Insufficient permission to read " + object + "." + field}
		}
	}
	query := AggregateQuery{Object: object, Function: function, ValueField: FieldRef{Field: field}}
	if filter != nil {
		for _, leaf := range filter.Children {
			value := leaf.Value
			if len(leaf.Values) > 0 {
				value = append([]any{}, leaf.Values...)
			}
			query.Criteria = append(query.Criteria, Criterion{Field: leaf.Field,
				RelationshipPath: leaf.RelationshipPath, Operator: leaf.Operator, Value: value})
		}
	}
	return server.services.Data.Aggregate(ctx, session, query)
}

type uiTotal struct {
	Kind     string              `json:"kind"`
	Object   string              `json:"object"`
	Field    string              `json:"field"`
	Criteria [][]json.RawMessage `json:"criteria"`
}

var uiTotalKinds = map[string]AggregateFunction{
	"COUNTIFS": AggregateCount, "SUMIFS": AggregateSum, "AVERAGEIFS": AggregateAverage,
	"MINIFS": AggregateMin, "MAXIFS": AggregateMax,
}

// uiCriterion is one field = value of a total: blank is the blank test and
// * or ? is a wildcard, as criteriaFilters reads them (page-code-runtime.ts).
func uiCriterion(field string, path []string, value any) (*Filter, error) {
	leaf := &Filter{Operator: FilterEqual, Field: field, RelationshipPath: path}
	switch typed := value.(type) {
	case nil:
		leaf.Operator = FilterIsBlank
	case string:
		leaf.Value = typed
		if typed == "" {
			leaf.Operator = FilterIsBlank
		} else if strings.ContainsAny(typed, "*?") {
			leaf.Operator = FilterMatches
		}
	case float64, bool:
		leaf.Value = typed
	default:
		return nil, uiInvalid("Criteria for " + field + " must be a single value")
	}
	return leaf, nil
}

func (server *Server) uiTotal(ctx context.Context, session Session, raw json.RawMessage) (any, error) {
	var total uiTotal
	if err := json.Unmarshal(raw, &total); err != nil || len(total.Criteria) > 20 {
		return nil, uiInvalid("Invalid total")
	}
	function, known := uiTotalKinds[total.Kind]
	if !known || !uiNamePattern.MatchString(total.Object) {
		return nil, uiInvalid("Invalid total")
	}
	field := ""
	if function != AggregateCount {
		if field = total.Field; !uiNamePattern.MatchString(field) {
			return nil, uiInvalid("Invalid total")
		}
	}
	filter := &Filter{Operator: FilterAnd}
	for _, pair := range total.Criteria {
		var name string
		var value any
		if len(pair) != 2 || json.Unmarshal(pair[0], &name) != nil || !uiFieldPattern.MatchString(name) ||
			json.Unmarshal(pair[1], &value) != nil {
			return nil, uiInvalid("Invalid total")
		}
		own, path := uiFieldPath(name)
		leaf, err := uiCriterion(own, path, value)
		if err != nil {
			return nil, err
		}
		filter.Children = append(filter.Children, leaf)
	}
	return server.uiAggregate(ctx, session, total.Object, field, function, filter)
}

func (server *Server) uiRecordsBatch(request *http.Request, session Session) (any, error) {
	var body struct {
		Reads []struct {
			Object string `json:"object"`
			Query  string `json:"query"`
		} `json:"reads"`
		Totals []json.RawMessage `json:"totals"`
	}
	if err := readJSON(request, &body); err != nil || len(body.Reads) > uiMaxReads ||
		len(body.Reads)+len(body.Totals) == 0 {
		return nil, uiInvalid("Invalid record batch")
	}
	if len(body.Totals) > uiMaxTotals {
		body.Totals = body.Totals[:uiMaxTotals]
	}
	ctx := withRequestCache(request.Context())
	answers, totals := make([]any, len(body.Reads)), make([]any, len(body.Totals))
	// A few at a time: one page open must not hold every database line.
	slots := make(chan struct{}, uiReadsAtOnce)
	done := make(chan struct{}, len(answers)+len(totals))
	start := func(run func()) {
		slots <- struct{}{}
		go func() {
			defer func() { <-slots; done <- struct{}{} }()
			run()
		}()
	}
	for index, read := range body.Reads {
		start(func() {
			values, err := url.ParseQuery(read.Query)
			if err != nil || len(read.Query) > 16000 {
				answers[index] = map[string]any{"ok": false, "error": "Invalid record list query"}
				return
			}
			data, err := server.uiList(ctx, session, read.Object, values)
			if err != nil {
				answers[index] = map[string]any{"ok": false, "error": uiErrorText(err)}
				return
			}
			answers[index] = map[string]any{"ok": true, "data": data}
		})
	}
	for index, total := range body.Totals {
		start(func() {
			value, err := server.uiTotal(ctx, session, total)
			if err != nil {
				value = map[string]any{"error": uiErrorText(err)}
			}
			totals[index] = value
		})
	}
	for range len(answers) + len(totals) {
		<-done
	}
	answer := map[string]any{"answers": answers}
	if len(totals) > 0 {
		answer["totals"] = totals
	}
	return answer, nil
}

// --- writes ---

func uiValues(request *http.Request) (map[string]Value, error) {
	var values map[string]Value
	if err := readJSON(request, &values); err != nil || values == nil {
		return nil, uiInvalid("Invalid record values")
	}
	return values, nil
}

func (server *Server) uiCreate(request *http.Request, session Session) (any, error) {
	object := request.PathValue("object")
	if err := uiObject(object); err != nil {
		return nil, err
	}
	values, err := uiValues(request)
	if err != nil {
		return nil, err
	}
	record, err := server.services.Records.Create(withRequestCache(request.Context()), session, object, values)
	if err != nil {
		return nil, err
	}
	return map[string]any{"id": record["Id"], "record": record}, server.uiRecords(request.Context(), session, object, record)
}

func (server *Server) uiUpdate(request *http.Request, session Session) (any, error) {
	object, id := request.PathValue("object"), request.PathValue("id")
	if err := uiObject(object); err != nil {
		return nil, err
	}
	values, err := uiValues(request)
	if err != nil {
		return nil, err
	}
	record, err := server.services.Records.Update(withRequestCache(request.Context()), session, object, id, values, UpdateOptions{})
	if err != nil {
		return nil, err
	}
	return map[string]any{"record": record}, server.uiRecords(request.Context(), session, object, record)
}

func (server *Server) uiDelete(request *http.Request, session Session) (any, error) {
	object := request.PathValue("object")
	if err := uiObject(object); err != nil {
		return nil, err
	}
	return nil, server.services.Records.Delete(withRequestCache(request.Context()), session, object, request.PathValue("id"))
}

type uiWrite struct {
	Op     string           `json:"op"`
	Object string           `json:"object"`
	ID     any              `json:"id"`
	Values map[string]Value `json:"values"`
}

// uiReference reads {"$ref": n}: the Id write n of the same batch made.
func uiReference(value any) (int, bool) {
	reference, ok := value.(map[string]any)
	if !ok || len(reference) != 1 {
		return 0, false
	}
	number, ok := reference["$ref"].(float64)
	return int(number), ok && number == float64(int(number))
}

func uiResolve(value any, ids []any, at int) (any, error) {
	number, ok := uiReference(value)
	if !ok {
		return value, nil
	}
	if number < 0 || number >= at || ids[number] == nil {
		return nil, uiInvalid("Invalid record reference")
	}
	return ids[number], nil
}

func (server *Server) uiRecordsTransaction(request *http.Request, session Session) (any, error) {
	var body struct {
		Writes  []uiWrite `json:"writes"`
		BatchID *string   `json:"batchId"`
	}
	if request.ContentLength > uiMaxWriteBytes || readJSON(request, &body) != nil ||
		len(body.Writes) == 0 || len(body.Writes) > uiMaxWrites ||
		body.BatchID != nil && !uiBatchPattern.MatchString(*body.BatchID) {
		return nil, uiInvalid("Invalid record transaction")
	}
	for _, write := range body.Writes {
		if !uiNamePattern.MatchString(write.Object) {
			return nil, uiInvalid("Invalid record transaction")
		}
	}
	if body.BatchID != nil {
		// Offline batches are remembered by the main server.
		return nil, uiInvalid("Offline batches are saved by the main server")
	}
	ctx := withRequestCache(request.Context())
	ids := make([]any, len(body.Writes))
	err := server.services.Transactions.InTransaction(ctx, session, TransactionOptions{}, func(tx Services) error {
		for index, write := range body.Writes {
			resolved, err := uiResolve(write.ID, ids, index)
			if err != nil {
				return err
			}
			id, _ := resolved.(string)
			for field, value := range write.Values {
				if write.Values[field], err = uiResolve(value, ids, index); err != nil {
					return err
				}
			}
			if write.Op != "create" && id == "" {
				return uiInvalid("Invalid record reference")
			}
			if write.Op != "remove" && write.Values == nil {
				return uiInvalid("Invalid record values")
			}
			switch write.Op {
			case "create":
				record, err := tx.Records.Create(ctx, session, write.Object, write.Values)
				if err != nil {
					return err
				}
				ids[index] = record["Id"]
			case "update":
				if _, err := tx.Records.Update(ctx, session, write.Object, id, write.Values, UpdateOptions{}); err != nil {
					return err
				}
				ids[index] = id
			case "remove":
				if err := tx.Records.Delete(ctx, session, write.Object, id); err != nil {
					return err
				}
			default:
				return uiInvalid("Invalid record transaction")
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "ids": ids}, nil
}

// --- the till ---

func (server *Server) uiTill(request *http.Request, session Session) (any, error) {
	var body struct {
		DeviceKey string `json:"deviceKey"`
	}
	if err := readJSON(request, &body); err != nil {
		return nil, uiInvalid("Invalid request body")
	}
	if !deviceKeyPattern.MatchString(body.DeviceKey) {
		return map[string]any{"till": nil, "mirrorKey": ""}, nil
	}
	till, mirrorKey := server.core.tillOfDevice(request.Context(), session, body.DeviceKey)
	if toText(till["Id"]) == "" {
		return map[string]any{"till": nil, "mirrorKey": mirrorKey}, nil
	}
	return map[string]any{"till": till, "mirrorKey": mirrorKey}, nil
}

// --- actions ---

type uiActionRequest struct {
	Page      string `json:"page"`
	Action    string `json:"action"`
	Event     string `json:"event"` // what follows a message box's answer
	RequestID string `json:"requestId"`
	ClientID  string `json:"clientId"`
	Input     struct {
		Values    map[string]Value `json:"values"`
		RecordID  string           `json:"recordId"`
		RowObject string           `json:"rowObject"`
		Event     map[string]Value `json:"event"`
		SessionID string           `json:"sessionId"`
		DeviceKey string           `json:"deviceKey"`
		Answers   map[string]Value `json:"answers"`
	} `json:"input"`
}

// uiPageValues turns the TS page's flat values ("Pin_DOT_Value") into the
// nested ones formulas read (@ThisPage.Pin.Value).
func uiPageValues(sent map[string]Value) map[string]Value {
	values := map[string]Value{}
	named := map[string]map[string]Value{}
	for name, value := range sent {
		part, property, ok := strings.Cut(strings.ReplaceAll(name, "_DOT_", "."), ".")
		if !ok || part == "" || property == "" {
			continue
		}
		if named[part] == nil {
			named[part] = map[string]Value{}
		}
		named[part][property] = value
	}
	for part, properties := range named {
		for property, value := range properties {
			if strings.EqualFold(property, "Value") {
				SetPageValue(values, part, value)
			}
		}
		child := childMap(childMap(values, "ThisPage"), part)
		for property, value := range properties {
			property = strings.TrimPrefix(property, "Selected.")
			switch strings.ToLower(property) {
			case "value":
			case "id", "name", "text", "field", "criteria":
				// What is picked: @ThisPage.List.Id and .Selected.Id.
				putValue(child, property, value)
				putValue(childMap(child, "Selected"), property, value)
			default:
				SetPageProperty(values, part, property, value)
			}
		}
	}
	return values
}

func (server *Server) uiAction(request *http.Request, session Session) (any, error) {
	var body uiActionRequest
	if err := readJSON(request, &body); err != nil || !uiPagePattern.MatchString(body.Page) || len(body.Action) > 160 ||
		body.Event != "" && !uiEventPattern.MatchString(body.Event) {
		return nil, uiInvalid("Invalid action")
	}
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		return nil, err
	}
	action, known := pkg.uiActions[body.Page][body.Action]
	if !known {
		return nil, &Error{Code: CodeNotFound, Message: "This action is not in the published app. Publish GO again."}
	}
	event := action.Event
	if body.Event != "" {
		// Only an answer of this same action's own boxes.
		if first, _ := splitBoxEvent(body.Event); first != action.Event {
			return nil, uiInvalid("Invalid action")
		}
		event = body.Event
	}
	// The sale of this page and tab, as its lists filter on it.
	if guestRecordPattern.MatchString(body.Input.SessionID) {
		session.pageSession = body.Input.SessionID
	}
	ctx := withClientID(withRequestCache(request.Context()), body.ClientID)
	values := uiPageValues(body.Input.Values)
	page := childMap(values, "ThisPage")
	page["Input"] = map[string]any{"recordId": body.Input.RecordID}
	page["Device"] = map[string]any{"Key": body.Input.DeviceKey}
	tap := map[string]any{"recordId": body.Input.RecordID}
	for _, name := range []string{"value", "index", "label"} {
		if value, sent := body.Input.Event[name]; sent && value != nil {
			tap[name] = value
		}
	}
	// The tapped row is read again with this person's rights: nothing about
	// it comes from the browser.
	if body.Input.RecordID != "" && uiNamePattern.MatchString(body.Input.RowObject) {
		record, err := server.services.Records.Get(ctx, session, body.Input.RowObject, body.Input.RecordID)
		if err == nil {
			row := map[string]any(record)
			tap["record"], values[body.Input.RowObject] = row, row
		} else if !IsNotFound(err) && !IsPermissionDenied(err) {
			return nil, err
		}
	}
	values["event"] = tap
	values = server.fillPageValues(ctx, request, session, values)
	requestID := ""
	if uiBatchPattern.MatchString(body.RequestID) {
		requestID = body.RequestID
	}
	result, err := server.services.Flows.ExecuteAction(ctx, session, pkg.app, action.BindingKey, event,
		ActionInputs{Values: values, Answers: body.Input.Answers, RequestID: requestID})
	if err != nil {
		return nil, err
	}
	if result.Needs != nil {
		return map[string]any{"ok": false, "effects": []any{}, "changes": []any{}, "needs": map[string]any{
			"kind": result.Needs.Kind, "key": result.Needs.Key, "message": result.Needs.Prompt,
			"template": result.Needs.Template, "recordId": result.Needs.RecordID}}, nil
	}
	effects := []any{}
	for _, effect := range result.Effects {
		if answer := uiEffect(effect); answer != nil {
			effects = append(effects, answer)
		} else {
			result.Warnings = append(result.Warnings, "This app cannot do "+string(effect.Kind)+" here")
		}
	}
	answer := map[string]any{"ok": true, "effects": effects, "changes": server.uiChanges(ctx, session, result.Written)}
	if len(result.Warnings) > 0 {
		answer["warning"] = strings.Join(result.Warnings, "; ")
	}
	return answer, nil
}

// uiChanges reads what the action saved as this person sees it now, after
// every rule and roll-up of the save.
func (server *Server) uiChanges(ctx context.Context, session Session, written []WrittenRecord) []any {
	changes := []any{}
	for _, item := range written {
		record := Record{"Id": item.ID}
		if item.Operation != "delete" {
			// A person who may save but not read keeps only the Id.
			if found, err := server.services.Records.Get(ctx, session, item.Object, item.ID); err == nil {
				record = found
				_ = server.uiRecords(ctx, session, item.Object, record)
			}
		}
		changes = append(changes, map[string]any{
			"objectApiName": item.Object, "operation": item.Operation, "record": record})
	}
	return changes
}

func uiAddress(effect Effect) string {
	query := []string{}
	if effect.Component != "" && effect.Tab != "" {
		query = append(query, "tab="+url.QueryEscape(effect.Component)+":"+url.QueryEscape(effect.Tab))
	}
	if effect.Mode == "popup" || effect.Mode == "fullscreen" || effect.Mode == "forced" {
		query = append(query, "popup=1")
	}
	if effect.RecordID != "" {
		query = append(query, "recordId="+url.QueryEscape(effect.RecordID))
	}
	address := "/pages/" + url.PathEscape(effect.Page)
	if len(query) > 0 {
		address += "?" + strings.Join(query, "&")
	}
	return address
}

// uiEffect is one step as the TS app applies it (data/actions.ts), or nil
// when that app has no such step.
func uiEffect(effect Effect) map[string]any {
	switch effect.Kind {
	case EffectScreen:
		if effect.Mode == "popup" || effect.Mode == "fullscreen" || effect.Mode == "forced" {
			return map[string]any{"popup": map[string]any{"to": uiAddress(effect)}}
		}
		return map[string]any{"go": uiAddress(effect)}
	case EffectCloseScreen:
		return map[string]any{"close": true}
	case EffectLockScreen:
		return map[string]any{"lockscreen": true}
	case EffectInfoScreen, EffectConfirmScreen:
		kind := "info"
		if effect.Kind == EffectConfirmScreen {
			kind = "confirm"
		}
		return map[string]any{"box": map[string]any{"kind": kind, "message": effect.Message,
			"yes": effect.Yes, "no": effect.No}}
	case EffectSetValue:
		return map[string]any{"set": map[string]any{"component": effect.Component, "property": "Value", "value": effect.Value}}
	case EffectSetProperty:
		return map[string]any{"set": map[string]any{"component": effect.Component, "property": effect.Property, "value": effect.Value}}
	case EffectPrint:
		return map[string]any{"print": map[string]any{"template": effect.Template, "value": effect.RecordID, "printer": effect.Device}}
	case EffectDevice:
		return map[string]any{"device": map[string]any{"device": effect.Device, "command": effect.DeviceCommand, "text": effect.Text}}
	case EffectFlow:
		return map[string]any{"flow": effect.FlowAPI}
	}
	return nil
}

// --- live changes ---

func (server *Server) uiLive(writer http.ResponseWriter, request *http.Request, session Session) {
	flusher, ok := writer.(http.Flusher)
	if !ok {
		writeUIError(writer, &Error{Code: CodeUnavailable, Message: "Live changes unavailable"})
		return
	}
	store, _ := server.core.database.(*postgresStore)
	server.core.live.listen(store, server.core.pollerStop)
	header := writer.Header()
	header.Set("Content-Type", "text/event-stream; charset=utf-8")
	header.Set("Cache-Control", "no-cache, no-transform, private")
	// Nginx passes each event on at once.
	header.Set("X-Accel-Buffering", "no")
	writer.WriteHeader(http.StatusOK)
	control := http.NewResponseController(writer)
	send := func(text string) bool {
		// A screen that stopped reading (asleep, no network) is let go.
		_ = control.SetWriteDeadline(time.Now().Add(uiHeartbeat))
		if _, err := fmt.Fprint(writer, text); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}
	_, number, _, _ := server.core.live.changesSince(0, session.tenantID)
	if !send("event: ready\ndata: {}\n\n") {
		return
	}
	token := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
	readable, readAt := map[string]bool{}, time.Now()
	beat := time.NewTicker(uiHeartbeat)
	defer beat.Stop()
	for {
		events, now, again, wake := server.core.live.changesSince(number, session.tenantID)
		number = now
		if again && !send("event: resync\ndata: {}\n\n") {
			return
		}
		if time.Since(readAt) > uiReadableFor {
			readable, readAt = map[string]bool{}, time.Now()
		}
		for _, event := range events {
			if event.object == "" {
				continue
			}
			allowed, known := readable[event.object]
			if !known {
				var err error
				if allowed, err = server.services.Permissions.Allowed(request.Context(), session, event.object, PermissionRead); err != nil {
					continue
				}
				readable[event.object] = allowed
			}
			if !allowed {
				continue
			}
			change := map[string]any{"object": event.object, "ids": append([]string{}, event.ids...),
				"count": event.count, "operation": event.operation}
			if event.client != "" {
				change["client"] = event.client
			}
			encoded, _ := json.Marshal(change)
			if !send("event: change\ndata: " + string(encoded) + "\n\n") {
				return
			}
		}
		select {
		case <-request.Context().Done():
			return
		case <-wake:
		case <-beat.C:
			// Signed out, or the token ran out: the app signs in again.
			if _, err := server.services.Sessions.ValidateAccessToken(request.Context(), token); errors.Is(err, ErrSessionInvalid) {
				return
			}
			if !send(": keepalive\n\n") {
				return
			}
		}
	}
}
