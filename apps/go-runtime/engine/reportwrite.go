package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// Report write routes for the report builder, copying the main
// runtime (apps/server/src/system-support/{app-reports,
// report-definition,report-access}.ts):
//
//	PUT    /api/go/apps/{app}/reports/{name}          save (edit; new: creators)
//	DELETE /api/go/apps/{app}/reports/{name}          delete (edit)
//	PUT    /api/go/apps/{app}/reports/{name}/folder   move to a folder (edit)
//	GET    /api/go/apps/{app}/reports/{name}/access   visibility/owner/shares (edit)
//	PUT    /api/go/apps/{app}/reports/{name}/access   change visibility+shares (edit)
//	PUT    /api/go/apps/{app}/reports/{name}/owner    give away (owner or managers)
//	POST   /api/go/apps/{app}/report-folders          new folder (creators)
//	DELETE /api/go/apps/{app}/report-folders/{folder} delete folder (managers)
//	GET    /api/go/apps/{app}/report-principals       share targets (builders)
//	POST   /api/go/apps/{app}/report-preview          run unsaved (builders)
//	GET    /api/go/apps/{app}/report-catalog          Objects/fields (builders)
//
// Payloads, validation, errors and status codes copy main exactly:
// definition/share/folder parsing is parseReportDefinition /
// parseShares / parseFolderName, a save first runs the definition
// with limit 1 so a bad field path is found at Save, and friendly()
// turns report/permission problems a person can fix into 400s.
// Postgres writes the same md_app_reports* tables in one
// transaction; memory mode mutates MemoryConfig reports/folders.

const (
	maxReportsPerApp   = 500
	maxReportBlocks    = 4
	maxReportColumns   = 20
	maxReportFilters   = 10
	maxReportShares    = 50
	maxReportFolders   = 100
	reportFolderMaxLen = 80
)

var (
	reservedReportNamePattern = regexp.MustCompile(`(?i)^(Total|Count|Rows)$`)
	reportObjectPattern       = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
	reportFieldPathPattern    = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*){0,3}$`)
	reportInputPattern        = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,39}$`)
	reportFolderPattern       = regexp.MustCompile("^[^\x00-\x1f<>]{1,80}$")
	reportShareUUIDPattern    = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	reportAPINamePattern      = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,119}$`)
	reportOwnerPattern        = regexp.MustCompile(`^[0-9a-f-]{36}$`)
	// friendly(): main error messages shown to the person as 400.
	reportFriendlyPattern = regexp.MustCompile(`^(Permission|Field is not readable|Invalid list field|Unknown field|Totals |A date bucket|SUMIFS|AVERAGEIFS|MINIFS|MAXIFS|Object not)`)
)

var (
	reportDatePresetList = []string{"all", "today", "yesterday", "this_week", "last_week",
		"this_month", "last_month", "this_year", "last_year", "last_7_days", "last_30_days", "custom"}
	reportOperatorList = []string{"eq", "ne", "lt", "lte", "gt", "gte", "contains",
		"startsWith", "in", "isBlank", "isNotBlank"}
	reportSummaryList = []string{"", "SUM", "COUNT", "AVG", "MIN", "MAX"}
	reportShowAsList  = []string{"table", "bar", "line", "donut", "tiles"}
	reportBucketList  = []string{"", "day", "week", "month"}
)

func reportPermissionFail(message string) error {
	return &Error{Code: CodePermissionDenied, Message: message}
}

// friendlyReportError copies friendly(): report problems a person
// can fix are 400 with main's message, not 403/500.
func friendlyReportError(err error) error {
	if err == nil {
		return nil
	}
	var engineError *Error
	if ok := errorAs(err, &engineError); ok {
		if engineError.Code == CodeValidation || engineError.Code == CodeNotFound {
			return err
		}
		if reportFriendlyPattern.MatchString(engineError.Message) {
			return &Error{Code: CodeValidation, Message: engineError.Message}
		}
	}
	return err
}

func errorAs(err error, target **Error) bool {
	for err != nil {
		if engineError, ok := err.(*Error); ok {
			*target = engineError
			return true
		}
		type unwrapper interface{ Unwrap() error }
		next, ok := err.(unwrapper)
		if !ok {
			return false
		}
		err = next.Unwrap()
	}
	return false
}

// readReportBody reads the raw JSON body (main req.body): handlers
// validate field types themselves, like parseReportDefinition.
func readReportBody(request *http.Request) (any, error) {
	body, err := io.ReadAll(io.LimitReader(request.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if len(body) == 0 {
		return nil, nil
	}
	var raw any
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, &Error{Code: CodeValidation, Message: "Invalid request body"}
	}
	return raw, nil
}

func reportBodyMap(raw any) map[string]any {
	if body, ok := raw.(map[string]any); ok {
		return body
	}
	return map[string]any{}
}

// --- parseReportDefinition (report-definition.ts) ---

func reportText(value any, max int, what string) (string, error) {
	if value == nil {
		return "", nil
	}
	text, ok := value.(string)
	if !ok {
		return "", reportFail(what + " must be text")
	}
	trimmed := strings.TrimSpace(text)
	if utf8.RuneCountInString(trimmed) > max {
		return "", reportFail(what + " is too long")
	}
	return trimmed, nil
}

func reportPick(value any, allowed []string, fallback, what string) (string, error) {
	if value == nil || value == "" {
		return fallback, nil
	}
	text, ok := value.(string)
	if !ok {
		return "", reportFail("Invalid " + what)
	}
	for _, candidate := range allowed {
		if text == candidate {
			return text, nil
		}
	}
	return "", reportFail("Invalid " + what)
}

func reportYesNo(value any, fallback bool, what string) (bool, error) {
	if value == nil {
		return fallback, nil
	}
	yes, ok := value.(bool)
	if !ok {
		return false, reportFail(what + " must be on or off")
	}
	return yes, nil
}

func reportFieldPath(value any, what string, optional bool) (string, error) {
	path, err := reportText(value, 200, what)
	if err != nil {
		return "", err
	}
	if path == "" {
		if optional {
			return "", nil
		}
		return "", reportFail(what + " is required")
	}
	if !reportFieldPathPattern.MatchString(path) {
		return "", reportFail("Invalid " + what + ": " + path)
	}
	return path, nil
}

func parseReportBlock(raw any, index int, kind string) (ReportBlock, error) {
	body, ok := raw.(map[string]any)
	if !ok {
		return ReportBlock{}, reportFail("Invalid report Object " + itoa(index+1))
	}
	object, err := reportText(body["object"], 80, "Object")
	if err != nil {
		return ReportBlock{}, err
	}
	if !reportObjectPattern.MatchString(object) {
		return ReportBlock{}, reportFail("Pick an Object for part " + itoa(index+1) + " of the report")
	}
	rawColumns, _ := body["columns"].([]any)
	if len(rawColumns) > maxReportColumns {
		return ReportBlock{}, reportFail("A report can show at most 20 columns per Object")
	}
	rawFilters, _ := body["filters"].([]any)
	if len(rawFilters) > maxReportFilters {
		return ReportBlock{}, reportFail("A report can have at most 10 filters per Object")
	}
	block := ReportBlock{Object: object, Columns: []ReportColumn{}, Filters: []ReportFilter{}}
	if block.Label, err = reportText(body["label"], 120, "Label"); err != nil {
		return ReportBlock{}, err
	}
	if block.DateField, err = reportFieldPath(body["dateField"], "Date field", true); err != nil {
		return ReportBlock{}, err
	}
	if kind == "summary" {
		if block.GroupBy, err = reportFieldPath(body["groupBy"], "Group by", true); err != nil {
			return ReportBlock{}, err
		}
		if block.GroupBy2, err = reportFieldPath(body["groupBy2"], "Second row field", true); err != nil {
			return ReportBlock{}, err
		}
		if block.GroupBy3, err = reportFieldPath(body["groupBy3"], "Third row field", true); err != nil {
			return ReportBlock{}, err
		}
		if block.Across, err = reportFieldPath(body["across"], "Columns field", true); err != nil {
			return ReportBlock{}, err
		}
	}
	for position, rawColumn := range rawColumns {
		column, ok := rawColumn.(map[string]any)
		if !ok {
			return ReportBlock{}, reportFail("Invalid column")
		}
		summary, err := reportPick(column["summary"], reportSummaryList, "", "summary")
		if err != nil {
			return ReportBlock{}, err
		}
		if kind == "table" && summary != "" {
			return ReportBlock{}, reportFail("A table report shows fields: totals are added for number columns")
		}
		if kind == "summary" && summary == "" {
			return ReportBlock{}, reportFail("Each column of a summary report needs Sum, Count, Average, Min or Max")
		}
		field, err := reportFieldPath(column["field"], "Column "+itoa(position+1), summary == "COUNT")
		if err != nil {
			return ReportBlock{}, err
		}
		if summary != "" && summary != "COUNT" && field == "" {
			return ReportBlock{}, reportFail("Pick a field for column " + itoa(position+1))
		}
		label, err := reportText(column["label"], 120, "Column label")
		if err != nil {
			return ReportBlock{}, err
		}
		if summary == "COUNT" {
			field = ""
		}
		block.Columns = append(block.Columns, ReportColumn{Field: field, Summary: summary, Label: label})
	}
	for position, rawFilter := range rawFilters {
		filter, ok := rawFilter.(map[string]any)
		if !ok {
			return ReportBlock{}, reportFail("Invalid filter")
		}
		operator, err := reportPick(filter["operator"], reportOperatorList, "eq", "filter operator")
		if err != nil {
			return ReportBlock{}, err
		}
		input, err := reportText(filter["input"], 40, "Input name")
		if err != nil {
			return ReportBlock{}, err
		}
		if input != "" && !reportInputPattern.MatchString(input) {
			return ReportBlock{}, reportFail("An input name starts with a letter and has only letters, digits and _")
		}
		field, err := reportFieldPath(filter["field"], "Filter "+itoa(position+1), false)
		if err != nil {
			return ReportBlock{}, err
		}
		value := ""
		if operator != "isBlank" && operator != "isNotBlank" {
			if value, err = reportText(filter["value"], 2000, "Filter value"); err != nil {
				return ReportBlock{}, err
			}
		}
		block.Filters = append(block.Filters, ReportFilter{
			Field: field, Operator: operator, Value: value, Input: input,
		})
	}
	if len(block.Columns) == 0 {
		if kind == "table" {
			return ReportBlock{}, reportFail("Pick the fields the report shows")
		}
		return ReportBlock{}, reportFail("Add a total (for example Count of records)")
	}
	return block, nil
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	digits := ""
	for value > 0 {
		digits = string(rune('0'+value%10)) + digits
		value /= 10
	}
	return digits
}

// parseReportDefinition copies parseReportDefinition() exactly.
func parseReportDefinition(raw any, name string) (ReportDefinition, error) {
	if !reportNamePattern.MatchString(name) {
		return ReportDefinition{}, reportFail("A report name starts with a letter and has only letters, digits and _")
	}
	if reservedReportNamePattern.MatchString(name) {
		return ReportDefinition{}, reportFail(name + " is a word reports already use: give the report another name")
	}
	body, ok := raw.(map[string]any)
	if !ok {
		return ReportDefinition{}, reportFail("Invalid report")
	}
	kind, err := reportPick(body["kind"], []string{"table", "summary"}, "summary", "report type")
	if err != nil {
		return ReportDefinition{}, err
	}
	datePreset, err := reportPick(body["datePreset"], reportDatePresetList, "all", "date range")
	if err != nil {
		return ReportDefinition{}, err
	}
	dateFrom, err := reportText(body["dateFrom"], 10, "From date")
	if err != nil {
		return ReportDefinition{}, err
	}
	dateTo, err := reportText(body["dateTo"], 10, "To date")
	if err != nil {
		return ReportDefinition{}, err
	}
	if dateFrom != "" && !reportDatePattern.MatchString(dateFrom) {
		return ReportDefinition{}, reportFail("From date must be YYYY-MM-DD")
	}
	if dateTo != "" && !reportDatePattern.MatchString(dateTo) {
		return ReportDefinition{}, reportFail("To date must be YYYY-MM-DD")
	}
	rawBlocks, isList := body["blocks"].([]any)
	if !isList || len(rawBlocks) == 0 {
		return ReportDefinition{}, reportFail("Pick an Object for the report")
	}
	if len(rawBlocks) > maxReportBlocks {
		return ReportDefinition{}, reportFail("A report can combine at most 4 Objects")
	}
	if kind == "table" && len(rawBlocks) > 1 {
		return ReportDefinition{}, reportFail("A table report shows one Object: use a summary report to combine Objects")
	}
	blocks := make([]ReportBlock, 0, len(rawBlocks))
	for index, rawBlock := range rawBlocks {
		block, err := parseReportBlock(rawBlock, index, kind)
		if err != nil {
			return ReportDefinition{}, err
		}
		blocks = append(blocks, block)
	}
	acrossBucket, err := reportPick(body["acrossBucket"], reportBucketList, "", "column date grouping")
	if err != nil {
		return ReportDefinition{}, err
	}
	for _, block := range blocks {
		rows := []string{block.GroupBy, block.GroupBy2, block.GroupBy3}
		if rows[1] == "" && rows[2] == "" && block.Across == "" {
			continue
		}
		if len(blocks) > 1 {
			return ReportDefinition{}, reportFail("More row fields, or a Columns field, work with one Object: remove the other Objects first")
		}
		if rows[0] == "" && (rows[1] != "" || rows[2] != "") {
			return ReportDefinition{}, reportFail("Pick the first row field before the next one")
		}
		if rows[1] == "" && rows[2] != "" {
			return ReportDefinition{}, reportFail("Pick the second row field before the third one")
		}
		used := map[string]bool{}
		for _, path := range append(append([]string{}, rows...), block.Across) {
			if path == "" {
				continue
			}
			key := strings.ToLower(path)
			if used[key] {
				return ReportDefinition{}, reportFail("Each row and Columns field can be used once")
			}
			used[key] = true
		}
	}
	if acrossBucket != "" {
		hasAcross := false
		for _, block := range blocks {
			if block.Across != "" {
				hasAcross = true
			}
		}
		if !hasAcross {
			return ReportDefinition{}, reportFail("Pick a Columns field before grouping its dates")
		}
	}
	for _, block := range blocks {
		for _, filter := range block.Filters {
			if filter.Input == "" {
				continue
			}
			switch strings.ToLower(filter.Input) {
			case "from", "to", "datepreset":
				return ReportDefinition{}, reportFail(filter.Input + " is the date range input: give the filter another input name")
			}
		}
	}
	label, err := reportText(body["label"], 120, "Report label")
	if err != nil {
		return ReportDefinition{}, err
	}
	if label == "" {
		label = name
	}
	description, err := reportText(body["description"], 1000, "Description")
	if err != nil {
		return ReportDefinition{}, err
	}
	bucket, err := reportPick(body["bucket"], reportBucketList, "", "date grouping")
	if err != nil {
		return ReportDefinition{}, err
	}
	sortBy, err := reportText(body["sortBy"], 80, "Sort column")
	if err != nil {
		return ReportDefinition{}, err
	}
	sortDir, err := reportPick(body["sortDir"], []string{"asc", "desc"}, "asc", "sort order")
	if err != nil {
		return ReportDefinition{}, err
	}
	showAs, err := reportPick(body["showAs"], reportShowAsList, "table", "display")
	if err != nil {
		return ReportDefinition{}, err
	}
	subtotals, err := reportYesNo(body["subtotals"], true, "Subtotals")
	if err != nil {
		return ReportDefinition{}, err
	}
	showTotals, err := reportYesNo(body["showTotals"], true, "Totals")
	if err != nil {
		return ReportDefinition{}, err
	}
	return ReportDefinition{
		Name: name, Label: label, Description: description, Kind: kind,
		DatePreset: datePreset, DateFrom: dateFrom, DateTo: dateTo,
		Bucket: bucket, SortBy: sortBy, SortDir: sortDir, ShowAs: showAs,
		Blocks: blocks, AcrossBucket: acrossBucket,
		Subtotals: boolPointer(subtotals), ShowTotals: boolPointer(showTotals),
	}, nil
}

// --- parseFolderName / parseVisibility / parseShares ---

func parseReportFolderName(value any, allowBlank bool) (string, error) {
	if value == nil {
		return "", nil
	}
	text, ok := value.(string)
	if !ok {
		return "", reportFail("A folder name must be text")
	}
	name := strings.TrimSpace(text)
	if name == "" {
		if allowBlank {
			return "", nil
		}
		return "", reportFail("Give the folder a name")
	}
	if utf8.RuneCountInString(name) > reportFolderMaxLen || !reportFolderPattern.MatchString(name) {
		return "", reportFail("A folder name has 1 to 80 characters, without < or >")
	}
	return name, nil
}

func parseReportVisibility(value any) (string, error) {
	if value != "app" && value != "private" {
		return "", reportFail("Visibility is app or private")
	}
	return value.(string), nil
}

func parseReportShares(value any) ([]ReportShare, error) {
	list, ok := value.([]any)
	if !ok {
		return nil, reportFail("Invalid shares")
	}
	if len(list) > maxReportShares {
		return nil, reportFail("A report can be shared with at most 50 people, roles or permission sets")
	}
	seen := map[string]bool{}
	shares := []ReportShare{}
	for _, raw := range list {
		item, ok := raw.(map[string]any)
		if !ok {
			return nil, reportFail("Invalid share")
		}
		shareType, _ := item["type"].(string)
		if shareType != "user" && shareType != "role" && shareType != "permission_set" {
			return nil, reportFail("A share is with a user, a role or a permission set")
		}
		principal := ""
		if text, ok := item["principal"].(string); ok {
			principal = strings.TrimSpace(text)
		}
		valid := reportAPINamePattern.MatchString(principal)
		if shareType == "user" {
			valid = reportShareUUIDPattern.MatchString(principal)
		}
		if !valid {
			return nil, reportFail("Invalid " + strings.ReplaceAll(shareType, "_", " ") + ": " + principal)
		}
		access := "read"
		if item["access"] != nil {
			text, ok := item["access"].(string)
			if !ok || (text != "read" && text != "edit") {
				return nil, reportFail("Access is read or edit")
			}
			access = text
		}
		key := reportShareKey(shareType, principal)
		if seen[key] {
			return nil, reportFail("Shared twice with the same " +
				strings.ReplaceAll(shareType, "_", " ") + ": " + principal)
		}
		seen[key] = true
		if shareType == "user" {
			principal = strings.ToLower(principal)
		}
		shares = append(shares, ReportShare{Type: shareType, Principal: principal, Access: access})
	}
	return shares, nil
}

// --- access helpers ---

// reportAccessOf copies access(): the stored report and this
// person's level, found=false when there is no such report (a
// hidden report still counts as found here, as in main).
func (server *Server) reportAccessOf(ctx context.Context, session Session, appAPI, name string, rights reportRights) (ReportDefinition, string, bool, error) {
	definition, found, err := server.reportDefinition(ctx, session, appAPI, name)
	if err != nil || !found {
		return ReportDefinition{}, "", found, err
	}
	return definition, reportAccessLevel(rights, definition), true, nil
}

// requireReportEdit copies requireEdit(): hidden = 404 like
// missing, read-only = 403 with main's message.
func (server *Server) requireReportEdit(ctx context.Context, session Session, appAPI, name string, rights reportRights) (ReportDefinition, error) {
	definition, level, found, err := server.reportAccessOf(ctx, session, appAPI, name, rights)
	if err != nil {
		return ReportDefinition{}, err
	}
	if !found || level == "none" {
		return ReportDefinition{}, reportNotFound(name)
	}
	if level != "edit" {
		return ReportDefinition{}, reportPermissionFail("You can view report " + name + " but not change it")
	}
	return definition, nil
}

// reportEditsAny copies editsAny().
func (server *Server) reportEditsAny(ctx context.Context, session Session, appAPI string, rights reportRights) (bool, error) {
	if rights.manager {
		return true, nil
	}
	stored, err := server.reportRows(ctx, session, appAPI, "")
	if err != nil {
		return false, err
	}
	for _, entry := range stored {
		if reportAccessLevel(rights, entry.definition) == "edit" {
			return true, nil
		}
	}
	return false, nil
}

// requireReportBuilder copies requireBuilder().
func (server *Server) requireReportBuilder(ctx context.Context, session Session, appAPI string) (reportRights, error) {
	rights, err := server.reportRightsOf(ctx, session, appAPI)
	if err != nil {
		return reportRights{}, err
	}
	if !rights.creator {
		edits, err := server.reportEditsAny(ctx, session, appAPI, rights)
		if err != nil {
			return reportRights{}, err
		}
		if !edits {
			return reportRights{}, reportPermissionFail(
				"Only people who can create or edit reports of this app can do this")
		}
	}
	return rights, nil
}

func cloneReportDefinition(definition ReportDefinition) ReportDefinition {
	clone := definition
	clone.Blocks = make([]ReportBlock, len(definition.Blocks))
	for index, block := range definition.Blocks {
		clone.Blocks[index] = block
		clone.Blocks[index].Columns = append([]ReportColumn(nil), block.Columns...)
		clone.Blocks[index].Filters = append([]ReportFilter(nil), block.Filters...)
	}
	clone.Shares = append([]ReportShare(nil), definition.Shares...)
	if definition.Subtotals != nil {
		clone.Subtotals = boolPointer(*definition.Subtotals)
	}
	if definition.ShowTotals != nil {
		clone.ShowTotals = boolPointer(*definition.ShowTotals)
	}
	return clone
}

// --- storage writes ---

// reportFolderStoredName copies folderName(): the stored spelling,
// or 404 when there is no such folder.
func (server *Server) reportFolderStoredName(ctx context.Context, session Session, appAPI, name string) (string, error) {
	if !server.core.postgres() {
		for _, folder := range server.core.memory.reportFolders {
			if folder.TenantID == session.tenantID && folder.AppAPI == appAPI &&
				strings.EqualFold(folder.Name, name) {
				return folder.Name, nil
			}
		}
		return "", &Error{Code: CodeNotFound, Message: "Folder " + name + " not found in this app"}
	}
	rows, err := server.core.querierFor(ctx).query(ctx,
		`SELECT name FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3)`,
		session.tenantID, appAPI, name)
	if err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", &Error{Code: CodeNotFound, Message: "Folder " + name + " not found in this app"}
	}
	return rowString(rows[0], "name"), nil
}

// saveReport copies AppReportService.save(): expectedVersion stops
// a save over someone else's newer one; a new report belongs to
// the person who saves it and goes in folder (blank = unfiled).
func (server *Server) saveReport(ctx context.Context, session Session, appAPI, name string, raw any, definition ReportDefinition) (ReportDefinition, error) {
	body := reportBodyMap(raw)
	var expected *int
	if value, present := body["expectedVersion"]; present && value != nil {
		number, ok := value.(float64)
		if !ok || number != math.Trunc(number) || number < 0 {
			return ReportDefinition{}, reportFail("Invalid report version")
		}
		version := int(number)
		expected = &version
	}
	folder, err := parseReportFolderName(body["folder"], true)
	if err != nil {
		return ReportDefinition{}, err
	}
	err = server.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		txServer := *server
		txServer.core = txCore
		txServer.services = txCore.buildServices()
		if txCore.postgres() {
			return txServer.saveReportPostgres(ctx, session, appAPI, name, definition, expected, folder)
		}
		return txServer.saveReportMemory(session, appAPI, name, definition, expected, folder)
	})
	if err != nil {
		return ReportDefinition{}, err
	}
	saved, found, err := server.reportDefinition(ctx, session, appAPI, name)
	if err != nil {
		return ReportDefinition{}, err
	}
	if !found {
		return ReportDefinition{}, reportNotFound(name)
	}
	return saved, nil
}

func (server *Server) saveReportPostgres(ctx context.Context, session Session, appAPI, name string, definition ReportDefinition, expected *int, folder string) error {
	querier := server.core.querierFor(ctx)
	existing, err := querier.query(ctx,
		`SELECT name,version FROM md_app_reports
		 WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3) FOR UPDATE`,
		session.tenantID, appAPI, name)
	if err != nil {
		return err
	}
	oldVersion := 0
	stored := definition.Name
	if len(existing) > 0 {
		oldVersion = int(rowInt(existing[0], "version"))
		stored = rowString(existing[0], "name")
	}
	if expected != nil && oldVersion != *expected {
		return reportFail("Report " + name + " was changed by someone else: open it again to see their change")
	}
	if len(existing) == 0 {
		count, err := querier.query(ctx,
			`SELECT count(*) AS n FROM md_app_reports WHERE tenant_id=$1 AND app_api=$2`,
			session.tenantID, appAPI)
		if err != nil {
			return err
		}
		if len(count) > 0 && rowInt(count[0], "n") >= maxReportsPerApp {
			return reportFail("An app can have at most 500 reports")
		}
	}
	values := []any{session.tenantID, appAPI, stored, definition.Label, definition.Description,
		definition.Kind, definition.DatePreset, definition.DateFrom, definition.DateTo,
		definition.Bucket, definition.SortBy, definition.SortDir, definition.ShowAs, session.userID,
		definition.AcrossBucket, definition.subtotals(), definition.showTotals()}
	if len(existing) > 0 {
		if _, err := querier.exec(ctx, `UPDATE md_app_reports SET label=$4,description=$5,kind=$6,date_preset=$7,date_from=$8,date_to=$9,
		 bucket=$10,sort_by=$11,sort_dir=$12,show_as=$13,version=version+1,updated_by=NULLIF($14,'')::uuid,updated_at=now(),
		 across_bucket=$15,subtotals=$16,show_totals=$17
		 WHERE tenant_id=$1 AND app_api=$2 AND name=$3`, values...); err != nil {
			return err
		}
	} else {
		storedFolder := ""
		if folder != "" {
			if storedFolder, err = server.reportFolderStoredName(ctx, session, appAPI, folder); err != nil {
				return err
			}
		}
		if _, err := querier.exec(ctx, `INSERT INTO md_app_reports(tenant_id,app_api,name,label,description,kind,date_preset,date_from,date_to,
		 bucket,sort_by,sort_dir,show_as,updated_by,across_bucket,subtotals,show_totals,owner_id,folder)
		 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NULLIF($14,'')::uuid,$15,$16,$17,NULLIF($14,'')::uuid,$18)`,
			append(values, storedFolder)...); err != nil {
			return err
		}
	}
	// Blocks, columns and filters are written again as a whole.
	if err := dropReportParts(ctx, querier, session, appAPI, stored, "md_app_report_blocks"); err != nil {
		return err
	}
	for blockNo, block := range definition.Blocks {
		if _, err := querier.exec(ctx, `INSERT INTO md_app_report_blocks(tenant_id,app_api,report_name,block_no,object_api,label,date_field,group_by,
		 group_by_2,group_by_3,across) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
			session.tenantID, appAPI, stored, blockNo, block.Object, block.Label,
			block.DateField, block.GroupBy, block.GroupBy2, block.GroupBy3, block.Across); err != nil {
			return err
		}
		for position, column := range block.Columns {
			if _, err := querier.exec(ctx, `INSERT INTO md_app_report_columns(tenant_id,app_api,report_name,block_no,position,field_path,summary,label)
			 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
				session.tenantID, appAPI, stored, blockNo, position, column.Field, column.Summary, column.Label); err != nil {
				return err
			}
		}
		for position, filter := range block.Filters {
			if _, err := querier.exec(ctx, `INSERT INTO md_app_report_filters(tenant_id,app_api,report_name,block_no,position,field_path,operator,value,input_name)
			 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
				session.tenantID, appAPI, stored, blockNo, position, filter.Field, filter.Operator, filter.Value, filter.Input); err != nil {
				return err
			}
		}
	}
	return nil
}

func (server *Server) saveReportMemory(session Session, appAPI, name string, definition ReportDefinition, expected *int, folder string) error {
	memory := server.core.memory
	memory.mu.Lock()
	defer memory.mu.Unlock()
	index := -1
	for at, existing := range memory.reports {
		if existing.TenantID == session.tenantID && existing.AppAPI == appAPI &&
			strings.EqualFold(existing.Name, name) {
			index = at
			break
		}
	}
	oldVersion := 0
	if index >= 0 {
		oldVersion = normalizedReport(memory.reports[index]).Version
	}
	if expected != nil && oldVersion != *expected {
		return reportFail("Report " + name + " was changed by someone else: open it again to see their change")
	}
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	if index >= 0 {
		old := memory.reports[index]
		definition.Name = old.Name
		definition.TenantID, definition.AppAPI = session.tenantID, appAPI
		definition.Version = oldVersion + 1
		definition.UpdatedAt = now
		definition.Folder, definition.Visibility = old.Folder, old.Visibility
		definition.OwnerID, definition.OwnerName = old.OwnerID, old.OwnerName
		definition.Shares = old.Shares
		memory.reports[index] = cloneReportDefinition(definition)
		return nil
	}
	count := 0
	for _, existing := range memory.reports {
		if existing.TenantID == session.tenantID && existing.AppAPI == appAPI {
			count++
		}
	}
	if count >= maxReportsPerApp {
		return reportFail("An app can have at most 500 reports")
	}
	storedFolder := ""
	if folder != "" {
		found := false
		for _, entry := range memory.reportFolders {
			if entry.TenantID == session.tenantID && entry.AppAPI == appAPI &&
				strings.EqualFold(entry.Name, folder) {
				storedFolder, found = entry.Name, true
			}
		}
		if !found {
			return &Error{Code: CodeNotFound, Message: "Folder " + folder + " not found in this app"}
		}
	}
	definition.TenantID, definition.AppAPI = session.tenantID, appAPI
	definition.Version = 1
	definition.UpdatedAt = now
	definition.Folder = storedFolder
	definition.Visibility = "app"
	definition.OwnerID = session.userID
	definition.OwnerName = session.displayName
	if definition.OwnerName == "" {
		definition.OwnerName = session.email
	}
	memory.reports = append(memory.reports, cloneReportDefinition(definition))
	return nil
}

// dropReportParts: the platform's database drops the columns and filters with
// their blocks; a till's has no such links between its tables (tillsync.go).
func dropReportParts(ctx context.Context, tx querier, session Session, appAPI, name string, tables ...string) error {
	for _, table := range append([]string{"md_app_report_columns", "md_app_report_filters"}, tables...) {
		if _, err := tx.exec(ctx, `DELETE FROM `+table+` WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3`,
			session.tenantID, appAPI, name); err != nil {
			return err
		}
	}
	return nil
}

func (server *Server) removeReport(ctx context.Context, session Session, appAPI, storedName string) error {
	if server.core.postgres() {
		return server.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
			querier := txCore.querierFor(ctx)
			if err := dropReportParts(ctx, querier, session, appAPI, storedName, "md_app_report_blocks", "md_app_report_shares"); err != nil {
				return err
			}
			_, err := querier.exec(ctx,
				`DELETE FROM md_app_reports WHERE tenant_id=$1 AND app_api=$2 AND lower(name)=lower($3)`,
				session.tenantID, appAPI, storedName)
			return err
		})
	}
	memory := server.core.memory
	memory.mu.Lock()
	defer memory.mu.Unlock()
	for index, existing := range memory.reports {
		if existing.TenantID == session.tenantID && existing.AppAPI == appAPI &&
			strings.EqualFold(existing.Name, storedName) {
			memory.reports = append(memory.reports[:index], memory.reports[index+1:]...)
			break
		}
	}
	return nil
}

// --- folders ---

func (server *Server) createReportFolder(ctx context.Context, session Session, appAPI string, raw any) (string, error) {
	name, err := parseReportFolderName(raw, false)
	if err != nil {
		return "", err
	}
	err = server.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		if txCore.postgres() {
			querier := txCore.querierFor(ctx)
			rows, err := querier.query(ctx,
				`SELECT count(*) AS n,count(*) FILTER (WHERE lower(name)=lower($3)) AS same
				 FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2`,
				session.tenantID, appAPI, name)
			if err != nil {
				return err
			}
			if len(rows) > 0 && rowInt(rows[0], "same") > 0 {
				return reportFail("There is already a folder called " + name)
			}
			if len(rows) > 0 && rowInt(rows[0], "n") >= maxReportFolders {
				return reportFail("An app can have at most 100 report folders")
			}
			_, err = querier.exec(ctx,
				`INSERT INTO md_app_report_folders(tenant_id,app_api,name,created_by)
				 VALUES($1,$2,$3,NULLIF($4,'')::uuid)`,
				session.tenantID, appAPI, name, session.userID)
			return err
		}
		memory := txCore.memory
		memory.mu.Lock()
		defer memory.mu.Unlock()
		count := 0
		for _, folder := range memory.reportFolders {
			if folder.TenantID != session.tenantID || folder.AppAPI != appAPI {
				continue
			}
			count++
			if strings.EqualFold(folder.Name, name) {
				return reportFail("There is already a folder called " + name)
			}
		}
		if count >= maxReportFolders {
			return reportFail("An app can have at most 100 report folders")
		}
		memory.reportFolders = append(memory.reportFolders,
			MemoryReportFolder{TenantID: session.tenantID, AppAPI: appAPI, Name: name})
		return nil
	})
	return name, err
}

func (server *Server) deleteReportFolder(ctx context.Context, session Session, appAPI string, raw any) error {
	parsed, err := parseReportFolderName(raw, false)
	if err != nil {
		return err
	}
	name, err := server.reportFolderStoredName(ctx, session, appAPI, parsed)
	if err != nil {
		return err
	}
	return server.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		if txCore.postgres() {
			querier := txCore.querierFor(ctx)
			if _, err := querier.exec(ctx,
				`UPDATE md_app_reports SET folder='' WHERE tenant_id=$1 AND app_api=$2 AND lower(folder)=lower($3)`,
				session.tenantID, appAPI, name); err != nil {
				return err
			}
			_, err := querier.exec(ctx,
				`DELETE FROM md_app_report_folders WHERE tenant_id=$1 AND app_api=$2 AND name=$3`,
				session.tenantID, appAPI, name)
			return err
		}
		memory := txCore.memory
		memory.mu.Lock()
		defer memory.mu.Unlock()
		for index := range memory.reports {
			report := &memory.reports[index]
			if report.TenantID == session.tenantID && report.AppAPI == appAPI &&
				strings.EqualFold(report.Folder, name) {
				report.Folder = ""
			}
		}
		for index, folder := range memory.reportFolders {
			if folder.TenantID == session.tenantID && folder.AppAPI == appAPI && folder.Name == name {
				memory.reportFolders = append(memory.reportFolders[:index], memory.reportFolders[index+1:]...)
				break
			}
		}
		return nil
	})
}

func (server *Server) moveReportToFolder(ctx context.Context, session Session, appAPI, storedName string, raw any) (string, error) {
	requested, err := parseReportFolderName(raw, true)
	if err != nil {
		return "", err
	}
	folder := ""
	if requested != "" {
		if folder, err = server.reportFolderStoredName(ctx, session, appAPI, requested); err != nil {
			return "", err
		}
	}
	if server.core.postgres() {
		_, err := server.core.querierFor(ctx).exec(ctx,
			`UPDATE md_app_reports SET folder=$4 WHERE tenant_id=$1 AND app_api=$2 AND name=$3`,
			session.tenantID, appAPI, storedName, folder)
		return folder, err
	}
	memory := server.core.memory
	memory.mu.Lock()
	defer memory.mu.Unlock()
	for index := range memory.reports {
		report := &memory.reports[index]
		if report.TenantID == session.tenantID && report.AppAPI == appAPI && report.Name == storedName {
			report.Folder = folder
		}
	}
	return folder, nil
}

// --- sharing and owner ---

type reportSharing struct {
	Visibility string        `json:"visibility"`
	OwnerID    string        `json:"ownerId"`
	OwnerName  string        `json:"ownerName"`
	Shares     []ReportShare `json:"shares"`
}

func sharingOf(definition ReportDefinition) reportSharing {
	shares := definition.Shares
	if shares == nil {
		shares = []ReportShare{}
	}
	visibility := definition.Visibility
	if visibility != "private" {
		visibility = "app"
	}
	return reportSharing{
		Visibility: visibility, OwnerID: definition.OwnerID,
		OwnerName: definition.OwnerName, Shares: shares,
	}
}

func (server *Server) reportSharingOf(ctx context.Context, session Session, appAPI, name string) (reportSharing, error) {
	definition, found, err := server.reportDefinition(ctx, session, appAPI, name)
	if err != nil {
		return reportSharing{}, err
	}
	if !found {
		return reportSharing{}, reportNotFound(name)
	}
	return sharingOf(definition), nil
}

// checkReportPrincipals copies checkPrincipals(): every user, role
// and permission set named must exist in the tenant.
func (server *Server) checkReportPrincipals(ctx context.Context, session Session, shares []ReportShare) error {
	if server.core.postgres() {
		of := func(shareType string) []string {
			names := []string{}
			for _, share := range shares {
				if share.Type == shareType {
					names = append(names, share.Principal)
				}
			}
			return names
		}
		rows, err := server.core.querierFor(ctx).query(ctx,
			`SELECT 'user' AS kind,id::text AS key FROM md_users WHERE tenant_id=$1 AND enabled AND id::text=ANY($2::text[])
			 UNION ALL SELECT 'role',api_name FROM md_roles WHERE tenant_id=$1 AND api_name=ANY($3::text[])
			 UNION ALL SELECT 'permission_set',api_name FROM md_permission_sets WHERE tenant_id=$1 AND api_name=ANY($4::text[])`,
			session.tenantID, of("user"), of("role"), of("permission_set"))
		if err != nil {
			return err
		}
		known := map[string]bool{}
		for _, row := range rows {
			known[reportShareKey(rowString(row, "kind"), rowString(row, "key"))] = true
		}
		for _, share := range shares {
			if !known[reportShareKey(share.Type, share.Principal)] {
				return reportFail("No " + strings.ReplaceAll(share.Type, "_", " ") + " " + share.Principal + " in this tenant")
			}
		}
		return nil
	}
	known := map[string]bool{}
	for key := range server.core.memory.users {
		tenant, user, found := strings.Cut(key, "/")
		if found && tenant == session.tenantID {
			known[reportShareKey("user", user)] = true
		}
	}
	for _, pkg := range server.core.tenantPackages(session) {
		for _, role := range pkg.permissions.Roles {
			known[reportShareKey("role", role.Name)] = true
		}
	}
	for _, roles := range server.core.memory.rolesByUser {
		for _, role := range roles {
			known[reportShareKey("role", role)] = true
		}
	}
	for _, keys := range server.core.memory.reportPrincipals {
		for _, key := range keys {
			known[key] = true
		}
	}
	for _, share := range shares {
		if !known[reportShareKey(share.Type, share.Principal)] {
			return reportFail("No " + strings.ReplaceAll(share.Type, "_", " ") + " " + share.Principal + " in this tenant")
		}
	}
	return nil
}

func (server *Server) setReportSharing(ctx context.Context, session Session, appAPI, storedName string, raw any) (reportSharing, error) {
	input := reportBodyMap(raw)
	visibility, err := parseReportVisibility(input["visibility"])
	if err != nil {
		return reportSharing{}, err
	}
	sharesRaw := input["shares"]
	if sharesRaw == nil {
		sharesRaw = []any{}
	}
	shares, err := parseReportShares(sharesRaw)
	if err != nil {
		return reportSharing{}, err
	}
	if err := server.checkReportPrincipals(ctx, session, shares); err != nil {
		return reportSharing{}, err
	}
	err = server.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		if txCore.postgres() {
			querier := txCore.querierFor(ctx)
			if _, err := querier.exec(ctx,
				`UPDATE md_app_reports SET visibility=$4 WHERE tenant_id=$1 AND app_api=$2 AND name=$3`,
				session.tenantID, appAPI, storedName, visibility); err != nil {
				return err
			}
			if _, err := querier.exec(ctx,
				`DELETE FROM md_app_report_shares WHERE tenant_id=$1 AND app_api=$2 AND report_name=$3`,
				session.tenantID, appAPI, storedName); err != nil {
				return err
			}
			for _, share := range shares {
				if _, err := querier.exec(ctx,
					`INSERT INTO md_app_report_shares(tenant_id,app_api,report_name,principal_type,principal,access)
					 VALUES($1,$2,$3,$4,$5,$6)`,
					session.tenantID, appAPI, storedName, share.Type, share.Principal, share.Access); err != nil {
					return err
				}
			}
			return nil
		}
		memory := txCore.memory
		memory.mu.Lock()
		defer memory.mu.Unlock()
		for index := range memory.reports {
			report := &memory.reports[index]
			if report.TenantID == session.tenantID && report.AppAPI == appAPI && report.Name == storedName {
				report.Visibility = visibility
				report.Shares = append([]ReportShare(nil), shares...)
			}
		}
		return nil
	})
	if err != nil {
		return reportSharing{}, err
	}
	return server.reportSharingOf(ctx, session, appAPI, storedName)
}

func (server *Server) setReportOwner(ctx context.Context, session Session, appAPI, storedName string, raw any) (reportSharing, error) {
	userID := ""
	if text, ok := raw.(string); ok {
		userID = strings.ToLower(strings.TrimSpace(text))
	}
	if !reportOwnerPattern.MatchString(userID) {
		return reportSharing{}, reportFail("Pick the new owner")
	}
	if server.core.postgres() {
		rows, err := server.core.querierFor(ctx).query(ctx,
			`SELECT id FROM md_users WHERE tenant_id=$1 AND enabled AND id::text=$2`,
			session.tenantID, userID)
		if err != nil {
			return reportSharing{}, err
		}
		if len(rows) == 0 {
			return reportSharing{}, reportFail("That user is not in this tenant")
		}
		if _, err := server.core.querierFor(ctx).exec(ctx,
			`UPDATE md_app_reports SET owner_id=$4::uuid WHERE tenant_id=$1 AND app_api=$2 AND name=$3`,
			session.tenantID, appAPI, storedName, userID); err != nil {
			return reportSharing{}, err
		}
		return server.reportSharingOf(ctx, session, appAPI, storedName)
	}
	owner, found := server.core.memory.users[session.tenantID+"/"+userID]
	if !found {
		// Memory user ids need not be UUIDs; match case-insensitively.
		for key, user := range server.core.memory.users {
			tenant, id, cut := strings.Cut(key, "/")
			if cut && tenant == session.tenantID && strings.EqualFold(id, userID) {
				owner, found = user, true
			}
		}
	}
	if !found {
		return reportSharing{}, reportFail("That user is not in this tenant")
	}
	memory := server.core.memory
	memory.mu.Lock()
	for index := range memory.reports {
		report := &memory.reports[index]
		if report.TenantID == session.tenantID && report.AppAPI == appAPI && report.Name == storedName {
			report.OwnerID = owner.UserID
			report.OwnerName = owner.DisplayName
			if report.OwnerName == "" {
				report.OwnerName = owner.Email
			}
		}
	}
	memory.mu.Unlock()
	return server.reportSharingOf(ctx, session, appAPI, storedName)
}

// reportPrincipals copies principals(): users, roles and
// permission sets a report can be shared with.
func (server *Server) reportPrincipals(ctx context.Context, session Session) (map[string]any, error) {
	type principal struct {
		ID      string `json:"id,omitempty"`
		APIName string `json:"apiName,omitempty"`
		Name    string `json:"name,omitempty"`
		Label   string `json:"label,omitempty"`
	}
	users, roles, sets := []principal{}, []principal{}, []principal{}
	if server.core.postgres() {
		querier := server.core.querierFor(ctx)
		userRows, err := querier.query(ctx,
			`SELECT id::text AS id,COALESCE(NULLIF(display_name,''),email) AS name FROM md_users
			 WHERE tenant_id=$1 AND enabled AND user_type='internal'
			 ORDER BY lower(COALESCE(NULLIF(display_name,''),email)) LIMIT 1000`, session.tenantID)
		if err != nil {
			return nil, err
		}
		for _, row := range userRows {
			users = append(users, principal{ID: rowString(row, "id"), Name: rowString(row, "name")})
		}
		roleRows, err := querier.query(ctx,
			`SELECT api_name,label FROM md_roles WHERE tenant_id=$1 ORDER BY lower(label)`, session.tenantID)
		if err != nil {
			return nil, err
		}
		for _, row := range roleRows {
			roles = append(roles, principal{APIName: rowString(row, "api_name"), Label: rowString(row, "label")})
		}
		setRows, err := querier.query(ctx,
			`SELECT api_name,COALESCE(NULLIF(label,''),api_name) AS label
			 FROM md_permission_sets WHERE tenant_id=$1 ORDER BY lower(COALESCE(NULLIF(label,''),api_name))`,
			session.tenantID)
		if err != nil {
			return nil, err
		}
		for _, row := range setRows {
			sets = append(sets, principal{APIName: rowString(row, "api_name"), Label: rowString(row, "label")})
		}
		return map[string]any{"users": users, "roles": roles, "permissionSets": sets}, nil
	}
	for key, user := range server.core.memory.users {
		tenant, _, cut := strings.Cut(key, "/")
		if !cut || tenant != session.tenantID || user.Guest {
			continue
		}
		name := user.DisplayName
		if name == "" {
			name = user.Email
		}
		users = append(users, principal{ID: user.UserID, Name: name})
	}
	sort.Slice(users, func(i, j int) bool { return strings.ToLower(users[i].Name) < strings.ToLower(users[j].Name) })
	if len(users) > 1000 {
		users = users[:1000]
	}
	roleSeen := map[string]bool{}
	for _, pkg := range server.core.tenantPackages(session) {
		for _, role := range pkg.permissions.Roles {
			if !roleSeen[role.Name] {
				roleSeen[role.Name] = true
				roles = append(roles, principal{APIName: role.Name, Label: role.Name})
			}
		}
	}
	sort.Slice(roles, func(i, j int) bool { return strings.ToLower(roles[i].Label) < strings.ToLower(roles[j].Label) })
	setSeen := map[string]bool{}
	for _, keys := range server.core.memory.reportPrincipals {
		for _, key := range keys {
			if name, cut := strings.CutPrefix(key, "permission_set:"); cut && !setSeen[name] {
				setSeen[name] = true
				sets = append(sets, principal{APIName: name, Label: name})
			}
		}
	}
	sort.Slice(sets, func(i, j int) bool { return strings.ToLower(sets[i].Label) < strings.ToLower(sets[j].Label) })
	return map[string]any{"users": users, "roles": roles, "permissionSets": sets}, nil
}

// --- catalog ---

type reportCatalogField struct {
	APIName  string `json:"apiName"`
	Label    string `json:"label"`
	DataType string `json:"dataType"`
	Lookup   string `json:"lookup,omitempty"`
}

type reportCatalogObject struct {
	APIName string               `json:"apiName"`
	Label   string               `json:"label"`
	Fields  []reportCatalogField `json:"fields"`
}

// reportTypeWords are the main server's names of the field types (object-definition.ts).
var reportTypeWords = map[string]string{
	"text": "Text", "number": "Number", "boolean": "Checkbox", "date": "Date", "datetime": "Date/Time", "time": "Time",
	"reference": "Lookup", "email": "Email", "phone": "Phone", "url": "URL", "image": "Image", "file": "File", "picklist": "Picklist",
	"multipicklist": "Multi-Select Picklist", "textarea": "Text Area", "longtext": "Long Text Area",
	"richtext": "Rich Text Area", "encryptedtext": "Text (Encrypted)", "currency": "Currency", "percent": "Percent", "formula": "Formula",
	"geolocation": "Geolocation", "address": "Address", "rollup": "Roll-Up Summary", "autonumber": "AutoNumber",
}

func reportTypeWord(row map[string]any) string {
	kind := rowString(row, "data_type")
	word := reportTypeWords[kind]
	switch {
	case kind == "formula":
		if of := rowString(row, "formula_return_type"); of != "" {
			return "Formula(" + of + ")"
		}
		return "Formula(Text)"
	case kind == "text" && rowInt(row, "max_length") > 0:
		return fmt.Sprintf("Text(%d)", rowInt(row, "max_length"))
	case listCasts[kind] == "numeric" && word != "" && row["precision"] != nil:
		return fmt.Sprintf("%s(%d, %d)", word, rowInt(row, "precision"), rowInt(row, "scale"))
	case word == "":
		return kind
	}
	return word
}

// reportCatalogObjects lists every Object with its fields: Postgres
// md_object_definitions/md_field_definitions (main definitions.list),
// or the package schema in memory mode.
func (server *Server) reportCatalogObjects(ctx context.Context, session Session) ([]reportCatalogObject, error) {
	objects := []reportCatalogObject{}
	if server.core.postgres() {
		querier := server.core.querierFor(ctx)
		objectRows, err := querier.query(ctx,
			`SELECT api_name,label FROM md_object_definitions
			 WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY api_name`,
			session.tenantID)
		if err != nil {
			return nil, err
		}
		fieldRows, err := querier.query(ctx,
			`SELECT object_api,api_name,label,data_type,related_object,max_length,precision,scale,formula_return_type FROM md_field_definitions
			 WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY object_api,api_name`,
			session.tenantID)
		if err != nil {
			return nil, err
		}
		byObject := map[string]int{}
		for _, row := range objectRows {
			label := rowString(row, "label")
			if label == "" {
				label = rowString(row, "api_name")
			}
			byObject[rowString(row, "api_name")] = len(objects)
			objects = append(objects, reportCatalogObject{
				APIName: rowString(row, "api_name"), Label: label, Fields: []reportCatalogField{},
			})
		}
		for _, row := range fieldRows {
			index, ok := byObject[rowString(row, "object_api")]
			if !ok {
				continue
			}
			label := rowString(row, "label")
			if label == "" {
				label = rowString(row, "api_name")
			}
			objects[index].Fields = append(objects[index].Fields, reportCatalogField{
				APIName: rowString(row, "api_name"), Label: label,
				DataType: reportTypeWord(row), Lookup: rowString(row, "related_object"),
			})
		}
		return objects, nil
	}
	seen := map[string]bool{}
	for _, pkg := range server.core.tenantPackages(session) {
		names := make([]string, 0, len(pkg.data.Schema.Objects))
		for name := range pkg.data.Schema.Objects {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			if seen[strings.ToLower(name)] {
				continue
			}
			seen[strings.ToLower(name)] = true
			schema := pkg.data.Schema.Objects[name]
			object := reportCatalogObject{APIName: name, Label: name, Fields: []reportCatalogField{}}
			fieldSeen := map[string]bool{}
			for _, definition := range schema.FieldDefinitions {
				if definition.APIName == "" || fieldSeen[definition.APIName] {
					continue
				}
				fieldSeen[definition.APIName] = true
				label := definition.Label
				if label == "" {
					label = definition.APIName
				}
				object.Fields = append(object.Fields, reportCatalogField{
					APIName: definition.APIName, Label: label,
					DataType: definition.DataType, Lookup: definition.RelatedObject,
				})
			}
			for _, fieldName := range schema.Fields {
				if !fieldSeen[fieldName] {
					fieldSeen[fieldName] = true
					object.Fields = append(object.Fields, reportCatalogField{
						APIName: fieldName, Label: fieldName, DataType: "text",
					})
				}
			}
			objects = append(objects, object)
		}
	}
	return objects, nil
}

// --- HTTP handlers ---

func (server *Server) handleReportSave(writer http.ResponseWriter, request *http.Request, session Session) {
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
	rights, err := server.reportRightsOf(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	_, _, found, err := server.reportAccessOf(request.Context(), session, appAPI, name, rights)
	if err != nil {
		writeError(writer, err)
		return
	}
	if found {
		if _, err := server.requireReportEdit(request.Context(), session, appAPI, name, rights); err != nil {
			writeError(writer, err)
			return
		}
	} else if !rights.creator {
		writeError(writer, reportPermissionFail(
			"Only people who manage this app, or have the ManageReports or CreateReports permission, can make reports"))
		return
	}
	raw, err := readReportBody(request)
	if err != nil {
		writeError(writer, err)
		return
	}
	// Field paths are checked against the Objects now, so a typo is
	// found at Save (main runs the definition with limit 1 first).
	definition, err := parseReportDefinition(raw, name)
	if err == nil {
		_, err = server.runReport(request.Context(), session, definition, nil, "UTC", 1)
	}
	var saved ReportDefinition
	if err == nil {
		saved, err = server.saveReport(request.Context(), session, appAPI, name, raw, definition)
	}
	if err != nil {
		writeError(writer, friendlyReportError(err))
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"report": saved, "inputs": reportInputs(saved), "canEdit": true,
	})
}

func (server *Server) handleReportDelete(writer http.ResponseWriter, request *http.Request, session Session) {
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
	rights, err := server.reportRightsOf(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, err := server.requireReportEdit(request.Context(), session, appAPI, name, rights)
	if err != nil {
		writeError(writer, err)
		return
	}
	if err := server.removeReport(request.Context(), session, appAPI, definition.Name); err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"deleted": true})
}

func (server *Server) handleReportFolderMove(writer http.ResponseWriter, request *http.Request, session Session) {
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
	rights, err := server.reportRightsOf(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, err := server.requireReportEdit(request.Context(), session, appAPI, name, rights)
	if err != nil {
		writeError(writer, err)
		return
	}
	raw, err := readReportBody(request)
	if err != nil {
		writeError(writer, err)
		return
	}
	folder, err := server.moveReportToFolder(request.Context(), session, appAPI,
		definition.Name, reportBodyMap(raw)["folder"])
	if err != nil {
		writeError(writer, friendlyReportError(err))
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"folder": folder})
}

func (server *Server) handleReportAccessGet(writer http.ResponseWriter, request *http.Request, session Session) {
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
	rights, err := server.reportRightsOf(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, err := server.requireReportEdit(request.Context(), session, appAPI, name, rights)
	if err != nil {
		writeError(writer, err)
		return
	}
	sharing, err := server.reportSharingOf(request.Context(), session, appAPI, definition.Name)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, sharing)
}

func (server *Server) handleReportAccessPut(writer http.ResponseWriter, request *http.Request, session Session) {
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
	rights, err := server.reportRightsOf(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, err := server.requireReportEdit(request.Context(), session, appAPI, name, rights)
	if err != nil {
		writeError(writer, err)
		return
	}
	raw, err := readReportBody(request)
	if err != nil {
		writeError(writer, err)
		return
	}
	sharing, err := server.setReportSharing(request.Context(), session, appAPI, definition.Name, raw)
	if err != nil {
		writeError(writer, friendlyReportError(err))
		return
	}
	writeJSON(writer, http.StatusOK, sharing)
}

func (server *Server) handleReportOwnerPut(writer http.ResponseWriter, request *http.Request, session Session) {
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
	rights, err := server.reportRightsOf(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, level, found, err := server.reportAccessOf(request.Context(), session, appAPI, name, rights)
	if err != nil {
		writeError(writer, err)
		return
	}
	if !found || level == "none" {
		writeError(writer, reportNotFound(name))
		return
	}
	if !rights.manager && !strings.EqualFold(definition.OwnerID, session.userID) {
		writeError(writer, reportPermissionFail(
			"Only the owner or people who manage reports can give this report to someone else"))
		return
	}
	raw, err := readReportBody(request)
	if err != nil {
		writeError(writer, err)
		return
	}
	sharing, err := server.setReportOwner(request.Context(), session, appAPI,
		definition.Name, reportBodyMap(raw)["ownerId"])
	if err != nil {
		writeError(writer, friendlyReportError(err))
		return
	}
	writeJSON(writer, http.StatusOK, sharing)
}

func (server *Server) handleReportFolderCreate(writer http.ResponseWriter, request *http.Request, session Session) {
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
	if !rights.creator {
		writeError(writer, reportPermissionFail("Only people who can create reports can add folders"))
		return
	}
	raw, err := readReportBody(request)
	if err != nil {
		writeError(writer, err)
		return
	}
	folder, err := server.createReportFolder(request.Context(), session, appAPI, reportBodyMap(raw)["name"])
	if err != nil {
		writeError(writer, friendlyReportError(err))
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"folder": folder})
}

func (server *Server) handleReportFolderDelete(writer http.ResponseWriter, request *http.Request, session Session) {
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
	if !rights.manager {
		writeError(writer, reportPermissionFail("Only people who manage reports can delete folders"))
		return
	}
	folder := request.PathValue("folder")
	if unescaped, err := url.PathUnescape(folder); err == nil {
		folder = unescaped
	}
	if err := server.deleteReportFolder(request.Context(), session, appAPI, folder); err != nil {
		writeError(writer, friendlyReportError(err))
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"deleted": true})
}

func (server *Server) handleReportPrincipals(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	if _, err := server.requireReportBuilder(request.Context(), session, appAPI); err != nil {
		writeError(writer, err)
		return
	}
	principals, err := server.reportPrincipals(request.Context(), session)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, principals)
}

func (server *Server) handleReportPreview(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	if _, err := server.requireReportBuilder(request.Context(), session, appAPI); err != nil {
		writeError(writer, err)
		return
	}
	raw, err := readReportBody(request)
	if err != nil {
		writeError(writer, err)
		return
	}
	body := reportBodyMap(raw)
	name := "Preview"
	if text, ok := body["name"].(string); ok && reportNamePattern.MatchString(text) {
		name = text
	}
	// Main timeZoneOf: blank is UTC, a non-text or unknown zone is invalid.
	timeZoneValue, isText := body["timeZone"].(string)
	if body["timeZone"] != nil && !isText {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid time zone"})
		return
	}
	timeZone, err := reportTimeZoneOf(timeZoneValue)
	if err != nil {
		writeError(writer, err)
		return
	}
	definition, err := parseReportDefinition(body["report"], name)
	var result *ReportResult
	if err == nil {
		inputs, _ := body["inputs"].(map[string]any)
		result, err = server.runReport(request.Context(), session, definition, inputs, timeZone, reportScreenRows)
	}
	if err != nil {
		writeError(writer, friendlyReportError(err))
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"result": result})
}

func (server *Server) handleReportCatalog(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI, err := reportAppOf(request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	if _, err := server.requireReportBuilder(request.Context(), session, appAPI); err != nil {
		writeError(writer, err)
		return
	}
	objects, err := server.reportCatalogObjects(request.Context(), session)
	if err != nil {
		writeError(writer, err)
		return
	}
	objectChecks := make([]PermissionCheck, len(objects))
	for index, object := range objects {
		objectChecks[index] = PermissionCheck{Resource: object.APIName, Action: PermissionRead}
	}
	readable, err := server.services.Permissions.AllowedMany(request.Context(), session, objectChecks)
	if err != nil {
		writeError(writer, err)
		return
	}
	visible := []reportCatalogObject{}
	for index, object := range objects {
		if readable[objectChecks[index]] {
			visible = append(visible, object)
		}
	}
	var fieldChecks []PermissionCheck
	for _, object := range visible {
		for _, field := range object.Fields {
			fieldChecks = append(fieldChecks, PermissionCheck{
				Resource: object.APIName + "." + field.APIName, Action: PermissionRead,
			})
		}
	}
	fieldAllowed, err := server.services.Permissions.AllowedMany(request.Context(), session, fieldChecks)
	if err != nil {
		writeError(writer, err)
		return
	}
	at := 0
	catalog := []reportCatalogObject{}
	for _, object := range visible {
		entry := reportCatalogObject{APIName: object.APIName, Label: object.Label, Fields: []reportCatalogField{}}
		for _, field := range object.Fields {
			if fieldAllowed[fieldChecks[at]] {
				entry.Fields = append(entry.Fields, field)
			}
			at++
		}
		entry.Fields = append(entry.Fields,
			reportCatalogField{APIName: "CreatedDate", Label: "Created date", DataType: "Date/Time"},
			reportCatalogField{APIName: "LastModifiedDate", Label: "Last modified date", DataType: "Date/Time"})
		catalog = append(catalog, entry)
	}
	writeJSON(writer, http.StatusOK, map[string]any{"objects": catalog})
}
