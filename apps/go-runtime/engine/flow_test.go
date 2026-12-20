package engine

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// flowTestServer builds a memory-mode server whose package carries
// the given flows and scheduled jobs, as a Cashier with full Product
// rights and Flow execute via otherResources.
func flowTestServer(t *testing.T, flows []map[string]any, jobs []map[string]any) *Server {
	t.Helper()
	root := t.TempDir()
	versionDir := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", "1")
	if err := os.MkdirAll(versionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name string, document map[string]any) {
		encoded, err := json.Marshal(document)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(versionDir, name), encoded, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	identity := map[string]any{"tenantId": "tnt_1", "appId": "app_1", "version": 1}
	manifest := map[string]any{"appApiName": "TILL", "status": "ok", "homePageApiName": "home"}
	for key, value := range identity {
		manifest[key] = value
	}
	write("manifest.json", manifest)
	ui := map[string]any{"homePageApiName": "home", "pages": []any{
		map[string]any{"apiName": "home", "variantKey": "home", "components": []any{}},
	}}
	for key, value := range identity {
		ui[key] = value
	}
	write("ui.json", ui)
	functions := map[string]any{"bindings": map[string]any{}, "flows": flows, "scheduledJobs": jobs}
	for key, value := range identity {
		functions[key] = value
	}
	write("functions.json", functions)
	data := map[string]any{"schema": map[string]any{"objects": map[string]any{
		"Product": map[string]any{"fields": []any{"Name", "Price"}},
	}}}
	for key, value := range identity {
		data[key] = value
	}
	write("data.json", data)
	fieldRights := map[string]any{"read": true, "create": true, "edit": true, "delete": true}
	permissions := map[string]any{
		"denyByDefault": true,
		"roles": []any{map[string]any{
			"name":      "Cashier",
			"appAccess": map[string]any{"read": true},
			"objects": map[string]any{"Product": map[string]any{
				"create": true, "read": true, "edit": true, "delete": true,
				"viewAll": true, "modifyAll": true,
				"fields": map[string]any{"Name": fieldRights, "Price": fieldRights},
			}},
			"otherResources": []any{
				map[string]any{"resource": "Flow:Calc", "action": "execute", "effect": "allow"},
				map[string]any{"resource": "Flow:Data", "action": "execute", "effect": "allow"},
				map[string]any{"resource": "Flow:Faulty", "action": "execute", "effect": "allow"},
				map[string]any{"resource": "Flow:Child", "action": "execute", "effect": "allow"},
				map[string]any{"resource": "Flow:Parent", "action": "execute", "effect": "allow"},
			},
		}},
	}
	for key, value := range identity {
		permissions[key] = value
	}
	write("permissions.json", permissions)

	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{
			Users: []MemoryUser{{
				AccessToken: "cashier-access-token-0123456789abcdef",
				TenantID:    "tnt_1", UserID: "user-1", DisplayName: "Cashier",
				Email: "cashier@example.test", AppAPI: "TILL",
			}},
			RolesByUser: map[string][]string{"tnt_1/user-1": {"Cashier"}},
			Records: map[string][]Record{
				"tnt_1/Product": {
					{"Id": "p1", "Name": "Tea", "Price": 2.5},
					{"Id": "p2", "Name": "Cake", "Price": 4.0},
					{"Id": "p3", "Name": "Free", "Price": 0.0},
				},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if server.LoadError() != nil {
		t.Fatalf("package did not load: %v", server.LoadError())
	}
	t.Cleanup(server.Close)
	return server
}

func flowSession() Session {
	return Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL", displayName: "Cashier"}
}

func element(id int, elementType string, config map[string]any) map[string]any {
	if config == nil {
		config = map[string]any{}
	}
	return map[string]any{"id": id, "type": elementType, "label": elementType, "config": config}
}

func connector(from, to int, label string) map[string]any {
	entry := map[string]any{"id": "e", "from": from, "to": to, "kind": "normal"}
	if label != "" {
		entry["label"] = label
	}
	return entry
}

func TestFlowAssignmentDecisionOutputs(t *testing.T) {
	flow := map[string]any{
		"apiName": "Calc", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Assignment", map[string]any{"variable": "Total", "value": "{!Amount}", "operator": "Assign"}),
			element(3, "Assignment", map[string]any{"variable": "Total", "value": 2, "operator": "Multiply"}),
			element(4, "Decision", map[string]any{"outcomes": []any{
				map[string]any{"name": "Big", "label": "Big", "conditions": []any{
					map[string]any{"field": "{!Total}", "operator": "Greater Than", "value": 10},
				}},
				map[string]any{"name": "Default", "label": "Default"},
			}}),
			element(5, "Assignment", map[string]any{"variable": "Label", "value": "big"}),
			element(6, "Assignment", map[string]any{"variable": "Label", "value": "small"}),
			element(7, "End", nil),
		},
		"connectors": []any{
			connector(1, 2, ""), connector(2, 3, ""), connector(3, 4, ""),
			connector(4, 5, "Big"), connector(4, 6, "Default"),
			connector(5, 7, ""), connector(6, 7, ""),
		},
		"resources": []any{
			map[string]any{"name": "Amount", "type": "Variable", "dataType": "Number", "availableForInput": true},
			map[string]any{"name": "Total", "type": "Variable", "dataType": "Number", "availableForOutput": true},
			map[string]any{"name": "Label", "type": "Variable", "dataType": "Text", "availableForOutput": true},
			map[string]any{"name": "Double", "type": "Formula", "dataType": "Number",
				"value": map[string]any{"kind": "expression", "expression": map[string]any{
					"kind": "binary", "operator": "*",
					"left":  map[string]any{"kind": "reference", "scope": "variable", "path": []any{"Total"}, "raw": "Total"},
					"right": map[string]any{"kind": "literal", "value": 2},
				}}, "availableForOutput": true},
		},
	}
	server := flowTestServer(t, []map[string]any{flow}, nil)
	outputs, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Calc",
		map[string]Value{"Amount": 6.0})
	if err != nil {
		t.Fatal(err)
	}
	if outputs["Total"] != 12.0 || outputs["Label"] != "big" || outputs["Double"] != 24.0 {
		t.Fatalf("outputs = %v", outputs)
	}
	outputs, err = server.Services().Flows.RunFlow(context.Background(), flowSession(), "Calc",
		map[string]Value{"Amount": 3.0})
	if err != nil {
		t.Fatal(err)
	}
	if outputs["Label"] != "small" {
		t.Fatalf("outputs = %v", outputs)
	}
	// No Flow:Nope execute permission.
	if _, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Nope", nil); err == nil {
		t.Fatal("RunFlow without permission succeeded")
	}
}

func TestFlowDataLoopFilterSortTransform(t *testing.T) {
	flow := map[string]any{
		"apiName": "Data", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Get Records", map[string]any{
				"object": "Product", "recordLimit": "all", "outputVariable": "Products",
				"conditions": []any{map[string]any{"field": "Price", "operator": "Greater Than", "value": 0}},
			}),
			element(3, "Collection Sort", map[string]any{
				"collection": "Products", "outputCollection": "Sorted",
				"sortField": "Price", "sortOrder": "Descending",
			}),
			element(4, "Collection Filter", map[string]any{
				"collection": "Sorted", "outputCollection": "Cheap",
				"conditions": []any{map[string]any{"field": "Price", "operator": "Less Than", "value": 3}},
			}),
			element(5, "Transform", map[string]any{
				"collection": "Cheap", "outputCollection": "Names",
				"mappings": []any{map[string]any{"sourceField": "Name", "targetField": "Title"}},
			}),
			element(6, "Assignment", map[string]any{"variable": "Count", "value": 0}),
			element(7, "Loop", map[string]any{"collection": "Products", "loopVariable": "Item"}),
			element(8, "Assignment", map[string]any{"variable": "Count", "value": 1, "operator": "Add"}),
			element(9, "Create Records", map[string]any{
				"object": "Product", "resultVariable": "NewId",
				"fieldValues": []any{
					map[string]any{"field": "Name", "value": "Muffin"},
					map[string]any{"field": "Price", "value": 3.5},
				},
			}),
			element(10, "Update Records", map[string]any{
				"object": "Product", "recordId": "p1",
				"fieldValues": []any{map[string]any{"field": "Price", "value": 2.75}},
			}),
			element(11, "Delete Records", map[string]any{
				"object":     "Product",
				"conditions": []any{map[string]any{"field": "Name", "operator": "Equals", "value": "Free"}},
			}),
			element(12, "End", nil),
		},
		"connectors": []any{
			connector(1, 2, ""), connector(2, 3, ""), connector(3, 4, ""),
			connector(4, 5, ""), connector(5, 6, ""), connector(6, 7, ""),
			connector(7, 8, "For Each"), connector(8, 7, ""),
			connector(7, 9, "After Last"), connector(9, 10, ""),
			connector(10, 11, ""), connector(11, 12, ""),
		},
		"resources": []any{
			map[string]any{"name": "Products", "type": "Record Collection", "dataType": "Product", "isCollection": true},
			map[string]any{"name": "Sorted", "type": "Record Collection", "dataType": "Product", "isCollection": true, "availableForOutput": true},
			map[string]any{"name": "Cheap", "type": "Record Collection", "dataType": "Product", "isCollection": true},
			map[string]any{"name": "Names", "type": "Record Collection", "dataType": "Product", "isCollection": true, "availableForOutput": true},
			map[string]any{"name": "Count", "type": "Variable", "dataType": "Number", "availableForOutput": true},
			map[string]any{"name": "NewId", "type": "Variable", "dataType": "Text", "availableForOutput": true},
		},
	}
	server := flowTestServer(t, []map[string]any{flow}, nil)
	outputs, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Data", nil)
	if err != nil {
		t.Fatal(err)
	}
	if outputs["Count"] != 2.0 {
		t.Fatalf("Count = %v, want 2 (Price>0)", outputs["Count"])
	}
	sorted, _ := outputs["Sorted"].([]Record)
	if len(sorted) != 2 || sorted[0]["Name"] != "Cake" {
		t.Fatalf("Sorted = %v", outputs["Sorted"])
	}
	names, _ := outputs["Names"].([]Record)
	if len(names) != 1 || names[0]["Title"] != "Tea" {
		t.Fatalf("Names = %v", outputs["Names"])
	}
	if id, _ := outputs["NewId"].(string); id == "" {
		t.Fatalf("NewId = %v", outputs["NewId"])
	}
	records := server.core.memory.objectRecords("tnt_1", "Product")
	byName := map[string]Record{}
	for _, record := range records {
		byName[record["Name"].(string)] = record
	}
	if byName["Tea"]["Price"] != 2.75 {
		t.Fatalf("Tea price = %v", byName["Tea"])
	}
	if _, exists := byName["Free"]; exists {
		t.Fatal("Free was not deleted")
	}
	if _, exists := byName["Muffin"]; !exists {
		t.Fatal("Muffin was not created")
	}
}

func TestFlowSubflowFaultCustomErrorStepCap(t *testing.T) {
	child := map[string]any{
		"apiName": "Child", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Assignment", map[string]any{"variable": "Out", "value": "{!In}", "operator": "Assign"}),
			element(3, "Assignment", map[string]any{"variable": "Out", "value": 1, "operator": "Add"}),
			element(4, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, ""), connector(3, 4, "")},
		"resources": []any{
			map[string]any{"name": "In", "type": "Variable", "dataType": "Number", "availableForInput": true},
			map[string]any{"name": "Out", "type": "Variable", "dataType": "Number", "availableForOutput": true},
		},
	}
	parent := map[string]any{
		"apiName": "Parent", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Assignment", map[string]any{"variable": "Seed", "value": 41}),
			element(3, "Subflow", map[string]any{
				"flowApiName": "Child", "inputValues": "In={!Seed}", "outputValues": "Out=Answer",
			}),
			element(4, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, ""), connector(3, 4, "")},
		"resources": []any{
			map[string]any{"name": "Seed", "type": "Variable", "dataType": "Number"},
			map[string]any{"name": "Answer", "type": "Variable", "dataType": "Number", "availableForOutput": true},
		},
	}
	faulty := map[string]any{
		"apiName": "Faulty", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Get Records", map[string]any{
				"object": "Product", "recordLimit": "1", "outputVariable": "One",
				"requireNonEmpty": true,
				"conditions":      []any{map[string]any{"field": "Name", "operator": "Equals", "value": "Nope"}},
			}),
			element(3, "Assignment", map[string]any{"variable": "Outcome", "value": "found"}),
			element(4, "Assignment", map[string]any{"variable": "Outcome", "value": "{!$Flow.FaultMessage}"}),
			element(5, "End", nil),
		},
		"connectors": []any{
			connector(1, 2, ""), connector(2, 3, ""), connector(3, 5, ""), connector(4, 5, ""),
			map[string]any{"id": "f", "from": 2, "to": 4, "kind": "fault"},
		},
		"resources": []any{
			map[string]any{"name": "One", "type": "Record", "dataType": "Product"},
			map[string]any{"name": "Outcome", "type": "Variable", "dataType": "Text", "availableForOutput": true},
		},
	}
	server := flowTestServer(t, []map[string]any{child, parent, faulty}, nil)
	outputs, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Parent", nil)
	if err != nil {
		t.Fatal(err)
	}
	if outputs["Answer"] != 42.0 {
		t.Fatalf("Answer = %v", outputs)
	}
	outputs, err = server.Services().Flows.RunFlow(context.Background(), flowSession(), "Faulty", nil)
	if err != nil {
		t.Fatal(err)
	}
	if outcome, _ := outputs["Outcome"].(string); !strings.Contains(outcome, "Required records are missing") {
		t.Fatalf("Outcome = %v", outputs)
	}
}

func TestFlowCustomErrorAndStepCapAndTriggered(t *testing.T) {
	custom := map[string]any{
		"apiName": "Calc", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Custom Error", map[string]any{"errorMessage": "No good"}),
			element(3, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, "")},
		"resources":  []any{},
	}
	looping := map[string]any{
		"apiName": "Data", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Assignment", map[string]any{"variable": "X", "value": 1}),
			element(3, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 2, "")},
		"resources":  []any{map[string]any{"name": "X", "type": "Variable", "dataType": "Number"}},
	}
	triggered := map[string]any{
		"apiName": "Parent", "flowType": "Record-Triggered Flow", "version": 1, "active": true,
		"elements":   []any{element(1, "Start", map[string]any{"object": "Product"}), element(2, "End", nil)},
		"connectors": []any{connector(1, 2, "")},
		"resources":  []any{},
	}
	server := flowTestServer(t, []map[string]any{custom, looping, triggered}, nil)
	if _, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Calc", nil); err == nil ||
		!strings.Contains(err.Error(), "No good") {
		t.Fatalf("custom error = %v", err)
	}
	if _, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Data", nil); err == nil ||
		!strings.Contains(err.Error(), "Flow interview exceeded maximum steps") {
		t.Fatalf("step cap = %v", err)
	}
	if _, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Parent", nil); err == nil ||
		!strings.Contains(err.Error(), "Triggered Flows cannot be manually executed") {
		t.Fatalf("triggered = %v", err)
	}
}

func TestScheduledOccurrenceMath(t *testing.T) {
	london, _ := time.LoadLocation("Europe/London")
	cases := []struct {
		job  scheduledJob
		now  time.Time
		want string // RFC3339 UTC, empty = not due
	}{
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-12-20", StartTime: "02:00", TimeZone: "Europe/London", Frequency: "Daily"},
			time.Date(2026, 12, 21, 3, 0, 0, 0, london), "2026-12-21T02:00:00Z"},
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-12-20", StartTime: "02:00", TimeZone: "Europe/London", Frequency: "Daily"},
			time.Date(2026, 12, 21, 1, 0, 0, 0, london), "2026-12-20T02:00:00Z"},
		// Weekly anchored on start weekday (2026-12-20 is a Sunday).
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-12-20", StartTime: "09:00", TimeZone: "UTC", Frequency: "Weekly"},
			time.Date(2026, 12, 28, 10, 0, 0, 0, time.UTC), "2026-12-27T09:00:00Z"},
		// Monthly clamp: Jan 31 anchor, February runs on Feb 28.
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-01-31", StartTime: "09:00", TimeZone: "UTC", Frequency: "Monthly"},
			time.Date(2026, 3, 1, 10, 0, 0, 0, time.UTC), "2026-02-28T09:00:00Z"},
		// Monthly no drift: March back to 31.
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-01-31", StartTime: "09:00", TimeZone: "UTC", Frequency: "Monthly"},
			time.Date(2026, 4, 1, 10, 0, 0, 0, time.UTC), "2026-03-31T09:00:00Z"},
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-12-20", StartTime: "09:00", TimeZone: "UTC", Frequency: "Once"},
			time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC), "2026-12-20T09:00:00Z"},
		// Catch-up window passed: Once 2 days late is not due.
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-12-20", StartTime: "09:00", TimeZone: "UTC", Frequency: "Once"},
			time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC), ""},
		// Before start.
		{scheduledJob{FlowAPIName: "F", StartDate: "2026-12-20", StartTime: "09:00", TimeZone: "UTC", Frequency: "Daily"},
			time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC), ""},
	}
	for index, testCase := range cases {
		occurrence, due, err := latestOccurrence(testCase.job, testCase.now)
		if err != nil {
			t.Fatalf("case %d: %v", index, err)
		}
		got := ""
		if due {
			got = occurrence.UTC().Format(time.RFC3339)
		}
		if got != testCase.want {
			t.Fatalf("case %d: got %q want %q", index, got, testCase.want)
		}
	}
}

func TestScheduledRunOverRecordsMemory(t *testing.T) {
	flow := map[string]any{
		"apiName": "Nightly", "flowType": "Schedule-Triggered Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", map[string]any{
				"object": "Product", "startDate": "2026-12-20", "startTime": "02:00",
				"timeZone": "UTC", "frequency": "Daily",
				"entryConditions": []any{map[string]any{"field": "Price", "operator": "Greater Than", "value": 0}},
			}),
			element(2, "Update Records", map[string]any{
				"object": "Product", "recordSource": "record", "recordVariable": "Current",
				"fieldValues": []any{map[string]any{"field": "Price", "value": 9.99}},
			}),
			element(3, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, "")},
		"resources": []any{
			map[string]any{"name": "Current", "type": "Record", "dataType": "Product"},
		},
	}
	// $Record is the scheduled record; bind it through assignment
	// first so Update targets it. Simpler: update by $Record.Id.
	flow["elements"] = []any{
		element(1, "Start", map[string]any{
			"object": "Product", "startDate": "2026-12-20", "startTime": "02:00",
			"timeZone": "UTC", "frequency": "Daily",
			"entryConditions": []any{map[string]any{"field": "Price", "operator": "Greater Than", "value": 0}},
		}),
		element(2, "Update Records", map[string]any{
			"object": "Product", "recordId": "{!$Record.Id}",
			"fieldValues": []any{map[string]any{"field": "Price", "value": 9.99}},
		}),
		element(3, "End", nil),
	}
	jobs := []map[string]any{{
		"flowApiName": "Nightly", "object": "Product", "startDate": "2026-12-20",
		"startTime": "02:00", "timeZone": "UTC", "frequency": "Daily",
	}}
	server := flowTestServer(t, []map[string]any{flow}, jobs)
	now := time.Date(2026, 12, 21, 3, 0, 0, 0, time.UTC)
	server.core.dispatchScheduledJobs(context.Background(), now)
	records := server.core.memory.objectRecords("tnt_1", "Product")
	for _, record := range records {
		if record["Name"] == "Free" {
			if record["Price"] != 0.0 {
				t.Fatalf("Free price changed: %v", record)
			}
		} else if record["Price"] != 9.99 {
			t.Fatalf("%v price = %v, want 9.99", record["Name"], record["Price"])
		}
	}
	// Same occurrence dedupes: change a price back, dispatch again.
	server.core.memory.putRecord("tnt_1", "Product", Record{"Id": "p1", "Name": "Tea", "Price": 1.0})
	server.core.dispatchScheduledJobs(context.Background(), now)
	record, _ := server.core.memory.getRecord("tnt_1", "Product", "p1")
	if record["Price"] != 1.0 {
		t.Fatalf("dedup failed, Tea price = %v", record["Price"])
	}
}

func TestFlowBeforeSaveWaitParseRollback(t *testing.T) {
	beforeSave := map[string]any{
		"apiName": "Calc", "flowType": "Record-Triggered Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", map[string]any{"object": "Product", "runWhen": "before-save"}),
			element(2, "Assignment", map[string]any{"variable": "$Record.Price", "value": 5}),
			element(3, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, "")},
		"resources":  []any{},
	}
	waiting := map[string]any{
		"apiName": "Data", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Wait", map[string]any{"waitType": "Duration", "amount": 0.02, "unit": "Minutes"}),
			element(3, "Create Records", map[string]any{
				"object": "Product",
				"fieldValues": []any{
					map[string]any{"field": "Name", "value": "Later"},
					map[string]any{"field": "Price", "value": 1},
				},
			}),
			element(4, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, ""), connector(3, 4, "")},
		"resources":  []any{},
	}
	parse := map[string]any{
		"apiName": "Parent", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Parse JSON", map[string]any{
				"source": "{!Payload}",
				"assignments": []any{
					map[string]any{"path": "a.b[0]", "outputVariable": "Picked"},
				},
			}),
			element(3, "Action", map[string]any{
				"actionType": "Generate 4-Digit Random OTP", "outputVariable": "Code",
			}),
			element(4, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, ""), connector(3, 4, "")},
		"resources": []any{
			map[string]any{"name": "Payload", "type": "Variable", "dataType": "Text", "availableForInput": true},
			map[string]any{"name": "Picked", "type": "Variable", "dataType": "Text", "availableForOutput": true},
			map[string]any{"name": "Code", "type": "Variable", "dataType": "Text", "availableForOutput": true},
		},
	}
	server := flowTestServer(t, []map[string]any{beforeSave, waiting, parse}, nil)
	pkg := server.core.loader.currentByAPI("tnt_1", "TILL")
	_, mutated, isWaiting, err := server.core.runFlowInternal(context.Background(), flowSession(),
		pkg, pkg.flowByAPI("Calc"), nil, Record{"Id": "p1", "Name": "Tea", "Price": 2.5}, nil, flowPhaseBeforeSave)
	if err != nil || isWaiting || mutated["Price"] != 5.0 {
		t.Fatalf("before-save mutated=%v waiting=%v err=%v", mutated, isWaiting, err)
	}
	outputs, err := server.Services().Flows.RunFlow(context.Background(), flowSession(), "Parent",
		map[string]Value{"Payload": `{"a":{"b":["x"]}}`})
	if err != nil {
		t.Fatal(err)
	}
	if outputs["Picked"] != "x" || len(outputs["Code"].(string)) != 4 {
		t.Fatalf("outputs = %v", outputs)
	}
	_, _, isWaiting, err = server.core.runFlowInternal(context.Background(), flowSession(),
		pkg, pkg.flowByAPI("Data"), nil, nil, nil, flowPhaseManual)
	if err != nil || !isWaiting {
		t.Fatalf("wait waiting=%v err=%v", isWaiting, err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		found := false
		for _, record := range server.core.memory.objectRecords("tnt_1", "Product") {
			if record["Name"] == "Later" {
				found = true
			}
		}
		if found {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("wait resume did not create the record")
}
