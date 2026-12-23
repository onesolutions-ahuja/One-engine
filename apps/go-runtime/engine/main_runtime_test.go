package engine

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

// Main-runtime behaviour: info/confirm effects with branch events,
// FLOW effect, CREATEPDF device step, WAIT durable continuation,
// SIGNIN, GUESTLINK and the VERIFYPIN gate.

func TestInfoEffectAndOkBranch(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"INFOSCREEN","message":{"kind":"literal","value":"Paid"},
			  "style":{"kind":"literal","value":"danger"},"size":{"kind":"literal","value":"large"},
			  "body":[{"name":"LET","object":"afterOk","values":[{"kind":"literal","value":1}]}]},
			 {"name":"LET","object":"after","values":[{"kind":"literal","value":2}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Effects) != 1 || result.Effects[0].Kind != EffectInfoScreen ||
		result.Effects[0].Message != "Paid" || result.Effects[0].Style != "danger" ||
		result.Effects[0].Size != "large" {
		t.Fatalf("info effects = %+v", result.Effects)
	}
	if _, ran := result.Values["afterOk"]; ran || result.Values["after"] != 2.0 {
		t.Fatalf("what follows OK must wait, the other steps go on: %+v", result.Values)
	}
	if result.Effects[0].Yes != "click__box1__yes" {
		t.Fatalf("answer event = %q", result.Effects[0].Yes)
	}
	session := Session{tenantID: "tenant-1", userID: "user-1"}
	result, err = core.runBinding(context.Background(), session, pkg,
		"TillPage/PayButton/click", result.Effects[0].Yes, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if _, again := result.Values["after"]; again || result.Values["afterOk"] != 1.0 {
		t.Fatalf("ok values = %+v", result.Values)
	}
}

func TestFlowEffectAndContinuation(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"FLOW","object":"SendReceipt"},
			 {"name":"LET","object":"after","values":[{"kind":"literal","value":1}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Effects) != 1 || result.Effects[0].Kind != EffectFlow ||
		result.Effects[0].FlowAPI != "SendReceipt" || result.Values["after"] != 1.0 {
		t.Fatalf("flow result = %+v", result)
	}
	flows := core.services.Flows.(*stepsFakeFlows)
	if len(flows.ran) != 0 {
		t.Fatalf("FLOW must not run server-side before WAIT: %v", flows.ran)
	}
	// After WAIT the same step runs server-side.
	state := newActionState(core, Session{tenantID: "tenant-1", userID: "user-1"}, pkg, ActionInputs{})
	state.continuation = true
	steps := pkg.functions.bindings["TillPage/PayButton/click"].Events["click"].Steps
	if _, err := state.runStepsResult(context.Background(), steps); err != nil {
		t.Fatal(err)
	}
	if len(flows.ran) != 1 || flows.ran[0] != "SendReceipt" {
		t.Fatalf("continuation flows = %v", flows.ran)
	}
}

func TestCreatePDFNeedsAndAnswer(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"CREATEPDF","object":"Receipt","alias":"pdf",
			  "values":[{"kind":"literal","value":"record-1"}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if result.Needs == nil || result.Needs.Kind != NeedsCreatePDF ||
		result.Needs.Template != "Receipt" || result.Needs.RecordID != "record-1" {
		t.Fatalf("createpdf needs = %+v", result.Needs)
	}
	result, err = runTestBinding(t, core, pkg, ActionInputs{
		Answers: map[string]Value{"createPdf": Record{"FileId": "asset:9"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	pdf, _ := result.Values["pdf"].(Record)
	if pdf["FileId"] != "asset:9" {
		t.Fatalf("pdf alias = %+v", result.Values["pdf"])
	}
	// After WAIT the server renders through Documents.
	state := newActionState(core, Session{tenantID: "tenant-1", userID: "user-1"}, pkg, ActionInputs{})
	state.continuation = true
	steps := pkg.functions.bindings["TillPage/PayButton/click"].Events["click"].Steps
	result, err = state.runStepsResult(context.Background(), steps)
	if err != nil {
		t.Fatal(err)
	}
	pdf, _ = result.Values["pdf"].(Record)
	if pdf["FileId"] != "file-1" {
		t.Fatalf("continuation pdf = %+v", result.Values["pdf"])
	}
}

func TestWaitResultAndParkedPayload(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"WAIT","values":[{"kind":"literal","value":0},{"kind":"literal","value":30}]},
			 {"name":"FLOW","object":"AfterWait"}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if result.Wait == nil || result.Wait.Seconds != 30 ||
		!strings.HasPrefix(result.Wait.ResumeStep, "wait:") {
		t.Fatalf("wait = %+v", result.Wait)
	}
	payload, ok := core.waitPayloads[result.Wait.ResumeStep]
	if !ok || len(payload.Steps) != 1 || payload.Steps[0].Name != "FLOW" {
		t.Fatalf("parked payload = %+v ok=%v", payload, ok)
	}
}

func TestWaitRegisteredActionResumes(t *testing.T) {
	server, _ := sampleServer(t)
	defer server.Close()
	resumed := make(chan string, 1)
	app := App{TenantID: "tnt_1", AppID: "app_1", AppAPI: "TILL", Version: 1}
	err := server.Services().Flows.RegisterAction(app, "wait/test", "click",
		func(_ context.Context, _ Services, _ Session, inputs ActionInputs) (ActionResult, error) {
			if inputs.Continuation == "" {
				return ActionResult{Wait: &WaitRequest{Seconds: 1, ResumeStep: "step-2"}}, nil
			}
			resumed <- inputs.Continuation
			return ActionResult{}, nil
		})
	if err != nil {
		t.Fatal(err)
	}
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	result, err := server.Services().Flows.ExecuteAction(
		context.Background(), session, app, "wait/test", "click", ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if result.Wait == nil || result.Wait.ResumeStep != "step-2" {
		t.Fatalf("wait = %+v", result.Wait)
	}
	select {
	case continuation := <-resumed:
		if continuation != "step-2" {
			t.Fatalf("continuation = %q", continuation)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("registered action did not resume after WAIT")
	}
}

func TestSignInPersonMemory(t *testing.T) {
	staffID := "11111111-1111-4111-8111-111111111111"
	managerID := "22222222-2222-4222-8222-222222222222"
	server, err := NewServer(context.Background(), Config{
		TenantRoot: t.TempDir(),
		Memory: &MemoryConfig{Users: []MemoryUser{
			{TenantID: "tnt_1", UserID: "user-1", StaffID: staffID,
				StaffName: "Sam", StaffPIN: "4321"},
			{TenantID: "tnt_1", UserID: managerID, DisplayName: "Manager", PIN: "9876"},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	actor := Session{tenantID: "tnt_1", userID: "user-1", familyID: "memory-user-1"}
	// Staff PIN: same token, staff identity set.
	session, tokens, err := server.Services().Sessions.SignInPerson(
		context.Background(), actor, staffID, "4321")
	if err != nil {
		t.Fatal(err)
	}
	if session.staffID != staffID || session.staffName != "Sam" || tokens.AccessToken != "" {
		t.Fatalf("staff session = %+v tokens=%+v", session, tokens)
	}
	// Wrong staff PIN, then lockout after 5 wrong.
	for attempt := 0; attempt < 5; attempt++ {
		_, _, err = server.Services().Sessions.SignInPerson(
			context.Background(), actor, staffID, "0000")
		if err == nil {
			t.Fatal("wrong staff PIN accepted")
		}
	}
	if !strings.Contains(err.Error(), "Locked") {
		t.Fatalf("5th wrong staff PIN error = %v, want Locked", err)
	}
	// User PIN: new session and tokens.
	session, tokens, err = server.Services().Sessions.SignInPerson(
		context.Background(), actor, managerID, "9876")
	if err != nil {
		t.Fatal(err)
	}
	if session.userID != managerID || tokens.AccessToken == "" || tokens.RefreshToken == "" {
		t.Fatalf("user session = %+v", session)
	}
	if _, err := server.Services().Sessions.ValidateAccessToken(
		context.Background(), tokens.AccessToken); err != nil {
		t.Fatalf("new token does not validate: %v", err)
	}
	// Guest and bad input refused with main messages.
	guest := actor
	guest.guest = true
	if _, _, err := server.Services().Sessions.SignInPerson(
		context.Background(), guest, managerID, "9876"); err == nil ||
		!strings.Contains(err.Error(), "Guest screens cannot sign staff in") {
		t.Fatalf("guest sign-in error = %v", err)
	}
	if _, _, err := server.Services().Sessions.SignInPerson(
		context.Background(), actor, "nope", "9876"); err == nil ||
		!strings.Contains(err.Error(), "Wrong PIN or password") {
		t.Fatalf("bad user id error = %v", err)
	}
}

func TestGuestLinkMemoryUnavailable(t *testing.T) {
	server, _ := sampleServer(t)
	defer server.Close()
	session := Session{tenantID: "tnt_1", userID: "user-1"}
	_, err := server.Services().Guests.GuestLink(context.Background(), session,
		"TILL", "11111111-1111-4111-8111-111111111111")
	var engineError *Error
	if !errors.As(err, &engineError) || engineError.Code != CodeUnavailable {
		t.Fatalf("guest link error = %v", err)
	}
	if _, err := server.Services().Guests.GuestLink(context.Background(), session,
		"TILL", "not-a-record"); err == nil ||
		!strings.Contains(err.Error(), "GUESTLINK needs the record") {
		t.Fatalf("guest link validation = %v", err)
	}
}

func TestVerifyPersonPINMemory(t *testing.T) {
	server, _ := sampleServer(t)
	defer server.Close()
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	verified, err := server.Services().Permissions.VerifyPersonPIN(
		context.Background(), session, "1234", "Cashier")
	if err != nil || !verified {
		t.Fatalf("role gate = %v, %v", verified, err)
	}
	verified, err = server.Services().Permissions.VerifyPersonPIN(
		context.Background(), session, "1234", "Till.Discount")
	if err != nil || !verified {
		t.Fatalf("custom permission gate = %v, %v", verified, err)
	}
	verified, err = server.Services().Permissions.VerifyPersonPIN(
		context.Background(), session, "1234", "Manager")
	if err != nil || verified {
		t.Fatalf("wrong role gate = %v, %v", verified, err)
	}
	verified, err = server.Services().Permissions.VerifyPersonPIN(
		context.Background(), session, "0000", "Cashier")
	if err != nil || verified {
		t.Fatalf("wrong pin gate = %v, %v", verified, err)
	}
}

func TestSignInStepEffect(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"SIGNIN","alias":"person","values":[
			  {"kind":"literal","value":"11111111-1111-4111-8111-111111111111"},
			  {"kind":"literal","value":"4321"},
			  {"kind":"literal","value":"TillPage"}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Effects) != 1 || result.Effects[0].Kind != EffectScreen ||
		result.Effects[0].Page != "TillPage" {
		t.Fatalf("signin effects = %+v", result.Effects)
	}
	person, _ := result.Values["person"].(Record)
	if person["StaffName"] != "Sam" {
		t.Fatalf("person alias = %+v", result.Values["person"])
	}
}
