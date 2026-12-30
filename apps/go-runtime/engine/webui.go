package engine

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// The calls of a published GO app under /api/go/ui. The app is the live UI
// (apps/web/go-ui), so they take and answer exactly what the main server's
// /api routes do: records here, pages and buttons in livepages.go. Rights,
// rules, triggers and saves are the engine's own services. What the Go
// server does not do stays on /api: the two share the same sign-in tables.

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
	uiBatchPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
)

func (server *Server) registerUIRoutes(mux *http.ServeMux) {
	handle := func(route string, run func(*http.Request, Session) (any, error)) {
		method, path, _ := strings.Cut(route, " ")
		mux.HandleFunc(method+" "+uiPrefix+path, server.requireSession(
			func(writer http.ResponseWriter, request *http.Request, session Session) {
				request = request.WithContext(WithOrigin(request.Context(), siteOf(request)))
				answer, err := run(request, session)
				if err != nil {
					server.logTillRefusal(request, err)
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
	handle("GET /records/{object}/aggregate", func(request *http.Request, session Session) (any, error) {
		query := request.URL.Query()
		return server.uiSum(request.Context(), session, request.PathValue("object"), query.Get("field"), query.Get("filters"))
	})
	handle("GET /records/{object}/typed-aggregate/{field}", func(request *http.Request, session Session) (any, error) {
		return server.uiSum(request.Context(), session, request.PathValue("object"), request.PathValue("field"), "")
	})
	// People and the company are kept in the platform's own tables (people.go).
	own := func(people, company, record func(*http.Request, Session) (any, error)) func(*http.Request, Session) (any, error) {
		return func(request *http.Request, session Session) (any, error) {
			switch object := request.PathValue("object"); {
			case object == "User" && people != nil:
				return people(request, session)
			case object == "Tenant" && company != nil:
				return company(request, session)
			}
			return record(request, session)
		}
	}
	handle("GET /records/{object}", own(server.uiUsers, server.uiTenants, func(request *http.Request, session Session) (any, error) {
		return server.uiList(withRequestCache(request.Context()), session, request.PathValue("object"), request.URL.Query())
	}))
	handle("POST /records/{object}", own(server.uiCreateUser, nil, server.uiCreate))
	handle("PATCH /records/{object}/{id}", own(server.uiUpdateUser, nil, server.uiUpdate))
	handle("PUT /records/{object}/{id}", own(server.uiUpdateUser, nil, server.uiUpdate))
	handle("DELETE /records/{object}/{id}", own(server.uiDeleteUser, nil, server.uiDelete))
	handle("GET /records/{object}/{id}", own(server.uiUser, server.uiTenant, func(*http.Request, Session) (any, error) {
		return nil, uiInvalid("A record with its page is opened by the main server")
	}))
	handle("POST /till-device/current", server.uiTill)
	handle("POST /apps/{app}/flows/{flow}/execute", server.uiFlow)
	handle("POST /apps/{app}/flow-interviews/{run}/next", server.uiFlowNext)
	handle("POST /action-formulas/device-job", server.uiDeviceJob)
	// What a formula asks for after the tap: SIGNIN, PAIRDISPLAY, PAIRGUEST,
	// a value or a Sub on another screen, and a PDF drawn by CREATEPDF.
	for route, run := range map[string]sessionHandler{
		"/me/staff-signin": server.uiStaffSignIn, "/media-assets": server.uiSaveFile,
		"/screens/approve": server.handleScreenApprove, "/screens/list": server.handleScreenList,
		"/screens/rename": server.handleScreenRename, "/screens/revoke": server.handleScreenRevoke,
		"/screens/session": server.handleScreenSession, "/screens/current-session": server.handleScreenCurrentSession,
		"/screens/tab": server.handleScreenTab, "/screens/value": server.handleScreenValue,
		"/screens/run": server.handleScreenRun, "/screens/corner": server.handleScreenCorner,
	} {
		mux.HandleFunc("POST "+uiPrefix+route, server.requireSession(run))
	}
	server.registerLiveRoutes(mux, handle)
	mux.HandleFunc("GET "+uiPrefix+"/live-changes", server.requireSession(server.uiLive))
}

var siteHostPattern = regexp.MustCompile(`^[A-Za-z0-9.-]+(:\d{1,5})?$`)

// siteOf is this site's address, for links that are sent out (requestOrigin,
// PageScriptController.ts).
func siteOf(request *http.Request) string {
	scheme, host, ok := strings.Cut(request.Header.Get("Origin"), "://")
	if ok && (scheme == "http" || scheme == "https") && siteHostPattern.MatchString(host) {
		return scheme + "://" + host
	}
	if !siteHostPattern.MatchString(request.Host) {
		return ""
	}
	if request.TLS != nil || strings.EqualFold(request.Header.Get("X-Forwarded-Proto"), "https") {
		return "https://" + request.Host
	}
	return "http://" + request.Host
}

// writeUIError answers {"error": "words"}, as the main server does.
func writeUIError(writer http.ResponseWriter, err error) {
	var database *pgconn.PgError
	if errors.As(err, &database) && (database.Code == "23503" || database.Code == "23505") {
		err = &Error{Code: CodeConflict, Message: "Policy dependency or duplicate identity conflict"}
	}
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
	question, err := parseListQuestion(query)
	if err != nil {
		return nil, err
	}
	if view := query.Get("viewId"); view != "" {
		if err := server.core.savedView(ctx, session, object, view, question); err != nil {
			return nil, err
		}
	}
	var result *QueryResult
	if server.core.isSetupObject(object) {
		result, err = server.core.listSetupRecords(ctx, session, object, question)
	} else {
		result, err = server.core.listRecords(ctx, session, object, question)
	}
	if err != nil {
		return nil, err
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
	if err := server.uiMayFilter(ctx, session, object, filter); err != nil {
		return 0, err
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
				server.logTillRefusal(request, fmt.Errorf("%s: %w", read.Object, err))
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
	options, err := unchangedSince(request)
	if err != nil {
		return nil, err
	}
	record, err := server.services.Records.Update(withRequestCache(request.Context()), session, object, id, values, options)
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
	options, err := unchangedSince(request)
	if err != nil {
		return nil, err
	}
	ctx, id := withRequestCache(request.Context()), request.PathValue("id")
	if options.IfUnmodifiedSince == nil {
		return nil, server.services.Records.Delete(ctx, session, object, id)
	}
	return nil, server.services.Transactions.InTransaction(ctx, session, TransactionOptions{}, func(tx Services) error {
		if err := server.core.stillAsRead(ctx, tx, session, object, id, *options.IfUnmodifiedSince); err != nil {
			return err
		}
		return tx.Records.Delete(ctx, session, object, id)
	})
}

// unchangedSince reads If-Unmodified-Since: save only if nobody else did.
func unchangedSince(request *http.Request) (UpdateOptions, error) {
	text := request.Header.Get("If-Unmodified-Since")
	if text == "" {
		return UpdateOptions{}, nil
	}
	for _, layout := range []string{time.RFC3339Nano, http.TimeFormat, time.RFC1123, time.RFC1123Z} {
		if at, err := time.Parse(layout, text); err == nil {
			return UpdateOptions{IfUnmodifiedSince: &at}, nil
		}
	}
	return UpdateOptions{}, uiInvalid("Invalid record modification precondition")
}

func (core *engineCore) stillAsRead(ctx context.Context, tx Services, session Session, object, id string, read time.Time) error {
	record, err := tx.Records.Get(ctx, session, object, id)
	if err != nil {
		return err
	}
	if changed, err := time.Parse(time.RFC3339Nano, toText(record["LastModifiedDate"])); err == nil && changed.After(read.Add(999*time.Millisecond)) {
		return ErrConflict
	}
	return nil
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
	ctx := withRequestCache(request.Context())
	ids := make([]any, len(body.Writes))
	err := server.core.inTransactionWith(ctx, session, func(txCore *engineCore) error {
		tx, database := txCore.services, txCore.querierFor(ctx)
		if body.BatchID != nil {
			// A till that was offline sends its batch again until it is answered:
			// one already saved is answered with its saved ids, never saved twice.
			if _, err := database.query(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, session.tenantID+":"+*body.BatchID); err != nil {
				return err
			}
			saved, err := database.query(ctx, `SELECT ids::text AS ids FROM md_record_batches WHERE tenant_id = $1 AND batch_id = $2`, session.tenantID, *body.BatchID)
			if err != nil {
				return err
			}
			if len(saved) > 0 {
				return json.Unmarshal([]byte(rowString(saved[0], "ids")), &ids)
			}
		}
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
		if body.BatchID != nil {
			encoded, err := json.Marshal(ids)
			if err != nil {
				return err
			}
			_, err = database.exec(ctx, `INSERT INTO md_record_batches (tenant_id, batch_id, ids) VALUES ($1, $2, $3::jsonb)`, session.tenantID, *body.BatchID, string(encoded))
			return err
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
	mayRead := func(object string) bool {
		allowed, known := readable[object]
		if !known {
			var err error
			if allowed, err = server.services.Permissions.Allowed(request.Context(), session, object, PermissionRead); err != nil {
				return false
			}
			readable[object] = allowed
		}
		return allowed
	}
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
			if event.relay != "" {
				// A tap on this login's other screen, as it was made; screens
				// know their own by its name.
				if event.userID != session.userID {
					continue
				}
				tap := event.tap
				tap.Changes = []liveTapChange{}
				for _, change := range event.tap.Changes {
					if mayRead(change.Object) {
						tap.Changes = append(tap.Changes, change)
					}
				}
				if event.relay == "preview" && len(tap.Changes) == 0 {
					continue
				}
				encoded, err := json.Marshal(tap)
				if err == nil && !send("event: "+event.relay+"\ndata: "+string(encoded)+"\n\n") {
					return
				}
				continue
			}
			if event.screen != "" {
				// The till opened another tab or sale: its customer screen follows now.
				// (Without this it noticed at its next look, up to half a minute later.)
				encoded, _ := json.Marshal(map[string]any{"device": event.screen})
				if !send("event: screen\ndata: " + string(encoded) + "\n\n") {
					return
				}
				continue
			}
			if event.object == "" {
				continue
			}
			if !mayRead(event.object) {
				continue
			}
			change := map[string]any{"object": event.object, "ids": append([]string{}, event.ids...),
				"count": event.count, "operation": event.operation}
			if event.client != "" {
				change["client"] = event.client
			}
			if rows, ok := server.liveRows(request.Context(), session, event); ok {
				change["rows"] = rows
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

// liveRows: the saved rows as this person may see them, so the page puts them
// in place and reads nothing again. An id left out was deleted or is not
// theirs to see. Not for deletes and bulk saves.
func (server *Server) liveRows(ctx context.Context, session Session, event liveEvent) ([]Record, bool) {
	if event.operation == "delete" || len(event.ids) == 0 || len(event.ids) > liveRowIDs || event.count > len(event.ids) {
		return nil, false
	}
	rows := make([]Record, 0, len(event.ids))
	for _, id := range event.ids {
		record, err := server.services.Records.Get(ctx, session, event.object, id)
		if errors.Is(err, ErrNotFound) || errors.Is(err, ErrPermissionDenied) {
			continue
		}
		if err != nil || server.uiRecords(ctx, session, event.object, record) != nil {
			return nil, false // the page reads them itself
		}
		rows = append(rows, record)
	}
	return rows, true
}

// --- after the tap ---

type sessionHandler = func(http.ResponseWriter, *http.Request, Session)

// uiStaffSignIn is SIGNIN: another person takes over this device
// (POST /api/me/staff-signin).
func (server *Server) uiStaffSignIn(writer http.ResponseWriter, request *http.Request, session Session) {
	writer.Header().Set("Cache-Control", "no-store")
	if request.Header.Get("X-Une-Guest") == "1" {
		writePlainError(writer, http.StatusForbidden, "Guest screens cannot sign staff in")
		return
	}
	var body struct {
		UserID any `json:"userId"`
		Secret any `json:"secret"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	person, _ := body.UserID.(string)
	secret, _ := body.Secret.(string)
	ctx := WithClientIP(request.Context(), clientAddress(request))
	if server.till != nil && !pinPattern.MatchString(secret) {
		// Passwords are only on the platform: it checks this one.
		server.till.staffPassword(writer, request, person, secret)
		return
	}
	next, tokens, err := server.services.Sessions.SignInPerson(ctx, session, person, secret)
	server.core.takePendingSignIn(session)
	if err != nil {
		var known *Error
		say := func(status int) {
			writeJSON(writer, status, server.core.whyNoSignIn(ctx, session, person, known))
		}
		switch {
		case errors.As(err, &known) && known.Code == CodeConflict:
			say(http.StatusLocked)
		case errors.As(err, &known) && known.Code == CodePermissionDenied:
			say(http.StatusForbidden)
		case errors.As(err, &known) && known.Code == CodeSessionInvalid:
			say(http.StatusUnauthorized)
		default:
			writeUIError(writer, err)
		}
		return
	}
	if tokens.AccessToken == "" { // a staff member: the same sign-in goes on
		writeJSON(writer, http.StatusOK, map[string]any{"staff": map[string]any{"id": next.staffID, "name": next.staffName, "userId": next.userID}})
		return
	}
	writer.Header().Set("Set-Cookie", refreshCookie(request, "md_refresh", tokens.RefreshToken))
	writeJSON(writer, http.StatusOK, map[string]any{"access_token": tokens.AccessToken,
		"expires_in": int64(time.Until(tokens.AccessExpiresAt).Round(time.Second) / time.Second)})
}

func (server *Server) uiDeviceJob(request *http.Request, session Session) (any, error) {
	var body struct {
		Key, Command, Text, Image any
	}
	if err := readLargeJSON(request, &body, 4<<20); err != nil {
		return nil, uiInvalid("Invalid request body")
	}
	text := func(value any) string { word, _ := value.(string); return word }
	key, command := text(body.Key), strings.ToUpper(text(body.Command))
	switch {
	case !networkDeviceKey.MatchString(key):
		return nil, uiInvalid("This network device has no CloudPRNT key. Create one in Setup → Named Devices.")
	case command != "PRINT" && command != "OPEN" && command != "CUT":
		return nil, uiInvalid("DEVICE command must be Print, Open or Cut")
	case len([]rune(text(body.Text))) > 20000:
		return nil, uiInvalid("DEVICE text is limited to 20,000 characters")
	}
	found, err := server.services.Data.Query(request.Context(), session, Query{Object: tillObject, AllFields: true, Limit: 1,
		Filter: &Filter{Operator: FilterAnd, Children: []*Filter{{Operator: FilterEqual, Field: "DeviceId", Value: key},
			{Operator: FilterEqual, Field: "Active", Value: true}}}})
	if err != nil {
		return nil, err
	}
	if len(found.Records) == 0 {
		return nil, uiInvalid("Network device not found or inactive")
	}
	if err := server.core.deviceJob(request.Context(), session, found.Records[0], command, text(body.Text), text(body.Image)); err != nil {
		return nil, err
	}
	return map[string]any{"queued": true}, nil
}

const uiFileBytes = 5 << 20

// uiSaveFile keeps a PDF the browser drew (CREATEPDF) with the company's
// files. Pictures are the main server's; on a till they are kept here first
// and told to the platform (tilllocal.go).
func (server *Server) uiSaveFile(writer http.ResponseWriter, request *http.Request, session Session) {
	answer, err := server.saveFile(request, session)
	if err != nil {
		writeUIError(writer, err)
		return
	}
	writeJSON(writer, http.StatusCreated, answer)
}

func (server *Server) saveFile(request *http.Request, session Session) (any, error) {
	ctx := request.Context()
	if err := server.services.Permissions.Require(ctx, session, "Files", PermissionCreate); err != nil {
		return nil, err
	}
	var body struct {
		Name          string `json:"name"`
		ContentType   string `json:"contentType"`
		ContentBase64 string `json:"contentBase64"`
	}
	if err := readLargeJSON(request, &body, 8<<20); err != nil {
		return nil, uiInvalid("Invalid media asset upload")
	}
	name := strings.Map(func(char rune) rune {
		if char < 0x20 || char == 0x7f || char == '/' || char == '\\' {
			return '_'
		}
		return char
	}, body.Name)
	name = truncateRunes(strings.TrimSpace(name), 255)
	if name == "" {
		return nil, uiInvalid("Invalid media asset name")
	}
	content, err := base64.StdEncoding.Strict().DecodeString(body.ContentBase64)
	if server.till != nil && body.ContentType != "application/pdf" {
		if err != nil {
			return nil, uiInvalid("Invalid image content for its declared format")
		}
		if err := checkPicture(body.ContentType, content); err != nil {
			return nil, err
		}
		content = shrinkPicture(body.ContentType, content)
		id, err := server.core.storeMediaAs(ctx, session, "", name, body.ContentType, content)
		if err != nil {
			return nil, err
		}
		return map[string]any{"id": strings.TrimPrefix(id, "asset:"), "name": name, "contentType": body.ContentType,
			"size": len(content), "assetRef": id}, nil
	}
	if body.ContentType != "application/pdf" || len(content) > uiFileBytes {
		return nil, uiInvalid("Invalid document format or size")
	}
	if err != nil || len(content) < 12 || !bytes.HasPrefix(content, []byte("%PDF-")) ||
		!bytes.Contains(content[max(0, len(content)-2048):], []byte("%%EOF")) {
		return nil, uiInvalid("Invalid PDF document content")
	}
	id, err := server.core.storeMediaPDF(ctx, session, name, content)
	if err != nil {
		return nil, err
	}
	id = strings.TrimPrefix(id, "asset:")
	return map[string]any{"id": id, "name": name, "contentType": body.ContentType, "size": len(content), "assetRef": "asset:" + id}, nil
}
