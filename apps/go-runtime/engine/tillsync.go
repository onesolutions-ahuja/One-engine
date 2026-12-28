package engine

import (
	"compress/gzip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// Till sync, the platform's side. A till runs this same Go server on the
// device, over its own small Postgres (till.go). It asks here for:
//
//	schema   the tables and functions, so its database is the same as this one
//	setup    who may do what, the Objects and fields, PINs, app settings
//	records  every record changed since it last asked
//
// and it sends here the records people saved on it. A till is let in once by
// someone who manages security, and has its own key from then on. Blocked, it
// is told so, and nothing goes either way.
//
// Never sent: passwords, sign-in tokens, provider keys, two-step secrets. The
// addresses people may sign in from are not sent either: on a till everybody
// is at the till.

const tillLinksDDL = `
CREATE TABLE IF NOT EXISTS go_till_links (
  tenant_id uuid NOT NULL,
  till_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sync_at timestamptz,
  waiting integer NOT NULL DEFAULT 0,
  attention integer NOT NULL DEFAULT 0,
  blocked_at timestamptz,
  blocked_by uuid,
  PRIMARY KEY (tenant_id, till_id)
);
CREATE TABLE IF NOT EXISTS go_till_pushes (
  tenant_id uuid NOT NULL,
  push_id uuid NOT NULL,
  till_id uuid NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, push_id)
);
CREATE TABLE IF NOT EXISTS go_till_install_codes (
  code_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL,
  till_id uuid NOT NULL,
  app_api text NOT NULL,
  created_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
ALTER TABLE go_till_links ADD COLUMN IF NOT EXISTS remote_id text;
ALTER TABLE go_till_links ADD COLUMN IF NOT EXISTS remote_secret bytea;
ALTER TABLE go_till_links ADD COLUMN IF NOT EXISTS remote_key_id text;
ALTER TABLE go_till_links ADD COLUMN IF NOT EXISTS program text`

type tillLink struct {
	tenantID, tillID string
}

// setupTable is one table a till has a copy of. row is what is sent for a
// row t; it leaves out what a till must not have or keeps for itself.
type setupTable struct {
	name  string
	where string // default: tenant_id = $1
	row   string // default: to_jsonb(t)
	hash  string // default: the whole row; cheaper for files
	// counter: numbers only go up. The till keeps the higher one; counter names the key columns.
	counter string
	// asked: sent only to a till whose program knows the table and names it. An older one would
	// be sent it again at every round.
	asked bool
}

var tillSetupTables = func() []setupTable {
	tables := []setupTable{
		{name: "md_tenants", where: "t.id = $1"},
		{name: "md_apps", where: "t.id IN (SELECT app_id FROM md_app_installations WHERE tenant_id = $1)"},
		{name: "md_users", row: `(to_jsonb(t) - '{failed_login_attempts,locked_until,till_pin_failures,till_pin_locked_until}'::text[]) || '{"password_hash":""}'`},
		{name: "md_staff_pins", row: `to_jsonb(t) - '{failures,locked_until}'::text[]`},
		// Never the keys: only whether there is one, so CONNECTED() is right. The platform makes the calls (tillplatform.go).
		{name: "md_named_credentials", row: `to_jsonb(t) || jsonb_build_object('configuration_ciphertext', NULL, 'secret_ciphertext',
  CASE WHEN t.secret_ciphertext IS NOT NULL OR t.configuration_ciphertext IS NOT NULL THEN '\x' END)`},
		// Pictures. A PDF (a receipt sent by email) is not needed on every till.
		{name: "md_tenant_media_assets", where: "t.tenant_id = $1 AND t.content_type <> 'application/pdf'", hash: "t.id::text || t.xmin::text"},
		// What waits for somebody's approval, and what was decided lately (a flow on the till may wait for it).
		{name: "md_approval_requests", where: "t.tenant_id = $1 AND (t.status = 'Pending' OR t.created_at > now() - interval '7 days')", asked: true},
		{name: "md_auto_number_counters", counter: "tenant_id, object_api, field_api"},
		{name: "md_auto_number_scoped_counters", counter: "tenant_id, object_api, field_api, scope_value"},
	}
	for _, name := range strings.Fields(`
md_app_installations md_app_entitlements md_tenant_app_metadata md_app_sign_in_settings md_session_policies
md_password_policies md_tenant_mfa_policies md_tenant_settings md_tenant_automation_settings md_system_definitions
md_custom_labels md_context_definitions md_connector_app_fields
md_object_definitions md_field_definitions md_native_objects md_native_fields md_object_manager_settings
md_object_record_types md_object_record_type_values md_object_lookup_filters md_object_lookup_filter_logic
md_field_default_formulas md_field_dependencies md_field_dependency_values md_field_global_value_sets
md_field_picklist_values md_field_rollup_filters md_global_value_sets md_global_value_set_values
md_validation_rules md_matching_rules md_matching_rule_fields md_search_layout_fields md_field_exact_indexes
md_list_views md_list_view_filters md_list_view_filter_values md_list_view_groups
md_flow_definitions md_flow_trigger_subscriptions
md_permission_sets md_permission_rules md_permission_assignments md_permission_set_groups md_permission_group_sets
md_permission_group_mutes md_permission_data_scopes md_user_permission_groups md_custom_permission_definitions
md_roles md_user_roles md_role_permission_sets md_profiles md_user_profiles md_profile_permission_sets
md_access_groups md_access_group_members md_queue_objects md_sharing_settings md_record_policies
md_policy_owner_roles md_policy_conditions md_policy_condition_values md_rbac_revisions
md_license_entitlements md_license_capabilities md_user_license_assignments md_permission_set_license_requirements
md_login_hours md_platform_event_fields md_platform_event_picklist_values
md_metadata_package_installations md_metadata_package_components
md_app_reports md_app_report_blocks md_app_report_columns md_app_report_filters md_app_report_folders
md_app_report_shares`) {
		tables = append(tables, setupTable{name: name})
	}
	return tables
}()

// tillRecordTables hold more about one record, by record_id.
var tillRecordTables = []string{"md_record_multi_values", "md_record_search_values", "md_field_exact_index_entries"}

func (table setupTable) parts() (where, row, hash string) {
	where, row = table.where, table.row
	if where == "" {
		where = "t.tenant_id = $1"
	}
	if row == "" {
		row = "to_jsonb(t)"
	}
	if hash = table.hash; hash == "" {
		hash = "(" + row + ")::text"
	}
	return
}

func (server *Server) tillRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/go/till-sync/enroll", server.requireSession(server.handleTillEnroll))
	mux.HandleFunc("GET /api/go/till-sync/tills", server.requireSession(server.handleTillList))
	mux.HandleFunc("POST /api/go/till-sync/block", server.requireSession(server.handleTillBlock))
	mux.HandleFunc("POST /api/go/till-sync/remote", server.requireSession(server.handleTillRemote))
	mux.HandleFunc("POST /api/go/till-sync/install-link", server.requireSession(server.handleTillInstallLink))
	mux.HandleFunc("GET /api/go/till/{code}", server.handleTillInstaller)
	mux.HandleFunc("POST /api/go/till-pair/start", server.handleTillPairStart)
	mux.HandleFunc("POST /api/go/till-pair/poll", server.handleTillPairPoll)
	mux.HandleFunc("POST /api/go/till-sync/pair", server.requireSession(server.handleTillPair))
	if server.pairing != nil || server.till != nil { // linked, it still says what the till waits for
		mux.HandleFunc("GET /till-pair", server.handleTillPairPage)
	}
	if server.pairing != nil || server.till != nil {
		server.tillDeviceRoutes(mux)
	}
	if server.till != nil {
		mux.HandleFunc("POST /api/go/till-sync/pair-display", server.requireSession(server.handleTillPairDisplay))
	}
	for path, run := range map[string]func(context.Context, tillLink, *http.Request) (any, error){
		"schema": server.core.tillSchema, "setup": server.core.tillSetup,
		"records": server.core.tillRecords, "push": server.core.tillPush, "wait": server.core.tillWait,
		"do": server.core.tillDo, "tell": server.tillTold,
		"apps": server.core.tillApps, "file": server.core.tillAppFileAnswer, "session": server.core.tillSessionCopy,
	} {
		mux.HandleFunc("POST /api/go/till-sync/"+path, server.requireTill(run))
	}
	mux.HandleFunc("GET /api/go/till-sync/status", server.handleTillStatus)
	if server.till == nil && server.pairing == nil {
		server.tillHelpRoutes(mux)
	}
	if server.till != nil { // a till: the main server's calls go on to the platform
		proxy := server.till.proxy()
		server.till.forward = proxy
		// Which till this is: answered here from the Named Devices link, not by
		// the platform (which may hold the till for an older sign-in).
		tillCurrent := server.requireSession(server.handleOwnTillCurrent)
		mux.HandleFunc("POST /api/till-device/current", func(writer http.ResponseWriter, request *http.Request) {
			server.till.whoAsks(request) // copies a sign-in made on the platform
			tillCurrent(writer, request)
		})
		// Live changes come from the till itself: a sale saved here reaches the
		// customer screen and every page at once, not after a trip to the platform.
		// Platform changes copied in say so here too (tillNoteFunction).
		liveHere := server.requireSession(server.uiLive)
		mux.HandleFunc("GET /api/live-changes", func(writer http.ResponseWriter, request *http.Request) {
			server.till.whoAsks(request) // copies a sign-in made on the platform
			liveHere(writer, request)
		})
		// The shared UI's own files that the platform serves beside every app
		// (icons, fonts): from the platform, and kept for when there is no internet.
		for _, path := range []string{"/smart-icons/{path...}", "/fonts/{path...}", "/frontend-release.json"} {
			mux.Handle("GET "+path, proxy)
		}
		server.tillLocalRoutes(mux)
		for _, method := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
			mux.HandleFunc(method+" /api/{path...}", func(writer http.ResponseWriter, request *http.Request) {
				if !tillProxies(request.URL.Path) {
					http.NotFound(writer, request)
					return
				}
				proxy.ServeHTTP(writer, request)
			})
		}
	}
}

var tillTablesOnce sync.Map // *postgresStore -> done

func (core *engineCore) ensureTillTables(ctx context.Context) error {
	if !core.postgres() {
		return &Error{Code: CodeUnavailable, Message: "Till sync needs the database"}
	}
	if _, done := tillTablesOnce.Load(core.database); done {
		return nil
	}
	for _, statement := range strings.Split(tillLinksDDL, ";") {
		if _, err := core.database.exec(ctx, statement); err != nil {
			return err
		}
	}
	if _, err := core.database.exec(ctx, `CREATE INDEX CONCURRENTLY IF NOT EXISTS go_till_records_changed
  ON md_records (tenant_id, updated_at, id)`); err != nil {
		return err
	}
	tillTablesOnce.Store(core.database, true)
	return nil
}

func tillTokenHash(token string) string {
	sum := sha256.Sum256([]byte("till:" + token))
	return hex.EncodeToString(sum[:])
}

// handleTillEnroll lets one till in. A till has everybody's PIN and every
// record, so only someone who manages security may do it. Letting it in again
// ends the key it had.
func (server *Server) handleTillEnroll(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	var body struct {
		TillID string `json:"tillId"`
	}
	err := readJSON(request, &body)
	if err == nil {
		err = server.mayEnrollTill(ctx, session, body.TillID)
	}
	var token string
	if err == nil {
		token, err = server.core.issueTillToken(ctx, session.tenantID, body.TillID, session.userID)
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"token": token, "tenantId": session.tenantID})
}

// mayEnrollTill: only someone who manages security, and only an active till.
func (server *Server) mayEnrollTill(ctx context.Context, session Session, tillID string) error {
	if err := server.core.ensureTillTables(ctx); err != nil {
		return err
	}
	if err := server.services.Permissions.Require(ctx, session, "Security", "manage"); err != nil {
		return err
	}
	till, err := server.services.Records.Get(ctx, session, tillObject, tillID)
	if err != nil {
		return err
	}
	if toText(till["DeviceType"]) != tillDeviceType || !truthy(till["Active"]) {
		return &Error{Code: CodeValidation, Message: "Choose an active Till"}
	}
	return nil
}

// issueTillToken: a new key for the till; an older key stops working.
func (core *engineCore) issueTillToken(ctx context.Context, tenantID, tillID, by string) (string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	token := hex.EncodeToString(secret)
	// A blocked till stays blocked: letting it in again does not undo that.
	_, err := core.database.exec(ctx, `
INSERT INTO go_till_links (tenant_id, till_id, token_hash, created_by) VALUES ($1, $2, $3, $4)
ON CONFLICT (tenant_id, till_id) DO UPDATE SET token_hash = EXCLUDED.token_hash,
  created_by = EXCLUDED.created_by, created_at = now()`,
		tenantID, tillID, tillTokenHash(token), by)
	return token, err
}

// handleTillList: the tills that have the app, for Named Devices.
func (server *Server) handleTillList(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	err := server.core.ensureTillTables(ctx)
	if err == nil {
		err = server.services.Permissions.Require(ctx, session, "Security", "read")
	}
	var rows []map[string]any
	if err == nil {
		err = server.core.ensureTillHelp(ctx)
	}
	if err == nil {
		rows, err = server.core.database.query(ctx, `
SELECT till_id::text AS "tillId", (SELECT max(h.expires_at) FROM go_till_help h WHERE h.tenant_id = go_till_links.tenant_id
    AND h.till_id = go_till_links.till_id AND h.ended_at IS NULL AND h.expires_at > now()) AS "helpUntil", last_sync_at AS "lastSync", waiting, attention, blocked_at IS NOT NULL AS blocked,
  COALESCE(remote_id, '') AS "remoteId", remote_secret IS NOT NULL AS "remotePassword", COALESCE(program, '') AS program
FROM go_till_links WHERE tenant_id = $1 ORDER BY created_at`, session.tenantID)
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	if rows == nil {
		rows = []map[string]any{}
	}
	writeJSON(writer, http.StatusOK, map[string]any{"tills": rows})
}

// handleTillBlock: a blocked till syncs nothing, either way, until unblocked.
func (server *Server) handleTillBlock(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	var body struct {
		TillID  string `json:"tillId"`
		Blocked bool   `json:"blocked"`
	}
	err := readJSON(request, &body)
	if err == nil {
		err = server.core.ensureTillTables(ctx)
	}
	if err == nil {
		err = server.services.Permissions.Require(ctx, session, "Security", "manage")
	}
	var changed int64
	if err == nil {
		changed, err = server.core.database.exec(ctx, `
UPDATE go_till_links SET blocked_at = CASE WHEN $3 THEN COALESCE(blocked_at, now()) END,
  blocked_by = CASE WHEN $3 THEN $4::uuid END
WHERE tenant_id = $1 AND till_id = $2`, session.tenantID, body.TillID, body.Blocked, session.userID)
	}
	if err == nil && changed == 0 {
		err = &Error{Code: CodeNotFound, Message: "This till does not have the app"}
	}
	if err == nil {
		_, err = server.core.database.exec(ctx, `INSERT INTO md_security_events (tenant_id, actor_user_id, action) VALUES ($1, $2, $3)`,
			session.tenantID, session.userID, map[bool]string{true: "till.blocked", false: "till.unblocked"}[body.Blocked])
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	if body.Blocked && server.lines != nil {
		server.lines.EndTill(tillLineName(tillLink{tenantID: session.tenantID, tillID: body.TillID}))
	}
	writeJSON(writer, http.StatusOK, map[string]any{"tillId": body.TillID, "blocked": body.Blocked})
}

func (server *Server) requireTill(run func(context.Context, tillLink, *http.Request) (any, error)) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		ctx := request.Context()
		token, isTill := strings.CutPrefix(request.Header.Get("Authorization"), "Till ")
		if !isTill || len(token) != 64 {
			writeError(writer, ErrSessionInvalid)
			return
		}
		if err := server.core.ensureTillTables(ctx); err != nil {
			writeError(writer, err)
			return
		}
		rows, err := server.core.database.query(ctx, `
SELECT l.tenant_id, l.till_id, l.blocked_at IS NOT NULL AS blocked
FROM go_till_links l JOIN md_tenants t ON t.id = l.tenant_id AND t.status = 'ACTIVE'
WHERE l.token_hash = $1`, tillTokenHash(token))
		if err != nil {
			writeError(writer, err)
			return
		}
		if len(rows) == 0 {
			writeError(writer, ErrSessionInvalid)
			return
		}
		if rowBool(rows[0], "blocked") {
			writeError(writer, &Error{Code: CodePermissionDenied, Message: "This till is blocked"})
			return
		}
		answer, err := run(ctx, tillLink{tenantID: rowString(rows[0], "tenant_id"), tillID: rowString(rows[0], "till_id")}, request)
		if err != nil {
			writeError(writer, err)
			return
		}
		if file, isFile := answer.(tillFile); isFile {
			writer.Header().Set("Content-Type", "application/octet-stream")
			http.ServeFile(writer, request, file.path)
			return
		}
		writer.Header().Set("Content-Type", "application/json")
		writer.Header().Set("Cache-Control", "no-store")
		var out io.Writer = writer
		if strings.Contains(request.Header.Get("Accept-Encoding"), "gzip") {
			writer.Header().Set("Content-Encoding", "gzip")
			packed := gzip.NewWriter(writer)
			defer packed.Close()
			out = packed
		}
		_ = json.NewEncoder(out).Encode(answer)
	}
}

// readTillJSON: a till's batch may be larger than a page's request.
func readTillJSON(request *http.Request, target any) error {
	body, err := io.ReadAll(io.LimitReader(request.Body, 32<<20))
	if err == nil && len(body) > 0 {
		err = json.Unmarshal(body, target)
	}
	if err != nil {
		return &Error{Code: CodeValidation, Message: "Invalid request body"}
	}
	return nil
}

// ---- push: the platform tells the till ----

const tillWaitFor = 25 * time.Second

// tillWait holds the line open until something of this company changes
// (a record, a right, a page), then answers at once. The till then takes it.
// The first call (since 0) only gives the number to wait from.
func (core *engineCore) tillWait(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		Since int64 `json:"since"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	store, _ := core.database.(*postgresStore)
	core.live.listen(store, core.pollerStop)
	timer := time.NewTimer(tillWaitFor)
	defer timer.Stop()
	for {
		changed, now, wake := core.live.changedFor(body.Since, link.tenantID)
		if changed || body.Since <= 0 {
			return map[string]any{"number": now, "changed": changed}, nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-timer.C:
			return map[string]any{"number": now, "changed": false}, nil
		case <-wake:
		}
	}
}

// ---- schema ----

type schemaPart struct {
	Name string `json:"name"`
	SQL  string `json:"sql"`
}
type schemaTable struct {
	Name        string       `json:"name"`
	Columns     []schemaPart `json:"columns"` // SQL: type, NOT NULL, default
	Constraints []schemaPart `json:"constraints"`
	Indexes     []schemaPart `json:"indexes"`
	Triggers    []schemaPart `json:"triggers"`
}
type tillSchemaAnswer struct {
	Hash       string        `json:"hash"`
	Extensions []string      `json:"extensions,omitempty"`
	Sequences  []string      `json:"sequences,omitempty"`
	Functions  []schemaPart  `json:"functions,omitempty"`
	Tables     []schemaTable `json:"tables,omitempty"`
}

// tillSchema describes the database as it is now. Links between tables
// (foreign keys) are left out: a till has only some of the tables, and what
// it saves is checked again here.
func (core *engineCore) tillSchema(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		Hash string `json:"hash"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	answer := tillSchemaAnswer{}
	names := func(sql string) ([]string, error) {
		rows, err := core.database.query(ctx, sql)
		list := []string{}
		for _, row := range rows {
			list = append(list, rowString(row, "name"))
		}
		return list, err
	}
	var err error
	if answer.Extensions, err = names(`SELECT extname::text AS name FROM pg_extension WHERE extname <> 'plpgsql' ORDER BY 1`); err != nil {
		return nil, err
	}
	if answer.Sequences, err = names(`SELECT c.relname::text AS name FROM pg_class c
WHERE c.relkind = 'S' AND c.relnamespace = current_schema()::regnamespace AND c.relname LIKE 'md\_%'
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'i') ORDER BY 1`); err != nil {
		return nil, err
	}
	// Names are written without the schema they are in: search_path decides on each side.
	rows, err := core.database.query(ctx, `
SELECT p.oid::regprocedure::text AS name,
  replace(pg_get_functiondef(p.oid), quote_ident(current_schema()) || '.', '') AS sql
FROM pg_proc p WHERE p.pronamespace = current_schema()::regnamespace AND p.proname LIKE 'md\_%' AND p.prokind = 'f'
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') ORDER BY 1`)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		answer.Functions = append(answer.Functions, schemaPart{rowString(row, "name"), rowString(row, "sql")})
	}
	// Record tables are shared by every company; only this one's Objects are sent.
	const tables = `(SELECT c.oid, c.relname::text AS name FROM pg_class c
  WHERE c.relkind = 'r' AND c.relnamespace = current_schema()::regnamespace AND c.relname LIKE 'md\_%'
    AND (c.relname NOT LIKE 'md\_object\_%' OR c.relname !~ '^md_object_[a-f0-9]{32}$'
      OR c.relname IN (SELECT table_name FROM md_native_objects WHERE tenant_id = $1))) t`
	index := map[string]int{}
	for kind, sql := range []string{`
SELECT t.name AS tab, a.attname::text AS name, format_type(a.atttypid, a.atttypmod)
  || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
  || CASE WHEN a.attidentity <> '' THEN ' GENERATED ' || CASE a.attidentity WHEN 'a' THEN 'ALWAYS' ELSE 'BY DEFAULT' END || ' AS IDENTITY'
     WHEN a.attgenerated <> '' THEN ' GENERATED ALWAYS AS (' || pg_get_expr(d.adbin, d.adrelid) || ') STORED'
     WHEN d.adbin IS NOT NULL THEN ' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid) ELSE '' END AS sql
FROM ` + tables + ` JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum ORDER BY t.name, a.attnum`, `
SELECT t.name AS tab, c.conname::text AS name, pg_get_constraintdef(c.oid) AS sql
FROM ` + tables + ` JOIN pg_constraint c ON c.conrelid = t.oid AND c.contype IN ('p','u','c') ORDER BY t.name, c.contype DESC, c.conname`, `
SELECT t.name AS tab, x.relname::text AS name, pg_get_indexdef(i.indexrelid) AS sql
FROM ` + tables + ` JOIN pg_index i ON i.indrelid = t.oid AND i.indisvalid JOIN pg_class x ON x.oid = i.indexrelid
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid AND c.contype IN ('p','u')) ORDER BY t.name, x.relname`, `
SELECT t.name AS tab, g.tgname::text AS name, pg_get_triggerdef(g.oid) AS sql
FROM ` + tables + ` JOIN pg_trigger g ON g.tgrelid = t.oid AND NOT g.tgisinternal
WHERE g.tgname <> 'md_capture_setup_mutation' ORDER BY t.name, g.tgname`} {
		rows, err := core.database.query(ctx, "WITH here AS (SELECT quote_ident(current_schema()) || '.' AS prefix) SELECT s.tab, s.name, replace(s.sql, here.prefix, '') AS sql FROM here, ("+sql+") s", link.tenantID)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			table := rowString(row, "tab")
			at, known := index[table]
			if !known {
				at = len(answer.Tables)
				index[table] = at
				answer.Tables = append(answer.Tables, schemaTable{Name: table})
			}
			part, target := schemaPart{rowString(row, "name"), rowString(row, "sql")}, &answer.Tables[at]
			switch kind {
			case 0:
				target.Columns = append(target.Columns, part)
			case 1:
				target.Constraints = append(target.Constraints, part)
			case 2:
				target.Indexes = append(target.Indexes, part)
			case 3:
				target.Triggers = append(target.Triggers, part)
			}
		}
	}
	encoded, err := json.Marshal(answer)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(encoded)
	answer.Hash = hex.EncodeToString(sum[:])
	if answer.Hash == body.Hash {
		return tillSchemaAnswer{Hash: answer.Hash}, nil
	}
	return answer, nil
}

// ---- setup ----

type setupAnswer struct {
	Name string          `json:"name"`
	Hash string          `json:"hash"`
	Rows json.RawMessage `json:"rows"`
}

type setupHashes struct {
	at     time.Time
	hashes map[string]string
}

var tillSetupHashes sync.Map // tenant -> setupHashes: many tills ask, one works it out
const tillSetupFor = 4 * time.Second

// tillSetupChanged: when a company's rights or pages last changed. Hashes worked
// out before that say nothing: the till that was woken for it must get it now.
var tillSetupChanged sync.Map // tenant -> time.Time

func (held setupHashes) current(tenantID string) bool {
	changed, ok := tillSetupChanged.Load(tenantID)
	return time.Since(held.at) < tillSetupFor && (!ok || held.at.After(changed.(time.Time)))
}

func (core *engineCore) setupHashes(ctx context.Context, tx querier, tenantID string) (map[string]string, error) {
	parts := []string{}
	for _, table := range tillSetupTables {
		where, _, hash := table.parts()
		parts = append(parts, fmt.Sprintf(`SELECT '%s' AS name, COALESCE(md5(string_agg(md5(%s), '' ORDER BY md5(%s))), '') AS hash FROM %s t WHERE %s`,
			table.name, hash, hash, table.name, where))
	}
	rows, err := tx.query(ctx, strings.Join(parts, " UNION ALL "), tenantID)
	hashes := map[string]string{}
	for _, row := range rows {
		hashes[rowString(row, "name")] = rowString(row, "hash")
	}
	return hashes, err
}

func readOnlySnapshot(ctx context.Context, database querier, run func(tx querier) error) error {
	return database.transaction(ctx, func(tx querier) error {
		if _, err := tx.exec(ctx, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"); err != nil {
			return err
		}
		return run(tx)
	})
}

// tillSetup sends every setup table that is not as the till has it.
func (core *engineCore) tillSetup(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		Known map[string]string `json:"known"`
		// Fresh: something was just changed through this till; what was worked out before does not count.
		Fresh bool `json:"fresh"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	changed, unknown := []setupAnswer{}, map[string]bool{}
	for _, table := range tillSetupTables {
		if _, named := body.Known[table.name]; table.asked && !named {
			unknown[table.name] = true
		}
	}
	same := func(hashes map[string]string) bool {
		for name, hash := range hashes {
			if unknown[name] {
				continue
			}
			if known, ok := body.Known[name]; !ok || known != hash {
				return false
			}
		}
		return true
	}
	if held, ok := tillSetupHashes.Load(link.tenantID); !body.Fresh && ok && held.(setupHashes).current(link.tenantID) && same(held.(setupHashes).hashes) {
		return map[string]any{"tables": changed}, nil
	}
	err := readOnlySnapshot(ctx, core.database, func(tx querier) error {
		at := time.Now()
		hashes, err := core.setupHashes(ctx, tx, link.tenantID)
		if err != nil {
			return err
		}
		tillSetupHashes.Store(link.tenantID, setupHashes{at: at, hashes: hashes})
		for _, table := range tillSetupTables {
			if known, ok := body.Known[table.name]; unknown[table.name] || ok && known == hashes[table.name] {
				continue
			}
			where, row, _ := table.parts()
			rows, err := tx.query(ctx, fmt.Sprintf(`SELECT COALESCE(jsonb_agg(%s), '[]')::text AS rows FROM %s t WHERE %s`, row, table.name, where), link.tenantID)
			if err != nil {
				return err
			}
			changed = append(changed, setupAnswer{table.name, hashes[table.name], json.RawMessage(rowString(rows[0], "rows"))})
		}
		return nil
	})
	return map[string]any{"tables": changed}, err
}

// ---- records ----

type recordCursor struct {
	At string `json:"at"`
	ID string `json:"id"`
}

const tillRecordPage = 500

// tillRecords sends the next records after a place in time. A save shows its
// start time only once it is finished, so an older one can still turn up:
// "safe" never goes past the start of a save that is still running, and the
// till asks again from there next time.
func (core *engineCore) tillRecords(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var from recordCursor
	if err := readTillJSON(request, &from); err != nil {
		return nil, err
	}
	if from.At == "" {
		from = recordCursor{At: "-infinity", ID: "00000000-0000-0000-0000-000000000000"}
	}
	answer := map[string]any{"more": false, "next": from, "safe": from}
	err := readOnlySnapshot(ctx, core.database, func(tx querier) error {
		clock, err := tx.query(ctx, `SELECT (LEAST(now(), (SELECT min(xact_start) FROM pg_stat_activity
  WHERE datname = current_database() AND xact_start IS NOT NULL)) - interval '1 second')::text AS safe`)
		if err != nil {
			return err
		}
		page, err := tx.query(ctx, `
SELECT id::text AS id, object_api, updated_at::text AS at, to_jsonb(r)::text AS row, updated_at <= $4::timestamptz AS safe
FROM md_records r WHERE tenant_id = $1 AND (r.updated_at, r.id) > ($2::timestamptz, $3::uuid)
ORDER BY r.updated_at, r.id LIMIT $5`, link.tenantID, from.At, from.ID, rowString(clock[0], "safe"), tillRecordPage)
		if err != nil || len(page) == 0 {
			return err
		}
		tables := map[string][]json.RawMessage{}
		byObject, ids := map[string][]string{}, []string{}
		safe := from
		for _, row := range page {
			id, object := rowString(row, "id"), rowString(row, "object_api")
			tables["md_records"] = append(tables["md_records"], json.RawMessage(rowString(row, "row")))
			byObject[object] = append(byObject[object], id)
			ids = append(ids, id)
			if rowBool(row, "safe") {
				safe = recordCursor{rowString(row, "at"), id}
			}
		}
		add := func(table, where string, args ...any) error {
			rows, err := tx.query(ctx, fmt.Sprintf(`SELECT to_jsonb(t)::text AS row FROM %q t WHERE t.tenant_id = $1 AND %s`, table, where), append([]any{link.tenantID}, args...)...)
			for _, row := range rows {
				tables[table] = append(tables[table], json.RawMessage(rowString(row, "row")))
			}
			return err
		}
		natives, err := tx.query(ctx, `SELECT object_api, table_name FROM md_native_objects WHERE tenant_id = $1`, link.tenantID)
		if err != nil {
			return err
		}
		for _, native := range natives {
			table, wanted := rowString(native, "table_name"), byObject[rowString(native, "object_api")]
			if len(wanted) > 0 && nativeTablePattern.MatchString(table) {
				if err := add(table, "t.id = ANY($2::uuid[])", wanted); err != nil {
					return err
				}
			}
		}
		for _, table := range tillRecordTables {
			if err := add(table, "t.record_id = ANY($2::uuid[])", ids); err != nil {
				return err
			}
		}
		last := page[len(page)-1]
		answer["tables"], answer["ids"], answer["safe"] = tables, ids, safe
		answer["next"] = recordCursor{rowString(last, "at"), rowString(last, "id")}
		answer["more"] = len(page) == tillRecordPage
		return nil
	})
	return answer, err
}

// ---- what a till saved ----

// tillChange is one record saved on a till. Fields holds only what changed:
// the new value, and the value it had on the till before.
type tillChange struct {
	Object  string                     `json:"object"`
	ID      string                     `json:"id"`
	Created bool                       `json:"created,omitempty"`
	Meta    map[string]json.RawMessage `json:"meta,omitempty"`
	Fields  map[string]tillField       `json:"fields,omitempty"`
}
type tillField struct {
	Value  json.RawMessage `json:"v"`
	Before json.RawMessage `json:"b,omitempty"`
}

// tillGroup is one save of the till (a sale with its lines and payment):
// all of it is kept here, or none.
type tillGroup struct {
	ID      string       `json:"id"`
	Records []tillChange `json:"records"`
}
type tillGroupAnswer struct {
	ID    string `json:"id"`
	OK    bool   `json:"ok"`
	Retry bool   `json:"retry,omitempty"`
	Error string `json:"error,omitempty"`
}

// tillMeta: the parts of a record beside its fields that a till may set.
var tillMeta = []string{"owner_id", "owner_queue_id", "record_type_id", "is_clone", "created_at",
	"is_deleted", "deleted_at", "deleted_by", "deletion_group_id", "deletion_root_id"}

func (core *engineCore) tillPush(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		Groups    []tillGroup `json:"groups"`
		Waiting   int         `json:"waiting"`
		Attention int         `json:"attention"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	results := []tillGroupAnswer{}
	for _, group := range body.Groups {
		err := core.database.transaction(ctx, func(tx querier) error {
			// Sent again after a lost answer: it is already here.
			first, err := tx.exec(ctx, `INSERT INTO go_till_pushes (tenant_id, push_id, till_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
				link.tenantID, group.ID, link.tillID)
			if err != nil || first == 0 {
				return err
			}
			return core.applyTillGroup(ctx, tx, link, group.Records)
		})
		result := tillGroupAnswer{ID: group.ID, OK: err == nil}
		if err != nil {
			result.Error, result.Retry = tillRefusal(err)
		}
		results = append(results, result)
		if result.Retry {
			break // nothing after this one goes before it
		}
	}
	_, err := core.database.exec(ctx, `UPDATE go_till_links SET last_sync_at = now(), waiting = $3, attention = $4 WHERE tenant_id = $1 AND till_id = $2`,
		link.tenantID, link.tillID, body.Waiting, body.Attention)
	return map[string]any{"results": results}, err
}

// tillRefusal: is it this sale, or only a bad moment?
func tillRefusal(err error) (string, bool) {
	var engineError *Error
	if errors.As(err, &engineError) {
		return engineError.Message, false
	}
	var database *pgconn.PgError
	if errors.As(err, &database) {
		switch database.Code[:2] {
		case "22", "23", "42", "P0": // a bad value, a rule, a missing column, a refusal
			return database.Message, false
		}
	}
	return "The platform could not save it now", true
}

func (core *engineCore) applyTillGroup(ctx context.Context, tx querier, link tillLink, changes []tillChange) error {
	refuse := func(change tillChange, why string) error {
		return &Error{Code: CodeValidation, Message: change.Object + ": " + why}
	}
	metaOf := func(change tillChange) (string, []string) {
		kept, names := map[string]json.RawMessage{}, []string{}
		for _, name := range tillMeta {
			if value, ok := change.Meta[name]; ok {
				kept[name] = value
				names = append(names, name)
			}
		}
		encoded, _ := json.Marshal(kept)
		return string(encoded), names
	}
	// Every new record first: a line may point at a sale later in the list.
	for _, change := range changes {
		if !objectNamePattern.MatchString(change.Object) || !deviceIDPattern.MatchString(change.ID) {
			return refuse(change, "unknown record")
		}
		if !change.Created {
			continue
		}
		meta, _ := metaOf(change)
		if _, err := tx.exec(ctx, `
INSERT INTO md_records (id, tenant_id, object_api, created_at, owner_id, owner_queue_id, record_type_id, is_clone)
SELECT $1, $2, $3, COALESCE(m.created_at, now()), m.owner_id, m.owner_queue_id, m.record_type_id, COALESCE(m.is_clone, false)
FROM jsonb_populate_record(NULL::md_records, $4::jsonb) m`, change.ID, link.tenantID, change.Object, meta); err != nil {
			return err
		}
	}
	for _, change := range changes {
		native, err := core.nativeMetadata(ctx, link.tenantID, change.Object)
		if err != nil {
			return err
		}
		held, err := tx.query(ctx, `SELECT id FROM md_records WHERE tenant_id = $1 AND object_api = $2 AND id = $3 FOR UPDATE`,
			link.tenantID, change.Object, change.ID)
		if err != nil {
			return err
		}
		if len(held) == 0 {
			return refuse(change, "this record is no longer on the platform")
		}
		if err := setTillFields(ctx, tx, link.tenantID, native, change); err != nil {
			return err
		}
		meta, names := metaOf(change)
		assignments := []string{"updated_at = now()"}
		if !change.Created || change.Meta["is_deleted"] != nil {
			for _, name := range names {
				assignments = append(assignments, fmt.Sprintf("%s = m.%s", name, name))
			}
		}
		if _, err := tx.exec(ctx, "UPDATE md_records r SET "+strings.Join(assignments, ", ")+
			" FROM jsonb_populate_record(NULL::md_records, $3::jsonb) m WHERE r.tenant_id = $1 AND r.id = $2",
			link.tenantID, change.ID, meta); err != nil {
			return err
		}
	}
	return nil
}

// setTillFields writes the changed fields. When the platform's value is not
// the one the till started from, somebody else changed it meanwhile: a number
// (stock, points, a balance) then moves by as much as it moved on the till, so
// two tills that each sold one take two off. Any other value: the till's.
func setTillFields(ctx context.Context, tx querier, tenantID string, native *nativeObject, change tillChange) error {
	if len(change.Fields) == 0 {
		return nil
	}
	fields := make([]string, 0, len(change.Fields))
	for field := range change.Fields {
		if _, known := native.fields[field]; !known {
			return &Error{Code: CodeValidation, Message: change.Object + ": the field " + field + " is no longer on the platform"}
		}
		fields = append(fields, field)
	}
	slices.Sort(fields)
	rows, err := tx.query(ctx, fmt.Sprintf(`SELECT to_jsonb(t)::text AS row FROM %q t WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, native.tableName), tenantID, change.ID)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return &Error{Code: CodeNotFound, Message: "Native record not found"}
	}
	current, err := nativeRowValues(rowString(rows[0], "row"), native.fields)
	if err != nil {
		return err
	}
	columns, extras, removed, present := map[string]json.RawMessage{}, map[string]json.RawMessage{}, []string{}, []string{}
	assignments, multi := []string{}, []map[string]any{}
	for _, field := range fields {
		meta, given := native.fields[field], change.Fields[field]
		value := given.Value
		if meta.sqlType == "numeric" && !change.Created && !blankJSON(value) && !blankJSON(given.Before) &&
			!blankJSON(current[field]) && string(current[field]) != string(given.Before) {
			sum, err := tx.query(ctx, `SELECT to_jsonb($1::text::numeric + $2::text::numeric - $3::text::numeric)::text AS value`,
				jsonNumber(current[field]), jsonNumber(value), jsonNumber(given.Before))
			if err != nil {
				return err
			}
			value = json.RawMessage(rowString(sum[0], "value"))
			if len(given.Value) > 0 && given.Value[0] == '"' {
				value = json.RawMessage(`"` + string(value) + `"`)
			}
		}
		if blankJSON(value) {
			value = json.RawMessage("null")
		} else {
			present = append(present, field)
		}
		if meta.columnName != "" {
			columns[meta.columnName] = value
			assignments = append(assignments, fmt.Sprintf("%q = m.%q", meta.columnName, meta.columnName))
		} else if string(value) != "null" {
			extras[field] = value
		}
		removed = append(removed, field)
		if meta.dataType == "multipicklist" {
			var text string
			_ = json.Unmarshal(value, &text)
			for index, part := range strings.Split(text, ";") {
				if part != "" {
					multi = append(multi, map[string]any{"field_api": field, "value": part, "sort_order": index})
				}
			}
		}
	}
	assignments = append(assignments, "extras = (t.extras - $4::text[]) || $5::jsonb",
		"present_fields = ARRAY(SELECT x FROM unnest(t.present_fields) x WHERE x <> ALL($4::text[])) || $6::text[]")
	columnJSON, _ := json.Marshal(columns)
	extrasJSON, _ := json.Marshal(extras)
	if _, err := tx.exec(ctx, fmt.Sprintf(`UPDATE %q t SET %s FROM jsonb_populate_record(NULL::%q, $3::jsonb) m WHERE t.tenant_id = $1 AND t.id = $2`,
		native.tableName, strings.Join(assignments, ", "), native.tableName), tenantID, change.ID, string(columnJSON), removed, string(extrasJSON), present); err != nil {
		return err
	}
	if _, err := tx.exec(ctx, `DELETE FROM md_record_multi_values WHERE tenant_id = $1 AND record_id = $2 AND field_api = ANY($3::text[])`,
		tenantID, change.ID, fields); err != nil || len(multi) == 0 {
		return err
	}
	multiJSON, _ := json.Marshal(multi)
	_, err = tx.exec(ctx, `
INSERT INTO md_record_multi_values (tenant_id, record_id, object_api, field_api, value, sort_order)
SELECT $1, $2, $3, v.field_api, v.value, v.sort_order FROM jsonb_to_recordset($4::jsonb) AS v(field_api text, value text, sort_order integer)`,
		tenantID, change.ID, change.Object, string(multiJSON))
	return err
}

func blankJSON(value json.RawMessage) bool {
	return len(value) == 0 || string(value) == "null" || string(value) == `""`
}
func jsonNumber(value json.RawMessage) string { return strings.Trim(string(value), `"`) }

// nativeRowValues reads a stored row (as JSON) by field name.
func nativeRowValues(row string, fields map[string]nativeField) (map[string]json.RawMessage, error) {
	var stored map[string]json.RawMessage
	if err := json.Unmarshal([]byte(row), &stored); err != nil {
		return nil, err
	}
	extras, present := map[string]json.RawMessage{}, []string{}
	if err := errors.Join(json.Unmarshal(stored["extras"], &extras), json.Unmarshal(stored["present_fields"], &present)); err != nil {
		return nil, err
	}
	values := map[string]json.RawMessage{}
	for _, field := range present {
		if meta, known := fields[field]; known && meta.columnName != "" {
			values[field] = stored[meta.columnName]
		} else if known {
			values[field] = extras[field]
		}
	}
	return values, nil
}
