package engine

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Memory-mode reports: list/get/run/export shapes, table + summary
// + pivot, inputs and date presets, private/shared/manager access.

const (
	reportTenant   = "tnt_reports"
	reportDrinksID = "11111111-1111-4111-8111-1111111111d1"
	reportFoodID   = "11111111-1111-4111-8111-1111111111f1"
	reportDept1ID  = "11111111-1111-4111-8111-1111111111e1"
	reportDept2ID  = "11111111-1111-4111-8111-1111111111e2"
)

func reportTestServer(t *testing.T) http.Handler {
	t.Helper()
	root := t.TempDir()
	versionDir := filepath.Join(root, "tenants", reportTenant, "apps", "app_reports", "versions", "1")
	if err := os.MkdirAll(versionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	field := func(apiName, label, dataType, related string) map[string]any {
		definition := map[string]any{"apiName": apiName, "label": label, "dataType": dataType}
		if related != "" {
			definition["relatedObject"] = related
		}
		return definition
	}
	objects := map[string]any{
		"Sale": map[string]any{"fields": []string{"Name", "Amount", "Day", "Category", "Status", "Active", "Secret"},
			"fieldDefinitions": []map[string]any{
				field("Name", "Name", "Text", ""), field("Amount", "Amount", "Currency", ""),
				field("Day", "Day", "Date", ""), field("Category", "Category", "Lookup", "Category"),
				field("Status", "Status", "Picklist", ""), field("Active", "Active", "Checkbox", ""),
				field("Secret", "Secret", "Text", ""),
			}},
		"Category": map[string]any{"fields": []string{"Name", "Dept"},
			"fieldDefinitions": []map[string]any{
				field("Name", "Name", "Text", ""), field("Dept", "Dept", "Lookup", "Dept"),
			}},
		"Dept": map[string]any{"fields": []string{"Name"},
			"fieldDefinitions": []map[string]any{field("Name", "Name", "Text", "")}},
	}
	rights := func(secret bool) map[string]any {
		fieldRights := func(names ...string) map[string]any {
			fields := map[string]any{}
			for _, name := range names {
				fields[name] = map[string]any{"read": true}
			}
			return fields
		}
		saleFields := []string{"Name", "Amount", "Day", "Category", "Status", "Active"}
		if secret {
			saleFields = append(saleFields, "Secret")
		}
		return map[string]any{
			"Sale":     map[string]any{"read": true, "viewAll": true, "fields": fieldRights(saleFields...)},
			"Category": map[string]any{"read": true, "viewAll": true, "fields": fieldRights("Name", "Dept")},
			"Dept":     map[string]any{"read": true, "viewAll": true, "fields": fieldRights("Name")},
		}
	}
	role := func(name string, manage, secret bool, custom map[string]bool) map[string]any {
		return map[string]any{
			"name": name, "objects": rights(secret),
			"appAccess":         map[string]any{"read": true, "manage": manage},
			"customPermissions": custom,
			"deny":              map[string]any{"objects": map[string]any{}, "pages": map[string]any{}, "customPermissions": map[string]any{}},
		}
	}
	files := map[string]map[string]any{
		"manifest.json": {"tenantId": reportTenant, "appId": "app_reports", "appApiName": "TILL",
			"appName": "Till", "version": 1, "status": "ok", "homePageApiName": "home"},
		"ui.json":        {"tenantId": reportTenant, "appId": "app_reports", "version": 1, "pages": []any{}},
		"functions.json": {"tenantId": reportTenant, "appId": "app_reports", "version": 1, "bindings": map[string]any{}},
		"data.json": {"tenantId": reportTenant, "appId": "app_reports", "version": 1,
			"schema": map[string]any{"source": "supplied", "objects": objects}},
		"permissions.json": {"tenantId": reportTenant, "appId": "app_reports", "version": 1,
			"roles": []map[string]any{
				role("Manager", true, true, map[string]bool{}),
				role("Cashier", false, false, map[string]bool{}),
				role("Creator", false, false, map[string]bool{"CreateReports": true}),
				role("SharedRole", false, false, map[string]bool{}),
			}},
	}
	for name, content := range files {
		encoded, _ := json.Marshal(content)
		if err := os.WriteFile(filepath.Join(versionDir, name), encoded, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	today := time.Now().UTC()
	day := func(offset int) string {
		return today.AddDate(0, 0, offset).Format("2006-01-02")
	}
	user := func(token, id, displayName string) MemoryUser {
		return MemoryUser{
			AccessToken: token, TenantID: reportTenant, UserID: id,
			DisplayName: displayName, Email: id + "@example.test", AppAPI: "TILL",
		}
	}
	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{
			Users: []MemoryUser{
				user("owner-token-0123456789abcdef", "owner-user", "Owner"),
				user("cashier-token-0123456789abcdef", "cashier-user", "Cashier"),
				user("creator-token-0123456789abcdef", "creator-user", "Creator"),
				user("shared-token-0123456789abcdef", "shared-user", "Shared"),
			},
			RolesByUser: map[string][]string{
				reportTenant + "/owner-user":   {"Manager"},
				reportTenant + "/cashier-user": {"Cashier"},
				reportTenant + "/creator-user": {"Creator"},
				reportTenant + "/shared-user":  {"SharedRole"},
			},
			Records: map[string][]Record{
				reportTenant + "/Dept": {
					{"Id": reportDept1ID, "Name": "Beverages"},
					{"Id": reportDept2ID, "Name": "Bakery"},
				},
				reportTenant + "/Category": {
					{"Id": reportDrinksID, "Name": "Drinks", "Dept": reportDept1ID},
					{"Id": reportFoodID, "Name": "Food", "Dept": reportDept2ID},
				},
				reportTenant + "/Sale": {
					{"Id": "sale-1", "Name": "Tea sale", "Amount": 10.0, "Day": day(0),
						"CreatedAt": day(0) + "T09:00:00Z",
						"Category":  reportDrinksID, "Status": "Active", "Active": true, "Secret": "hidden"},
					{"Id": "sale-2", "Name": "Coffee sale", "Amount": 20.0, "Day": day(0),
						"Category": reportDrinksID, "Status": "Active", "Active": true},
					{"Id": "sale-3", "Name": "Cake sale", "Amount": 5.0, "Day": day(-1),
						"CreatedAt": day(-1) + "T09:00:00Z",
						"Category":  reportFoodID, "Status": "Active", "Active": false},
					{"Id": "sale-4", "Name": "Old sale", "Amount": 100.0, "Day": day(-40),
						"Category": reportFoodID, "Status": "Archived", "Active": false},
				},
			},
			ReportFolders: []MemoryReportFolder{
				{TenantID: reportTenant, AppAPI: "TILL", Name: "Sales"},
				{TenantID: reportTenant, AppAPI: "TILL", Name: "Finance"},
			},
			Reports: []ReportDefinition{
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "SalesByCategory",
					Label: "Sales by Category", Kind: "summary", Folder: "Sales",
					OwnerID: "owner-user", OwnerName: "Owner", Version: 3,
					UpdatedAt: "2026-12-20T10:00:00.000Z",
					Blocks: []ReportBlock{{
						Object: "Sale", GroupBy: "Category",
						Columns: []ReportColumn{
							{Summary: "COUNT"}, {Field: "Amount", Summary: "SUM"},
							{Field: "Amount", Summary: "AVG"},
						},
						Filters: []ReportFilter{
							{Field: "Status", Operator: "eq", Value: "Active", Input: "Status"},
							{Field: "Category.Dept.Name", Operator: "eq", Value: "", Input: "Dept"},
						},
					}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "SalesTable",
					Label: "Sales Table", Kind: "table", DatePreset: "today",
					SortBy: "c2", SortDir: "desc", OwnerID: "owner-user",
					Blocks: []ReportBlock{{
						Object: "Sale", DateField: "Day",
						Columns: []ReportColumn{
							{Field: "Name"}, {Field: "Category.Name"},
							{Field: "Amount"}, {Field: "Category.Dept.Name"},
						},
					}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "SalesPivot",
					Label: "Sales Pivot", Kind: "summary", OwnerID: "owner-user",
					Blocks: []ReportBlock{{
						Object: "Sale", GroupBy: "Status", GroupBy2: "Category.Name",
						Across:  "Active",
						Columns: []ReportColumn{{Field: "Amount", Summary: "SUM"}},
					}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "MonthlySales",
					Label: "Monthly Sales", Kind: "summary", Bucket: "month",
					OwnerID: "owner-user",
					Blocks: []ReportBlock{{
						Object: "Sale", DateField: "Day", GroupBy: "Day",
						Columns: []ReportColumn{{Field: "Amount", Summary: "SUM"}},
					}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "SalesAndCats",
					Label: "Sales and Categories", Kind: "summary", OwnerID: "owner-user",
					Blocks: []ReportBlock{
						{Object: "Sale", Label: "Sales", Columns: []ReportColumn{{Summary: "COUNT"}}},
						{Object: "Category", Label: "Categories", Columns: []ReportColumn{{Summary: "COUNT"}}},
					},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "PrivateReport",
					Label: "Private Report", Kind: "summary", Visibility: "private",
					OwnerID: "owner-user",
					Blocks:  []ReportBlock{{Object: "Sale", Columns: []ReportColumn{{Summary: "COUNT"}}}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "SharedReport",
					Label: "Shared Report", Kind: "summary", Visibility: "private",
					OwnerID: "owner-user",
					Shares: []ReportShare{
						{Type: "user", Principal: "creator-user", Access: "edit"},
						{Type: "role", Principal: "SharedRole", Access: "read"},
					},
					Blocks: []ReportBlock{{Object: "Sale", Columns: []ReportColumn{{Summary: "COUNT"}}}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "CreatedTable",
					Label: "Created Table", Kind: "table", DatePreset: "today",
					OwnerID: "owner-user",
					Blocks: []ReportBlock{{
						Object: "Sale", DateField: "CreatedDate",
						Columns: []ReportColumn{{Field: "Name"}, {Field: "CreatedDate"}},
					}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "PivotNoTotals",
					Label: "Pivot No Totals", Kind: "summary", OwnerID: "owner-user",
					ShowTotals: boolPointer(false), Subtotals: boolPointer(false),
					Blocks: []ReportBlock{{
						Object: "Sale", GroupBy: "Status", GroupBy2: "Category.Name",
						Across:  "Active",
						Columns: []ReportColumn{{Field: "Amount", Summary: "SUM"}},
					}},
				},
				{
					TenantID: reportTenant, AppAPI: "TILL", Name: "SecretReport",
					Label: "Secret Report", Kind: "table", OwnerID: "owner-user",
					Blocks: []ReportBlock{{
						Object:  "Sale",
						Columns: []ReportColumn{{Field: "Name"}, {Field: "Secret"}},
					}},
				},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if server.LoadError() != nil {
		t.Fatalf("report package did not load: %v", server.LoadError())
	}
	return server.Handler()
}

func reportNames(body map[string]any) []string {
	reports, _ := body["reports"].([]any)
	names := []string{}
	for _, entry := range reports {
		report, _ := entry.(map[string]any)
		names = append(names, report["name"].(string))
	}
	return names
}

func runReport(t *testing.T, handler http.Handler, token, name string, inputs map[string]any) map[string]any {
	t.Helper()
	status, body := requestJSON(t, handler, "POST",
		"/api/go/apps/TILL/reports/"+name+"/run", token,
		map[string]any{"inputs": inputs, "timeZone": "UTC"})
	if status != http.StatusOK {
		t.Fatalf("run %s status %d body %v", name, status, body)
	}
	result, _ := body["result"].(map[string]any)
	if result == nil {
		t.Fatalf("run %s no result: %v", name, body)
	}
	return result
}

func resultRows(result map[string]any) []map[string]any {
	raw, _ := result["rows"].([]any)
	rows := make([]map[string]any, len(raw))
	for index, entry := range raw {
		rows[index], _ = entry.(map[string]any)
	}
	return rows
}

func TestReportsListGetAccess(t *testing.T) {
	handler := reportTestServer(t)
	cashier := "cashier-token-0123456789abcdef"
	owner := "owner-token-0123456789abcdef"
	creator := "creator-token-0123456789abcdef"
	shared := "shared-token-0123456789abcdef"

	status, body := requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports", cashier, nil)
	if status != http.StatusOK {
		t.Fatalf("list status %d %v", status, body)
	}
	names := strings.Join(reportNames(body), ",")
	if strings.Contains(names, "PrivateReport") || strings.Contains(names, "SharedReport") {
		t.Fatalf("cashier sees private reports: %s", names)
	}
	if !strings.Contains(names, "SalesByCategory") {
		t.Fatalf("cashier list missing SalesByCategory: %s", names)
	}
	if body["canManage"] != false || body["canCreate"] != false || body["canBuild"] != false {
		t.Fatalf("cashier rights %v", body)
	}
	folders, _ := body["folders"].([]any)
	if len(folders) != 2 || folders[0] != "Finance" || folders[1] != "Sales" {
		t.Fatalf("folders %v", folders)
	}
	// List item shape + sorted inputs.
	for _, entry := range body["reports"].([]any) {
		report := entry.(map[string]any)
		if report["name"] == "SalesByCategory" {
			inputs, _ := report["inputs"].([]any)
			if len(inputs) != 5 || inputs[3] != "Dept" || inputs[4] != "Status" {
				t.Fatalf("list inputs %v", inputs)
			}
			if report["folder"] != "Sales" || report["visibility"] != "app" ||
				report["ownerId"] != "owner-user" || report["canEdit"] != false ||
				report["version"] != float64(3) {
				t.Fatalf("list item %v", report)
			}
		}
	}

	// Manager sees everything and can manage/create/build.
	status, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports", owner, nil)
	if status != http.StatusOK || body["canManage"] != true ||
		body["canCreate"] != true || body["canBuild"] != true {
		t.Fatalf("owner list %d %v", status, body)
	}
	if !strings.Contains(strings.Join(reportNames(body), ","), "PrivateReport") {
		t.Fatalf("manager cannot see private report: %v", reportNames(body))
	}
	// Creator can create; shared user sees the shared report only.
	_, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports", creator, nil)
	if body["canCreate"] != true || body["canManage"] != false || body["canBuild"] != true {
		t.Fatalf("creator rights %v", body)
	}
	_, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports", shared, nil)
	if !strings.Contains(strings.Join(reportNames(body), ","), "SharedReport") ||
		strings.Contains(strings.Join(reportNames(body), ","), "PrivateReport") {
		t.Fatalf("shared list %v", reportNames(body))
	}

	// Get: definition shape, inputs in definition order, canEdit.
	status, body = requestJSON(t, handler, "GET",
		"/api/go/apps/TILL/reports/salesbycategory", cashier, nil)
	if status != http.StatusOK || body["canEdit"] != false {
		t.Fatalf("get %d %v", status, body)
	}
	report, _ := body["report"].(map[string]any)
	if report["name"] != "SalesByCategory" || report["subtotals"] != true ||
		report["showTotals"] != true || report["acrossBucket"] != "" {
		t.Fatalf("definition %v", report)
	}
	inputs, _ := body["inputs"].([]any)
	if len(inputs) != 5 || inputs[0] != "DatePreset" || inputs[3] != "Status" || inputs[4] != "Dept" {
		t.Fatalf("get inputs %v", inputs)
	}
	blocks, _ := report["blocks"].([]any)
	block, _ := blocks[0].(map[string]any)
	if block["groupBy"] != "Category" || block["groupBy2"] != "" || block["across"] != "" {
		t.Fatalf("block %v", block)
	}
	// Shared edit vs read.
	_, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/SharedReport", creator, nil)
	if body["canEdit"] != true {
		t.Fatalf("creator shared edit %v", body)
	}
	_, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/SharedReport", shared, nil)
	if body["canEdit"] != false {
		t.Fatalf("shared read %v", body)
	}
	// Hidden and missing answer the same.
	for _, name := range []string{"PrivateReport", "NoSuchReport"} {
		status, body = requestJSON(t, handler, "GET",
			"/api/go/apps/TILL/reports/"+name, cashier, nil)
		errorBody, _ := body["error"].(map[string]any)
		if status != http.StatusNotFound ||
			errorBody["message"] != "Report "+name+" not found in this app" {
			t.Fatalf("hidden/missing %s: %d %v", name, status, body)
		}
	}
	// Folders endpoint: App read only.
	status, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/report-folders", cashier, nil)
	if status != http.StatusOK || len(body["folders"].([]any)) != 2 {
		t.Fatalf("folders endpoint %d %v", status, body)
	}
	// Invalid app / name / time zone.
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/9bad/reports", cashier, nil)
	if status != http.StatusBadRequest {
		t.Fatalf("invalid app status %d", status)
	}
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/9bad", cashier, nil)
	if status != http.StatusBadRequest {
		t.Fatalf("invalid name status %d", status)
	}
	status, body = requestJSON(t, handler, "POST",
		"/api/go/apps/TILL/reports/SalesByCategory/run", cashier,
		map[string]any{"inputs": map[string]any{}, "timeZone": "Mars/Olympus"})
	if status != http.StatusBadRequest {
		t.Fatalf("invalid time zone %d %v", status, body)
	}
}

func TestReportsRunSummaryTablePivot(t *testing.T) {
	handler := reportTestServer(t)
	cashier := "cashier-token-0123456789abcdef"
	owner := "owner-token-0123456789abcdef"

	// Summary grouped by a lookup, default filter input applied.
	result := runReport(t, handler, cashier, "SalesByCategory", map[string]any{})
	if result["name"] != "SalesByCategory" || result["kind"] != "summary" ||
		result["showTotals"] != true || result["total"] != float64(2) || result["cut"] != false {
		t.Fatalf("summary head %v", result)
	}
	columns, _ := result["columns"].([]any)
	if len(columns) != 4 {
		t.Fatalf("summary columns %v", columns)
	}
	groupColumn, _ := columns[0].(map[string]any)
	if groupColumn["key"] != "group" || groupColumn["label"] != "Category" ||
		groupColumn["block"] != float64(-1) {
		t.Fatalf("group column %v", groupColumn)
	}
	rows := resultRows(result)
	byGroup := map[string]map[string]any{}
	for _, row := range rows {
		byGroup[row["group"].(string)] = row
	}
	if byGroup["Drinks"]["b0_c0"] != float64(2) || byGroup["Drinks"]["b0_c1"] != float64(30) ||
		byGroup["Drinks"]["b0_c2"] != float64(15) || byGroup["Food"]["b0_c1"] != float64(5) {
		t.Fatalf("summary rows %v", rows)
	}
	totals, _ := result["totals"].(map[string]any)
	if totals["b0_c0"] != float64(3) || totals["b0_c1"] != float64(35) {
		t.Fatalf("summary totals %v", totals)
	}
	// Input * means all; a value narrows; deeper lookup filter.
	result = runReport(t, handler, cashier, "SalesByCategory",
		map[string]any{"Status": "*"})
	totals, _ = result["totals"].(map[string]any)
	if totals["b0_c0"] != float64(4) || totals["b0_c1"] != float64(135) {
		t.Fatalf("all-status totals %v", totals)
	}
	result = runReport(t, handler, cashier, "SalesByCategory",
		map[string]any{"Status": "", "Dept": "Beverages"})
	rows = resultRows(result)
	if len(rows) != 1 || rows[0]["group"] != "Drinks" {
		t.Fatalf("dept filter rows %v", rows)
	}
	inputs, _ := result["inputs"].(map[string]any)
	if inputs["dept"] != "Beverages" {
		t.Fatalf("result inputs %v", inputs)
	}

	// Table: today preset, lookup paths to three steps, sort, totals.
	result = runReport(t, handler, cashier, "SalesTable", map[string]any{})
	rows = resultRows(result)
	if result["total"] != float64(2) || len(rows) != 2 ||
		rows[0]["c0"] != "Coffee sale" || rows[0]["c1"] != "Drinks" ||
		rows[0]["c3"] != "Beverages" || rows[0]["_id"] != "sale-2" {
		t.Fatalf("table rows %v", rows)
	}
	totals, _ = result["totals"].(map[string]any)
	if totals["c2"] != float64(30) {
		t.Fatalf("table totals %v", totals)
	}
	rangeBody, _ := result["range"].(map[string]any)
	today := time.Now().UTC().Format("2006-01-02")
	if rangeBody["preset"] != "today" || rangeBody["from"] != today || rangeBody["to"] != today {
		t.Fatalf("table range %v", rangeBody)
	}
	// From/To inputs switch to a custom range.
	yesterday := time.Now().UTC().AddDate(0, 0, -1).Format("2006-01-02")
	result = runReport(t, handler, cashier, "SalesTable",
		map[string]any{"From": yesterday, "To": today})
	if result["total"] != float64(3) {
		t.Fatalf("custom range total %v", result["total"])
	}
	rangeBody, _ = result["range"].(map[string]any)
	if rangeBody["preset"] != "custom" || rangeBody["from"] != yesterday {
		t.Fatalf("custom range %v", rangeBody)
	}
	// DatePreset input overrides the saved preset.
	result = runReport(t, handler, cashier, "SalesTable",
		map[string]any{"DatePreset": "all"})
	if result["total"] != float64(4) {
		t.Fatalf("all preset total %v", result["total"])
	}

	// Pivot: two row levels, across a boolean, subtotals, totals.
	result = runReport(t, handler, cashier, "SalesPivot", map[string]any{})
	if result["levels"] != float64(2) {
		t.Fatalf("pivot levels %v", result["levels"])
	}
	columns, _ = result["columns"].([]any)
	keys := []string{}
	for _, entry := range columns {
		keys = append(keys, entry.(map[string]any)["key"].(string))
	}
	if strings.Join(keys, ",") != "group,group2,x0_c0,x1_c0,b0_c0" {
		t.Fatalf("pivot columns %v", keys)
	}
	rows = resultRows(result)
	// Active/Drinks, Active/Food, Active total, Archived/Food, Archived total.
	if len(rows) != 5 || result["total"] != float64(5) {
		t.Fatalf("pivot rows %v", rows)
	}
	if rows[0]["group"] != "Active" || rows[0]["group2"] != "Drinks" ||
		rows[0]["x1_c0"] != float64(30) || rows[0]["x0_c0"] != float64(0) ||
		rows[0]["b0_c0"] != float64(30) {
		t.Fatalf("pivot first row %v", rows[0])
	}
	// Subtotal label sits in the first group column, as in main.
	if rows[2]["group"] != "Active total" || rows[2]["_subtotal"] != float64(1) ||
		rows[2]["b0_c0"] != float64(35) {
		t.Fatalf("pivot subtotal %v", rows[2])
	}
	totals, _ = result["totals"].(map[string]any)
	if totals["b0_c0"] != float64(135) || totals["x0_c0"] != float64(105) ||
		totals["x1_c0"] != float64(30) {
		t.Fatalf("pivot totals %v", totals)
	}

	// Month bucket summary and a two-block summary.
	result = runReport(t, handler, cashier, "MonthlySales", map[string]any{})
	totals, _ = result["totals"].(map[string]any)
	if totals["b0_c0"] != float64(135) || len(resultRows(result)) < 2 {
		t.Fatalf("monthly %v rows %v", totals, resultRows(result))
	}
	result = runReport(t, handler, cashier, "SalesAndCats", map[string]any{})
	rows = resultRows(result)
	totals, _ = result["totals"].(map[string]any)
	if len(rows) != 1 || rows[0]["b0_c0"] != float64(4) || rows[0]["b1_c0"] != float64(2) ||
		totals["b0_c0"] != float64(4) {
		t.Fatalf("two-block rows %v totals %v", rows, totals)
	}
	columns, _ = result["columns"].([]any)
	if columns[0].(map[string]any)["label"] != "Sales: Count" ||
		columns[1].(map[string]any)["label"] != "Categories: Count" {
		t.Fatalf("two-block labels %v", columns)
	}

	// CreatedDate date field filters on the system column (scan),
	// and the column reads the engine CreatedAt value.
	result = runReport(t, handler, cashier, "CreatedTable", map[string]any{})
	rows = resultRows(result)
	if result["total"] != float64(1) || rows[0]["c0"] != "Tea sale" ||
		rows[0]["c1"] != today+"T09:00:00Z" {
		t.Fatalf("created table %v", rows)
	}
	// Pivot with totals and subtotals off.
	result = runReport(t, handler, cashier, "PivotNoTotals", map[string]any{})
	columns, _ = result["columns"].([]any)
	for _, entry := range columns {
		if entry.(map[string]any)["key"] == "b0_c0" {
			t.Fatalf("no-totals pivot has total column %v", columns)
		}
	}
	if result["showTotals"] != false || len(resultRows(result)) != 3 {
		t.Fatalf("no-totals pivot %v rows %v", result["showTotals"], resultRows(result))
	}
	totals, _ = result["totals"].(map[string]any)
	if _, ok := totals["b0_c0"]; ok {
		t.Fatalf("no-totals pivot totals %v", totals)
	}

	// Unreadable column errors like main; the manager can read it.
	status, body := requestJSON(t, handler, "POST",
		"/api/go/apps/TILL/reports/SecretReport/run", cashier,
		map[string]any{"inputs": map[string]any{}})
	errorBody, _ := body["error"].(map[string]any)
	if status != http.StatusBadRequest || errorBody["message"] != "Field is not readable" {
		t.Fatalf("secret run %d %v", status, body)
	}
	result = runReport(t, handler, owner, "SecretReport", map[string]any{})
	if result["total"] != float64(4) {
		t.Fatalf("owner secret total %v", result["total"])
	}
}

func TestReportsExport(t *testing.T) {
	handler := reportTestServer(t)
	cashier := "cashier-token-0123456789abcdef"

	status, body := requestJSON(t, handler, "POST",
		"/api/go/apps/TILL/reports/SalesByCategory/export", cashier,
		map[string]any{"inputs": map[string]any{}, "format": "csv"})
	if status != http.StatusOK || body["fileName"] != "Sales by Category.csv" ||
		body["contentType"] != "text/csv;charset=utf-8" ||
		body["rows"] != float64(2) || body["total"] != float64(2) || body["cut"] != false {
		t.Fatalf("csv export %d %v", status, body)
	}
	decoded, err := base64.StdEncoding.DecodeString(body["base64"].(string))
	if err != nil {
		t.Fatal(err)
	}
	csv := string(decoded)
	if !strings.HasPrefix(csv, "\ufeffCategory,Count,Sum of Amount,Average of Amount\r\n") ||
		!strings.Contains(csv, "Drinks,2,30,15\r\n") ||
		!strings.Contains(csv, "Total,3,35,") {
		t.Fatalf("csv body %q", csv)
	}

	// Anything but csv is Excel, as in main.
	status, body = requestJSON(t, handler, "POST",
		"/api/go/apps/TILL/reports/SalesByCategory/export", cashier,
		map[string]any{"inputs": map[string]any{}, "format": "bogus"})
	if status != http.StatusOK || body["fileName"] != "Sales by Category.xlsx" ||
		body["contentType"] != "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" {
		t.Fatalf("xlsx export %d %v", status, body)
	}
	decoded, err = base64.StdEncoding.DecodeString(body["base64"].(string))
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.NewReader(bytes.NewReader(decoded), int64(len(decoded)))
	if err != nil {
		t.Fatalf("xlsx is not a zip: %v", err)
	}
	var sheet string
	for _, file := range archive.File {
		if file.Name == "xl/worksheets/sheet1.xml" {
			reader, err := file.Open()
			if err != nil {
				t.Fatal(err)
			}
			content, _ := io.ReadAll(reader)
			reader.Close()
			sheet = string(content)
		}
	}
	if !strings.Contains(sheet, "Drinks") || !strings.Contains(sheet, "<v>30</v>") ||
		!strings.Contains(sheet, "Total") {
		t.Fatalf("xlsx sheet %s", sheet)
	}
}
