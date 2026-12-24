package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// A flow the live UI starts, with or without forms, copying the main runtime (FlowEngineCore
// execute, start and advanceInterview): every run has its row in md_flow_runs, a form pauses it
// there, and the answers go on from that row. The tables are the main server's own, so a paused
// flow shows in the same lists whichever server started it.

// flowForm is what a run started by the live UI keeps beside its variables.
type flowForm struct {
	runID   string
	history []string // the forms shown so far, for Back
	shapes  []flowShape
	paused  *flowElement // the form to show now
	until   time.Time    // Wait: when it goes on
	staged  bool         // an approval stage waits for its decision
}

// flowShape is one resource a paused run may keep: what it is and, for records, of which Object.
type flowShape struct{ name, kind, dataType string }

// flowFormError is a mistake in the form itself: the flow stays open so it can be corrected.
type flowFormError struct{ message string }

func (err *flowFormError) Error() string { return err.message }

var (
	flowInputName    = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_.]*$`)
	flowRequestID    = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	flowRunID        = regexp.MustCompile(`(?i)^[0-9a-f-]{36}$`)
	flowRecordID     = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	flowCorrectable  = regexp.MustCompile(`^(Required Screen field:|Invalid Screen field:|Invalid Screen outcome$)`)
	flowStandardKept = map[string]bool{"CreatedAt": true, "LastModifiedDate": true, "OwnerId": true, "RecordTypeId": true}
)

// --- the live UI's calls ---

// uiFlow starts a flow. A flow the converter could not carry stays with the main server.
func (server *Server) uiFlow(request *http.Request, session Session) (any, error) {
	pkg, err := server.livePackage(request, session)
	if err != nil {
		return nil, err
	}
	flow := pkg.flowByAPI(request.PathValue("flow"))
	if flow == nil || len(flow.Elements) == 0 {
		return mainAnswer, nil
	}
	var raw json.RawMessage
	_ = readLiveJSON(request, &raw)
	inputs, raw, err := flowInputs(raw)
	if err != nil {
		return nil, err
	}
	session.appAPI = pkg.app.AppAPI
	return server.runUIFlow(request, func(ctx context.Context) (map[string]any, error) {
		return server.core.startUIFlow(ctx, session, pkg, flow, inputs, raw)
	})
}

// uiFlowNext answers a form: the next form, the one before (Back), or the end of the flow.
func (server *Server) uiFlowNext(request *http.Request, session Session) (any, error) {
	pkg, err := server.livePackage(request, session)
	if err != nil {
		return nil, err
	}
	var answer flowAnswer
	if err := readLiveJSON(request, &answer); err != nil {
		return nil, uiInvalid("Invalid Flow interview request")
	}
	runID := request.PathValue("run")
	if !flowRunID.MatchString(runID) {
		return nil, uiInvalid("Invalid Flow interview request")
	}
	session.appAPI = pkg.app.AppAPI
	name, err := server.core.flowOfRun(request.Context(), session, runID)
	if err != nil {
		return nil, err
	}
	flow := pkg.flowByAPI(name)
	if flow == nil || len(flow.Elements) == 0 {
		return mainAnswer, nil
	}
	return server.runUIFlow(request, func(ctx context.Context) (map[string]any, error) {
		return server.core.continueUIFlow(ctx, session, pkg, flow, runID, answer)
	})
}

// runUIFlow runs one part of a flow and sends its messages once it is saved.
func (server *Server) runUIFlow(request *http.Request, run func(ctx context.Context) (map[string]any, error)) (any, error) {
	queue := &postCommitQueue{}
	ctx := context.WithValue(withRequestCache(request.Context()), postCommitContextKey{}, queue)
	answer, err := run(ctx)
	if err != nil {
		// What another flow or person removed meanwhile cannot be kept: the main server's own words.
		var database *pgconn.PgError
		if errors.As(err, &database) && (database.Code == "23503" || database.Code == "23505") {
			return nil, &Error{Code: CodeConflict, Message: "Policy dependency or duplicate identity conflict"}
		}
		return nil, &Error{Code: CodeValidation, Message: liveErrorText(err)}
	}
	if warnings := queue.run(); len(warnings) > 0 {
		answer["error"] = strings.Join(warnings, "; ")
	}
	return answer, nil
}

// flowInputs reads what the page gave the flow, with the text its request number is checked by.
func flowInputs(raw json.RawMessage) (map[string]Value, json.RawMessage, error) {
	invalid := uiInvalid("Invalid Flow inputs")
	text := bytes.TrimSpace(raw)
	if len(text) == 0 || string(text) == "null" {
		text = []byte("{}")
	}
	var wrapped map[string]json.RawMessage
	if err := json.Unmarshal(text, &wrapped); err != nil {
		return nil, nil, invalid
	}
	if inner, given := wrapped["inputs"]; given && string(bytes.TrimSpace(inner)) != "null" {
		text = inner
	}
	var inputs map[string]Value
	if err := json.Unmarshal(text, &inputs); err != nil || inputs == nil {
		return nil, nil, invalid
	}
	compact := &bytes.Buffer{}
	if err := json.Compact(compact, text); err != nil {
		return nil, nil, invalid
	}
	return inputs, compact.Bytes(), nil
}

// flowAnswer is one answered form.
type flowAnswer struct {
	Action  Value `json:"action"`
	Outcome Value `json:"outcome"`
	Values  Value `json:"values"`
}

// --- start ---

const flowStateSQL = `INSERT INTO md_flow_interview_state (tenant_id, run_id, current_element)
VALUES ($1, $2, $3::text::integer) ON CONFLICT DO NOTHING`

func (core *engineCore) flowOfRun(ctx context.Context, session Session, runID string) (string, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT f.api_name FROM md_flow_runs r
JOIN md_flow_definitions f ON f.tenant_id = r.tenant_id AND f.id = r.flow_id
WHERE r.tenant_id = $1 AND r.id::text = lower($2)`, session.tenantID, runID)
	if err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", uiInvalid("Pending Flow interview not found")
	}
	return rowString(rows[0], "api_name"), nil
}

func (core *engineCore) startUIFlow(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, inputs map[string]Value, raw json.RawMessage) (map[string]any, error) {
	name := flow.APIName
	if err := core.services.Permissions.Require(ctx, session, "Flow:"+name, PermissionExecute); err != nil {
		return nil, err
	}
	database := core.querierFor(ctx)
	rows, err := database.query(ctx, `
SELECT id::text AS id, system_context_approved_by::text AS approved FROM md_flow_definitions
WHERE tenant_id = $1 AND api_name = $2 AND active = true ORDER BY version DESC LIMIT 1`, session.tenantID, name)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, flowErrorf("Active flow not found")
	}
	definition := rows[0]
	if flow.triggeredFlow() {
		return nil, flowErrorf("Triggered Flows cannot be manually executed")
	}
	if answer, done, err := core.guardFlowStart(ctx, session, flow, inputs); done || err != nil {
		return answer, err
	}
	request := ""
	if given, present := inputs["requestId"]; present {
		request, _ = given.(string)
		if !flowRequestID.MatchString(request) {
			return nil, flowErrorf("Invalid Flow requestId: expected a UUID")
		}
		answer, owner, err := core.claimFlowRequest(ctx, session, name, request, raw)
		if err != nil || !owner {
			return answer, err
		}
	}
	answer, err := core.beginUIFlow(ctx, session, pkg, flow, definition, inputs, request)
	if request != "" {
		if err != nil {
			_, _ = database.exec(ctx, `
UPDATE md_flow_execution_requests SET state = 'failed', error_code = 'FLOW_EXECUTION_FAILED', updated_at = now()
WHERE tenant_id = $1 AND actor_id = $2 AND flow_api = $3 AND request_id = $4 AND state = 'pending'`,
				session.tenantID, session.userID, name, request)
		}
	}
	return answer, err
}

// guardFlowStart applies what the flow itself asks before it may start (its start settings).
func (core *engineCore) guardFlowStart(ctx context.Context, session Session, flow *packageFlow, inputs map[string]Value) (map[string]any, bool, error) {
	if guard := cfgMap(flow.StartConfig["businessCalendarGuard"]); guard != nil {
		calendar, err := core.businessCalendar(ctx, session.tenantID)
		if err != nil {
			return nil, true, err
		}
		if err := enforceBusinessCalendar(calendar, guard, inputs); err != nil {
			return nil, true, err
		}
	}
	if guard := flow.StartConfig["recordAttestationGuard"]; guard != nil && guard != false && guard != "" {
		if err := core.enforceAttestation(ctx, session, guard, inputs); err != nil {
			return nil, true, err
		}
	}
	switch cfgText(flow.StartConfig, "securityOperation") {
	case "LoadLinkedReturnDocument", "CreateLinkedReturnDocument":
		return nil, true, flowErrorf("Returns are now made on the page (an SRN invoice that refers to the sale); this Flow step was removed")
	case "VerifyCurrentUserTillPin":
		pin, _ := inputs["pin"].(string)
		verified, err := core.services.Permissions.VerifyPIN(ctx, session, session.userID, pin)
		if err != nil {
			return nil, true, err
		}
		return map[string]any{"completed": true, "status": "completed", "outputs": map[string]any{"verified": verified}}, true, nil
	}
	return nil, false, nil
}

func (core *engineCore) businessCalendar(ctx context.Context, tenantID string) (map[string]Value, error) {
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT properties::text AS properties FROM md_tenant_settings
WHERE tenant_id = $1 AND setting_key = 'business-calendar'`, tenantID)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	var calendar map[string]Value
	_ = json.Unmarshal([]byte(rowString(rows[0], "properties")), &calendar)
	return calendar, nil
}

// enforceAttestation copies enforceFlowRecordAttestation: a flow that sells restricted products
// stops until the person at the till says the customer's ID was checked. The products are read
// from the database; what the page says about them is never trusted.
func (core *engineCore) enforceAttestation(ctx context.Context, session Session, raw Value, inputs map[string]Value) error {
	guard := cfgMap(raw)
	if guard == nil {
		return flowErrorf("Invalid attestation guard")
	}
	for _, key := range []string{"collectionInput", "recordObject", "idInputField", "restrictedField", "attestedInput", "eventName"} {
		if !flowNamePattern.MatchString(cfgText(guard, key)) {
			return flowErrorf("Invalid attestation guard field")
		}
	}
	ageField := "MinimumAge"
	if given, present := guard["minimumAgeField"]; present {
		if ageField, _ = given.(string); !flowNamePattern.MatchString(ageField) {
			return flowErrorf("Invalid attestation minimum age field")
		}
	}
	items, _ := inputs[cfgText(guard, "collectionInput")].([]Value)
	if len(items) < 1 || len(items) > 200 {
		return flowErrorf("Transaction requires 1 to 200 valid items")
	}
	object := cfgText(guard, "recordObject")
	seen, ids := map[string]bool{}, []Value{}
	for _, item := range items {
		entry := cfgMap(item)
		if entry == nil {
			return flowErrorf("Invalid transaction item")
		}
		id := cfgText(entry, cfgText(guard, "idInputField"))
		if !regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f-]{27}$`).MatchString(id) {
			return flowErrorf("Invalid transaction product reference")
		}
		if !seen[strings.ToLower(id)] {
			seen[strings.ToLower(id)] = true
			ids = append(ids, id)
		}
	}
	// The till's own rights decide which products it may sell; the mark itself is read for everyone.
	native, err := core.nativeMetadata(ctx, session.tenantID, object)
	if err != nil {
		return err
	}
	if _, known := native.fields[cfgText(guard, "restrictedField")]; !known {
		return flowErrorf("Attestation restriction field is unavailable")
	}
	restricted, _ := native.textExpression(cfgText(guard, "restrictedField"))
	age := "NULL::text"
	if _, known := native.fields[ageField]; known {
		age, _ = native.textExpression(ageField)
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT r.id::text AS id, (COALESCE(lower((`+restricted+`)::text) = 'true', false)
  OR COALESCE(NULLIF((`+age+`)::text, '')::numeric, 0) > 0) AS restricted
FROM `+pgx.Identifier{native.tableName}.Sanitize()+` nr JOIN md_records r ON r.tenant_id = nr.tenant_id AND r.id = nr.id
WHERE r.tenant_id = $1 AND r.object_api = $2 AND r.id = ANY($3::uuid[]) AND r.is_deleted = false
  AND nr.is_deleted = false AND md_record_access($1, $4, r.id, 'read')`, session.tenantID, object, ids, session.userID)
	if err != nil {
		return err
	}
	if len(rows) != len(ids) {
		return flowErrorf("Transaction includes missing or inaccessible products")
	}
	marked := 0
	for _, row := range rows {
		if rowBool(row, "restricted") {
			marked++
		}
	}
	if marked == 0 {
		return nil
	}
	if inputs[cfgText(guard, "attestedInput")] != true {
		return flowErrorf("Check customer ID before completing the sale")
	}
	_, err = core.querierFor(ctx).exec(ctx, `
INSERT INTO md_security_events (tenant_id, action, details)
VALUES ($1, $2, jsonb_build_object('userId', $3::text, 'itemCount', $4::integer,
  'restrictedItemCount', $5::integer, 'source', 'Flow record attestation'))`,
		session.tenantID, cfgText(guard, "eventName"), session.userID, len(items), marked)
	return err
}

func (core *engineCore) beginUIFlow(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, definition map[string]any, inputs map[string]Value, request string) (map[string]any, error) {
	vars, err := core.flowStartVars(ctx, session, flow, inputs)
	if err != nil {
		return nil, err
	}
	if err := core.requireFlowApp(ctx, session.tenantID, flow); err != nil {
		return nil, err
	}
	actor, mode, err := core.flowActor(ctx, session, pkg, flow, rowString(definition, "approved"))
	if err != nil {
		return nil, err
	}
	runID := ""
	err = core.inTransactionWith(ctx, session, func(tx *engineCore) error {
		database := tx.querierFor(ctx)
		rows, err := database.query(ctx, `
INSERT INTO md_flow_runs (tenant_id, flow_id, started_by, initiated_by, execution_context, status)
VALUES ($1, $2, $3, $4, $5, 'pending') RETURNING id::text AS id`,
			session.tenantID, rowString(definition, "id"), actor.userID, session.userID, mode)
		if err != nil {
			return err
		}
		runID = rowString(rows[0], "id")
		if mode == "System" {
			if _, err := database.exec(ctx, `
INSERT INTO md_flow_execution_audit (tenant_id, flow_id, run_id, actor_user_id, initiating_user_id, event)
VALUES ($1, $2, $3, $4, $5, 'system-context-run')`,
				session.tenantID, rowString(definition, "id"), runID, actor.userID, session.userID); err != nil {
				return err
			}
		}
		for _, name := range sortedKeys(inputs) {
			kind, text, scalar := flowScalarText(inputs[name])
			if !scalar {
				continue
			}
			if _, err := database.exec(ctx, `
INSERT INTO md_flow_run_inputs (tenant_id, run_id, api_name, value_text, data_type) VALUES ($1, $2, $3, $4, $5)`,
				session.tenantID, runID, name, text, kind); err != nil {
				return err
			}
		}
		// Lists of records are kept with the flow's start.
		starting := &flowRun{core: tx, session: actor, form: &flowForm{runID: runID}}
		for _, name := range sortedKeys(vars) {
			records, isList := vars[name].([]Record)
			if !isList {
				continue
			}
			if _, err := database.exec(ctx, flowStateSQL, session.tenantID, runID, flow.startElement().ID); err != nil {
				return err
			}
			for _, resource := range flow.Resources {
				if resource.Name == name {
					if err := starting.keepRecords(ctx, database, name, resource.DataType, records, true); err != nil {
						return err
					}
				}
			}
		}
		if request != "" {
			_, err = database.exec(ctx, `
UPDATE md_flow_execution_requests SET run_id = $5, updated_at = now()
WHERE tenant_id = $1 AND actor_id = $2 AND flow_api = $3 AND request_id = $4 AND state = 'pending'`,
				session.tenantID, session.userID, flow.APIName, request, runID)
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	return core.advanceUIFlow(ctx, actor, pkg, flow, runID, func(ctx context.Context, tx *engineCore) (map[string]any, error) {
		run, err := tx.openFlowRun(actor, pkg, flow, runID)
		if err != nil {
			return nil, err
		}
		run.vars = vars
		if _, err := tx.querierFor(ctx).exec(ctx, flowStateSQL, actor.tenantID, runID, flow.startElement().ID); err != nil {
			return nil, err
		}
		return run.goOn(ctx, "")
	})
}

// flowStartVars checks the inputs as the main runtime does: plain values, or a list of records for
// a resource that is declared to take one.
func (core *engineCore) flowStartVars(ctx context.Context, session Session, flow *packageFlow, inputs map[string]Value) (map[string]Value, error) {
	if len(inputs) > 100 {
		return nil, flowErrorf("Invalid Flow inputs")
	}
	vars := map[string]Value{}
	var lists []string
	for _, name := range sortedKeys(inputs) {
		if !flowInputName.MatchString(name) {
			return nil, flowErrorf("Invalid Flow input: %s", name)
		}
		switch value := inputs[name].(type) {
		case string:
			if utf16Length(value) > 4096 {
				return nil, flowErrorf("Invalid Flow input: %s", name)
			}
			vars[name] = value
		case nil, bool, float64:
			vars[name] = value
		case []Value:
			lists = append(lists, name)
		default:
			return nil, flowErrorf("Invalid Flow input: %s", name)
		}
	}
	records, letters := 0, 0
	for _, name := range lists {
		var resource *flowResource
		for index := range flow.Resources {
			if flow.Resources[index].Name == name {
				resource = &flow.Resources[index]
			}
		}
		if resource == nil || resource.Type != "Record Collection" || !resource.IsCollection ||
			!resource.AvailableForInput || !flowNamePattern.MatchString(resource.DataType) {
			return nil, flowErrorf("Flow input is not a declared Record Collection: %s", name)
		}
		known, err := core.querierFor(ctx).query(ctx,
			`SELECT 1 AS known FROM md_object_definitions WHERE tenant_id = $1 AND api_name = $2`, session.tenantID, resource.DataType)
		if err != nil {
			return nil, err
		}
		if len(known) == 0 {
			return nil, flowErrorf("Flow Record Collection Object is unavailable: %s", resource.DataType)
		}
		items := inputs[name].([]Value)
		if len(items) > flowCollectionCap {
			return nil, flowErrorf("Flow Record Collection input exceeds the 200-record limit: %s", name)
		}
		if records += len(items); records > flowCollectionCap {
			return nil, flowErrorf("Flow Record Collection inputs exceed the 200-record limit")
		}
		list := make([]Record, 0, len(items))
		for _, item := range items {
			entry := cfgMap(item)
			if entry == nil {
				return nil, flowErrorf("Flow Record Collection items must be records: %s", name)
			}
			if len(entry) == 0 || len(entry) > 100 {
				return nil, flowErrorf("Flow Record Collection records must contain between 1 and 100 fields: %s", name)
			}
			for _, field := range sortedKeys(entry) {
				_, text, scalar := flowScalarText(entry[field])
				written, _ := text.(string)
				if entry[field] == nil {
					written = "null"
				}
				if _, isText := entry[field].(string); !flowNamePattern.MatchString(field) || field == "Id" || !scalar ||
					isText && utf16Length(written) > 4096 {
					return nil, flowErrorf("Invalid Flow Record Collection field: %s", field)
				}
				if letters += len(field) + utf16Length(written); letters > 262144 {
					return nil, flowErrorf("Flow Record Collection inputs exceed the 256 KB limit")
				}
			}
			list = append(list, Record(entry))
		}
		vars[name] = list
	}
	return vars, nil
}

func (core *engineCore) requireFlowApp(ctx context.Context, tenantID string, flow *packageFlow) error {
	entitled, err := core.flowAppEntitled(ctx, core.querierFor(ctx), tenantID, flow.AppAPIName)
	if err == nil && !entitled {
		err = flowErrorf("Flow app is not installed or entitled for this tenant")
	}
	return err
}

// flowActor is who the flow runs as: the person, or the tenant's automation user for a flow an
// administrator approved to run as the system.
func (core *engineCore) flowActor(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, approvedBy string) (Session, string, error) {
	mode := Value(nil)
	if start := flow.startElement(); start != nil {
		mode = start.Config["executionContext"]
	}
	if mode == nil || mode == "User" {
		return session, "User", nil
	}
	if mode != "System" {
		return Session{}, "", flowErrorf("Unsupported Flow execution context")
	}
	if approvedBy == "" {
		return Session{}, "", flowErrorf("System-context Flow has no recorded administrator approval")
	}
	approver := Session{tenantID: session.tenantID, userID: approvedBy, appAPI: session.appAPI}
	if err := core.services.Permissions.Require(ctx, approver, "FlowDefinition", PermissionAction("system-context")); err != nil {
		return Session{}, "", err
	}
	actor, err := core.automationSession(ctx, pkg)
	if err != nil {
		var known *Error
		if errors.As(err, &known) && known.Code == CodeUnavailable {
			err = flowErrorf("System-context Flow requires an enabled tenant automation user")
		}
		return Session{}, "", err
	}
	if err := core.services.Permissions.Require(ctx, actor, "Flow:"+flow.APIName, PermissionExecute); err != nil {
		return Session{}, "", err
	}
	return actor, "System", nil
}

// --- go on ---

// advanceUIFlow runs one part of a flow in one transaction. A mistake in the form leaves the flow
// open; any other failure ends it, as in the main runtime.
func (core *engineCore) advanceUIFlow(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, runID string, part func(ctx context.Context, tx *engineCore) (map[string]any, error)) (map[string]any, error) {
	var answer map[string]any
	err := core.inTransactionWith(ctx, session, func(tx *engineCore) error {
		var err error
		answer, err = part(ctx, tx)
		return err
	})
	if err == nil {
		return answer, nil
	}
	message := err.Error()
	var database *pgconn.PgError
	if errors.As(err, &database) {
		message = database.Message
	}
	var correct *flowFormError
	if !errors.As(err, &correct) && !flowCorrectable.MatchString(message) {
		runes := []rune(message)
		if len(runes) > 200 {
			runes = runes[:200]
		}
		_, _ = core.querierFor(ctx).exec(ctx, `
UPDATE md_flow_runs SET status = 'failed', error_code = $3, finished_at = now()
WHERE tenant_id = $1 AND id = $2 AND started_by = $4 AND status = 'pending'`, session.tenantID, runID, string(runes), session.userID)
	}
	return nil, err
}

func (core *engineCore) continueUIFlow(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, runID string, answer flowAnswer) (map[string]any, error) {
	return core.advanceUIFlow(ctx, session, pkg, flow, runID, func(ctx context.Context, tx *engineCore) (map[string]any, error) {
		run, current, err := tx.loadFlowRun(ctx, session, pkg, flow, runID)
		if err != nil {
			return nil, err
		}
		return run.answered(ctx, current, answer)
	})
}

// resumeUIFlow goes on after a Wait, or looks again whether an approval was decided.
func (core *engineCore) resumeUIFlow(ctx context.Context, session Session, pkg *tenantPackage, runID string) error {
	queue := &postCommitQueue{}
	ctx = context.WithValue(ctx, postCommitContextKey{}, queue)
	name, err := core.flowOfRun(ctx, session, runID)
	if err != nil {
		return err
	}
	flow := pkg.flowByAPI(name)
	if flow == nil {
		return &Error{Code: CodeNotFound, Message: "Flow not found: " + name}
	}
	eligible := false
	err = core.inTransactionWith(ctx, session, func(tx *engineCore) error {
		// The timer counts whole seconds, so it can be a moment early.
		changed, err := tx.querierFor(ctx).exec(ctx, `
UPDATE md_flow_runs SET status = 'pending', wait_until = NULL
WHERE tenant_id = $1 AND id = $2 AND started_by = $3 AND status = 'waiting'
  AND (wait_kind = 'orchestration' OR wait_until <= now() + interval '2 seconds')`, session.tenantID, runID, session.userID)
		if err != nil {
			return err
		}
		if changed == 0 {
			return flowErrorf("Waiting Flow interview is no longer eligible")
		}
		eligible = true
		run, current, err := tx.loadFlowRun(ctx, session, pkg, flow, runID)
		if err == nil {
			_, err = run.goOn(ctx, current)
		}
		return err
	})
	if err != nil {
		if eligible {
			_, _ = core.querierFor(ctx).exec(ctx, `
UPDATE md_flow_runs SET status = 'failed', finished_at = now(), wait_until = NULL, error_code = 'FLOW_RESUME_FAILED'
WHERE tenant_id = $1 AND id = $2 AND started_by = $3 AND status IN ('pending', 'waiting')`, session.tenantID, runID, session.userID)
		}
		return err
	}
	if warnings := queue.run(); len(warnings) > 0 {
		return errors.New(warnings[0])
	}
	return nil
}

func (core *engineCore) openFlowRun(session Session, pkg *tenantPackage, flow *packageFlow, runID string) (*flowRun, error) {
	starts, ids := 0, map[string]bool{}
	for _, element := range flow.Elements {
		if element.Type == "Start" {
			starts++
		}
		ids[element.ID] = true
	}
	if starts != 1 || len(ids) != len(flow.Elements) {
		return nil, flowErrorf("Invalid Screen Flow graph")
	}
	run, err := core.newFlowRun(session, pkg, flow, nil, nil, nil, flowPhaseManual, nil)
	if err != nil {
		return nil, err
	}
	run.form = &flowForm{runID: runID, shapes: run.shapes}
	return run, nil
}

// loadFlowRun reads a paused flow back: where it is and every value it holds.
func (core *engineCore) loadFlowRun(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, runID string) (*flowRun, string, error) {
	database := core.querierFor(ctx)
	missing := flowErrorf("Pending Flow interview not found")
	rows, err := database.query(ctx, `
SELECT started_by::text AS started_by, execution_context, status FROM md_flow_runs
WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, session.tenantID, runID)
	if err != nil {
		return nil, "", err
	}
	if len(rows) == 0 || rowString(rows[0], "status") != "pending" || rowString(rows[0], "started_by") != session.userID {
		return nil, "", missing
	}
	if err := core.services.Permissions.Require(ctx, session, "Flow:"+flow.APIName, PermissionExecute); err != nil {
		return nil, "", err
	}
	if err := core.requireFlowApp(ctx, session.tenantID, flow); err != nil {
		return nil, "", err
	}
	run, err := core.openFlowRun(session, pkg, flow, runID)
	if err != nil {
		return nil, "", err
	}
	state, err := database.query(ctx, `
SELECT current_element, array_to_string(history_elements, ',') AS history, step_count
FROM md_flow_interview_state WHERE tenant_id = $1 AND run_id = $2 FOR UPDATE`, session.tenantID, runID)
	if err != nil {
		return nil, "", err
	}
	if len(state) == 0 {
		return nil, "", missing
	}
	if history := rowString(state[0], "history"); history != "" {
		run.form.history = strings.Split(history, ",")
	}
	run.steps = int(rowInt(state[0], "step_count"))
	current := strconv.FormatInt(rowInt(state[0], "current_element"), 10)
	loops, err := database.query(ctx, `
SELECT element_id, next_index FROM md_flow_interview_loop_state WHERE tenant_id = $1 AND run_id = $2`, session.tenantID, runID)
	if err != nil {
		return nil, "", err
	}
	for _, loop := range loops {
		run.loops[strconv.FormatInt(rowInt(loop, "element_id"), 10)] = int(rowInt(loop, "next_index"))
	}
	values, err := database.query(ctx, `
SELECT api_name, value_text, data_type, 0 AS later FROM md_flow_run_inputs WHERE tenant_id = $1 AND run_id = $2
UNION ALL SELECT api_name, value_text, data_type, 1 FROM md_flow_interview_values WHERE tenant_id = $1 AND run_id = $2
ORDER BY later`, session.tenantID, runID)
	if err != nil {
		return nil, "", err
	}
	for _, value := range values {
		if run.vars[rowString(value, "api_name")], err = flowScalarFrom(value); err != nil {
			return nil, "", err
		}
	}
	return run, current, run.loadRecords(ctx)
}

// loadRecords reads the records the flow holds again: rights may have changed since the form opened.
func (run *flowRun) loadRecords(ctx context.Context) error {
	database := run.core.querierFor(ctx)
	rows, err := database.query(ctx, `
SELECT api_name, object_api, record_id::text AS record_id, is_collection FROM md_flow_interview_records
WHERE tenant_id = $1 AND run_id = $2 ORDER BY api_name, sort_order`, run.session.tenantID, run.form.runID)
	if err != nil {
		return err
	}
	type group struct {
		object string
		many   bool
		ids    []string
		values []Record
	}
	groups, order := map[string]*group{}, []string{}
	for _, row := range rows {
		name := rowString(row, "api_name")
		held := groups[name]
		if held == nil {
			held = &group{object: rowString(row, "object_api"), many: rowBool(row, "is_collection")}
			groups[name] = held
			order = append(order, name)
		}
		if held.object != rowString(row, "object_api") || held.many != rowBool(row, "is_collection") {
			return flowErrorf("Invalid persisted Flow record resource")
		}
		held.ids = append(held.ids, rowString(row, "record_id"))
		held.values = append(held.values, Record{})
	}
	fields, err := database.query(ctx, `
SELECT api_name, sort_order, field_api, value_text, data_type FROM md_flow_interview_record_fields
WHERE tenant_id = $1 AND run_id = $2`, run.session.tenantID, run.form.runID)
	if err != nil {
		return err
	}
	for _, field := range fields {
		held, at := groups[rowString(field, "api_name")], int(rowInt(field, "sort_order"))
		if held == nil || at >= len(held.values) {
			return flowErrorf("Invalid persisted Flow record field")
		}
		if held.values[at][rowString(field, "field_api")], err = flowScalarFrom(field); err != nil {
			return err
		}
	}
	for _, name := range order {
		held := groups[name]
		if held.many && len(held.ids) == 1 && held.ids[0] == "" && len(held.values[0]) == 0 {
			run.vars[name] = []Record{}
			continue
		}
		found := make([]Record, len(held.ids))
		for at, id := range held.ids {
			record := Record{}
			if id != "" {
				if record, err = run.core.services.Records.Get(ctx, run.session, held.object, id); err != nil {
					return err
				}
				record = cloneRecord(record)
			}
			for field, value := range held.values[at] {
				record[field] = value
			}
			found[at] = record
		}
		if held.many {
			run.vars[name] = found
		} else {
			run.vars[name] = found[0]
		}
	}
	return nil
}

// answered takes one answered form and goes on.
func (run *flowRun) answered(ctx context.Context, current string, answer flowAnswer) (map[string]any, error) {
	form := run.form
	if answer.Action == "back" {
		if len(form.history) == 0 {
			return nil, flowErrorf("No previous Screen")
		}
		current = form.history[len(form.history)-1]
		form.history = form.history[:len(form.history)-1]
		if _, err := run.core.querierFor(ctx).exec(ctx, `
UPDATE md_flow_interview_state SET current_element = $3::text::integer, history_elements = string_to_array($4, ',')::integer[],
  updated_at = now() WHERE tenant_id = $1 AND run_id = $2`,
			run.session.tenantID, form.runID, current, strings.Join(form.history, ",")); err != nil {
			return nil, err
		}
		screen := run.flow.elementByID(current)
		if screen == nil || screen.Type != "Screen" {
			return nil, flowErrorf("Invalid Screen history")
		}
		return run.screenAnswer(screen)
	}
	screen := run.flow.elementByID(current)
	values := map[string]Value{}
	if answer.Values != nil {
		if values = cfgMap(answer.Values); values == nil {
			return nil, flowErrorf("Invalid Screen values")
		}
	}
	if screen == nil || screen.Type != "Screen" {
		return run.goOn(ctx, current)
	}
	if err := run.takeScreen(ctx, screen, values); err != nil {
		return nil, err
	}
	form.history = append(form.history, current)
	if len(form.history) > 25 {
		return nil, flowErrorf("Screen history exceeded limit")
	}
	next, err := run.afterScreen(screen, answer.Outcome)
	if err != nil {
		return nil, err
	}
	return run.goOn(ctx, next)
}

// afterScreen is the element after the button that was pressed.
func (run *flowRun) afterScreen(screen *flowElement, outcome Value) (string, error) {
	var pressed map[string]any
	if outcome != nil {
		for _, choice := range screenOutcomes(screen) {
			if choice["name"] == outcome || choice["label"] == outcome {
				pressed = choice
				break
			}
		}
		if pressed == nil {
			return "", flowErrorf("Invalid Screen outcome")
		}
	}
	for _, connector := range run.flow.outgoing(screen.ID) {
		if connector.Kind != "normal" {
			continue
		}
		if pressed != nil && (connector.Label == pressed["label"] || connector.Label == pressed["name"]) ||
			pressed == nil && (connector.Label == "" || connector.Label == "Default" || connector.Label == "Next") {
			return connector.To, nil
		}
	}
	return "", flowErrorf("Screen outcome is not connected")
}

// takeScreen checks what was filled in and keeps it.
func (run *flowRun) takeScreen(ctx context.Context, screen *flowElement, values map[string]Value) error {
	hydrated, err := run.hydratedFields(screen)
	if err != nil {
		return err
	}
	fields := map[string]map[string]Value{}
	for _, item := range hydrated {
		if field := cfgMap(item); field != nil {
			if name, isText := field["apiName"].(string); isText && fields[name] == nil {
				fields[name] = field
			}
		}
	}
	for _, name := range sortedKeys(values) {
		value, field := values[name], fields[name]
		if field["type"] == "Picklist" && value != nil && value != "" {
			offered := false
			for _, choice := range cfgList(field, "choices") {
				offered = offered || choice == value
			}
			if _, isText := value.(string); !isText || !offered {
				return flowErrorf("Invalid Screen choice for field: %s", name)
			}
		}
		if field == nil {
			// The page may send back a value it was shown; it may not change one the form does not own.
			if held, known := run.vars[name]; known && flowSameScalar(held, value) {
				continue
			}
			return flowErrorf("Invalid Screen field: %s", name)
		}
		taken, err := run.takeSelection(ctx, field, value)
		if err != nil {
			return err
		}
		if taken {
			continue
		}
		text, isText := value.(string)
		if _, _, scalar := flowScalarText(value); !scalar || isText && utf16Length(text) > 4096 {
			return flowErrorf("Invalid Screen field: %s", name)
		}
		if err := run.setVariable(name, value); err != nil {
			return err
		}
	}
	for _, item := range cfgList(screen.Config, "fields") {
		field := cfgMap(item)
		name, isText := field["apiName"].(string)
		if !isText || field["required"] != true {
			continue
		}
		output := cfgText(field, "selectedRowsResource")
		if output == "" {
			output = name
		}
		empty := false
		if rows, isList := run.vars[output].([]Record); isList && run.form.shape(output, "Record Collection") != nil {
			empty = len(rows) == 0
		} else {
			held, known := run.vars[name]
			empty = !known || held == nil || held == ""
		}
		if empty {
			return flowErrorf("Required Screen field: %s", name)
		}
	}
	return nil
}

// takeSelection keeps the records picked in a table or a lookup. Only their ids come from the page;
// the records are read again with the person's own rights.
func (run *flowRun) takeSelection(ctx context.Context, field map[string]Value, value Value) (bool, error) {
	kind := field["type"]
	if kind != "Data Table" && kind != "Choice Lookup" {
		return false, nil
	}
	many := kind == "Data Table" && field["multiselect"] == true || kind == "Choice Lookup" && field["multipleSelections"] == true
	key := cfgText(field, "apiName")
	output := cfgText(field, "selectedRowsResource")
	if output == "" {
		output = key
	}
	target := run.form.shape(output, "Record Collection")
	if !many && target == nil {
		return false, nil
	}
	wrong := func(message string) (bool, error) { return false, &flowFormError{message + ": " + key} }
	if target == nil || !flowNamePattern.MatchString(target.dataType) {
		return wrong("Screen selected rows require a typed Record Collection resource")
	}
	list, isList := value.([]Value)
	if !many && isList {
		return wrong("Single-select Screen field cannot accept multiple records")
	}
	ids := []string{}
	switch picked := value.(type) {
	case nil:
	case string:
		if picked != "" {
			ids = append(ids, picked)
		}
	case []Value:
		for _, item := range picked {
			if id, isText := item.(string); isText {
				ids = append(ids, id)
			}
		}
	default:
		return wrong("Invalid Screen selection")
	}
	if isList && len(ids) != len(list) {
		return wrong("Invalid Screen selection entries")
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] || !flowRecordID.MatchString(id) {
			return wrong("Invalid or duplicate Screen selected record IDs")
		}
		seen[id] = true
	}
	if len(ids) > 200 {
		return wrong("Invalid or duplicate Screen selected record IDs")
	}
	least, most := 0.0, 200.0
	if number, isNumber := field["minimumSelections"].(float64); isNumber && number > 0 {
		least = number
	}
	if field["required"] == true && least < 1 {
		least = 1
	}
	if number, isNumber := field["maximumSelections"].(float64); isNumber && number > 0 {
		most = number
	}
	if count := float64(len(ids)); count < least || count > most || !many && count > 1 {
		return wrong("Screen selection count is outside the configured limits")
	}
	if kind == "Data Table" {
		source, isText := field["collection"].(string)
		shape := run.form.shape(source, "Record Collection")
		offered, held := run.vars[source].([]Record)
		if !isText || source == output || shape == nil || shape.dataType != target.dataType || !held {
			return wrong("Screen source collection is unavailable or has an incompatible Object")
		}
		known := map[string]bool{}
		for _, record := range offered {
			if id, isText := record["Id"].(string); isText {
				known[id] = true
			}
		}
		for _, id := range ids {
			if !known[id] {
				return wrong("Screen selection is not in the permitted record collection")
			}
		}
	} else if field["objectApiName"] != target.dataType {
		return wrong("Screen selected rows Object does not match the lookup")
	}
	records := make([]Record, 0, len(ids))
	for _, id := range ids {
		record, err := run.core.services.Records.Get(ctx, run.session, target.dataType, id)
		if err != nil {
			return false, err
		}
		records = append(records, record)
	}
	run.vars[output] = records
	if output != key && !many {
		run.vars[key] = ""
		if len(ids) > 0 {
			run.vars[key] = ids[0]
		}
	}
	return true, nil
}

// goOn runs from one element until the flow ends, shows a form or waits.
func (run *flowRun) goOn(ctx context.Context, current string) (map[string]any, error) {
	form := run.form
	outputs, _, waiting, err := run.execute(ctx, current)
	if err != nil {
		return nil, err
	}
	switch {
	case form.paused != nil:
		if err := run.keep(ctx, form.paused.ID); err != nil {
			return nil, err
		}
		return run.screenAnswer(form.paused)
	case form.staged:
		return map[string]any{"interviewId": form.runID, "status": "waiting", "kind": "orchestration"}, nil
	case waiting:
		return map[string]any{"interviewId": form.runID, "status": "waiting", "waitUntil": form.until.UTC().Format("2006-01-02T15:04:05.000Z")}, nil
	}
	database := run.core.querierFor(ctx)
	if _, err := database.exec(ctx, `
UPDATE md_flow_runs SET status = 'completed', finished_at = now(), wait_until = NULL WHERE tenant_id = $1 AND id = $2`,
		run.session.tenantID, form.runID); err != nil {
		return nil, err
	}
	shown := map[string]any{}
	for name, value := range outputs {
		shown[name] = value
	}
	answer := map[string]any{"id": form.runID, "status": "completed", "completed": true, "outputs": shown}
	if request, isText := run.vars["requestId"].(string); isText && flowRequestID.MatchString(request) {
		if err := completeFlowRequest(ctx, database, run.session.tenantID, form.runID, answer); err != nil {
			return nil, err
		}
	}
	return answer, nil
}

// --- the form ---

// showScreen works out the formulas the form names, so its fields can show them.
func (run *flowRun) showScreen(ctx context.Context, screen *flowElement) error {
	config, err := json.Marshal(screen.Config)
	if err != nil {
		return err
	}
	sources := []string{string(config)}
	for _, resource := range run.flow.Resources {
		if resource.Type != "Text Template" {
			continue
		}
		for _, source := range sources {
			if strings.Contains(source, resource.Name) {
				text, _ := resource.Value.(string)
				sources = append(sources, text)
				break
			}
		}
	}
	run.form.paused = screen
	run.shown = map[string]Value{}
	for index := range run.flow.Resources {
		resource := &run.flow.Resources[index]
		if resource.Type != "Formula" {
			continue
		}
		for _, source := range sources {
			if strings.Contains(source, "@"+resource.Name) || strings.Contains(source, "{!"+resource.Name) ||
				strings.Contains(source, `"`+resource.Name+`"`) {
				value, err := run.evalFormulaResource(ctx, resource)
				if err != nil {
					return err
				}
				run.shown[resource.Name] = value
				break
			}
		}
	}
	return nil
}

func (run *flowRun) screenAnswer(screen *flowElement) (map[string]any, error) {
	fields, err := run.hydratedFields(screen)
	if err != nil {
		return nil, err
	}
	config := map[string]Value{}
	for key, value := range screen.Config {
		config[key] = value
	}
	config["fields"] = fields
	shown := map[string]any{}
	for key, value := range screen.Raw {
		shown[key] = value
	}
	shown["type"], shown["label"], shown["config"] = screen.Type, screen.Label, config
	shown["id"] = screen.ID
	if number, err := strconv.ParseInt(screen.ID, 10, 64); err == nil {
		shown["id"] = number
	}
	values, lists := map[string]any{}, map[string]any{}
	for _, item := range cfgList(screen.Config, "fields") {
		field := cfgMap(item)
		key, _ := field["apiName"].(string)
		if !flowNamePattern.MatchString(key) {
			continue
		}
		if source, isText := field["collection"].(string); field["type"] == "Data Table" && isText && run.form.shape(source, "Record Collection") != nil {
			if records, held := run.vars[source].([]Record); held {
				lists[source] = savedRecords(records)
			}
		}
		output := cfgText(field, "selectedRowsResource")
		if output == "" {
			output = key
		}
		if records, held := run.vars[output].([]Record); held && run.form.shape(output, "Record Collection") != nil {
			ids := []any{}
			for _, record := range savedRecords(records) {
				ids = append(ids, record["Id"])
			}
			values[key] = ids
		} else if value, held := run.vars[key]; held {
			values[key] = value
		} else if value, held := run.shown[key]; held {
			values[key] = value
		}
	}
	return map[string]any{"interviewId": run.form.runID, "screen": shown, "outcomes": screenOutcomes(screen),
		"canGoBack": len(run.form.history) > 0, "values": values, "screenResources": lists}, nil
}

func savedRecords(records []Record) []Record {
	saved := []Record{}
	for _, record := range records {
		if _, isText := record["Id"].(string); isText {
			saved = append(saved, record)
		}
	}
	return saved
}

func screenOutcomes(screen *flowElement) []map[string]any {
	outcomes := []map[string]any{}
	for _, item := range cfgList(screen.Config, "outcomes") {
		outcome := cfgMap(item)
		name, named := outcome["name"].(string)
		label, labelled := outcome["label"].(string)
		if named && labelled {
			outcomes = append(outcomes, map[string]any{"name": name, "label": label})
		}
	}
	if len(outcomes) == 0 {
		return []map[string]any{{"name": "Default", "label": "Next"}}
	}
	return outcomes
}

// hydratedFields are the form's fields, with the choices of a shared Choice Set filled in.
func (run *flowRun) hydratedFields(screen *flowElement) ([]Value, error) {
	fields := []Value{}
	for _, item := range cfgList(screen.Config, "fields") {
		field := cfgMap(item)
		if field == nil || field["choiceSetResource"] == nil || field["choiceSetResource"] == "" || field["choiceSetResource"] == false {
			fields = append(fields, item)
			continue
		}
		if field["type"] != "Picklist" {
			return nil, flowErrorf("Choice Sets currently support Picklist fields")
		}
		var set *flowResource
		for index := range run.flow.Resources {
			if resource := &run.flow.Resources[index]; set == nil && resource.Type == "Choice Set" && field["choiceSetResource"] == resource.Name {
				set = resource
			}
		}
		if set == nil {
			return nil, flowErrorf("Screen Choice Set resource is unavailable")
		}
		choices, err := flowChoices(set.Value)
		if err != nil {
			return nil, err
		}
		filled := map[string]Value{}
		for key, value := range field {
			filled[key] = value
		}
		filled["choices"] = choices
		fields = append(fields, filled)
	}
	return fields, nil
}

func flowChoices(value Value) ([]Value, error) {
	text, isText := value.(string)
	if !isText || utf16Length(text) > 10000 {
		return nil, flowErrorf("Choice Set must contain bounded text choices")
	}
	choices, seen, wrong := []Value{}, map[string]bool{}, false
	for _, line := range strings.Split(text, "\n") {
		if line = strings.TrimFunc(line, func(letter rune) bool { return unicode.IsSpace(letter) || letter == '\ufeff' }); line == "" {
			continue
		}
		wrong = wrong || seen[line] || utf16Length(line) > 255
		seen[line] = true
		choices = append(choices, line)
	}
	if wrong || len(choices) == 0 || len(choices) > 100 {
		return nil, flowErrorf("Choice Set requires 1–100 unique choices of at most 255 characters")
	}
	return choices, nil
}

// --- what a paused flow keeps ---

func (form *flowForm) shape(name, kind string) *flowShape {
	for index := range form.shapes {
		if form.shapes[index].name == name && form.shapes[index].kind == kind {
			return &form.shapes[index]
		}
	}
	return nil
}

// shapes are the flow's resources and the records its elements bring without a declared resource.
func (flow *packageFlow) shapes() ([]flowShape, error) {
	declared := make([]flowShape, 0, len(flow.Resources))
	named := map[string]flowShape{}
	for _, resource := range flow.Resources {
		shape := flowShape{resource.Name, resource.Type, resource.DataType}
		declared = append(declared, shape)
		named[shape.name] = shape
	}
	shapes := append([]flowShape{}, declared...)
	for _, element := range flow.Elements {
		output, many := "", false
		switch element.Type {
		case "Get Records":
			if output = cfgText(element.Config, "outputVariable"); output == "" {
				output = "record" + element.ID
			}
			limit, isNumber := cfgNumber(element.Config, "recordLimit")
			many = element.Config["recordLimit"] == "all" || isNumber && limit > 1
		case "Create Records", "CreateRecord":
			if many = element.Config["recordSource"] == "collection"; many {
				output = cfgText(element.Config, "resultVariable")
			} else {
				output = "record" + element.ID
			}
		}
		object := cfgText(element.Config, "object")
		if _, known := named[output]; output == "" || known || !flowNamePattern.MatchString(object) {
			continue
		}
		kind := "Record"
		if many {
			kind = "Record Collection"
		}
		shapes = append(shapes, flowShape{output, kind, object})
	}
	for _, element := range flow.Elements {
		name, isText := element.Config["loopVariable"].(string)
		if element.Type != "Loop" || !isText {
			continue
		}
		if !flowNamePattern.MatchString(name) {
			return nil, flowErrorf("Invalid Loop variable")
		}
		source, known := named[cfgText(element.Config, "collection")]
		if !known || source.kind != "Record Collection" || !flowNamePattern.MatchString(source.dataType) {
			return nil, flowErrorf("Loop source has no valid Record Collection Object")
		}
		if held, known := named[name]; known {
			if held.kind != "Record" || held.dataType != source.dataType {
				return nil, flowErrorf("Loop variable conflicts with a declared Flow resource")
			}
			continue
		}
		named[name] = flowShape{name, "Record", source.dataType}
		shapes = append(shapes, named[name])
	}
	return shapes, nil
}

// keep saves everything the flow holds, to go on from current later.
func (run *flowRun) keep(ctx context.Context, current string) error {
	database, tenantID, runID := run.core.querierFor(ctx), run.session.tenantID, run.form.runID
	shapes := map[string]flowShape{}
	for _, shape := range run.form.shapes {
		if _, known := shapes[shape.name]; !known {
			shapes[shape.name] = shape
		}
	}
	names := sortedKeys(run.vars)
	for _, name := range names {
		switch shapes[name].kind {
		case "Formula", "Constant", "Choice", "Text Template":
			continue
		}
		kind, text, scalar := flowScalarText(run.vars[name])
		if !scalar {
			continue
		}
		if _, err := database.exec(ctx, `
INSERT INTO md_flow_interview_values (tenant_id, run_id, api_name, value_text, data_type) VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (tenant_id, run_id, api_name) DO UPDATE SET value_text = EXCLUDED.value_text, data_type = EXCLUDED.data_type`,
			tenantID, runID, name, text, kind); err != nil {
			return err
		}
	}
	if _, err := database.exec(ctx, `DELETE FROM md_flow_interview_loop_state WHERE tenant_id = $1 AND run_id = $2`, tenantID, runID); err != nil {
		return err
	}
	loops := make([]string, 0, len(run.loops))
	for element := range run.loops {
		loops = append(loops, element)
	}
	sort.Strings(loops)
	for _, element := range loops {
		if _, err := database.exec(ctx, `
INSERT INTO md_flow_interview_loop_state (tenant_id, run_id, element_id, next_index) VALUES ($1, $2, $3::text::integer, $4)`,
			tenantID, runID, element, run.loops[element]); err != nil {
			return err
		}
	}
	if _, err := database.exec(ctx, `DELETE FROM md_flow_interview_records WHERE tenant_id = $1 AND run_id = $2`, tenantID, runID); err != nil {
		return err
	}
	for _, name := range names {
		var records []Record
		many := false
		switch held := run.vars[name].(type) {
		case []Record:
			records, many = held, true
		case Record:
			if _, saved := held["Id"]; !saved && shapes[name].kind != "Record" {
				continue
			}
			records = []Record{held}
		default:
			continue
		}
		if err := run.keepRecords(ctx, database, name, shapes[name].dataType, records, many); err != nil {
			return err
		}
	}
	_, err := database.exec(ctx, `
UPDATE md_flow_interview_state SET current_element = $3::text::integer, history_elements = string_to_array($4, ',')::integer[],
  step_count = $5, updated_at = now() WHERE tenant_id = $1 AND run_id = $2`,
		tenantID, runID, current, strings.Join(run.form.history, ","), run.steps)
	return err
}

func (run *flowRun) keepRecords(ctx context.Context, database querier, name, object string, records []Record, many bool) error {
	if !flowNamePattern.MatchString(object) {
		return flowErrorf("Flow record resource has no Object type: %s", name)
	}
	if len(records) > flowCollectionCap {
		return flowErrorf("Flow record collection exceeds the 200-record limit: %s", name)
	}
	if many && len(records) == 0 {
		records = []Record{{}}
	}
	letters := 0
	for at, record := range records {
		id, own := Value(nil), 0
		if held := record["Id"]; held != nil {
			text, isText := held.(string)
			if !isText || !flowRunID.MatchString(text) {
				return flowErrorf("Invalid Flow record resource")
			}
			id = text
		}
		for field := range record {
			if field != "Id" && !flowStandardKept[field] {
				own++
			}
		}
		if own > 100 {
			return flowErrorf("Flow record resource exceeds the 100-field limit: %s", name)
		}
		if _, err := database.exec(ctx, `
INSERT INTO md_flow_interview_records (tenant_id, run_id, api_name, object_api, sort_order, record_id, is_collection)
VALUES ($1, $2, $3, $4, $5, $6, $7)`, run.session.tenantID, run.form.runID, name, object, at, id, many); err != nil {
			return err
		}
		for _, field := range sortedKeys(map[string]Value(record)) {
			if field == "Id" {
				continue
			}
			kind, text, scalar := flowScalarText(record[field])
			if !flowNamePattern.MatchString(field) || !scalar {
				return flowErrorf("Invalid Flow record field value")
			}
			written, _ := text.(string)
			if utf16Length(written) > 4096 {
				return flowErrorf("Flow record field exceeds the 4096-character limit")
			}
			if letters += len(field) + utf16Length(written); letters > 262144 {
				return flowErrorf("Flow record resource exceeds the 256 KB persistence limit: %s", name)
			}
			if _, err := database.exec(ctx, `
INSERT INTO md_flow_interview_record_fields (tenant_id, run_id, api_name, sort_order, field_api, value_text, data_type)
VALUES ($1, $2, $3, $4, $5, $6, $7)`, run.session.tenantID, run.form.runID, name, at, field, text, kind); err != nil {
				return err
			}
		}
	}
	return nil
}

// waitForm keeps a flow that waits, and sets the timer that goes on with it.
func (run *flowRun) waitForm(ctx context.Context, next string, delay time.Duration, staged bool) error {
	if err := run.keep(ctx, next); err != nil {
		return err
	}
	kind, until := "wait", Value(time.Now().Add(delay))
	if staged {
		kind, until = "orchestration", nil
	} else {
		run.form.until = until.(time.Time)
	}
	if _, err := run.core.querierFor(ctx).exec(ctx, `
UPDATE md_flow_runs SET status = 'waiting', wait_until = $3, wait_kind = $4 WHERE tenant_id = $1 AND id = $2 AND status = 'pending'`,
		run.session.tenantID, run.form.runID, until, kind); err != nil {
		return err
	}
	run.waiting, run.form.staged = true, staged
	return run.core.scheduleContinuationAt(ctx, continuationPayload{
		ResumeStep: "interview:" + run.form.runID + ":" + strconv.FormatInt(time.Now().UnixNano(), 10),
		Session:    snapshotSession(run.session), App: run.pkg.app, Interview: run.form.runID,
	}, delay)
}

// --- one request number, one run ---

// claimFlowRequest makes a repeated tap (the same requestId) one run: the second gets the first's
// answer. owner is true when this call must run the flow.
func (core *engineCore) claimFlowRequest(ctx context.Context, session Session, flow, request string, raw json.RawMessage) (map[string]any, bool, error) {
	sum := sha256.Sum256(raw)
	hash := hex.EncodeToString(sum[:])
	database := core.querierFor(ctx)
	claimed, err := database.exec(ctx, `
INSERT INTO md_flow_execution_requests (tenant_id, actor_id, flow_api, request_id, input_hash) VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (tenant_id, actor_id, flow_api, request_id) DO NOTHING`, session.tenantID, session.userID, flow, request, hash)
	if err != nil || claimed > 0 {
		return nil, claimed > 0, err
	}
	rows, err := database.query(ctx, `
SELECT input_hash, state, run_id::text AS run_id FROM md_flow_execution_requests
WHERE tenant_id = $1 AND actor_id = $2 AND flow_api = $3 AND request_id = $4`, session.tenantID, session.userID, flow, request)
	if err != nil {
		return nil, false, err
	}
	switch {
	case len(rows) == 0:
		return nil, false, flowErrorf("Flow request conflict")
	case rowString(rows[0], "input_hash") != hash:
		return nil, false, flowErrorf("Flow requestId was reused with different inputs")
	case rowString(rows[0], "state") == "failed":
		return nil, false, flowErrorf("Previous Flow request failed; start a new request to retry")
	case rowString(rows[0], "state") != "completed":
		return map[string]any{"id": rowString(rows[0], "run_id"), "status": "pending", "completed": false}, false, nil
	}
	values, err := database.query(ctx, `
SELECT property_path, value_kind, value_text FROM md_flow_execution_result_values
WHERE tenant_id = $1 AND actor_id = $2 AND flow_api = $3 AND request_id = $4
ORDER BY length(property_path), property_path`, session.tenantID, session.userID, flow, request)
	if err != nil {
		return nil, false, err
	}
	answer, isAnswer := decodeKeptValues(values)["result"].(map[string]any)
	if !isAnswer {
		return nil, false, flowErrorf("Completed Flow response is unavailable")
	}
	return answer, false, nil
}

func completeFlowRequest(ctx context.Context, database querier, tenantID, runID string, answer map[string]any) error {
	claims, err := database.query(ctx, `
UPDATE md_flow_execution_requests SET state = 'completed', updated_at = now()
WHERE tenant_id = $1 AND run_id = $2 AND state = 'pending'
RETURNING actor_id::text AS actor, flow_api, request_id::text AS request`, tenantID, runID)
	if err != nil || len(claims) == 0 {
		return err
	}
	encoded, err := json.Marshal(answer)
	if err != nil {
		return err
	}
	if len(encoded) > 262144 {
		return flowErrorf("Flow result exceeds idempotency limit")
	}
	var plain Value
	if err := json.Unmarshal(encoded, &plain); err != nil {
		return err
	}
	kept, err := encodeKeptValue(plain, "/result", nil, 0)
	if err != nil {
		return err
	}
	for _, claim := range claims {
		for _, row := range kept {
			if _, err := database.exec(ctx, `
INSERT INTO md_flow_execution_result_values (tenant_id, actor_id, flow_api, request_id, property_path, value_kind, value_text)
VALUES ($1, $2, $3, $4, $5, $6, $7)`, tenantID, rowString(claim, "actor"), rowString(claim, "flow_api"),
				rowString(claim, "request"), row.path, row.kind, row.text); err != nil {
				return err
			}
		}
	}
	return nil
}

// keptValue is one value of an answer, stored the way the main server stores settings.
type keptValue struct {
	path, kind string
	text       Value
}

func encodeKeptValue(value Value, path string, rows []keptValue, depth int) ([]keptValue, error) {
	if depth > 16 || len(rows) > 5000 || len(path) > 1024 {
		return nil, flowErrorf("Flow response exceeds relational value limits")
	}
	var err error
	switch held := value.(type) {
	case []Value:
		rows = append(rows, keptValue{path, "array", nil})
		for index, item := range held {
			if rows, err = encodeKeptValue(item, path+"/"+strconv.Itoa(index), rows, depth+1); err != nil {
				return nil, err
			}
		}
	case map[string]Value:
		rows = append(rows, keptValue{path, "object", nil})
		for _, key := range sortedKeys(held) {
			name := strings.ReplaceAll(strings.ReplaceAll(key, "~", "~0"), "/", "~1")
			if rows, err = encodeKeptValue(held[key], path+"/"+name, rows, depth+1); err != nil {
				return nil, err
			}
		}
	default:
		kind, text, _ := flowScalarText(value)
		rows = append(rows, keptValue{path, kind, text})
	}
	return rows, nil
}

func decodeKeptValues(rows []map[string]any) map[string]any {
	// Built from the leaves up: a list is only complete once all its items are known.
	type node struct {
		kind string
		text map[string]any
	}
	nodes, children := map[string]node{}, map[string][]string{}
	for _, row := range rows {
		path := rowString(row, "property_path")
		nodes[path] = node{rowString(row, "value_kind"), row}
		parent := path[:strings.LastIndex(path, "/")]
		children[parent] = append(children[parent], path[len(parent)+1:])
	}
	var build func(path string) any
	build = func(path string) any {
		held := nodes[path]
		switch held.kind {
		case "array":
			list := make([]any, len(children[path]))
			for _, key := range children[path] {
				if index, err := strconv.Atoi(key); err == nil && index < len(list) {
					list[index] = build(path + "/" + key)
				}
			}
			return list
		case "object":
			object := map[string]any{}
			for _, key := range children[path] {
				object[strings.ReplaceAll(strings.ReplaceAll(key, "~1", "/"), "~0", "~")] = build(path + "/" + key)
			}
			return object
		case "null":
			return nil
		case "boolean":
			return rowString(held.text, "value_text") == "true"
		case "number":
			number, _ := strconv.ParseFloat(rowString(held.text, "value_text"), 64)
			return number
		}
		return rowString(held.text, "value_text")
	}
	return map[string]any{"result": build("/result")}
}

// --- who runs it ---

// aboutPerson reads $User, $Profile or $Organization once for a run (loadFlowUserResource).
func (run *flowRun) aboutPerson(ctx context.Context, name string, path []string) (Value, error) {
	if run.person == nil {
		rows, err := run.core.querierFor(ctx).query(ctx, `
SELECT u.email, u.display_name, u.time_zone, u.locale, u.currency_iso_code, u.reports_to_user_id::text AS manager,
  p.id::text AS profile_id, p.label AS profile_label, p.api_name AS profile_api, t.name AS tenant_name
FROM md_users u JOIN md_tenants t ON t.id = u.tenant_id
LEFT JOIN md_user_profiles up ON up.tenant_id = u.tenant_id AND up.user_id = u.id
LEFT JOIN md_profiles p ON p.tenant_id = up.tenant_id AND p.id = up.profile_id
WHERE u.tenant_id = $1 AND u.id = $2 AND u.enabled = true`, run.session.tenantID, run.session.userID)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, flowErrorf("Flow execution user is no longer enabled in this tenant")
		}
		row := rows[0]
		known := strings.TrimSpace(rowString(row, "display_name"))
		if known == "" {
			known = rowString(row, "email")
		}
		text := func(column string) Value {
			if row[column] == nil {
				return nil
			}
			return rowString(row, column)
		}
		run.person = map[string]Record{
			"$User": {"Id": run.session.userID, "Name": known, "Email": text("email"), "TimeZone": text("time_zone"),
				"Locale": text("locale"), "CurrencyIsoCode": text("currency_iso_code"), "ManagerId": text("manager")},
			"$Profile":      {"Id": text("profile_id"), "Name": text("profile_label"), "DeveloperName": text("profile_api")},
			"$Organization": {"Id": run.session.tenantID, "Name": text("tenant_name")},
		}
	}
	value, known := run.person[name][path[0]]
	if !known || len(path) > 1 {
		return nil, flowErrorf("Unknown Flow record field: %s", path[0])
	}
	return value, nil
}

// --- plain values ---

// flowScalarText is a plain value as the main runtime stores it: its kind and its text.
func flowScalarText(value Value) (string, Value, bool) {
	switch held := value.(type) {
	case nil:
		return "null", nil, true
	case string:
		return "string", held, true
	case bool:
		return "boolean", strconv.FormatBool(held), true
	case float64:
		return "number", formatNumber(held), true
	}
	return "", nil, false
}

func flowScalarFrom(row map[string]any) (Value, error) {
	text := rowString(row, "value_text")
	switch rowString(row, "data_type") {
	case "null":
		return nil, nil
	case "boolean":
		return text == "true", nil
	case "number":
		number, err := strconv.ParseFloat(text, 64)
		if err != nil {
			return nil, flowErrorf("Invalid Flow number")
		}
		return number, nil
	}
	return text, nil
}

func flowSameScalar(left, right Value) bool {
	leftKind, leftText, leftPlain := flowScalarText(left)
	rightKind, rightText, rightPlain := flowScalarText(right)
	return leftPlain && rightPlain && leftKind == rightKind && leftText == rightText
}
