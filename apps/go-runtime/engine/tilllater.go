package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

// What is changed on a till outside its records works like a sale: it is done
// here at once, with or without internet, and told to the platform as soon as
// that can be reached. A report saved, shared, moved or deleted; an approval
// asked for or decided; a PIN changed.
//
// The platform checks each again as the person who did it. When it refuses
// (somebody else changed the same thing first), the till takes the
// platform's version.

// newsTables: the till's copies that a change made here is ahead of. They are
// not taken from the platform until it has been told.
var newsTables = map[string][]string{
	"report":       {"md_app_reports", "md_app_report_blocks", "md_app_report_columns", "md_app_report_filters", "md_app_report_folders", "md_app_report_shares"},
	"approval":     {"md_approval_requests"},
	"approval-ask": {"md_approval_requests"},
	"pin":          {"md_users", "md_staff_pins"},
}

// aheadTables: when each was last changed here or told (a copy asked for before then is old).
type aheadTables struct {
	mu sync.Mutex
	at map[string]time.Time
}

func (ahead *aheadTables) mark(kind string) {
	ahead.mu.Lock()
	defer ahead.mu.Unlock()
	if ahead.at == nil {
		ahead.at = map[string]time.Time{}
	}
	for _, table := range newsTables[kind] {
		ahead.at[table] = time.Now()
	}
}

func (ahead *aheadTables) since(table string, asked time.Time) bool {
	ahead.mu.Lock()
	defer ahead.mu.Unlock()
	return !ahead.at[table].Before(asked)
}

// aheadOf: the tables the till keeps as it has them in this round.
func (till *tillSync) aheadOf(ctx context.Context, tx querier, asked time.Time) (map[string]bool, error) {
	rows, err := tx.query(ctx, `SELECT DISTINCT kind FROM till_tell`)
	mine := map[string]bool{}
	for _, row := range rows {
		for _, table := range newsTables[rowString(row, "kind")] {
			mine[table] = true
		}
	}
	for _, tables := range newsTables {
		for _, table := range tables {
			mine[table] = mine[table] || till.ahead.since(table, asked)
		}
	}
	return mine, err
}

// told: the platform has one of these now, or refused it. Its own version is
// taken again either way.
func (till *tillSync) told(ctx context.Context, tx querier, kind string) error {
	tables := newsTables[kind]
	if len(tables) == 0 {
		return nil
	}
	till.ahead.mark(kind)
	// "?" is no hash: the platform sends the table again.
	for _, table := range tables {
		if _, err := tx.exec(ctx, `INSERT INTO till_state (key, value) VALUES ($1, 'true') ON CONFLICT (key) DO NOTHING`, "again:"+table); err != nil {
			return err
		}
	}
	return nil
}

// hereThenTold: done on the till, and told to the platform. What the till
// cannot find or do goes to the platform itself.
func (server *Server) hereThenTold(kind string, run sessionHandler, news func(*http.Request, Session, []byte) tillNews) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		till := server.till
		body, err := io.ReadAll(io.LimitReader(request.Body, 1<<20))
		if err != nil {
			return
		}
		again := func() { request.Body = io.NopCloser(bytes.NewReader(body)) }
		again()
		held := newHeldAnswer()
		till.ahead.mark(kind)
		server.requireSession(func(writer http.ResponseWriter, request *http.Request, session Session) {
			run(writer, request, session)
			if held.status < 200 || held.status >= 300 || news == nil {
				return
			}
			one := news(request, session, body)
			one.Kind, one.User, one.At = kind, session.userID, time.Now()
			if err := till.keepNews(context.WithoutCancel(request.Context()), till.database, one); err != nil {
				log.Printf("till: a %s is not told: %v", kind, err)
			}
			till.ahead.mark(kind)
		})(held, request)
		if held.status >= 500 || held.status == http.StatusNotFound {
			again()
			till.changeThere(writer, request)
			return
		}
		held.send(writer)
		if held.status < 300 {
			till.tellSoon()
		}
	}
}

func (till *tillSync) tellSoon() {
	go func() {
		telling, stop := context.WithTimeout(context.Background(), 20*time.Second)
		defer stop()
		_ = till.tell(telling)
	}()
}

// ---- reports ----

// reportWrites: the calls that change a report, answered the same by the
// till and, when told, by the platform.
func (server *Server) reportWrites() map[string]sessionHandler {
	const reports = "/api/metadata/apps/{app}/"
	return map[string]sessionHandler{
		"PUT " + reports + "reports/{name}":             server.handleReportSave,
		"DELETE " + reports + "reports/{name}":          server.handleReportDelete,
		"PUT " + reports + "reports/{name}/folder":      server.handleReportFolderMove,
		"PUT " + reports + "reports/{name}/access":      server.handleReportAccessPut,
		"PUT " + reports + "reports/{name}/owner":       server.handleReportOwnerPut,
		"POST " + reports + "report-folders":            server.handleReportFolderCreate,
		"DELETE " + reports + "report-folders/{folder}": server.handleReportFolderDelete,
	}
}

func reportNews(request *http.Request, _ Session, body []byte) tillNews {
	return tillNews{Method: request.Method, Path: request.URL.EscapedPath(), Content: string(body)}
}

// tillTold (platform): what needs this server's own handlers, then the rest (tillTold of the core).
func (server *Server) tillTold(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	body, err := io.ReadAll(io.LimitReader(request.Body, tillBodyLimit))
	if err != nil {
		return nil, err
	}
	var news tillNews
	if json.Unmarshal(body, &news) != nil || news.Kind != "report" {
		request.Body = io.NopCloser(bytes.NewReader(body))
		return server.core.tillTold(ctx, link, request)
	}
	session, err := server.core.tillPerson(ctx, link, news.User)
	if err != nil {
		return map[string]any{"refused": uiErrorText(err)}, nil
	}
	call, err := http.NewRequestWithContext(ctx, news.Method, news.Path, strings.NewReader(news.Content))
	if err != nil {
		return map[string]any{"refused": "Unknown change"}, nil
	}
	mux := http.NewServeMux()
	for route, run := range server.reportWrites() {
		mux.HandleFunc(route, func(writer http.ResponseWriter, request *http.Request) { run(writer, request, session) })
	}
	held := newHeldAnswer()
	mux.ServeHTTP(held, call)
	switch {
	case held.status >= 500:
		return nil, &Error{Code: CodeUnavailable, Message: "The report could not be saved now"}
	case held.status >= 300:
		log.Printf("till: report of till %s refused: %s", link.tillID, limitText(held.body.String(), 300))
		return map[string]any{"refused": limitText(held.body.String(), 300)}, nil
	}
	return map[string]any{"ok": true}, nil
}

// ---- approvals ----

type approvalDecision struct {
	Decision any `json:"decision"`
	Comments any `json:"comments"`
}

// readDecision copies the checks of POST /api/approvals/{id}/decision.
func readDecision(id string, body approvalDecision) (decision, comments string, err error) {
	decision, _ = body.Decision.(string)
	comments, isText := body.Comments.(string)
	if !assetUUIDPattern.MatchString(id) || decision != "Approved" && decision != "Rejected" ||
		body.Comments != nil && !isText || utf16Length(comments) > 4000 {
		return "", "", uiInvalid("Invalid approval decision")
	}
	return decision, comments, nil
}

// approvalDecide (till): the decision counts here at once. What the flow
// behind it does next, it does on the platform when it hears of it.
func (server *Server) approvalDecide(request *http.Request, session Session) (any, error) {
	ctx := request.Context()
	if err := server.services.Permissions.Require(ctx, session, "ApprovalRequest", PermissionAction("approve")); err != nil {
		return nil, err
	}
	var body approvalDecision
	if err := readJSON(request, &body); err != nil {
		return nil, uiInvalid("Invalid approval decision")
	}
	decision, comments, err := readDecision(request.PathValue("id"), body)
	if err != nil {
		return nil, err
	}
	rows, err := server.core.querierFor(ctx).query(ctx, `
UPDATE md_approval_requests SET status = $4, decision_comments = $5, decided_at = now(), decided_by = $2
WHERE tenant_id = $1 AND approver_id = $2 AND id = $3 AND status = 'Pending' RETURNING `+approvalColumns,
		session.tenantID, session.userID, request.PathValue("id"), decision, comments)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &Error{Code: CodeNotFound, Message: "Pending approval not found"}
	}
	return map[string]any{"request": approvalView(rows[0])}, nil
}

func approvalNews(request *http.Request, _ Session, body []byte) tillNews {
	return tillNews{ID: request.PathValue("id"), Content: string(body)}
}

// tillApprovalIn (platform): decided on a till; the same as deciding it here
// (POST /api/approvals/:id/decision, finishFlowOrchestrationDecision).
func (core *engineCore) tillApprovalIn(ctx context.Context, link tillLink, news tillNews) error {
	session, err := core.tillPerson(ctx, link, news.User)
	if err != nil {
		return err
	}
	if err := core.services.Permissions.Require(ctx, session, "ApprovalRequest", PermissionAction("approve")); err != nil {
		return err
	}
	var body approvalDecision
	if json.Unmarshal([]byte(news.Content), &body) != nil {
		return uiInvalid("Invalid approval decision")
	}
	decision, comments, err := readDecision(news.ID, body)
	if err != nil {
		return err
	}
	return core.database.transaction(ctx, func(tx querier) error {
		found, err := tx.query(ctx, `SELECT group_id::text AS group_id, status, decided_by::text AS decided_by FROM md_approval_requests
WHERE tenant_id = $1 AND id = $2 AND approver_id = $3`, link.tenantID, news.ID, session.userID)
		if err != nil {
			return err
		}
		if len(found) == 0 {
			return &Error{Code: CodeNotFound, Message: "Pending approval not found"}
		}
		if rowString(found[0], "status") == decision && rowString(found[0], "decided_by") == session.userID {
			return nil // told again after a lost answer
		}
		group := rowString(found[0], "group_id")
		// The stage first, then its approvals: two who decide at once wait for each other.
		if _, err := tx.query(ctx, `SELECT 1 AS one FROM md_flow_approval_stages WHERE tenant_id = $1 AND group_id = $2 FOR UPDATE`, link.tenantID, group); err != nil {
			return err
		}
		done, err := tx.exec(ctx, `
UPDATE md_approval_requests SET status = $4, decision_comments = $5, decided_at = LEAST($6::timestamptz, now()), decided_by = $2
WHERE tenant_id = $1 AND approver_id = $2 AND id = $3 AND status = 'Pending'`, link.tenantID, session.userID, news.ID, decision, comments, news.At)
		if err != nil {
			return err
		}
		if done == 0 {
			return &Error{Code: CodeConflict, Message: "This approval was decided already"}
		}
		return finishApprovalStage(ctx, tx, link.tenantID, group)
	})
}

// finishApprovalStage copies finishFlowOrchestrationDecision and the job that
// goes on with the flow.
func finishApprovalStage(ctx context.Context, tx querier, tenant, group string) error {
	stages, err := tx.query(ctx, `SELECT run_id::text AS run_id, rule, status FROM md_flow_approval_stages
WHERE tenant_id = $1 AND group_id = $2 FOR UPDATE`, tenant, group)
	if err != nil || len(stages) == 0 || rowString(stages[0], "status") != "waiting" {
		return err
	}
	rows, err := tx.query(ctx, `SELECT status FROM md_approval_requests WHERE tenant_id = $1 AND group_id = $2 ORDER BY id`, tenant, group)
	if err != nil {
		return err
	}
	statuses := make([]string, len(rows))
	for index, row := range rows {
		statuses[index] = rowString(row, "status")
	}
	outcome, err := resolveOrchestrationOutcome(rowString(stages[0], "rule"), statuses)
	if err != nil || outcome == "" {
		return err
	}
	run := rowString(stages[0], "run_id")
	running, err := tx.query(ctx, `
SELECT r.started_by::text AS actor, f.version,
  (SELECT v.value_text FROM md_flow_editor_values v WHERE v.tenant_id = r.tenant_id AND v.flow_id = r.flow_id
     AND v.property_path = '/builder/appApiName' AND v.value_kind = 'string') AS app
FROM md_flow_runs r JOIN md_flow_definitions f ON f.id = r.flow_id AND f.tenant_id = r.tenant_id
WHERE r.tenant_id = $1 AND r.id = $2 AND r.status = 'waiting' AND r.wait_kind = 'orchestration' AND f.active = true AND f.archived = false
FOR UPDATE OF r`, tenant, run)
	if err != nil {
		return err
	}
	stage := outcome
	if len(running) == 0 {
		stage = "cancelled"
	}
	for _, change := range []struct {
		sql  string
		args []any
	}{
		{`UPDATE md_flow_approval_stages SET status = $3, finished_at = now() WHERE tenant_id = $1 AND group_id = $2 AND status = 'waiting'`, []any{tenant, group, stage}},
		{`UPDATE md_approval_requests SET status = 'Canceled' WHERE tenant_id = $1 AND group_id = $2 AND status = 'Pending'`, []any{tenant, group}},
	} {
		if _, err := tx.exec(ctx, change.sql, change.args...); err != nil {
			return err
		}
	}
	if len(running) == 0 {
		return nil
	}
	if _, err := tx.exec(ctx, `UPDATE md_flow_runs SET wait_until = now() WHERE tenant_id = $1 AND id = $2 AND status = 'waiting' AND wait_kind = 'orchestration'`, tenant, run); err != nil {
		return err
	}
	_, err = tx.exec(ctx, `
INSERT INTO md_durable_jobs (tenant_id, job_type, actor_user_id, app_api_name, resource_id, resource_version, idempotency_key)
VALUES ($1, 'flow.resume', $2, NULLIF($3, ''), $4, $5, $6)
ON CONFLICT (tenant_id, job_type, idempotency_key) WHERE idempotency_key IS NOT NULL DO UPDATE SET updated_at = md_durable_jobs.updated_at`,
		tenant, rowString(running[0], "actor"), rowString(running[0], "app"), run, rowInt(running[0], "version"), run+":orchestration:"+group)
	return err
}

// tillApprovalAsked (platform): a flow on a till asked for an approval. The
// approvers may be anywhere.
func (core *engineCore) tillApprovalAsked(ctx context.Context, link tillLink, news tillNews) error {
	session, err := core.tillPerson(ctx, link, news.User)
	if err != nil {
		return err
	}
	var asked []struct {
		ID, Group, Object, Label, Record, Name, Flow, Approver, Comments string
	}
	if json.Unmarshal([]byte(news.Content), &asked) != nil || len(asked) == 0 || len(asked) > 100 {
		return uiInvalid("Invalid approval request")
	}
	if err := core.services.Permissions.Require(ctx, session, "ApprovalRequest", PermissionAction("manage")); err != nil {
		return err
	}
	return core.database.transaction(ctx, func(tx querier) error {
		for _, one := range asked {
			for _, id := range []string{one.ID, one.Group, one.Record, one.Approver} {
				if !deviceIDPattern.MatchString(id) {
					return uiInvalid("Invalid approval request")
				}
			}
			if err := core.services.Permissions.RequireRecord(ctx, session, one.Object, one.Record, PermissionEdit); err != nil {
				return err
			}
			if _, err := tx.exec(ctx, `
INSERT INTO md_approval_requests (id, tenant_id, group_id, object_api, object_label, record_id, record_name, flow_api_name, submitted_by, approver_id, comments, created_at)
SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, u.id, $11, LEAST($12::timestamptz, now()) FROM md_users u
WHERE u.tenant_id = $2 AND u.id = $10 AND u.enabled ON CONFLICT DO NOTHING`,
				one.ID, link.tenantID, one.Group, one.Object, one.Label, one.Record, one.Name, one.Flow, session.userID, one.Approver, one.Comments, news.At); err != nil {
				return err
			}
		}
		return nil
	})
}

// askApproval (till): told with the flow's own save.
func (till *tillSync) askApproval(ctx context.Context, tx querier, session Session, group string) error {
	till.ahead.mark("approval-ask")
	rows, err := tx.query(ctx, `
SELECT jsonb_agg(jsonb_build_object('id', id, 'group', group_id, 'object', object_api, 'label', object_label, 'record', record_id, 'name', record_name,
  'flow', flow_api_name, 'approver', approver_id, 'comments', comments))::text AS asked, min(record_id::text) AS record
FROM md_approval_requests WHERE tenant_id = $1 AND group_id = $2`, session.tenantID, group)
	if err != nil || len(rows) == 0 {
		return err
	}
	return till.keepNews(ctx, tx, tillNews{Kind: "approval-ask", User: session.userID, At: time.Now(),
		Record: rowString(rows[0], "record"), Content: rowString(rows[0], "asked")})
}

// ---- PINs ----

// ownPin (till) is POST /api/me/till-pin. The till has nobody's password: the
// PIN the person has now says as well that it is them. A password, or a first
// PIN, is the platform's to check.
func (server *Server) ownPin(writer http.ResponseWriter, request *http.Request) {
	till := server.till
	raw, err := io.ReadAll(io.LimitReader(request.Body, 1<<16))
	if err != nil {
		return
	}
	var body struct {
		Password any `json:"password"`
		Pin      any `json:"pin"`
	}
	_ = json.Unmarshal(raw, &body)
	now, _ := body.Password.(string)
	next, _ := body.Pin.(string)
	if !pinPattern.MatchString(now) || !pinPattern.MatchString(next) {
		request.Body = io.NopCloser(bytes.NewReader(raw))
		held := newHeldAnswer()
		till.changeThere(held, request)
		if held.status == http.StatusServiceUnavailable {
			writeJSON(writer, held.status, map[string]any{"error": "Go online to use your password here, or type your current PIN instead"})
			return
		}
		held.send(writer)
		return
	}
	server.requireSession(func(writer http.ResponseWriter, request *http.Request, session Session) {
		ctx := request.Context()
		right, err := server.services.Permissions.VerifyPIN(ctx, session, session.userID, now)
		if err == nil && !right {
			err = uiInvalid("That is not your current PIN")
		}
		if err == nil {
			err = server.core.setOwnPIN(ctx, session, next)
		}
		if err != nil {
			writeUIError(writer, err)
			return
		}
		writer.WriteHeader(http.StatusNoContent)
		till.tellSoon()
	})(writer, request)
}

func (core *engineCore) setOwnPIN(ctx context.Context, session Session, pin string) error {
	hash, err := hashPIN(pin)
	if err != nil {
		return err
	}
	return core.withWriteTransaction(ctx, func(core *engineCore) error {
		tx := core.querierFor(ctx)
		rows, err := tx.query(ctx, `SELECT till_pin_hash FROM md_users WHERE tenant_id = $1 AND id = $2 AND enabled = true FOR UPDATE`, session.tenantID, session.userID)
		if err != nil || len(rows) == 0 {
			return cmpError(err, ErrPermissionDenied)
		}
		if _, err := tx.exec(ctx, `UPDATE md_users SET till_pin_hash = $3, till_pin_failures = 0, till_pin_locked_until = NULL
WHERE tenant_id = $1 AND id = $2`, session.tenantID, session.userID, hash); err != nil {
			return err
		}
		return core.till.tellPIN(ctx, tx, session, "", hash, rowString(rows[0], "till_pin_hash"), true)
	})
}

func cmpError(err, otherwise error) error {
	if err != nil {
		return err
	}
	return otherwise
}

// tellPIN (till): told with the save. Only the hash leaves the till, never the PIN.
func (till *tillSync) tellPIN(ctx context.Context, tx querier, session Session, staff, hash, before string, own bool) error {
	till.ahead.mark("pin")
	return till.keepNews(ctx, tx, tillNews{Kind: "pin", User: session.userID, Worker: session.staffID, Own: own, App: session.appAPI, Staff: staff, Record: staff, At: time.Now(), Hash: hash, Before: before})
}

// tillPinIn (platform): a PIN changed on a till. It counts when nobody
// changed that PIN here since the till last had it.
func (core *engineCore) tillPinIn(ctx context.Context, link tillLink, news tillNews) error {
	// No hash: a Staff Member's PIN was reset.
	reset := news.Hash == "" && news.Staff != ""
	if !reset && !pinHashPattern.MatchString(news.Hash) || news.Before != "" && !pinHashPattern.MatchString(news.Before) {
		return uiInvalid("Invalid PIN")
	}
	session, err := core.tillPerson(ctx, link, news.User)
	if err != nil {
		return err
	}
	session.appAPI = news.App
	// Who worked on the till, when it is somebody of that user: their rights count.
	if news.Staff != "" && deviceIDPattern.MatchString(news.Worker) {
		worker, err := core.staffPerson(ctx, session, news.Worker)
		if err != nil {
			return err
		}
		if worker == nil || worker.status != "ok" || worker.parent != session.userID {
			return &Error{Code: CodePermissionDenied, Message: "This staff member cannot change a PIN"}
		}
		session.staffID = news.Worker
	}
	table, key, column, id := "md_users", "id", "till_pin_hash", session.userID
	if news.Staff != "" {
		if !deviceIDPattern.MatchString(news.Staff) {
			return uiInvalid("Unknown staff member")
		}
		// Told again after a lost answer: that PIN is already here, and no change.
		same, err := core.database.query(ctx, `SELECT 1 AS found FROM md_staff_pins WHERE tenant_id = $1 AND staff_member_id = $2 AND pin_hash = $3`,
			link.tenantID, news.Staff, news.Hash)
		if err != nil || len(same) > 0 {
			return err
		}
		// Their own, changed with the PIN they had: it counts when that is the PIN here (below).
		if !news.Own || news.Staff != news.Worker || news.Before == "" {
			if err := core.services.Permissions.RequireRecord(ctx, session, staffMember, news.Staff, PermissionEdit); err != nil {
				return err
			}
			if err := core.guardStaffPIN(ctx, session, news.Staff); err != nil {
				return err
			}
		}
		table, key, column, id = "md_staff_pins", "staff_member_id", "pin_hash", news.Staff
	}
	return core.database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, fmt.Sprintf(`SELECT %s AS hash FROM %s WHERE tenant_id = $1 AND %s = $2 FOR UPDATE`, column, table, key), link.tenantID, id)
		if err != nil {
			return err
		}
		held := ""
		if len(rows) > 0 {
			held = rowString(rows[0], "hash")
		}
		switch {
		case held == news.Hash:
			return nil // told again after a lost answer
		case held != news.Before || news.Staff == "" && held == "":
			return &Error{Code: CodeConflict, Message: "This PIN was changed somewhere else first"}
		case news.Staff == "":
			_, err = tx.exec(ctx, `UPDATE md_users SET till_pin_hash = $3, till_pin_failures = 0, till_pin_locked_until = NULL
WHERE tenant_id = $1 AND id = $2 AND enabled = true`, link.tenantID, id, news.Hash)
		case reset:
			_, err = tx.exec(ctx, `DELETE FROM md_staff_pins WHERE tenant_id = $1 AND staff_member_id = $2`, link.tenantID, id)
		default:
			_, err = tx.exec(ctx, `
INSERT INTO md_staff_pins (tenant_id, staff_member_id, pin_hash, failures, locked_until) VALUES ($1, $2, $3, 0, NULL)
ON CONFLICT (tenant_id, staff_member_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, failures = 0, locked_until = NULL`, link.tenantID, id, news.Hash)
		}
		if err != nil {
			return err
		}
		_, err = tx.exec(ctx, `INSERT INTO md_security_events (tenant_id, actor_user_id, action, details)
VALUES ($1, $2, 'till.pin_changed', jsonb_build_object('tillId', $3::text, 'staffMemberId', NULLIF($4, '')))`, link.tenantID, session.userID, link.tillID, news.Staff)
		return err
	})
}
