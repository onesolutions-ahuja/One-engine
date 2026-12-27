package engine

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Flow element services approved 2026-12-20 (Agent 3 proposal),
// copying the main runtime: Business Context actor-only selections
// (BusinessContextNode.ts), Get Available Slots availability guard
// (AvailableSlotsNode.ts), Publish Platform Event
// (platform-event-runtime.ts), Orchestration Stage approval waiting
// (FlowEngineCore + flow-orchestration-runtime.ts) and Roll Back
// Records (RollbackRecordsNode.ts, in records.go).

var flowServiceNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*$`)
var flowServiceUUIDPattern = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f-]{27}$`)

// --- Business Context ------------------------------------------------------

// BusinessContext copies executeBusinessContextNode: the definition
// must exist, selections are actor-only, set/get verify the record
// is readable by the actor in the context object.
func (service *flowService) BusinessContext(ctx context.Context, session Session, action string, contextAPI string, recordID string) (string, error) {
	if !flowServiceNamePattern.MatchString(contextAPI) {
		return "", flowErrorf("Select a Context definition")
	}
	action = strings.ToLower(strings.TrimSpace(action))
	if action != "get" && action != "set" && action != "clear" {
		return "", flowErrorf("Invalid Context action")
	}
	if service.core.postgres() {
		return service.businessContextPostgres(ctx, session, action, contextAPI, recordID)
	}
	return service.businessContextMemory(ctx, session, action, contextAPI, recordID)
}

func (service *flowService) businessContextPostgres(ctx context.Context, session Session, action, contextAPI, recordID string) (string, error) {
	querier := service.core.querierFor(ctx)
	rows, err := querier.query(ctx,
		`SELECT object_api FROM md_context_definitions WHERE tenant_id=$1 AND api_name=$2`,
		session.tenantID, contextAPI)
	if err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", flowErrorf("Context definition not found")
	}
	objectAPI, _ := rows[0]["object_api"].(string)
	switch action {
	case "get":
		selected, err := querier.query(ctx,
			`SELECT record_id FROM md_user_context_selections WHERE tenant_id=$1 AND user_id=$2 AND context_api=$3`,
			session.tenantID, session.userID, contextAPI)
		if err != nil {
			return "", err
		}
		if len(selected) == 0 {
			return "", nil
		}
		selectedID := fmt.Sprint(selected[0]["record_id"])
		if _, err := service.core.services.Records.Get(ctx, session, objectAPI, selectedID); err != nil {
			return "", err
		}
		return selectedID, nil
	case "set":
		if !flowServiceUUIDPattern.MatchString(recordID) {
			return "", flowErrorf("Context requires a valid Record Id")
		}
		if _, err := service.core.services.Records.Get(ctx, session, objectAPI, recordID); err != nil {
			return "", err
		}
		if _, err := querier.exec(ctx,
			`INSERT INTO md_user_context_selections(tenant_id,user_id,context_api,record_id) VALUES($1,$2,$3,$4)
			 ON CONFLICT(tenant_id,user_id,context_api) DO UPDATE SET record_id=EXCLUDED.record_id,updated_at=now()`,
			session.tenantID, session.userID, contextAPI, recordID); err != nil {
			return "", err
		}
		return recordID, nil
	default: // clear
		if _, err := querier.exec(ctx,
			`DELETE FROM md_user_context_selections WHERE tenant_id=$1 AND user_id=$2 AND context_api=$3`,
			session.tenantID, session.userID, contextAPI); err != nil {
			return "", err
		}
		return "", nil
	}
}

// businessContextMemory: packages carry no context definitions, so
// any named context is accepted and the record must exist somewhere
// in the tenant's memory records. Selections stay actor-only.
func (service *flowService) businessContextMemory(ctx context.Context, session Session, action, contextAPI, recordID string) (string, error) {
	core := service.core
	if core.flowSvcMu == nil {
		return "", &Error{Code: CodeUnavailable, Message: "Business Context is not available"}
	}
	key := session.tenantID + "/" + session.userID + "/" + contextAPI
	switch action {
	case "get":
		core.flowSvcMu.Lock()
		selected := core.contextSelections[key]
		core.flowSvcMu.Unlock()
		if selected == "" {
			return "", nil
		}
		if !core.memoryRecordExists(session.tenantID, selected) {
			return "", ErrNotFound
		}
		return selected, nil
	case "set":
		if recordID == "" {
			return "", flowErrorf("Context requires a valid Record Id")
		}
		if !core.memoryRecordExists(session.tenantID, recordID) {
			return "", ErrNotFound
		}
		core.flowSvcMu.Lock()
		if core.contextSelections == nil {
			core.contextSelections = map[string]string{}
		}
		core.contextSelections[key] = recordID
		core.flowSvcMu.Unlock()
		return recordID, nil
	default:
		core.flowSvcMu.Lock()
		delete(core.contextSelections, key)
		core.flowSvcMu.Unlock()
		return "", nil
	}
}

func (core *engineCore) memoryRecordExists(tenantID, recordID string) bool {
	if core.memory == nil {
		return false
	}
	for _, records := range core.memory.allRecords(tenantID) {
		for _, record := range records {
			if id, _ := record["Id"].(string); id == recordID {
				if deleted, _ := record["IsDeleted"].(bool); !deleted {
					return true
				}
			}
		}
	}
	return false
}

// --- Publish Platform Event ------------------------------------------------

type publishedEvent struct {
	tenantID string
	eventAPI string
	values   map[string]Value
	queuedAt time.Time
}

type platformEventContextKey struct{}

// PublishEvent copies persistPlatformEvent: PlatformEvent:<api>
// publish permission, enabled definition, field validation against
// md_platform_event_fields, message + values persisted, security
// event written, status pending. Subscribers never run in the
// publishing transaction: the worker tick queues deliveries and
// runs them async, exactly as main (platformevents.go).
func (service *flowService) PublishEvent(ctx context.Context, session Session, eventAPI string, values map[string]Value) error {
	if ctx.Value(platformEventContextKey{}) != nil {
		return flowErrorf("Publish Platform Event is not supported in Platform Event-Triggered Flows")
	}
	if !flowServiceNamePattern.MatchString(eventAPI) || values == nil || len(values) > 100 {
		return flowErrorf("Invalid Publish Platform Event configuration")
	}
	for field := range values {
		if !flowServiceNamePattern.MatchString(field) {
			return flowErrorf("Invalid Platform Event field mapping")
		}
	}
	if service.core.postgres() {
		return service.publishEventPostgres(ctx, session, eventAPI, values)
	}
	core := service.core
	if core.flowSvcMu != nil {
		event := publishedEvent{
			tenantID: session.tenantID, eventAPI: eventAPI, values: values,
			queuedAt: time.Now(),
		}
		core.flowSvcMu.Lock()
		core.publishedEvents = append(core.publishedEvents, event)
		core.platformEventQueue = append(core.platformEventQueue, event)
		core.flowSvcMu.Unlock()
	}
	return nil
}

func (service *flowService) publishEventPostgres(ctx context.Context, session Session, eventAPI string, values map[string]Value) error {
	if err := service.core.services.Permissions.Require(ctx, session,
		"PlatformEvent:"+eventAPI, PermissionAction("publish")); err != nil {
		return err
	}
	querier := service.core.querierFor(ctx)
	rows, err := querier.query(ctx, `
		SELECT api_name FROM md_system_definitions
		WHERE tenant_id=$1 AND kind='platform-events' AND api_name=$2 AND enabled=true`,
		session.tenantID, eventAPI)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return flowErrorf("Platform Event is not enabled")
	}
	fieldRows, err := querier.query(ctx, `
		SELECT field_api,data_type,required,picklist_restricted
		FROM md_platform_event_fields
		WHERE tenant_id=$1 AND event_api_name=$2
		ORDER BY sort_order,field_api`, session.tenantID, eventAPI)
	if err != nil {
		return err
	}
	if len(fieldRows) < 1 || len(fieldRows) > 100 {
		return flowErrorf("Invalid Platform Event definition fields")
	}
	picklistRows, err := querier.query(ctx, `
		SELECT field_api,value_text FROM md_platform_event_picklist_values
		WHERE tenant_id=$1 AND event_api_name=$2 ORDER BY field_api,sort_order`,
		session.tenantID, eventAPI)
	if err != nil {
		return err
	}
	picklistValues := map[string][]string{}
	for _, row := range picklistRows {
		field, _ := row["field_api"].(string)
		value, _ := row["value_text"].(string)
		picklistValues[field] = append(picklistValues[field], value)
	}
	type eventField struct {
		apiName, dataType string
		required          bool
		restricted        bool
	}
	fields := map[string]eventField{}
	var ordered []eventField
	for _, row := range fieldRows {
		field := eventField{
			apiName:    fmt.Sprint(row["field_api"]),
			dataType:   fmt.Sprint(row["data_type"]),
			required:   rowBool(row, "required"),
			restricted: rowBool(row, "picklist_restricted"),
		}
		if !flowServiceNamePattern.MatchString(field.apiName) {
			return flowErrorf("Invalid Platform Event field")
		}
		fields[field.apiName] = field
		ordered = append(ordered, field)
	}
	if len(values) > len(fields) {
		return flowErrorf("Platform Event contains an unknown field")
	}
	type storedValue struct{ field, kind, text string }
	var stored []storedValue
	for name, value := range values {
		field, ok := fields[name]
		if !ok {
			return flowErrorf("Platform Event contains an unknown field")
		}
		kind, text, err := normalizePlatformEventValue(field.dataType, field.apiName, value,
			field.restricted, picklistValues[field.apiName])
		if err != nil {
			return err
		}
		stored = append(stored, storedValue{field.apiName, kind, text})
	}
	for _, field := range ordered {
		if !field.required {
			continue
		}
		present := false
		for _, value := range stored {
			if value.field == field.apiName && value.kind != "null" {
				present = true
			}
		}
		if !present {
			return flowErrorf("Required Platform Event field is missing: %s", field.apiName)
		}
	}
	inserted, err := querier.query(ctx, `
		INSERT INTO md_platform_event_messages(tenant_id,event_api_name,published_by)
		VALUES($1,$2,$3) RETURNING id`, session.tenantID, eventAPI, session.userID)
	if err != nil {
		return err
	}
	if len(inserted) == 0 {
		return flowErrorf("Unable to persist Platform Event")
	}
	eventID := fmt.Sprint(inserted[0]["id"])
	for _, value := range stored {
		var text any
		if value.kind != "null" {
			text = value.text
		}
		if _, err := querier.exec(ctx, `
			INSERT INTO md_platform_event_values(tenant_id,event_id,field_api,value_kind,value_text)
			VALUES($1,$2,$3,$4,$5)`, session.tenantID, eventID, value.field, value.kind, text); err != nil {
			return err
		}
	}
	if _, err := querier.exec(ctx, `
		INSERT INTO md_security_events(tenant_id,actor_user_id,action,details)
		VALUES($1,$2,'platform-event.publish',jsonb_build_object('eventApiName',$3::text))`,
		session.tenantID, session.userID, eventAPI); err != nil {
		return err
	}
	return nil
}

func normalizePlatformEventValue(dataType, field string, value Value, restricted bool, picklist []string) (string, string, error) {
	if value == nil {
		return "null", "", nil
	}
	kind := strings.ToLower(dataType)
	switch {
	case strings.HasPrefix(kind, "text") || kind == "long text area":
		text, ok := value.(string)
		limit := 255
		if kind == "long text area" {
			limit = 32768
		}
		if !ok || len(text) > limit {
			return "", "", flowErrorf("Invalid Platform Event text field: %s", field)
		}
		return "string", text, nil
	case kind == "number" || kind == "currency" || kind == "percent":
		number, ok := value.(float64)
		if !ok {
			if text, isText := value.(string); isText && strings.TrimSpace(text) != "" {
				parsed, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
				number, ok = parsed, err == nil
			}
		}
		if !ok {
			return "", "", flowErrorf("Invalid Platform Event numeric field: %s", field)
		}
		return "number", strconv.FormatFloat(number, 'g', -1, 64), nil
	case kind == "checkbox":
		switch typed := value.(type) {
		case bool:
			return "boolean", strconv.FormatBool(typed), nil
		case string:
			if typed == "true" || typed == "false" {
				return "boolean", typed, nil
			}
		}
		return "", "", flowErrorf("Invalid Platform Event checkbox field: %s", field)
	case kind == "date":
		text, ok := value.(string)
		if !ok {
			return "", "", flowErrorf("Invalid Platform Event date field: %s", field)
		}
		if _, err := time.Parse("2006-01-02", text); err != nil {
			return "", "", flowErrorf("Invalid Platform Event date field: %s", field)
		}
		return "string", text, nil
	case kind == "datetime":
		text, ok := value.(string)
		if !ok {
			return "", "", flowErrorf("Invalid Platform Event datetime field: %s", field)
		}
		parsed, err := time.Parse(time.RFC3339, text)
		if err != nil {
			return "", "", flowErrorf("Invalid Platform Event datetime field: %s", field)
		}
		return "string", parsed.UTC().Format("2006-01-02T15:04:05.000Z"), nil
	case kind == "picklist":
		text, ok := value.(string)
		if !ok || (restricted && !containsString(picklist, text)) {
			return "", "", flowErrorf("Invalid Platform Event picklist field: %s", field)
		}
		return "string", text, nil
	}
	return "", "", flowErrorf("Unsupported Platform Event field type: %s", dataType)
}

func containsString(list []string, wanted string) bool {
	for _, item := range list {
		if item == wanted {
			return true
		}
	}
	return false
}

func platformEventFlow(flow *packageFlow, eventAPI string) bool {
	if !strings.Contains(strings.ToLower(flow.FlowType), "platform event") {
		return false
	}
	if start := flow.startElement(); start != nil {
		for _, key := range []string{"eventName", "eventApiName", "object"} {
			if cfgText(start.Config, key) == eventAPI {
				return true
			}
		}
	}
	for _, key := range []string{"eventName", "eventApiName", "object"} {
		if cfgText(flow.StartConfig, key) == eventAPI {
			return true
		}
	}
	for _, subscription := range flow.TriggerSubscriptions {
		if subscription.TriggerKey == eventAPI {
			return true
		}
	}
	return false
}

// --- Orchestration Stage ---------------------------------------------------

type orchestrationStageState struct {
	tenantID  string
	stage     string
	rule      string
	objectAPI string
	recordID  string
	groupID   string
	approvers []string
	statuses  map[string]string // approver -> Pending/Approved/Rejected/Canceled (memory)
	finished  string            // Approved/Rejected once resolved
}

// errOrchestrationWaiting means the stage was submitted (or is
// still pending); the interpreter pauses and resumes to re-check.
var errOrchestrationWaiting = flowErrorf("Orchestration stage is still awaiting a decision")

// OrchestrationStage copies FlowEngineCore's stage: submit approval
// requests once, then resolve ANY/ALL over approver decisions.
// Values carry the element config: approvalMode, object/objectApi,
// recordId, approvers (list of user ids) or approvalProcess,
// comments, flowApiName. While pending it returns
// errOrchestrationWaiting; the interpreter pauses durably and
// resumes, generated code may call again to poll.
func (service *flowService) OrchestrationStage(ctx context.Context, session Session, stage string, values map[string]Value) (string, error) {
	if values == nil {
		values = map[string]Value{}
	}
	rule := strings.ToUpper(cfgText(values, "approvalMode"))
	if rule == "" {
		rule = strings.ToUpper(cfgText(values, "rule"))
	}
	if rule == "" {
		rule = "ANY"
	}
	if rule != "ANY" && rule != "ALL" {
		return "", flowErrorf("Invalid orchestration approval rule")
	}
	objectAPI := cfgText(values, "object")
	if objectAPI == "" {
		objectAPI = cfgText(values, "objectApi")
	}
	recordID := cfgText(values, "recordId")
	if recordID == "" {
		if record := cfgMap(values["record"]); record != nil {
			recordID, _ = record["Id"].(string)
		}
	}
	if objectAPI == "" {
		return "", flowErrorf("Orchestration Stage requires an Object")
	}
	if recordID == "" {
		return "", flowErrorf("Orchestration Stage requires a target record ID or resource")
	}
	key := session.tenantID + "/" + stage + "/" + objectAPI + "/" + recordID
	core := service.core
	if core.flowSvcMu == nil {
		return "", &Error{Code: CodeUnavailable, Message: "Orchestration Stage is not available"}
	}
	core.flowSvcMu.Lock()
	state := core.orchestrationStage[key]
	core.flowSvcMu.Unlock()
	if state != nil && state.finished != "" {
		return state.finished, nil
	}
	if state == nil {
		approvers, err := service.resolveOrchestrationApprovers(ctx, session, objectAPI, values)
		if err != nil {
			return "", err
		}
		if len(approvers) == 0 {
			return "", flowErrorf("Orchestration Stage requires active approval process or approvers")
		}
		state = &orchestrationStageState{
			tenantID: session.tenantID, stage: stage, rule: rule,
			objectAPI: objectAPI, recordID: recordID, approvers: approvers,
			statuses: map[string]string{},
		}
		for _, approver := range approvers {
			state.statuses[approver] = "Pending"
		}
		if core.postgres() {
			groupID, err := service.submitOrchestrationPostgres(ctx, session, state, values)
			if err != nil {
				return "", err
			}
			state.groupID = groupID
		} else {
			if _, err := core.services.Records.Get(ctx, session, objectAPI, recordID); err != nil {
				return "", err
			}
		}
		core.flowSvcMu.Lock()
		if core.orchestrationStage == nil {
			core.orchestrationStage = map[string]*orchestrationStageState{}
		}
		core.orchestrationStage[key] = state
		core.flowSvcMu.Unlock()
		return "", errOrchestrationWaiting
	}
	statuses, err := service.orchestrationStatuses(ctx, session, state)
	if err != nil {
		return "", err
	}
	outcome, err := resolveOrchestrationOutcome(state.rule, statuses)
	if err != nil {
		return "", err
	}
	if outcome == "" {
		return "", errOrchestrationWaiting
	}
	if core.postgres() && state.groupID != "" {
		if _, err := core.querierFor(ctx).exec(ctx, `
			UPDATE md_approval_requests SET status='Canceled'
			WHERE tenant_id=$1 AND group_id=$2 AND status='Pending'`,
			session.tenantID, state.groupID); err != nil {
			return "", err
		}
	}
	core.flowSvcMu.Lock()
	state.finished = outcome
	core.flowSvcMu.Unlock()
	return outcome, nil
}

func orchestrationApprovers(values map[string]Value) []string {
	var approvers []string
	for _, key := range []string{"approvers", "approverIds", "approverUserIds"} {
		for _, item := range cfgList(values, key) {
			if id, ok := item.(string); ok && id != "" {
				approvers = append(approvers, id)
			}
		}
	}
	if single := cfgText(values, "approverId"); single != "" {
		approvers = append(approvers, single)
	}
	return approvers
}

// resolveOrchestrationApprovers copies submitForApproval approver
// resolution: an approval process (md_system_definitions kind
// 'approval-processes', properties active/objectApiName/
// approverUserIds) wins when named; otherwise explicit approvers.
// Main has no approval steps/criteria/role/manager approver types:
// approverUserIds is the whole process definition. 1-50 distinct.
func (service *flowService) resolveOrchestrationApprovers(ctx context.Context, session Session, objectAPI string, values map[string]Value) ([]string, error) {
	processAPI := strings.TrimSpace(cfgText(values, "approvalProcessApiName"))
	if processAPI == "" {
		processAPI = strings.TrimSpace(cfgText(values, "approvalProcess"))
	}
	var approvers []string
	if processAPI != "" {
		if !flowServiceNamePattern.MatchString(processAPI) {
			return nil, flowErrorf("Invalid Submit for Approval configuration")
		}
		var properties map[string]Value
		if service.core.postgres() {
			rows, err := service.core.querierFor(ctx).query(ctx, `
				SELECT properties FROM md_system_definitions
				WHERE tenant_id=$1 AND kind='approval-processes' AND api_name=$2 AND enabled=true FOR SHARE`,
				session.tenantID, processAPI)
			if err != nil {
				return nil, err
			}
			if len(rows) > 0 {
				if raw, ok := rows[0]["properties"].(map[string]any); ok {
					properties = map[string]Value(raw)
				}
			}
		} else if service.core.memory != nil {
			properties = service.core.memory.approvalProcesses[session.tenantID+"/"+processAPI]
		}
		if properties == nil || properties["active"] != true ||
			cfgText(properties, "objectApiName") != objectAPI {
			return nil, flowErrorf("Active approval process does not match the target Object")
		}
		for _, item := range cfgList(properties, "approverUserIds") {
			id, ok := item.(string)
			if !ok {
				return nil, flowErrorf("Approval submission requires 1 to 50 valid approvers")
			}
			approvers = append(approvers, id)
		}
	} else {
		approvers = orchestrationApprovers(values)
	}
	if len(approvers) == 0 {
		return nil, nil
	}
	if len(approvers) > 50 {
		return nil, flowErrorf("Approval submission requires 1 to 50 valid approvers")
	}
	seen := map[string]bool{}
	distinct := approvers[:0]
	for _, approver := range approvers {
		if service.core.postgres() && !flowServiceUUIDPattern.MatchString(approver) {
			return nil, flowErrorf("Approval submission requires 1 to 50 valid approvers")
		}
		if !seen[approver] {
			seen[approver] = true
			distinct = append(distinct, approver)
		}
	}
	if len(distinct) == 0 || len(distinct) > 50 {
		return nil, flowErrorf("Approval submission requires 1 to 50 distinct approvers")
	}
	return distinct, nil
}

// resolveOrchestrationOutcome copies resolveFlowApprovalOutcome.
func resolveOrchestrationOutcome(rule string, statuses []string) (string, error) {
	if len(statuses) == 0 {
		return "", flowErrorf("Orchestration stage has no approval requests")
	}
	for _, status := range statuses {
		switch status {
		case "Pending", "Approved", "Rejected", "Canceled":
		default:
			return "", flowErrorf("Invalid orchestration approval decision")
		}
	}
	if rule == "ANY" {
		if containsString(statuses, "Approved") {
			return "Approved", nil
		}
		pending := false
		for _, status := range statuses {
			if status == "Pending" {
				pending = true
			}
		}
		if !pending {
			return "Rejected", nil
		}
		return "", nil
	}
	if containsString(statuses, "Rejected") {
		return "Rejected", nil
	}
	for _, status := range statuses {
		if status != "Approved" {
			return "", nil
		}
	}
	return "Approved", nil
}

func (service *flowService) orchestrationStatuses(ctx context.Context, session Session, state *orchestrationStageState) ([]string, error) {
	if !service.core.postgres() || state.groupID == "" {
		statuses := make([]string, 0, len(state.approvers))
		for _, approver := range state.approvers {
			statuses = append(statuses, state.statuses[approver])
		}
		return statuses, nil
	}
	rows, err := service.core.querierFor(ctx).query(ctx, `
		SELECT status FROM md_approval_requests WHERE tenant_id=$1 AND group_id=$2 ORDER BY id`,
		session.tenantID, state.groupID)
	if err != nil {
		return nil, err
	}
	statuses := make([]string, 0, len(rows))
	for _, row := range rows {
		statuses = append(statuses, fmt.Sprint(row["status"]))
	}
	return statuses, nil
}

// submitOrchestrationPostgres copies submitForApproval checks:
// target readable, approvers enabled + ApprovalRequest approve +
// record read, no pending request for the record.
func (service *flowService) submitOrchestrationPostgres(ctx context.Context, session Session, state *orchestrationStageState, values map[string]Value) (string, error) {
	core := service.core
	if err := core.services.Permissions.Require(ctx, session,
		"ApprovalRequest", PermissionAction("manage")); err != nil {
		return "", err
	}
	if err := core.services.Permissions.Require(ctx, session,
		state.objectAPI, PermissionEdit); err != nil {
		return "", err
	}
	if err := core.services.Permissions.RequireRecord(ctx, session,
		state.objectAPI, state.recordID, PermissionEdit); err != nil {
		return "", err
	}
	record, err := core.services.Records.Get(ctx, session, state.objectAPI, state.recordID)
	if err != nil {
		return "", err
	}
	querier := core.querierFor(ctx)
	labelRows, err := querier.query(ctx,
		`SELECT label FROM md_object_definitions WHERE tenant_id=$1 AND api_name=$2 FOR SHARE`,
		session.tenantID, state.objectAPI)
	if err != nil {
		return "", err
	}
	if len(labelRows) == 0 {
		return "", flowErrorf("Approval target Object not found")
	}
	objectLabel := fmt.Sprint(labelRows[0]["label"])
	for _, approver := range state.approvers {
		if !flowServiceUUIDPattern.MatchString(approver) {
			return "", flowErrorf("Approvers must be enabled users in this tenant")
		}
	}
	activeRows, err := querier.query(ctx,
		`SELECT id FROM md_users WHERE tenant_id=$1 AND enabled=true AND id=ANY($2::uuid[]) FOR SHARE`,
		session.tenantID, state.approvers)
	if err != nil {
		return "", err
	}
	if len(activeRows) != len(state.approvers) {
		return "", flowErrorf("Approvers must be enabled users in this tenant")
	}
	for _, approver := range state.approvers {
		approverSession := session
		approverSession.userID = approver
		if err := core.services.Permissions.Require(ctx, approverSession,
			"ApprovalRequest", PermissionAction("approve")); err != nil {
			return "", err
		}
		if err := core.services.Permissions.RequireRecord(ctx, approverSession,
			state.objectAPI, state.recordID, PermissionRead); err != nil {
			return "", err
		}
	}
	pending, err := querier.query(ctx, `
		SELECT 1 AS found FROM md_approval_requests WHERE tenant_id=$1 AND object_api=$2
		AND record_id=$3 AND status='Pending' LIMIT 1`,
		session.tenantID, state.objectAPI, state.recordID)
	if err != nil {
		return "", err
	}
	if len(pending) > 0 {
		return "", flowErrorf("Record already has a pending approval request")
	}
	groupID, err := newUUID()
	if err != nil {
		return "", err
	}
	recordName, _ := record["Name"].(string)
	if strings.TrimSpace(recordName) == "" {
		recordName = state.recordID
	}
	comments := cfgText(values, "comments")
	if len(comments) > 2000 {
		return "", flowErrorf("Orchestration Stage comments exceed 2000 characters")
	}
	flowAPI := cfgText(values, "flowApiName")
	inserted, err := querier.exec(ctx, `
		INSERT INTO md_approval_requests
		 (tenant_id,group_id,object_api,object_label,record_id,record_name,flow_api_name,
		  submitted_by,approver_id,comments)
		SELECT $1,$2,$3,$4,$5,$6,$7,$8,u.id,$9
		FROM md_users u WHERE u.tenant_id=$1 AND u.enabled=true AND u.id=ANY($10::uuid[])`,
		session.tenantID, groupID, state.objectAPI, objectLabel, state.recordID,
		recordName, flowAPI, session.userID, comments, state.approvers)
	if err != nil {
		return "", err
	}
	if inserted != int64(len(state.approvers)) {
		return "", flowErrorf("Approval recipients changed during submission")
	}
	if core.till != nil {
		if err := core.till.askApproval(ctx, querier, session, groupID); err != nil {
			return "", err
		}
	}
	return groupID, nil
}

// --- Get Available Slots ---------------------------------------------------

// AvailableSlots copies executeAvailableSlotsNode: mode list or
// validate, duration 5-240 (default 30), maximumSlots 1-30
// (default 12), shifts from the schedule object, a slot offered
// only when staff availability and overlap guards permit it.
// Config is the element config; inputs override date/staffId/
// selectedTime/allowedSlots. List returns one Record per slot
// {Time, Start, End}; validate returns one {Start, End, Valid} or
// none. Invalid date/staff/timezone/staff-disabled returns empty,
// as main assigns empty outputs and succeeds.
func (service *flowService) AvailableSlots(ctx context.Context, session Session, config map[string]Value, inputs map[string]Value) ([]Record, error) {
	if config == nil {
		config = map[string]Value{}
	}
	if inputs == nil {
		inputs = map[string]Value{}
	}
	merged := map[string]Value{}
	for key, value := range config {
		merged[key] = value
	}
	for key, value := range inputs {
		merged[key] = value
	}
	mode := cfgText(merged, "mode")
	if mode == "" {
		mode = "list"
	}
	if mode != "list" && mode != "validate" {
		return nil, flowErrorf("Invalid available slots mode")
	}
	duration := 30.0
	if value, ok := cfgNumber(merged, "durationMinutes"); ok {
		duration = value
	}
	limit := 12.0
	if value, ok := cfgNumber(merged, "maximumSlots"); ok {
		limit = value
	}
	overlap := cfgMap(merged["overlapGuard"])
	availability := cfgMap(merged["availabilityGuard"])
	schedule := cfgMap(availability["schedule"])
	object := strings.TrimSpace(cfgText(merged, "appointmentObject"))
	scheduleObject := strings.TrimSpace(cfgText(merged, "scheduleObject"))
	startField := firstText(merged, overlap, "startField")
	endField := firstText(merged, overlap, "endField")
	staffField := cfgText(merged, "staffField")
	if staffField == "" {
		if fields := cfgList(availability, "staffFields"); len(fields) > 0 {
			staffField, _ = fields[0].(string)
		}
	}
	statusField := firstText(merged, overlap, "statusField")
	bookingStatus := cfgText(merged, "bookingStatus")
	if bookingStatus == "" {
		bookingStatus = "Scheduled"
	}
	scheduleStaff := cfgText(schedule, "staff")
	scheduleWeekday := cfgText(schedule, "weekday")
	scheduleStart := cfgText(schedule, "start")
	scheduleEnd := cfgText(schedule, "end")
	scheduleActive := cfgText(schedule, "active")
	validName := func(name string) bool { return flowServiceNamePattern.MatchString(name) }
	if !validName(object) || !validName(scheduleObject) ||
		!validName(startField) || !validName(endField) || !validName(staffField) ||
		!validName(scheduleStaff) || !validName(scheduleWeekday) ||
		!validName(scheduleStart) || !validName(scheduleEnd) || !validName(scheduleActive) ||
		(statusField != "" && !validName(statusField)) ||
		len(bookingStatus) > 60 ||
		duration != float64(int(duration)) || duration < 5 || duration > 240 ||
		limit != float64(int(limit)) || limit < 1 || limit > 30 {
		return nil, flowErrorf("Invalid available slots configuration")
	}
	date := strings.TrimSpace(cfgText(merged, "date"))
	staff := strings.TrimSpace(cfgText(merged, "staffId"))
	day, err := time.Parse("2006-01-02", date)
	if err != nil || staff == "" {
		return nil, nil
	}
	if service.core.postgres() && !flowServiceUUIDPattern.MatchString(staff) {
		return nil, nil
	}
	calendar, err := service.loadBusinessCalendar(ctx, session)
	if err != nil {
		return nil, err
	}
	zone, err := service.slotsTimeZone(ctx, session, merged, calendar)
	if err != nil || zone == nil {
		return nil, err
	}
	if service.core.postgres() {
		rows, err := service.core.querierFor(ctx).query(ctx,
			`SELECT 1 AS found FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true`,
			session.tenantID, staff)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, nil
		}
	}
	appointments, err := service.slotsAppointments(ctx, session, object, staffField, staff, statusField, bookingStatus)
	if err != nil {
		return nil, err
	}
	guard := cfgMap(merged["businessCalendarGuard"])
	isFree := func(clock string) (time.Time, time.Time, bool, error) {
		hour := clockMinutes(clock)
		if hour < 0 || hour+int(duration) > 1440 {
			return time.Time{}, time.Time{}, false, nil
		}
		begins, ok := resolveLocalDateTime(date, clock, zone)
		if !ok {
			return time.Time{}, time.Time{}, false, nil
		}
		ends, ok := resolveLocalDateTime(date, clockText(hour+int(duration)), zone)
		if !ok || begins.Before(time.Now()) || !ends.After(begins) {
			return time.Time{}, time.Time{}, false, nil
		}
		// Main isFree order: business calendar, availability,
		// overlap. Only expected guard rejections mean "not
		// free"; other errors fail closed and propagate.
		if guard != nil {
			record := map[string]Value{
				startField: begins.UTC().Format("2006-01-02T15:04:05.000Z"),
				endField:   ends.UTC().Format("2006-01-02T15:04:05.000Z"),
			}
			if err := enforceBusinessCalendar(calendar, guard, record); err != nil {
				if businessCalendarRejection.MatchString(err.Error()) {
					return time.Time{}, time.Time{}, false, nil
				}
				return time.Time{}, time.Time{}, false, err
			}
		}
		for _, appointment := range appointments {
			otherStart, startOK := parseSlotTime(appointment[startField])
			otherEnd, endOK := parseSlotTime(appointment[endField])
			if startOK && endOK && begins.Before(otherEnd) && otherStart.Before(ends) {
				return time.Time{}, time.Time{}, false, nil
			}
		}
		return begins, ends, true, nil
	}
	if mode == "validate" {
		selected := strings.TrimSpace(cfgText(merged, "selectedTime"))
		var allowed []string
		for _, part := range strings.Split(cfgText(merged, "allowedSlots"), "|") {
			if clockMinutes(part) >= 0 {
				allowed = append(allowed, part)
			}
		}
		selectedTime := selected
		if position, err := strconv.Atoi(selected); err == nil && position >= 1 && position <= 99 {
			if position-1 < len(allowed) {
				selectedTime = allowed[position-1]
			} else {
				selectedTime = ""
			}
		}
		if selectedTime == "" || clockMinutes(selectedTime) < 0 || !containsString(allowed, selectedTime) {
			return nil, nil
		}
		begins, ends, free, err := isFree(selectedTime)
		if err != nil {
			return nil, err
		}
		if !free {
			return nil, nil
		}
		return []Record{{
			"Time": selectedTime, "Valid": true,
			"Start": begins.UTC().Format("2006-01-02T15:04:05.000Z"),
			"End":   ends.UTC().Format("2006-01-02T15:04:05.000Z"),
		}}, nil
	}
	weekday := day.Weekday().String()
	result, err := service.core.services.Data.Query(ctx, session, Query{
		Object: scheduleObject, AllFields: true, Limit: 200,
	})
	if err != nil {
		return nil, err
	}
	var offered []string
	seen := map[string]bool{}
	for _, shift := range result.Records {
		if fmt.Sprint(shift[scheduleStaff]) != staff ||
			fmt.Sprint(shift[scheduleWeekday]) != weekday ||
			shift[scheduleActive] == false {
			continue
		}
		beginsText := clockPrefix(shift[scheduleStart])
		endsText := clockPrefix(shift[scheduleEnd])
		if clockMinutes(beginsText) < 0 || clockMinutes(endsText) <= clockMinutes(beginsText) {
			continue
		}
		for offset := clockMinutes(beginsText); offset+int(duration) <= clockMinutes(endsText) && len(offered) < int(limit); offset += int(duration) {
			clock := clockText(offset)
			if seen[clock] {
				continue
			}
			seen[clock] = true
			_, _, free, err := isFree(clock)
			if err != nil {
				return nil, err
			}
			if free {
				offered = append(offered, clock)
			}
		}
		if len(offered) >= int(limit) {
			break
		}
	}
	sort.Strings(offered)
	slots := make([]Record, 0, len(offered))
	for _, clock := range offered {
		begins, ends, _, _ := isFree(clock)
		slots = append(slots, Record{
			"Time":  clock,
			"Start": begins.UTC().Format("2006-01-02T15:04:05.000Z"),
			"End":   ends.UTC().Format("2006-01-02T15:04:05.000Z"),
		})
	}
	return slots, nil
}

func firstText(primary, fallback map[string]Value, key string) string {
	if value := cfgText(primary, key); value != "" {
		return value
	}
	return cfgText(fallback, key)
}

// loadBusinessCalendar reads the tenant business-calendar setting
// (md_tenant_settings 'business-calendar'), as main. Nil when unset.
func (service *flowService) loadBusinessCalendar(ctx context.Context, session Session) (map[string]Value, error) {
	if !service.core.postgres() {
		if service.core.memory == nil {
			return nil, nil
		}
		return service.core.memory.businessCalendars[session.tenantID], nil
	}
	rows, err := service.core.querierFor(ctx).query(ctx, `
		SELECT properties FROM md_tenant_settings
		WHERE tenant_id=$1 AND setting_key='business-calendar'`, session.tenantID)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}
	properties, _ := rows[0]["properties"].(map[string]any)
	if properties == nil {
		return nil, nil
	}
	return map[string]Value(properties), nil
}

func (service *flowService) slotsTimeZone(ctx context.Context, session Session, config map[string]Value, calendar map[string]Value) (*time.Location, error) {
	zoneName := cfgText(config, "timeZone")
	if zoneName == "" && calendar != nil {
		zoneName, _ = calendar["timezone"].(string)
	}
	if zoneName == "" {
		zoneName = session.timeZone
	}
	if zoneName == "" {
		return nil, nil
	}
	zone, err := time.LoadLocation(zoneName)
	if err != nil {
		return nil, nil
	}
	return zone, nil
}

// businessCalendarRejection is main's expected-rejection test in
// AvailableSlotsNode.isFree.
var businessCalendarRejection = regexp.MustCompile(`(?i)already booked|unavailable|outside assigned staff availability|business hours|calendar|tenant holiday|closed on`)

// enforceBusinessCalendar copies enforceFlowBusinessCalendar
// (FlowBusinessCalendarGuard.ts) exactly: guard start/end inputs,
// optional single-record collection, tenant timezone, one business
// day, holidays, weekly hours open/close/closed.
func enforceBusinessCalendar(calendar map[string]Value, guard map[string]Value, inputs map[string]Value) error {
	if guard == nil {
		return nil
	}
	startInput := cfgText(guard, "startInput")
	endInput := cfgText(guard, "endInput")
	if !flowServiceNamePattern.MatchString(startInput) || !flowServiceNamePattern.MatchString(endInput) {
		return flowErrorf("Invalid Flow Business Calendar guard metadata")
	}
	source := inputs
	if raw, present := guard["collectionInput"]; present && raw != nil {
		collectionInput, _ := raw.(string)
		if !flowServiceNamePattern.MatchString(collectionInput) {
			return flowErrorf("Invalid calendar guard collection input")
		}
		collection := cfgList(inputs, collectionInput)
		if len(collection) != 1 || cfgMap(collection[0]) == nil {
			return flowErrorf("Booking requires exactly one appointment record")
		}
		source = cfgMap(collection[0])
	}
	if calendar == nil {
		return flowErrorf("Tenant business calendar must be configured before booking")
	}
	zoneName, _ := calendar["timezone"].(string)
	if zoneName == "" {
		return flowErrorf("Tenant business timezone unavailable")
	}
	zone, err := time.LoadLocation(zoneName)
	if err != nil {
		return flowErrorf("Invalid tenant business timezone")
	}
	local := func(value Value) (string, error) {
		text, ok := value.(string)
		if !ok {
			return "", flowErrorf("Appointment date/time is required")
		}
		if regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$`).MatchString(text) {
			return text, nil
		}
		parsed, err := time.Parse(time.RFC3339, text)
		if err != nil {
			return "", flowErrorf("Invalid appointment date/time")
		}
		return parsed.In(zone).Format("2006-01-02T15:04"), nil
	}
	startLocal, err := local(source[startInput])
	if err != nil {
		return err
	}
	endLocal, err := local(source[endInput])
	if err != nil {
		return err
	}
	if startLocal >= endLocal {
		return flowErrorf("Appointment end must be after start")
	}
	date := startLocal[:10]
	if date != endLocal[:10] {
		return flowErrorf("Appointment must be within one business day")
	}
	day, err := time.Parse("2006-01-02", date)
	if err != nil {
		return flowErrorf("Invalid appointment calendar date")
	}
	for _, holiday := range cfgList(calendar, "holidays") {
		if entry := cfgMap(holiday); entry != nil && cfgText(entry, "date") == date {
			return flowErrorf("Appointment date is a tenant holiday")
		}
	}
	dayName := strings.ToLower(day.Weekday().String())
	weekly := cfgMap(calendar["weeklyHours"])
	var hours map[string]Value
	if weekly != nil {
		hours = cfgMap(weekly[dayName])
	}
	if hours == nil {
		return flowErrorf("Business hours not configured for %s", dayName)
	}
	if closed, _ := hours["closed"].(bool); closed {
		return flowErrorf("The tenant is closed on %s", dayName)
	}
	open, _ := hours["open"].(string)
	closeTime, _ := hours["close"].(string)
	if open == "" || closeTime == "" || startLocal[11:16] < open || endLocal[11:16] > closeTime {
		return flowErrorf("Appointment is outside tenant business hours")
	}
	return nil
}

func (service *flowService) slotsAppointments(ctx context.Context, session Session, object, staffField, staff, statusField, bookingStatus string) ([]Record, error) {
	result, err := service.core.services.Data.Query(ctx, session, Query{
		Object: object, AllFields: true, Limit: 200,
		Filter: &Filter{Operator: FilterEqual, Field: staffField, Value: staff},
	})
	if err != nil {
		return nil, err
	}
	if statusField == "" {
		return result.Records, nil
	}
	var booked []Record
	for _, record := range result.Records {
		if fmt.Sprint(record[statusField]) == bookingStatus {
			booked = append(booked, record)
		}
	}
	return booked, nil
}

func clockMinutes(clock string) int {
	if len(clock) != 5 || clock[2] != ':' {
		return -1
	}
	hour, errHour := strconv.Atoi(clock[:2])
	minute, errMinute := strconv.Atoi(clock[3:])
	if errHour != nil || errMinute != nil || hour > 23 || minute > 59 {
		return -1
	}
	return hour*60 + minute
}

func clockText(minutes int) string {
	return fmt.Sprintf("%02d:%02d", minutes/60, minutes%60)
}

func clockPrefix(value Value) string {
	text, _ := value.(string)
	if len(text) > 5 {
		return text[:5]
	}
	return text
}

func resolveLocalDateTime(date, clock string, zone *time.Location) (time.Time, bool) {
	parsed, err := time.ParseInLocation("2006-01-02 15:04", date+" "+clock, zone)
	if err != nil {
		return time.Time{}, false
	}
	// Nonexistent local times (DST gap) shift in Go; main refuses.
	if parsed.Format("2006-01-02 15:04") != date+" "+clock {
		return time.Time{}, false
	}
	return parsed, true
}

func parseSlotTime(value Value) (time.Time, bool) {
	text, ok := value.(string)
	if !ok {
		return time.Time{}, false
	}
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02T15:04:05.000Z", "2006-01-02 15:04:05"} {
		if parsed, err := time.Parse(layout, text); err == nil {
			return parsed, true
		}
	}
	return time.Time{}, false
}
