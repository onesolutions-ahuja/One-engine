package engine

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// triggerTestServer builds a memory server with the given flows,
// schema objects (with fieldDefinitions) and seed records. Cashier
// has full rights on every schema object/field and Flow execute on
// every flow.
func triggerTestServer(t *testing.T, flows []map[string]any, schema map[string]any, records map[string][]Record) *Server {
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
	withIdentity := func(document map[string]any) map[string]any {
		for key, value := range identity {
			document[key] = value
		}
		return document
	}
	write("manifest.json", withIdentity(map[string]any{
		"appApiName": "TILL", "status": "ok", "homePageApiName": "home"}))
	write("ui.json", withIdentity(map[string]any{
		"homePageApiName": "home",
		"pages":           []any{map[string]any{"apiName": "home", "variantKey": "home", "components": []any{}}},
	}))
	write("functions.json", withIdentity(map[string]any{
		"bindings": map[string]any{}, "flows": flows, "scheduledJobs": []any{}}))
	write("data.json", withIdentity(map[string]any{
		"schema": map[string]any{"objects": schema}}))

	fieldRights := map[string]any{"read": true, "create": true, "edit": true, "delete": true}
	objects := map[string]any{}
	for object, raw := range schema {
		fields := map[string]any{}
		if objectSchema, ok := raw.(map[string]any); ok {
			if definitions, ok := objectSchema["fieldDefinitions"].([]any); ok {
				for _, entry := range definitions {
					if definition, ok := entry.(map[string]any); ok {
						fields[definition["apiName"].(string)] = fieldRights
					}
				}
			}
		}
		objects[object] = map[string]any{
			"create": true, "read": true, "edit": true, "delete": true,
			"viewAll": true, "modifyAll": true, "fields": fields,
		}
	}
	var otherResources []any
	for _, flow := range flows {
		otherResources = append(otherResources, map[string]any{
			"resource": "Flow:" + flow["apiName"].(string), "action": "execute", "effect": "allow"})
	}
	write("permissions.json", withIdentity(map[string]any{
		"denyByDefault": true,
		"roles": []any{map[string]any{
			"name": "Cashier", "appAccess": map[string]any{"read": true},
			"objects": objects, "otherResources": otherResources,
		}},
	}))
	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{
			Users: []MemoryUser{{
				AccessToken: "cashier-access-token-0123456789abcdef",
				TenantID:    "tnt_1", UserID: "user-1", DisplayName: "Cashier",
				Email: "cashier@example.test", AppAPI: "TILL",
			}},
			RolesByUser: map[string][]string{"tnt_1/user-1": {"Cashier"}},
			Records:     records,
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

func productSchema() map[string]any {
	return map[string]any{
		"Product": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text", "required": true},
			map[string]any{"apiName": "Price", "dataType": "currency"},
			map[string]any{"apiName": "Note", "dataType": "text"},
		}},
		"Audit": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Message", "dataType": "text"},
		}},
	}
}

func recordTriggerFlow(apiName string, start map[string]any, body ...map[string]any) map[string]any {
	elements := []any{element(1, "Start", start)}
	var connectors []any
	previous := 1
	for index, step := range body {
		id := index + 2
		step["id"] = id
		elements = append(elements, step)
		connectors = append(connectors, connector(previous, id, ""))
		previous = id
	}
	elements = append(elements, element(previous+1, "End", nil))
	connectors = append(connectors, connector(previous, previous+1, ""))
	return map[string]any{
		"apiName": apiName, "flowType": "Record-Triggered Flow", "version": 1, "active": true,
		"elements": elements, "connectors": connectors, "resources": []any{},
	}
}

func auditStep(message string) map[string]any {
	return element(0, "Create Records", map[string]any{
		"object":      "Audit",
		"fieldValues": []any{map[string]any{"field": "Message", "value": message}},
	})
}

func auditMessages(server *Server) []string {
	var messages []string
	for _, record := range server.core.memory.objectRecords("tnt_1", "Audit") {
		messages = append(messages, record["Message"].(string))
	}
	return messages
}

func TestTriggerBeforeSaveMutationAndValidation(t *testing.T) {
	flow := recordTriggerFlow("FixPrice",
		map[string]any{"object": "Product", "runWhen": "before-save", "trigger": "created-or-updated"},
		element(0, "Assignment", map[string]any{"variable": "$Record.Price", "value": 5}))
	server := triggerTestServer(t, []map[string]any{flow}, productSchema(), nil)
	record, err := server.Services().Records.Create(context.Background(), flowSession(), "Product",
		map[string]Value{"Name": "Tea", "Price": 1.0})
	if err != nil {
		t.Fatal(err)
	}
	if record["Price"] != 5.0 || record["Name"] != "Tea" {
		t.Fatalf("before-save mutation not merged: %v", record)
	}
	// Mutation to an invalid value is re-validated and rolls back.
	badFlow := recordTriggerFlow("BreakName",
		map[string]any{"object": "Product", "runWhen": "before-save", "trigger": "created"},
		element(0, "Assignment", map[string]any{"variable": "$Record.Name", "value": nil}))
	server = triggerTestServer(t, []map[string]any{badFlow}, productSchema(), nil)
	if _, err := server.Services().Records.Create(context.Background(), flowSession(), "Product",
		map[string]Value{"Name": "Tea", "Price": 1.0}); err == nil {
		t.Fatal("invalid before-save mutation was not re-validated")
	}
	if got := server.core.memory.objectRecords("tnt_1", "Product"); len(got) != 0 {
		t.Fatalf("failed create left records: %v", got)
	}
}

func TestTriggerAfterSaveCreateUpdateDelete(t *testing.T) {
	flows := []map[string]any{
		recordTriggerFlow("OnCreate", map[string]any{"object": "Product", "trigger": "created"}, auditStep("created")),
		recordTriggerFlow("OnUpdate", map[string]any{"object": "Product", "trigger": "updated"}, auditStep("updated")),
		recordTriggerFlow("OnDelete", map[string]any{"object": "Product", "trigger": "deleted"}, auditStep("deleted")),
	}
	server := triggerTestServer(t, flows, productSchema(), nil)
	ctx := context.Background()
	record, err := server.Services().Records.Create(ctx, flowSession(), "Product",
		map[string]Value{"Name": "Tea", "Price": 1.0})
	if err != nil {
		t.Fatal(err)
	}
	id := record["Id"].(string)
	if _, err := server.Services().Records.Update(ctx, flowSession(), "Product", id,
		map[string]Value{"Price": 2.0}, UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	if err := server.Services().Records.Delete(ctx, flowSession(), "Product", id); err != nil {
		t.Fatal(err)
	}
	messages := auditMessages(server)
	if strings.Join(messages, ",") != "created,updated,deleted" {
		t.Fatalf("audit messages = %v", messages)
	}
}

func TestTriggerEntryConditionsTransitionAndOrder(t *testing.T) {
	condition := []any{map[string]any{"field": "Price", "operator": "Greater Than", "value": 10}}
	flows := []map[string]any{
		recordTriggerFlow("Second", map[string]any{
			"object": "Product", "trigger": "updated", "triggerOrder": 200,
			"runAfterFlows": []any{"First"}, "entryConditions": condition,
			"updatedRecordBehavior": "transition",
		}, auditStep("second")),
		recordTriggerFlow("First", map[string]any{
			"object": "Product", "trigger": "updated", "triggerOrder": 100,
			"entryConditions": condition, "updatedRecordBehavior": "transition",
		}, auditStep("first")),
	}
	server := triggerTestServer(t, flows, productSchema(), map[string][]Record{
		"tnt_1/Product": {{"Id": "p1", "Name": "Tea", "Price": 5.0, "OwnerId": "user-1"}},
	})
	ctx := context.Background()
	// Still below threshold: no fire.
	if _, err := server.Services().Records.Update(ctx, flowSession(), "Product", "p1",
		map[string]Value{"Price": 8.0}, UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	if got := auditMessages(server); len(got) != 0 {
		t.Fatalf("fired below threshold: %v", got)
	}
	// Crosses threshold: both fire, in order.
	if _, err := server.Services().Records.Update(ctx, flowSession(), "Product", "p1",
		map[string]Value{"Price": 20.0}, UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(auditMessages(server), ","); got != "first,second" {
		t.Fatalf("order = %v", got)
	}
	// Already matching: transition skips.
	if _, err := server.Services().Records.Update(ctx, flowSession(), "Product", "p1",
		map[string]Value{"Price": 30.0}, UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	if got := auditMessages(server); len(got) != 2 {
		t.Fatalf("transition refired: %v", got)
	}
}

func TestTriggerRecursionGuardAndCycle(t *testing.T) {
	// After-save flow creating another Product must not refire.
	flow := recordTriggerFlow("Spawn", map[string]any{"object": "Product", "trigger": "created"},
		element(0, "Create Records", map[string]any{
			"object": "Product",
			"fieldValues": []any{
				map[string]any{"field": "Name", "value": "Child"},
				map[string]any{"field": "Price", "value": 1},
			},
		}))
	server := triggerTestServer(t, []map[string]any{flow}, productSchema(), nil)
	if _, err := server.Services().Records.Create(context.Background(), flowSession(), "Product",
		map[string]Value{"Name": "Parent", "Price": 1.0}); err != nil {
		t.Fatal(err)
	}
	if got := server.core.memory.objectRecords("tnt_1", "Product"); len(got) != 2 {
		t.Fatalf("recursion guard failed, products = %v", got)
	}
	// Run-after cycle errors the save.
	cycle := []map[string]any{
		recordTriggerFlow("Alpha", map[string]any{"object": "Product", "trigger": "created", "runAfterFlows": []any{"Beta"}}, auditStep("a")),
		recordTriggerFlow("Beta", map[string]any{"object": "Product", "trigger": "created", "runAfterFlows": []any{"Alpha"}}, auditStep("b")),
	}
	server = triggerTestServer(t, cycle, productSchema(), nil)
	_, err := server.Services().Records.Create(context.Background(), flowSession(), "Product",
		map[string]Value{"Name": "Tea", "Price": 1.0})
	if err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("cycle error = %v", err)
	}
}

func rollupSchema() map[string]any {
	rollup := func(api, operation, source string, filters []any) map[string]any {
		definition := map[string]any{
			"apiName": api, "dataType": "rollup",
			"rollupChildObject": "Line", "rollupRelationshipField": "Order",
			"rollupOperation": operation, "rollupSourceField": source,
		}
		if filters != nil {
			definition["rollupFilters"] = filters
		}
		return definition
	}
	return map[string]any{
		"Order": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text"},
			rollup("LineCount", "COUNT", "", nil),
			rollup("Total", "SUM", "Amount", nil),
			rollup("Smallest", "MIN", "Amount", nil),
			rollup("Largest", "MAX", "Amount", []any{
				map[string]any{"field": "Kind", "operator": "Equals", "value": "Food"},
			}),
		}},
		"Line": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text"},
			map[string]any{"apiName": "Amount", "dataType": "currency"},
			map[string]any{"apiName": "Kind", "dataType": "text"},
			map[string]any{"apiName": "Order", "dataType": "reference", "relatedObject": "Order",
				"relationshipType": "Master-Detail", "allowReparenting": true},
		}},
	}
}

func TestRollupsCountSumMinMaxReparentDelete(t *testing.T) {
	orderID := "11111111-1111-4111-8111-111111111111"
	otherID := "22222222-2222-4222-8222-222222222222"
	server := triggerTestServer(t, nil, rollupSchema(), map[string][]Record{
		"tnt_1/Order": {
			{"Id": orderID, "Name": "O1", "OwnerId": "user-1"},
			{"Id": otherID, "Name": "O2", "OwnerId": "user-1"},
		},
	})
	ctx := context.Background()
	order, err := server.Services().Records.Create(ctx, flowSession(), "Order",
		map[string]Value{"Name": "O0"})
	if err != nil {
		t.Fatal(err)
	}
	if order["LineCount"] != 0.0 || order["Total"] != 0.0 {
		t.Fatalf("new parent rollups not initialised: %v", order)
	}
	if _, present := order["Smallest"]; present {
		t.Fatalf("MIN should start null: %v", order)
	}
	other := Record{"Id": otherID}
	line := func(name string, amount float64, kind, orderID string) Record {
		record, err := server.Services().Records.Create(ctx, flowSession(), "Line",
			map[string]Value{"Name": name, "Amount": amount, "Kind": kind, "Order": orderID})
		if err != nil {
			t.Fatal(err)
		}
		return record
	}
	first := line("A", 10, "Food", orderID)
	line("B", 30, "Drink", orderID)
	stored, _ := server.core.memory.getRecord("tnt_1", "Order", orderID)
	if stored["LineCount"] != 2.0 || stored["Total"] != 40.0 ||
		stored["Smallest"] != 10.0 || stored["Largest"] != 10.0 {
		t.Fatalf("rollups = %v", stored)
	}
	// Reparent: both parents recalculate.
	if _, err := server.Services().Records.Update(ctx, flowSession(), "Line", first["Id"].(string),
		map[string]Value{"Order": other["Id"].(string)}, UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	stored, _ = server.core.memory.getRecord("tnt_1", "Order", orderID)
	otherStored, _ := server.core.memory.getRecord("tnt_1", "Order", other["Id"].(string))
	if stored["LineCount"] != 1.0 || stored["Total"] != 30.0 || otherStored["Total"] != 10.0 {
		t.Fatalf("reparent rollups: %v / %v", stored, otherStored)
	}
	// Delete child: parent recalculates, MIN/MAX back to null.
	if err := server.Services().Records.Delete(ctx, flowSession(), "Line", first["Id"].(string)); err != nil {
		t.Fatal(err)
	}
	otherStored, _ = server.core.memory.getRecord("tnt_1", "Order", other["Id"].(string))
	if otherStored["LineCount"] != 0.0 || otherStored["Total"] != 0.0 {
		t.Fatalf("delete rollups: %v", otherStored)
	}
	if _, present := otherStored["Smallest"]; present {
		t.Fatalf("MIN should return to null: %v", otherStored)
	}
}

func cascadeSchema() map[string]any {
	return map[string]any{
		"Account": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text"},
		}},
		"Contact": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text"},
			map[string]any{"apiName": "Account", "dataType": "reference", "relatedObject": "Account",
				"relationshipType": "Master-Detail"},
		}},
		"Note": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text"},
			map[string]any{"apiName": "Account", "dataType": "reference", "relatedObject": "Account",
				"relationshipType": "Lookup", "deleteBehavior": "Clear"},
		}},
		"Contract": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text"},
			map[string]any{"apiName": "Account", "dataType": "reference", "relatedObject": "Account",
				"relationshipType": "Lookup", "deleteBehavior": "Restrict"},
		}},
	}
}

func TestCascadeDeleteClearRestrictRestore(t *testing.T) {
	server := triggerTestServer(t, nil, cascadeSchema(), map[string][]Record{
		"tnt_1/Account":  {{"Id": "a1", "Name": "Acme", "OwnerId": "user-1"}},
		"tnt_1/Contact":  {{"Id": "c1", "Name": "Jo", "Account": "a1", "OwnerId": "user-1"}},
		"tnt_1/Note":     {{"Id": "n1", "Name": "Hi", "Account": "a1", "OwnerId": "user-1"}},
		"tnt_1/Contract": {{"Id": "k1", "Name": "Deal", "Account": "a1", "OwnerId": "user-1"}},
	})
	ctx := context.Background()
	// Restrict blocks while the contract exists.
	err := server.Services().Records.Delete(ctx, flowSession(), "Account", "a1")
	if err == nil || !strings.Contains(err.Error(), "restricted") {
		t.Fatalf("restrict error = %v", err)
	}
	if err := server.Services().Records.Delete(ctx, flowSession(), "Contract", "k1"); err != nil {
		t.Fatal(err)
	}
	if err := server.Services().Records.Delete(ctx, flowSession(), "Account", "a1"); err != nil {
		t.Fatal(err)
	}
	if _, found := server.core.memory.getRecord("tnt_1", "Account", "a1"); found {
		t.Fatal("account not deleted")
	}
	if _, found := server.core.memory.getRecord("tnt_1", "Contact", "c1"); found {
		t.Fatal("master-detail child not cascaded")
	}
	note, found := server.core.memory.getRecord("tnt_1", "Note", "n1")
	if !found {
		t.Fatal("clear child should survive")
	}
	if _, occupied := note["Account"]; occupied {
		t.Fatalf("lookup not cleared: %v", note)
	}
	// Restore the group: account + contact back, lookup restored.
	var groupID string
	for _, records := range server.core.memory.allRecords("tnt_1") {
		for _, record := range records {
			if record["Id"] == "a1" {
				groupID, _ = record["DeletionGroupId"].(string)
			}
		}
	}
	if groupID == "" {
		t.Fatal("no deletion group recorded")
	}
	if err := server.core.restoreRecordTree(ctx, flowSession(), groupID); err != nil {
		t.Fatal(err)
	}
	if _, found := server.core.memory.getRecord("tnt_1", "Account", "a1"); !found {
		t.Fatal("account not restored")
	}
	if _, found := server.core.memory.getRecord("tnt_1", "Contact", "c1"); !found {
		t.Fatal("contact not restored")
	}
	note, _ = server.core.memory.getRecord("tnt_1", "Note", "n1")
	if note["Account"] != "a1" {
		t.Fatalf("cleared lookup not restored: %v", note)
	}
}

func TestCascadeCycle(t *testing.T) {
	schema := map[string]any{
		"Node": map[string]any{"fieldDefinitions": []any{
			map[string]any{"apiName": "Name", "dataType": "text"},
			map[string]any{"apiName": "Parent", "dataType": "reference", "relatedObject": "Node",
				"relationshipType": "Lookup", "deleteBehavior": "Cascade"},
		}},
	}
	server := triggerTestServer(t, nil, schema, map[string][]Record{
		"tnt_1/Node": {
			{"Id": "n1", "Name": "One", "Parent": "n2", "OwnerId": "user-1"},
			{"Id": "n2", "Name": "Two", "Parent": "n1", "OwnerId": "user-1"},
		},
	})
	err := server.Services().Records.Delete(context.Background(), flowSession(), "Node", "n1")
	if err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("cycle error = %v", err)
	}
}
