package engine

import (
	"context"
	"encoding/base64"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
	_ "time/tzdata"
)

// App reports for the Flutter shell, copying the main runtime
// (apps/server/src/system-support/{app-reports,report-definition,
// report-runner,report-access,report-export}.ts):
//
//	GET  /api/go/apps/{app}/reports
//	GET  /api/go/apps/{app}/reports/{name}
//	POST /api/go/apps/{app}/reports/{name}/run     {inputs, timeZone}
//	POST /api/go/apps/{app}/reports/{name}/export  {inputs, timeZone, format}
//	GET  /api/go/apps/{app}/report-folders
//
// Storage is the same Postgres tables main uses (md_app_reports,
// md_app_report_blocks/columns/filters/shares/folders); memory mode
// reads MemoryConfig.Reports/ReportFolders. Write routes (save,
// delete, share, owner, preview, catalog, folder create/delete) are
// not needed by the shell and are deliberately not implemented here.
//
// Access copies report-access.ts: App read first, then owner /
// report managers (App manage or ManageReports) edit everything,
// CreateReports creates, visibility 'app' is readable by everyone
// who can open the app, 'private' only owner/managers/shares. A
// hidden report answers exactly like a missing one.

const (
	manageReportsPermission = "ManageReports"
	createReportsPermission = "CreateReports"
	reportScreenRows        = 500
	reportExportRows        = 100_000
	reportPageSize          = 100
	// reportScanCap bounds grouped/pivot runs (and table runs that
	// must scan, e.g. a CreatedDate filter): main groups in the
	// database with no cap, the Go runner groups fetched records,
	// so past this many matching records it fails clearly instead
	// of returning wrong totals.
	reportScanCap = 100_000
)

var (
	reportAppPattern  = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*$`)
	reportNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,59}$`)
	// validAggregateTimeZone in the main record engine.
	reportTimeZonePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_+\-]*(?:/[A-Za-z0-9_+\-]+){0,2}$`)
)

// ReportColumn is one report column: a field path, a summary
// (” for table reports, SUM/COUNT/AVG/MIN/MAX for summary) and an
// optional label. The JSON shape copies ReportDefinition in
// report-definition.ts exactly.
type ReportColumn struct {
	Field   string `json:"field"`
	Summary string `json:"summary"`
	Label   string `json:"label"`
}

// ReportFilter is one block filter. Input names a value the viewer
// may override at run time; a blank or * value turns the filter off.
type ReportFilter struct {
	Field    string `json:"field"`
	Operator string `json:"operator"`
	Value    string `json:"value"`
	Input    string `json:"input"`
}

// ReportBlock is one Object of a report, with its grouping,
// columns and filters. GroupBy2/GroupBy3/Across are the pivot
// row/column fields (one-Object summary reports only).
type ReportBlock struct {
	Object    string         `json:"object"`
	Label     string         `json:"label"`
	DateField string         `json:"dateField"`
	GroupBy   string         `json:"groupBy"`
	GroupBy2  string         `json:"groupBy2"`
	GroupBy3  string         `json:"groupBy3"`
	Across    string         `json:"across"`
	Columns   []ReportColumn `json:"columns"`
	Filters   []ReportFilter `json:"filters"`
}

// ReportShare is one share: a user, role or permission set with
// read or edit access (report-access.ts).
type ReportShare struct {
	Type      string `json:"type"`
	Principal string `json:"principal"`
	Access    string `json:"access"`
}

// ReportDefinition is one saved report of an app. TenantID/AppAPI
// and Shares locate it in memory mode and are never sent; the rest
// is the main runtime's definition shape. Subtotals/ShowTotals are
// pointers so memory config may leave them unset (main default
// true); reads always send them.
type ReportDefinition struct {
	TenantID string `json:"-"`
	AppAPI   string `json:"-"`

	Name         string        `json:"name"`
	Label        string        `json:"label"`
	Description  string        `json:"description"`
	Kind         string        `json:"kind"` // table | summary
	DatePreset   string        `json:"datePreset"`
	DateFrom     string        `json:"dateFrom"`
	DateTo       string        `json:"dateTo"`
	Bucket       string        `json:"bucket"` // '' | day | week | month
	SortBy       string        `json:"sortBy"`
	SortDir      string        `json:"sortDir"` // asc | desc
	ShowAs       string        `json:"showAs"`  // table | bar | line | donut | tiles
	Blocks       []ReportBlock `json:"blocks"`
	AcrossBucket string        `json:"acrossBucket"`
	Subtotals    *bool         `json:"subtotals"`
	ShowTotals   *bool         `json:"showTotals"`
	Version      int           `json:"version"`
	UpdatedAt    string        `json:"updatedAt"`
	Folder       string        `json:"folder"`
	Visibility   string        `json:"visibility"` // app | private
	OwnerID      string        `json:"ownerId"`
	OwnerName    string        `json:"ownerName"`

	Shares []ReportShare `json:"-"`
}

// MemoryReportFolder is one report folder in memory mode.
type MemoryReportFolder struct {
	TenantID string
	AppAPI   string
	Name     string
}

func boolPointer(value bool) *bool { return &value }

func (definition ReportDefinition) subtotals() bool {
	return definition.Subtotals == nil || *definition.Subtotals
}

func (definition ReportDefinition) showTotals() bool {
	return definition.ShowTotals == nil || *definition.ShowTotals
}

// normalizedReport fills the stored defaults main writes at save
// time, so memory definitions and Postgres rows read identically.
func normalizedReport(definition ReportDefinition) ReportDefinition {
	if definition.Kind == "" {
		definition.Kind = "summary"
	}
	if definition.DatePreset == "" {
		definition.DatePreset = "all"
	}
	if definition.SortDir == "" {
		definition.SortDir = "asc"
	}
	if definition.ShowAs == "" {
		definition.ShowAs = "table"
	}
	if definition.Visibility != "private" {
		definition.Visibility = "app"
	}
	if definition.Subtotals == nil {
		definition.Subtotals = boolPointer(true)
	}
	if definition.ShowTotals == nil {
		definition.ShowTotals = boolPointer(true)
	}
	if definition.Version < 1 {
		definition.Version = 1
	}
	if definition.UpdatedAt == "" {
		definition.UpdatedAt = "1970-01-01T00:00:00.000Z"
	}
	if definition.Blocks == nil {
		definition.Blocks = []ReportBlock{}
	}
	for index := range definition.Blocks {
		if definition.Blocks[index].Columns == nil {
			definition.Blocks[index].Columns = []ReportColumn{}
		}
		if definition.Blocks[index].Filters == nil {
			definition.Blocks[index].Filters = []ReportFilter{}
		}
	}
	return definition
}

// reportInputs copies reportInputs(): the date range plus each
// filter input, in definition order, first spelling wins.
func reportInputs(definition ReportDefinition) []string {
	names := []string{"DatePreset", "From", "To"}
	for _, block := range definition.Blocks {
		for _, filter := range block.Filters {
			if filter.Input == "" {
				continue
			}
			seen := false
			for _, name := range names {
				if strings.EqualFold(name, filter.Input) {
					seen = true
				}
			}
			if !seen {
				names = append(names, filter.Input)
			}
		}
	}
	return names
}

// --- access (report-access.ts) ---

type reportRights struct {
	userID     string
	manager    bool
	creator    bool
	principals map[string]bool
}

// shareKey is the key a share matches: user:<id>, role:<ApiName>,
// permission_set:<ApiName>.
func reportShareKey(shareType, principal string) string {
	if shareType == "user" {
		principal = strings.ToLower(principal)
	}
	return shareType + ":" + principal
}

// reportAccessLevel copies reportAccess(): manager and owner edit,
// 'app' visibility reads, shares raise the level.
func reportAccessLevel(rights reportRights, definition ReportDefinition) string {
	if rights.manager {
		return "edit"
	}
	if definition.OwnerID != "" && strings.EqualFold(definition.OwnerID, rights.userID) {
		return "edit"
	}
	level := "none"
	if definition.Visibility != "private" {
		level = "read"
	}
	for _, share := range definition.Shares {
		if !rights.principals[reportShareKey(share.Type, share.Principal)] {
			continue
		}
		if share.Access == "edit" {
			return "edit"
		}
		level = "read"
	}
	return level
}

// actorPrincipalsSQL copies ACTOR_PRINCIPALS_SQL verbatim.
const actorPrincipalsSQL = `
SELECT 'role:'||r.api_name AS key FROM md_user_roles ur
 JOIN md_roles r ON r.tenant_id=ur.tenant_id AND r.id=ur.role_id
 WHERE ur.tenant_id=$1 AND ur.user_id=$2
UNION
SELECT 'permission_set:'||p.api_name FROM md_permission_sets p WHERE p.tenant_id=$1 AND p.id IN(
 SELECT permission_set_id FROM md_permission_assignments WHERE tenant_id=$1 AND user_id=$2
 UNION SELECT rp.permission_set_id FROM md_user_roles ur
  JOIN md_role_permission_sets rp ON rp.tenant_id=ur.tenant_id AND rp.role_id=ur.role_id
  WHERE ur.tenant_id=$1 AND ur.user_id=$2
 UNION SELECT pp.permission_set_id FROM md_user_profiles up
  JOIN md_profile_permission_sets pp ON pp.tenant_id=up.tenant_id AND pp.profile_id=up.profile_id
  WHERE up.tenant_id=$1 AND up.user_id=$2
 UNION SELECT gs.permission_set_id FROM md_user_permission_groups ug
  JOIN md_permission_group_sets gs ON gs.tenant_id=ug.tenant_id AND gs.group_id=ug.group_id
  WHERE ug.tenant_id=$1 AND ug.user_id=$2)`

// reportRightsOf copies rightsOf(): App read is needed for
// everything, then what this person is for reports of this app.
func (server *Server) reportRightsOf(ctx context.Context, session Session, appAPI string) (reportRights, error) {
	if session.appAPI != "" && session.appAPI != appAPI {
		return reportRights{}, ErrPermissionDenied
	}
	if err := server.services.Permissions.Require(ctx, session, "App:"+appAPI, PermissionRead); err != nil {
		return reportRights{}, err
	}
	checks := []PermissionCheck{
		{Resource: "App:" + appAPI, Action: PermissionManage},
		{Resource: "CustomPermission:" + manageReportsPermission, Action: PermissionRead},
		{Resource: "CustomPermission:" + createReportsPermission, Action: PermissionRead},
	}
	answers, err := server.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return reportRights{}, err
	}
	manager := answers[checks[0]] || answers[checks[1]]
	rights := reportRights{
		userID:     session.userID,
		manager:    manager,
		creator:    manager || answers[checks[2]],
		principals: map[string]bool{reportShareKey("user", session.userID): true},
	}
	if server.core.postgres() {
		rows, err := server.core.querierFor(ctx).query(ctx, actorPrincipalsSQL,
			session.tenantID, session.userID)
		if err != nil {
			return reportRights{}, err
		}
		for _, row := range rows {
			rights.principals[rowString(row, "key")] = true
		}
		return rights, nil
	}
	// Memory mode: package role names are the role principals;
	// permission-set principals come from MemoryConfig.
	for _, role := range server.core.memory.rolesByUser[session.tenantID+"/"+session.userID] {
		rights.principals[reportShareKey("role", role)] = true
	}
	for _, key := range server.core.memory.reportPrincipals[session.tenantID+"/"+session.userID] {
		rights.principals[key] = true
	}
	return rights, nil
}

// --- storage ---

// storedReport is one report row for the list: the definition
// head (no blocks in Postgres mode), its shares, and its filter
// input names.
type storedReport struct {
	definition ReportDefinition
	inputNames []string
}

const reportColumnsSQL = `r.name,r.label,r.description,r.kind,r.date_preset,r.date_from,r.date_to,r.bucket,r.sort_by,r.sort_dir,
 r.show_as,r.version,r.updated_at,r.owner_id,NULLIF(COALESCE(NULLIF(u.display_name,''),u.email),'') AS owner_name,r.folder,r.visibility,
 r.across_bucket,r.subtotals,r.show_totals`
const reportFromSQL = `FROM md_app_reports r LEFT JOIN md_users u ON u.tenant_id=r.tenant_id AND u.id=r.owner_id`

func reportFromRow(row map[string]any) ReportDefinition {
	definition := ReportDefinition{
		Name: rowString(row, "name"), Label: rowString(row, "label"),
		Description: rowString(row, "description"), Kind: rowString(row, "kind"),
		DatePreset: rowString(row, "date_preset"), DateFrom: rowString(row, "date_from"),
		DateTo: rowString(row, "date_to"), Bucket: rowString(row, "bucket"),
		SortBy: rowString(row, "sort_by"), SortDir: rowString(row, "sort_dir"),
		ShowAs: rowString(row, "show_as"), Version: int(rowInt(row, "version")),
		OwnerID: rowString(row, "owner_id"), OwnerName: rowString(row, "owner_name"),
		Folder: rowString(row, "folder"), Visibility: rowString(row, "visibility"),
		AcrossBucket: rowString(row, "across_bucket"),
		Subtotals:    boolPointer(row["subtotals"] != false),
		ShowTotals:   boolPointer(row["show_totals"] != false),
	}
	switch updated := row["updated_at"].(type) {
	case time.Time:
		definition.UpdatedAt = updated.UTC().Format("2006-01-02T15:04:05.000Z")
	case string:
		definition.UpdatedAt = updated
	}
	return normalizedReport(definition)
}

// reportRows copies AppReportService.rows/shareRows: the report
// heads of one app (one named report when name is set), with shares.
func (server *Server) reportRows(ctx context.Context, session Session, appAPI, name string) ([]storedReport, error) {
	if !server.core.postgres() {
		var stored []storedReport
		for _, definition := range server.core.memory.reports {
			if definition.TenantID != session.tenantID || definition.AppAPI != appAPI {
				continue
			}
			if name != "" && !strings.EqualFold(definition.Name, name) {
				continue
			}
			definition = normalizedReport(definition)
			inputs := reportInputs(definition)[3:]
			stored = append(stored, storedReport{definition: definition, inputNames: inputs})
		}
		sort.SliceStable(stored, func(i, j int) bool {
			left, right := stored[i].definition, stored[j].definition
			if !strings.EqualFold(left.Label, right.Label) {
				return strings.ToLower(left.Label) < strings.ToLower(right.Label)
			}
			return strings.ToLower(left.Name) < strings.ToLower(right.Name)
		})
		return stored, nil
	}
	var nameArg any
	if name != "" {
		nameArg = name
	}
	rows, err := server.core.querierFor(ctx).query(ctx,
		`SELECT `+reportColumnsSQL+` `+reportFromSQL+`
		 WHERE r.tenant_id=$1 AND r.app_api=$2 AND ($3::text IS NULL OR lower(r.name)=lower($3))
		 ORDER BY lower(r.label),lower(r.name)`, session.tenantID, appAPI, nameArg)
	if err != nil {
		return nil, err
	}
	shareRows, err := server.core.querierFor(ctx).query(ctx,
		`SELECT report_name,principal_type,principal,access FROM md_app_report_shares
		 WHERE tenant_id=$1 AND app_api=$2 AND ($3::text IS NULL OR lower(report_name)=lower($3))
		 ORDER BY principal_type,principal`, session.tenantID, appAPI, nameArg)
	if err != nil {
		return nil, err
	}
	shares := map[string][]ReportShare{}
	for _, row := range shareRows {
		key := strings.ToLower(rowString(row, "report_name"))
		shares[key] = append(shares[key], ReportShare{
			Type: rowString(row, "principal_type"), Principal: rowString(row, "principal"),
			Access: rowString(row, "access"),
		})
	}
	stored := make([]storedReport, 0, len(rows))
	for _, row := range rows {
		definition := reportFromRow(row)
		definition.Shares = shares[strings.ToLower(definition.Name)]
		stored = append(stored, storedReport{definition: definition})
	}
	if name == "" && len(stored) > 0 {
		// The list's input names, as main reads them.
		inputRows, err := server.core.querierFor(ctx).query(ctx,
			`SELECT DISTINCT report_name,input_name FROM md_app_report_filters
			 WHERE tenant_id=$1 AND app_api=$2 AND input_name<>''`, session.tenantID, appAPI)
		if err != nil {
			return nil, err
		}
		byReport := map[string][]string{}
		for _, row := range inputRows {
			key := strings.ToLower(rowString(row, "report_name"))
			byReport[key] = append(byReport[key], rowString(row, "input_name"))
		}
		for index := range stored {
			stored[index].inputNames = byReport[strings.ToLower(stored[index].definition.Name)]
		}
	}
	return stored, nil
}

// reportDefinition loads one full definition (blocks, columns,
// filters), or found=false. The stored name spelling wins.
func (server *Server) reportDefinition(ctx context.Context, session Session, appAPI, name string) (ReportDefinition, bool, error) {
	stored, err := server.reportRows(ctx, session, appAPI, name)
	if err != nil || len(stored) == 0 {
		return ReportDefinition{}, false, err
	}
	definition := stored[0].definition
	if !server.core.postgres() {
		return definition, true, nil
	}
	querier := server.core.querierFor(ctx)
	blocks, err := querier.query(ctx,
		`SELECT block_no,object_api,label,date_field,group_by,group_by_2,group_by_3,across
		 FROM md_app_report_blocks
		 WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3 ORDER BY block_no`,
		session.tenantID, appAPI, definition.Name)
	if err != nil {
		return ReportDefinition{}, false, err
	}
	columns, err := querier.query(ctx,
		`SELECT block_no,field_path,summary,label FROM md_app_report_columns
		 WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3 ORDER BY block_no,position`,
		session.tenantID, appAPI, definition.Name)
	if err != nil {
		return ReportDefinition{}, false, err
	}
	filters, err := querier.query(ctx,
		`SELECT block_no,field_path,operator,value,input_name FROM md_app_report_filters
		 WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3 ORDER BY block_no,position`,
		session.tenantID, appAPI, definition.Name)
	if err != nil {
		return ReportDefinition{}, false, err
	}
	definition.Blocks = []ReportBlock{}
	for _, row := range blocks {
		blockNo := rowInt(row, "block_no")
		block := ReportBlock{
			Object: rowString(row, "object_api"), Label: rowString(row, "label"),
			DateField: rowString(row, "date_field"), GroupBy: rowString(row, "group_by"),
			GroupBy2: rowString(row, "group_by_2"), GroupBy3: rowString(row, "group_by_3"),
			Across:  rowString(row, "across"),
			Columns: []ReportColumn{}, Filters: []ReportFilter{},
		}
		for _, column := range columns {
			if rowInt(column, "block_no") == blockNo {
				block.Columns = append(block.Columns, ReportColumn{
					Field: rowString(column, "field_path"), Summary: rowString(column, "summary"),
					Label: rowString(column, "label"),
				})
			}
		}
		for _, filter := range filters {
			if rowInt(filter, "block_no") == blockNo {
				block.Filters = append(block.Filters, ReportFilter{
					Field: rowString(filter, "field_path"), Operator: rowString(filter, "operator"),
					Value: rowString(filter, "value"), Input: rowString(filter, "input_name"),
				})
			}
		}
		definition.Blocks = append(definition.Blocks, block)
	}
	return normalizedReport(definition), true, nil
}

func (server *Server) reportFolders(ctx context.Context, session Session, appAPI string) ([]string, error) {
	folders := []string{}
	if !server.core.postgres() {
		for _, folder := range server.core.memory.reportFolders {
			if folder.TenantID == session.tenantID && folder.AppAPI == appAPI {
				folders = append(folders, folder.Name)
			}
		}
		sort.Slice(folders, func(i, j int) bool {
			return strings.ToLower(folders[i]) < strings.ToLower(folders[j])
		})
		return folders, nil
	}
	rows, err := server.core.querierFor(ctx).query(ctx,
		`SELECT name FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2 ORDER BY lower(name)`,
		session.tenantID, appAPI)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		folders = append(folders, rowString(row, "name"))
	}
	return folders, nil
}

// --- HTTP handlers ---

func reportAppOf(value string) (string, error) {
	if !reportAppPattern.MatchString(value) {
		return "", &Error{Code: CodeValidation, Message: "Invalid app"}
	}
	return value, nil
}

func reportNameOf(value string) (string, error) {
	if !reportNamePattern.MatchString(value) {
		return "", &Error{Code: CodeValidation, Message: "Invalid report name"}
	}
	return value, nil
}

func reportNotFound(name string) error {
	return &Error{Code: CodeNotFound, Message: "Report " + name + " not found in this app"}
}

type reportListItem struct {
	Name        string   `json:"name"`
	Label       string   `json:"label"`
	Description string   `json:"description"`
	Kind        string   `json:"kind"`
	ShowAs      string   `json:"showAs"`
	Inputs      []string `json:"inputs"`
	Version     int      `json:"version"`
	UpdatedAt   string   `json:"updatedAt"`
	Folder      string   `json:"folder"`
	Visibility  string   `json:"visibility"`
	OwnerID     string   `json:"ownerId"`
	OwnerName   string   `json:"ownerName"`
	IsOwner     bool     `json:"isOwner"`
	CanEdit     bool     `json:"canEdit"`
}

func (server *Server) handleReportsList(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	rights, err := server.reportRightsOf(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	stored, err := server.reportRows(request.Context(), session, appAPI, "")
	if err != nil {
		writeError(writer, err)
		return
	}
	folders, err := server.reportFolders(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	reports := []reportListItem{}
	canBuild := rights.creator
	for _, entry := range stored {
		level := reportAccessLevel(rights, entry.definition)
		if level == "none" {
			continue
		}
		inputs := append([]string{"DatePreset", "From", "To"}, entry.inputNames...)
		sort.Strings(inputs[3:])
		definition := entry.definition
		reports = append(reports, reportListItem{
			Name: definition.Name, Label: definition.Label, Description: definition.Description,
			Kind: definition.Kind, ShowAs: definition.ShowAs, Inputs: inputs,
			Version: definition.Version, UpdatedAt: definition.UpdatedAt,
			Folder: definition.Folder, Visibility: definition.Visibility,
			OwnerID: definition.OwnerID, OwnerName: definition.OwnerName,
			IsOwner: definition.OwnerID != "" && strings.EqualFold(definition.OwnerID, rights.userID),
			CanEdit: level == "edit",
		})
		if level == "edit" {
			canBuild = true
		}
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"reports": reports, "folders": folders,
		"canManage": rights.manager, "canCreate": rights.creator, "canBuild": canBuild,
	})
}

// requireReportRead is requireRead(): App read, then the report,
// with a hidden report answering like a missing one.
func (server *Server) requireReportRead(ctx context.Context, session Session, appAPI, name string) (ReportDefinition, string, error) {
	rights, err := server.reportRightsOf(ctx, session, appAPI)
	if err != nil {
		return ReportDefinition{}, "", err
	}
	definition, found, err := server.reportDefinition(ctx, session, appAPI, name)
	if err != nil {
		return ReportDefinition{}, "", err
	}
	if !found {
		return ReportDefinition{}, "", reportNotFound(name)
	}
	level := reportAccessLevel(rights, definition)
	if level == "none" {
		return ReportDefinition{}, "", reportNotFound(name)
	}
	return definition, level, nil
}

func (server *Server) handleReportGet(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	name, err := reportNameOf(request.PathValue("name"))
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, level, err := server.requireReportRead(request.Context(), session, appAPI, name)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"report": definition, "inputs": reportInputs(definition), "canEdit": level == "edit",
	})
}

type reportRunRequest struct {
	Inputs   map[string]any `json:"inputs"`
	TimeZone string         `json:"timeZone"`
	Format   string         `json:"format"`
}

// reportTimeZoneOf copies timeZoneOf(): blank is UTC, anything
// else must be a valid IANA name.
func reportTimeZoneOf(value string) (string, error) {
	if value == "" {
		return "UTC", nil
	}
	if len(value) > 64 || !reportTimeZonePattern.MatchString(value) {
		return "", &Error{Code: CodeValidation, Message: "Invalid time zone"}
	}
	if _, err := time.LoadLocation(value); err != nil {
		return "", &Error{Code: CodeValidation, Message: "Invalid time zone"}
	}
	return value, nil
}

func (server *Server) handleReportRun(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	name, err := reportNameOf(request.PathValue("name"))
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, _, err := server.requireReportRead(request.Context(), session, appAPI, name)
	if err != nil {
		writeError(writer, err)
		return
	}
	var body reportRunRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	timeZone, err := reportTimeZoneOf(body.TimeZone)
	if err != nil {
		writeError(writer, err)
		return
	}
	result, err := server.runReport(request.Context(), session, definition, body.Inputs, timeZone, reportScreenRows)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"result": result})
}

func (server *Server) handleReportExport(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	name, err := reportNameOf(request.PathValue("name"))
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, _, err := server.requireReportRead(request.Context(), session, appAPI, name)
	if err != nil {
		writeError(writer, err)
		return
	}
	var body reportRunRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	timeZone, err := reportTimeZoneOf(body.TimeZone)
	if err != nil {
		writeError(writer, err)
		return
	}
	// Main: format 'csv' is CSV, anything else is Excel.
	format := "xlsx"
	if body.Format == "csv" {
		format = "csv"
	}
	result, err := server.runReport(request.Context(), session, definition, body.Inputs, timeZone, reportExportRows)
	if err != nil {
		writeError(writer, err)
		return
	}
	var bytes []byte
	contentType := "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	if format == "csv" {
		bytes = []byte(reportCSV(result))
		contentType = "text/csv;charset=utf-8"
	} else {
		bytes, err = reportXLSX(result)
		if err != nil {
			writeError(writer, err)
			return
		}
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"fileName":    reportFileName(result, format),
		"contentType": contentType,
		"base64":      base64.StdEncoding.EncodeToString(bytes),
		"rows":        len(result.Rows), "total": result.Total, "cut": result.Cut,
	})
}

func (server *Server) handleReportFolders(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	// Main: App read only, no report rights needed.
	if session.appAPI != "" && session.appAPI != appAPI {
		writeError(writer, ErrPermissionDenied)
		return
	}
	if err := server.services.Permissions.Require(request.Context(), session,
		"App:"+appAPI, PermissionRead); err != nil {
		writeError(writer, err)
		return
	}
	folders, err := server.reportFolders(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"folders": folders})
}
