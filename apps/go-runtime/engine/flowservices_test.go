package engine

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestBusinessContextActorOnly(t *testing.T) {
	server := flowTestServer(t, nil, nil)
	ctx := context.Background()
	session := flowSession()
	other := session
	other.userID = "user-2"

	if got, err := server.Services().Flows.BusinessContext(ctx, session, "get", "Store", ""); err != nil || got != "" {
		t.Fatalf("empty get %q %v", got, err)
	}
	if _, err := server.Services().Flows.BusinessContext(ctx, session, "set", "Store", "p1"); err != nil {
		t.Fatal(err)
	}
	if got, err := server.Services().Flows.BusinessContext(ctx, session, "get", "Store", ""); err != nil || got != "p1" {
		t.Fatalf("get %q %v", got, err)
	}
	// Actor-only: another user sees no selection.
	if got, err := server.Services().Flows.BusinessContext(ctx, other, "get", "Store", ""); err != nil || got != "" {
		t.Fatalf("other user get %q %v", got, err)
	}
	if _, err := server.Services().Flows.BusinessContext(ctx, session, "set", "Store", "missing"); err == nil {
		t.Fatal("set missing record should fail")
	}
	if _, err := server.Services().Flows.BusinessContext(ctx, session, "get", "9Bad", ""); err == nil ||
		!strings.Contains(err.Error(), "Select a Context definition") {
		t.Fatalf("bad context err %v", err)
	}
	if _, err := server.Services().Flows.BusinessContext(ctx, session, "clear", "Store", ""); err != nil {
		t.Fatal(err)
	}
	if got, _ := server.Services().Flows.BusinessContext(ctx, session, "get", "Store", ""); got != "" {
		t.Fatalf("after clear %q", got)
	}
}

func TestPublishEventDispatchesSubscriber(t *testing.T) {
	flows := []map[string]any{{
		"apiName": "OnOrder", "flowType": "Platform Event-Triggered Flow", "active": true,
		"startConfig": map[string]any{"eventName": "OrderPlaced"},
		"resources": []any{
			map[string]any{"name": "seen", "type": "Variable", "dataType": "Text", "availableForOutput": true},
		},
		"elements": []any{
			element(1, "Start", map[string]any{"eventName": "OrderPlaced"}),
			element(2, "Assignment", map[string]any{"variable": "seen", "operator": "Assign", "value": "{!$Record.Note}"}),
			element(3, "Create Records", map[string]any{
				"object": "Product",
				"fieldValues": []any{
					map[string]any{"field": "Name", "value": "{!$Record.Note}"},
					map[string]any{"field": "Price", "value": 9.0},
				},
			}),
			element(4, "End", nil),
		},
		"connectors": []any{
			map[string]any{"id": 1, "from": 1, "to": 2, "kind": "normal"},
			map[string]any{"id": 2, "from": 2, "to": 3, "kind": "normal"},
			map[string]any{"id": 3, "from": 3, "to": 4, "kind": "normal"},
		},
		"triggerSubscriptions": []any{
			map[string]any{"flowType": "Platform Event-Triggered Flow", "triggerKey": "OrderPlaced"},
		},
	}}
	server := flowTestServer(t, flows, nil)
	ctx := context.Background()
	session := flowSession()
	if err := server.Services().Flows.PublishEvent(ctx, session, "OrderPlaced",
		map[string]Value{"Note": "FromEvent"}); err != nil {
		t.Fatal(err)
	}
	// Async like main: publish returns before the subscriber runs.
	before, err := server.Services().Data.Query(ctx, session, Query{
		Object: "Product", AllFields: true, Limit: 50,
		Filter: &Filter{Operator: FilterEqual, Field: "Name", Value: "FromEvent"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if before.Total != 0 {
		t.Fatalf("subscriber ran in publish transaction: %d records", before.Total)
	}
	if err := server.core.drainPlatformEvents(ctx); err != nil {
		t.Fatal(err)
	}
	result, err := server.Services().Data.Query(ctx, session, Query{
		Object: "Product", AllFields: true, Limit: 50,
		Filter: &Filter{Operator: FilterEqual, Field: "Name", Value: "FromEvent"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Total != 1 {
		t.Fatalf("subscriber created %d records, want 1", result.Total)
	}
	if err := server.Services().Flows.PublishEvent(ctx, session, "9Bad", map[string]Value{}); err == nil {
		t.Fatal("bad event name should fail")
	}
	tooMany := map[string]Value{}
	for index := 0; index < 101; index++ {
		tooMany["Field"+strings.Repeat("x", index+1)] = "v"
	}
	if err := server.Services().Flows.PublishEvent(ctx, session, "OrderPlaced", tooMany); err == nil {
		t.Fatal("over 100 values should fail")
	}
}

func TestRollbackInsideTransaction(t *testing.T) {
	server := flowTestServer(t, nil, nil)
	ctx := context.Background()
	session := flowSession()
	if err := server.Services().Transactions.Rollback(ctx, session); err == nil {
		t.Fatal("rollback outside transaction should fail")
	}
	err := server.Services().Transactions.InTransaction(ctx, session, TransactionOptions{},
		func(tx Services) error {
			if _, err := tx.Records.Create(ctx, session, "Product",
				map[string]Value{"Name": "RolledBack", "Price": 1.0}); err != nil {
				return err
			}
			if err := tx.Transactions.Rollback(ctx, session); err != nil {
				return err
			}
			_, err := tx.Records.Create(ctx, session, "Product",
				map[string]Value{"Name": "Kept", "Price": 2.0})
			return err
		})
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]int64{"RolledBack": 0, "Kept": 1} {
		result, err := server.Services().Data.Query(ctx, session, Query{
			Object: "Product", AllFields: true,
			Filter: &Filter{Operator: FilterEqual, Field: "Name", Value: name},
		})
		if err != nil {
			t.Fatal(err)
		}
		if result.Total != want {
			t.Fatalf("%s total %d want %d", name, result.Total, want)
		}
	}
}

func TestAvailableSlotsValidationAndList(t *testing.T) {
	server := flowTestServer(t, nil, nil)
	ctx := context.Background()
	session := flowSession()
	base := map[string]Value{
		"mode": "list", "appointmentObject": "Product", "scheduleObject": "Product",
		"startField": "Name", "endField": "Name", "staffField": "Name",
		"durationMinutes": 30.0, "maximumSlots": 12.0,
		"availabilityGuard": map[string]Value{
			"schedule": map[string]Value{
				"staff": "Name", "weekday": "Name", "start": "Name",
				"end": "Name", "active": "Name",
			},
		},
	}
	bad := map[string]Value{}
	for key, value := range base {
		bad[key] = value
	}
	bad["durationMinutes"] = 3.0
	if _, err := server.Services().Flows.AvailableSlots(ctx, session, bad,
		map[string]Value{"date": "2026-12-21", "staffId": "user-1"}); err == nil ||
		!strings.Contains(err.Error(), "Invalid available slots configuration") {
		t.Fatalf("duration err %v", err)
	}
	bad["durationMinutes"] = 30.0
	bad["mode"] = "sideways"
	if _, err := server.Services().Flows.AvailableSlots(ctx, session, bad, nil); err == nil ||
		!strings.Contains(err.Error(), "Invalid available slots mode") {
		t.Fatalf("mode err %v", err)
	}
	// Invalid date returns empty, as main assigns empty outputs.
	slots, err := server.Services().Flows.AvailableSlots(ctx, session, base,
		map[string]Value{"date": "not-a-date", "staffId": "user-1", "timeZone": "Europe/London"})
	if err != nil || len(slots) != 0 {
		t.Fatalf("invalid date slots %v err %v", slots, err)
	}
	// Future date, no matching shifts in Product records: empty.
	future := time.Now().AddDate(0, 0, 7).Format("2006-01-02")
	slots, err = server.Services().Flows.AvailableSlots(ctx, session, base,
		map[string]Value{"date": future, "staffId": "user-1", "timeZone": "Europe/London"})
	if err != nil || len(slots) != 0 {
		t.Fatalf("no shifts slots %v err %v", slots, err)
	}
}

func TestOrchestrationStageWaitingAndOutcome(t *testing.T) {
	server := flowTestServer(t, nil, nil)
	ctx := context.Background()
	session := flowSession()
	values := map[string]Value{
		"approvalMode": "ANY", "object": "Product", "recordId": "p1",
		"approvers": []Value{"user-2", "user-3"},
	}
	if _, err := server.Services().Flows.OrchestrationStage(ctx, session, "ManagerApproval", values); err != errOrchestrationWaiting {
		t.Fatalf("first call err %v, want waiting", err)
	}
	if _, err := server.Services().Flows.OrchestrationStage(ctx, session, "ManagerApproval", values); err != errOrchestrationWaiting {
		t.Fatalf("pending call err %v, want waiting", err)
	}
	// Approver decides (memory state), ANY resolves Approved.
	server.core.flowSvcMu.Lock()
	for _, state := range server.core.orchestrationStage {
		state.statuses["user-2"] = "Approved"
	}
	server.core.flowSvcMu.Unlock()
	outcome, err := server.Services().Flows.OrchestrationStage(ctx, session, "ManagerApproval", values)
	if err != nil || outcome != "Approved" {
		t.Fatalf("outcome %q err %v", outcome, err)
	}
	// Outcome rules copy main exactly.
	for rule, statuses := range map[string][]string{
		"ANY": {"Rejected", "Canceled"},
		"ALL": {"Approved", "Approved"},
	} {
		got, err := resolveOrchestrationOutcome(rule, statuses)
		if err != nil || got == "" {
			t.Fatalf("%s %v -> %q %v", rule, statuses, got, err)
		}
	}
	if got, _ := resolveOrchestrationOutcome("ALL", []string{"Approved", "Pending"}); got != "" {
		t.Fatalf("ALL pending %q", got)
	}
	if _, err := server.Services().Flows.OrchestrationStage(ctx, session, "Bad",
		map[string]Value{"approvalMode": "SOME", "object": "Product", "recordId": "p1"}); err == nil {
		t.Fatal("bad rule should fail")
	}
}

func TestAvailableSlotsBusinessCalendarGuard(t *testing.T) {
	server := flowTestServer(t, nil, nil)
	ctx := context.Background()
	session := flowSession()
	future := time.Now().AddDate(0, 0, 14)
	date := future.Format("2006-01-02")
	dayName := strings.ToLower(future.Weekday().String())
	weekly := map[string]Value{}
	for _, day := range []string{"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"} {
		weekly[day] = map[string]Value{"open": "09:00", "close": "17:00"}
	}
	calendar := map[string]Value{
		"timezone":    "Europe/London",
		"holidays":    []Value{map[string]Value{"date": date, "name": "Bank holiday"}},
		"weeklyHours": weekly,
	}
	server.core.memory.businessCalendars = map[string]map[string]Value{"tnt_1": calendar}
	config := map[string]Value{
		"mode": "validate", "appointmentObject": "Product", "scheduleObject": "Product",
		"startField": "Name", "endField": "Price", "staffField": "Name",
		"durationMinutes": 30.0, "maximumSlots": 12.0,
		"businessCalendarGuard": map[string]Value{"startInput": "Name", "endInput": "Price"},
		"availabilityGuard": map[string]Value{
			"schedule": map[string]Value{
				"staff": "Name", "weekday": "Name", "start": "Name",
				"end": "Name", "active": "Name",
			},
		},
	}
	inputs := map[string]Value{
		"date": date, "staffId": "user-1", "timeZone": "Europe/London",
		"selectedTime": "09:00", "allowedSlots": "|09:00|",
	}
	// Holiday: guard rejects, slot not free, empty like main.
	slots, err := server.Services().Flows.AvailableSlots(ctx, session, config, inputs)
	if err != nil || len(slots) != 0 {
		t.Fatalf("holiday slots %v err %v", slots, err)
	}
	// Guard unit errors copy main exactly.
	record := map[string]Value{"Start": date + "T09:00:00.000Z", "End": date + "T09:30:00.000Z"}
	guard := map[string]Value{"startInput": "Start", "endInput": "End"}
	if err := enforceBusinessCalendar(calendar, guard, record); err == nil ||
		!strings.Contains(err.Error(), "tenant holiday") {
		t.Fatalf("holiday guard err %v", err)
	}
	if err := enforceBusinessCalendar(nil, guard, record); err == nil ||
		!strings.Contains(err.Error(), "must be configured") {
		t.Fatalf("missing calendar err %v", err)
	}
	// No holiday, inside hours: valid. Outside hours: empty.
	calendar["holidays"] = []Value{}
	slots, err = server.Services().Flows.AvailableSlots(ctx, session, config, inputs)
	if err != nil || len(slots) != 1 || slots[0]["Valid"] != true {
		t.Fatalf("open day slots %v err %v", slots, err)
	}
	inputs["selectedTime"] = "18:00"
	inputs["allowedSlots"] = "|18:00|"
	slots, err = server.Services().Flows.AvailableSlots(ctx, session, config, inputs)
	if err != nil || len(slots) != 0 {
		t.Fatalf("outside hours slots %v err %v", slots, err)
	}
	// Closed day.
	weekly[dayName] = map[string]Value{"closed": true}
	inputs["selectedTime"] = "09:00"
	inputs["allowedSlots"] = "|09:00|"
	slots, err = server.Services().Flows.AvailableSlots(ctx, session, config, inputs)
	if err != nil || len(slots) != 0 {
		t.Fatalf("closed day slots %v err %v", slots, err)
	}
	if err := enforceBusinessCalendar(calendar, guard, record); err == nil ||
		!strings.Contains(err.Error(), "closed on "+dayName) {
		t.Fatalf("closed guard err %v", err)
	}
}

func TestOrchestrationApproversFromApprovalProcess(t *testing.T) {
	server := flowTestServer(t, nil, nil)
	ctx := context.Background()
	session := flowSession()
	server.core.memory.approvalProcesses = map[string]map[string]Value{
		"tnt_1/ManagerProcess": {
			"active": true, "objectApiName": "Product",
			"approverUserIds": []Value{"user-2", "user-3", "user-2"},
		},
		"tnt_1/InactiveProcess": {
			"active": false, "objectApiName": "Product",
			"approverUserIds": []Value{"user-2"},
		},
		"tnt_1/WrongObject": {
			"active": true, "objectApiName": "Order",
			"approverUserIds": []Value{"user-2"},
		},
	}
	values := map[string]Value{
		"approvalMode": "ALL", "object": "Product", "recordId": "p1",
		"approvalProcessApiName": "ManagerProcess",
	}
	if _, err := server.Services().Flows.OrchestrationStage(ctx, session, "ProcessStage", values); err != errOrchestrationWaiting {
		t.Fatalf("process stage err %v, want waiting", err)
	}
	server.core.flowSvcMu.Lock()
	var state *orchestrationStageState
	for _, candidate := range server.core.orchestrationStage {
		state = candidate
	}
	server.core.flowSvcMu.Unlock()
	if state == nil || len(state.approvers) != 2 {
		t.Fatalf("process approvers %v", state)
	}
	state.statuses["user-2"] = "Approved"
	if _, err := server.Services().Flows.OrchestrationStage(ctx, session, "ProcessStage", values); err != errOrchestrationWaiting {
		t.Fatalf("ALL one approved err %v, want waiting", err)
	}
	state.statuses["user-3"] = "Approved"
	outcome, err := server.Services().Flows.OrchestrationStage(ctx, session, "ProcessStage", values)
	if err != nil || outcome != "Approved" {
		t.Fatalf("ALL outcome %q err %v", outcome, err)
	}
	for _, process := range []string{"InactiveProcess", "WrongObject", "Missing"} {
		bad := map[string]Value{
			"approvalMode": "ANY", "object": "Product", "recordId": "p1",
			"approvalProcessApiName": process,
		}
		if _, err := server.Services().Flows.OrchestrationStage(ctx, session, "Bad"+process, bad); err == nil ||
			!strings.Contains(err.Error(), "does not match the target Object") {
			t.Fatalf("%s err %v", process, err)
		}
	}
}
