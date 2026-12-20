package engine

import (
	"net/http"
	"strings"
	"testing"
)

// Report write routes (reportwrite.go) copying main app-reports.ts:
// save/delete/share/owner/folders/principals/preview/catalog.

const (
	ownerToken   = "owner-token-0123456789abcdef"
	cashierToken = "cashier-token-0123456789abcdef"
	creatorToken = "creator-token-0123456789abcdef"
	sharedToken  = "shared-token-0123456789abcdef"
)

func creatorSalesDefinition() map[string]any {
	return map[string]any{
		"label": "Creator Sales", "kind": "summary", "folder": "Sales",
		"blocks": []any{map[string]any{
			"object": "Sale",
			"columns": []any{
				map[string]any{"summary": "COUNT"},
				map[string]any{"field": "Amount", "summary": "SUM"},
			},
			"filters": []any{map[string]any{
				"field": "Status", "operator": "eq", "value": "Active", "input": "Status",
			}},
		}},
	}
}

func errorMessage(body map[string]any) string {
	detail, _ := body["error"].(map[string]any)
	message, _ := detail["message"].(string)
	return message
}

func TestReportSaveUpdateDelete(t *testing.T) {
	handler := reportTestServer(t)

	// No CreateReports: a new report is refused, main's message.
	status, body := requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales",
		cashierToken, creatorSalesDefinition())
	if status != http.StatusForbidden ||
		!strings.Contains(errorMessage(body), "ManageReports or CreateReports") {
		t.Fatalf("cashier save %d %v", status, body)
	}

	// Creator saves: version 1, owned by the creator, filed.
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales",
		creatorToken, creatorSalesDefinition())
	if status != http.StatusOK || body["canEdit"] != true {
		t.Fatalf("creator save %d %v", status, body)
	}
	report, _ := body["report"].(map[string]any)
	if report["version"] != float64(1) || report["ownerId"] != "creator-user" ||
		report["folder"] != "Sales" || report["visibility"] != "app" {
		t.Fatalf("saved report %v", report)
	}

	// It lists and runs.
	status, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports", cashierToken, nil)
	if status != http.StatusOK || !strings.Contains(strings.Join(reportNames(body), ","), "CreatorSales") {
		t.Fatalf("list after save %d %v", status, body)
	}
	result := runReport(t, handler, cashierToken, "CreatorSales", map[string]any{})
	totals, _ := result["totals"].(map[string]any)
	if totals["b0_c0"] != float64(3) || totals["b0_c1"] != float64(35) {
		t.Fatalf("saved report totals %v", totals)
	}

	// Read-only viewer cannot change it.
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales",
		cashierToken, creatorSalesDefinition())
	if status != http.StatusForbidden ||
		errorMessage(body) != "You can view report CreatorSales but not change it" {
		t.Fatalf("cashier update %d %v", status, body)
	}

	// Update with the right version, then a stale save is refused.
	updated := creatorSalesDefinition()
	updated["label"] = "Creator Sales v2"
	updated["expectedVersion"] = 1
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales",
		creatorToken, updated)
	report, _ = body["report"].(map[string]any)
	if status != http.StatusOK || report["version"] != float64(2) ||
		report["label"] != "Creator Sales v2" || report["folder"] != "Sales" {
		t.Fatalf("creator update %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales",
		creatorToken, updated)
	if status != http.StatusBadRequest ||
		!strings.Contains(errorMessage(body), "was changed by someone else") {
		t.Fatalf("stale save %d %v", status, body)
	}

	// Delete: read-only 403, owner 200, then gone.
	status, _ = requestJSON(t, handler, "DELETE", "/api/go/apps/TILL/reports/CreatorSales",
		cashierToken, nil)
	if status != http.StatusForbidden {
		t.Fatalf("cashier delete %d", status)
	}
	status, body = requestJSON(t, handler, "DELETE", "/api/go/apps/TILL/reports/CreatorSales",
		creatorToken, nil)
	if status != http.StatusOK || body["deleted"] != true {
		t.Fatalf("creator delete %d %v", status, body)
	}
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/CreatorSales",
		creatorToken, nil)
	if status != http.StatusNotFound {
		t.Fatalf("deleted report get %d", status)
	}
	status, _ = requestJSON(t, handler, "DELETE", "/api/go/apps/TILL/reports/CreatorSales",
		creatorToken, nil)
	if status != http.StatusNotFound {
		t.Fatalf("delete missing %d", status)
	}
}

func TestReportSaveValidation(t *testing.T) {
	handler := reportTestServer(t)
	save := func(name string, definition map[string]any) (int, map[string]any) {
		return requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/"+name, creatorToken, definition)
	}
	// Reserved name.
	status, body := save("Total", creatorSalesDefinition())
	if status != http.StatusBadRequest || !strings.Contains(errorMessage(body), "a word reports already use") {
		t.Fatalf("reserved name %d %v", status, body)
	}
	// No blocks.
	status, body = save("Empty", map[string]any{"kind": "summary"})
	if status != http.StatusBadRequest || errorMessage(body) != "Pick an Object for the report" {
		t.Fatalf("no blocks %d %v", status, body)
	}
	// Summary column without a summary.
	bad := creatorSalesDefinition()
	bad["blocks"] = []any{map[string]any{"object": "Sale",
		"columns": []any{map[string]any{"field": "Amount"}}}}
	status, body = save("BadSummary", bad)
	if status != http.StatusBadRequest ||
		!strings.Contains(errorMessage(body), "needs Sum, Count, Average, Min or Max") {
		t.Fatalf("bad summary %d %v", status, body)
	}
	// Unknown field is found at Save (limit-1 run), 400 not 500.
	bad = creatorSalesDefinition()
	bad["blocks"] = []any{map[string]any{"object": "Sale",
		"columns": []any{map[string]any{"field": "Nope", "summary": "SUM"}}}}
	status, body = save("BadField", bad)
	if status != http.StatusBadRequest || !strings.Contains(errorMessage(body), "Nope") {
		t.Fatalf("bad field %d %v", status, body)
	}
	// Unknown Object.
	bad = creatorSalesDefinition()
	bad["blocks"] = []any{map[string]any{"object": "Nope",
		"columns": []any{map[string]any{"summary": "COUNT"}}}}
	status, body = save("BadObject", bad)
	if status != http.StatusBadRequest || !strings.Contains(errorMessage(body), "Object") {
		t.Fatalf("bad object %d %v", status, body)
	}
	// Missing folder on a new report.
	bad = creatorSalesDefinition()
	bad["folder"] = "Nope"
	status, body = save("BadFolder", bad)
	if status != http.StatusNotFound || errorMessage(body) != "Folder Nope not found in this app" {
		t.Fatalf("bad folder %d %v", status, body)
	}
	// Invalid expectedVersion type.
	bad = creatorSalesDefinition()
	bad["expectedVersion"] = "one"
	status, body = save("BadVersion", bad)
	if status != http.StatusBadRequest || errorMessage(body) != "Invalid report version" {
		t.Fatalf("bad version %d %v", status, body)
	}
}

func TestReportSharePrivateAndFolders(t *testing.T) {
	handler := reportTestServer(t)
	status, _ := requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales",
		creatorToken, creatorSalesDefinition())
	if status != http.StatusOK {
		t.Fatalf("save %d", status)
	}

	// Make it private with no shares: cashier gets 404, list hides it.
	status, body := requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/access",
		creatorToken, map[string]any{"visibility": "private", "shares": []any{}})
	if status != http.StatusOK || body["visibility"] != "private" || body["ownerId"] != "creator-user" {
		t.Fatalf("set private %d %v", status, body)
	}
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/CreatorSales", cashierToken, nil)
	if status != http.StatusNotFound {
		t.Fatalf("private get as cashier %d", status)
	}
	status, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports", cashierToken, nil)
	if strings.Contains(strings.Join(reportNames(body), ","), "CreatorSales") {
		t.Fatalf("private in cashier list %v", body)
	}
	// Saving over a hidden report is 404 even for a creator.
	status, _ = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales",
		sharedToken, creatorSalesDefinition())
	if status != http.StatusForbidden {
		// SharedRole has no CreateReports and cannot see it: main
		// requireEdit answers 404 before the creator check.
		if status != http.StatusNotFound {
			t.Fatalf("hidden save %d", status)
		}
	}

	// Share read with the SharedRole role: that user sees it, cashier not.
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/access",
		creatorToken, map[string]any{"visibility": "private", "shares": []any{
			map[string]any{"type": "role", "principal": "SharedRole", "access": "read"},
		}})
	if status != http.StatusOK {
		t.Fatalf("share role %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/CreatorSales", sharedToken, nil)
	if status != http.StatusOK || body["canEdit"] != false {
		t.Fatalf("shared get %d %v", status, body)
	}
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/CreatorSales", cashierToken, nil)
	if status != http.StatusNotFound {
		t.Fatalf("unshared get %d", status)
	}
	// Read share cannot see or change access.
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/CreatorSales/access", sharedToken, nil)
	if status != http.StatusForbidden {
		t.Fatalf("read-share access get %d", status)
	}
	// Unknown principal and duplicate share are 400 with main messages.
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/access",
		creatorToken, map[string]any{"visibility": "private", "shares": []any{
			map[string]any{"type": "role", "principal": "Nope", "access": "read"},
		}})
	if status != http.StatusBadRequest || errorMessage(body) != "No role Nope in this tenant" {
		t.Fatalf("unknown role share %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/access",
		creatorToken, map[string]any{"visibility": "private", "shares": []any{
			map[string]any{"type": "role", "principal": "SharedRole"},
			map[string]any{"type": "role", "principal": "SharedRole", "access": "edit"},
		}})
	if status != http.StatusBadRequest || !strings.Contains(errorMessage(body), "Shared twice") {
		t.Fatalf("duplicate share %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/access",
		creatorToken, map[string]any{"visibility": "everyone", "shares": []any{}})
	if status != http.StatusBadRequest || errorMessage(body) != "Visibility is app or private" {
		t.Fatalf("bad visibility %d %v", status, body)
	}

	// Folders: create (creator), duplicate, move, delete (manager).
	status, body = requestJSON(t, handler, "POST", "/api/go/apps/TILL/report-folders",
		cashierToken, map[string]any{"name": "Archive"})
	if status != http.StatusForbidden {
		t.Fatalf("cashier folder create %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "POST", "/api/go/apps/TILL/report-folders",
		creatorToken, map[string]any{"name": "Archive"})
	if status != http.StatusOK || body["folder"] != "Archive" {
		t.Fatalf("folder create %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "POST", "/api/go/apps/TILL/report-folders",
		creatorToken, map[string]any{"name": "archive"})
	if status != http.StatusBadRequest || !strings.Contains(errorMessage(body), "already a folder") {
		t.Fatalf("duplicate folder %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/folder",
		creatorToken, map[string]any{"folder": "archive"})
	if status != http.StatusOK || body["folder"] != "Archive" {
		t.Fatalf("folder move %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/folder",
		creatorToken, map[string]any{"folder": "Nope"})
	if status != http.StatusNotFound {
		t.Fatalf("folder move missing %d %v", status, body)
	}
	status, _ = requestJSON(t, handler, "DELETE", "/api/go/apps/TILL/report-folders/Archive",
		creatorToken, nil)
	if status != http.StatusForbidden {
		t.Fatalf("creator folder delete %d", status)
	}
	status, body = requestJSON(t, handler, "DELETE", "/api/go/apps/TILL/report-folders/Archive",
		ownerToken, nil)
	if status != http.StatusOK || body["deleted"] != true {
		t.Fatalf("manager folder delete %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/CreatorSales", creatorToken, nil)
	report, _ := body["report"].(map[string]any)
	if status != http.StatusOK || report["folder"] != "" {
		t.Fatalf("report unfiled after folder delete %d %v", status, body)
	}

	// Owner: non-owner/non-manager refused; bad owner id refused.
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/SalesByCategory/owner",
		cashierToken, map[string]any{"ownerId": "cashier-user"})
	if status != http.StatusForbidden ||
		!strings.Contains(errorMessage(body), "Only the owner or people who manage reports") {
		t.Fatalf("cashier owner change %d %v", status, body)
	}
	status, body = requestJSON(t, handler, "PUT", "/api/go/apps/TILL/reports/CreatorSales/owner",
		creatorToken, map[string]any{"ownerId": "cashier-user"})
	if status != http.StatusBadRequest || errorMessage(body) != "Pick the new owner" {
		t.Fatalf("bad owner id %d %v", status, body)
	}
}

func TestReportPrincipalsPreviewCatalog(t *testing.T) {
	handler := reportTestServer(t)

	// Cashier neither creates nor edits any report: not a builder.
	for _, route := range []struct{ method, path string }{
		{"GET", "/api/go/apps/TILL/report-principals"},
		{"GET", "/api/go/apps/TILL/report-catalog"},
		{"POST", "/api/go/apps/TILL/report-preview"},
	} {
		status, body := requestJSON(t, handler, route.method, route.path, cashierToken,
			map[string]any{"report": creatorSalesDefinition()})
		if status != http.StatusForbidden ||
			!strings.Contains(errorMessage(body), "create or edit reports") {
			t.Fatalf("cashier %s %d %v", route.path, status, body)
		}
	}

	status, body := requestJSON(t, handler, "GET", "/api/go/apps/TILL/report-principals", creatorToken, nil)
	if status != http.StatusOK {
		t.Fatalf("principals %d %v", status, body)
	}
	roles, _ := body["roles"].([]any)
	roleNames := []string{}
	for _, entry := range roles {
		role, _ := entry.(map[string]any)
		roleNames = append(roleNames, role["apiName"].(string))
	}
	if !strings.Contains(strings.Join(roleNames, ","), "SharedRole") {
		t.Fatalf("principal roles %v", body)
	}
	if users, _ := body["users"].([]any); len(users) != 4 {
		t.Fatalf("principal users %v", body)
	}

	// Preview runs an unsaved definition and saves nothing.
	status, body = requestJSON(t, handler, "POST", "/api/go/apps/TILL/report-preview", creatorToken,
		map[string]any{"name": "DraftSales", "report": creatorSalesDefinition(),
			"inputs": map[string]any{}, "timeZone": "UTC"})
	if status != http.StatusOK {
		t.Fatalf("preview %d %v", status, body)
	}
	result, _ := body["result"].(map[string]any)
	totals, _ := result["totals"].(map[string]any)
	if result["name"] != "DraftSales" || totals["b0_c1"] != float64(35) {
		t.Fatalf("preview result %v", result)
	}
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/reports/DraftSales", creatorToken, nil)
	if status != http.StatusNotFound {
		t.Fatalf("preview must not save, get %d", status)
	}
	status, body = requestJSON(t, handler, "POST", "/api/go/apps/TILL/report-preview", creatorToken,
		map[string]any{"report": map[string]any{"kind": "summary"}})
	if status != http.StatusBadRequest {
		t.Fatalf("bad preview %d %v", status, body)
	}

	// Catalog: readable Objects/fields only, system dates appended.
	status, body = requestJSON(t, handler, "GET", "/api/go/apps/TILL/report-catalog", creatorToken, nil)
	if status != http.StatusOK {
		t.Fatalf("catalog %d %v", status, body)
	}
	objects, _ := body["objects"].([]any)
	var sale map[string]any
	for _, entry := range objects {
		object, _ := entry.(map[string]any)
		if object["apiName"] == "Sale" {
			sale = object
		}
	}
	if sale == nil {
		t.Fatalf("catalog objects %v", body)
	}
	fields, _ := sale["fields"].([]any)
	names := []string{}
	lookup := ""
	for _, entry := range fields {
		field, _ := entry.(map[string]any)
		names = append(names, field["apiName"].(string))
		if field["apiName"] == "Category" {
			lookup, _ = field["lookup"].(string)
		}
	}
	joined := strings.Join(names, ",")
	if !strings.Contains(joined, "Amount") || strings.Contains(joined, "Secret") ||
		!strings.Contains(joined, "CreatedDate") || lookup != "Category" {
		t.Fatalf("catalog Sale fields %s lookup %s", joined, lookup)
	}
}
