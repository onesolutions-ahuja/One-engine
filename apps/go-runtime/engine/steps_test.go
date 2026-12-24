package engine

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

// Stub services for step tests.

type stepsFakeData struct {
	firstRecord Record
	firstFound  bool
	records     []Record
	aggregate   float64
}

func (fake *stepsFakeData) Query(context.Context, Session, Query) (QueryResult, error) {
	return QueryResult{Records: fake.records, Total: int64(len(fake.records))}, nil
}
func (fake *stepsFakeData) QueryMany(context.Context, Session, []NamedQuery) (map[string]QueryResult, error) {
	return map[string]QueryResult{}, nil
}
func (fake *stepsFakeData) First(context.Context, Session, string, []Criterion) (Record, bool, error) {
	return fake.firstRecord, fake.firstFound, nil
}
func (fake *stepsFakeData) Aggregate(context.Context, Session, AggregateQuery) (float64, error) {
	return fake.aggregate, nil
}
func (fake *stepsFakeData) PicklistValues(context.Context, Session, string, string) ([]string, error) {
	return []string{"Open"}, nil
}

type stepsFakeRecords struct{ created []map[string]Value }

func (fake *stepsFakeRecords) Create(_ context.Context, _ Session, _ string, values map[string]Value) (Record, error) {
	fake.created = append(fake.created, values)
	return Record{"Id": "new-1"}, nil
}
func (fake *stepsFakeRecords) Get(context.Context, Session, string, string) (Record, error) {
	return nil, ErrNotFound
}
func (fake *stepsFakeRecords) Update(context.Context, Session, string, string, map[string]Value, UpdateOptions) (Record, error) {
	return Record{"Id": "updated-1"}, nil
}
func (fake *stepsFakeRecords) Delete(context.Context, Session, string, string) error { return nil }
func (fake *stepsFakeRecords) CreateMany(context.Context, Session, string, []map[string]Value) ([]Record, error) {
	return nil, nil
}
func (fake *stepsFakeRecords) UpdateMany(context.Context, Session, string, []RecordUpdate) ([]Record, error) {
	return nil, nil
}
func (fake *stepsFakeRecords) DeleteMany(context.Context, Session, string, []string) error {
	return nil
}

type stepsFakePermissions struct{}

func (stepsFakePermissions) Allowed(context.Context, Session, string, PermissionAction) (bool, error) {
	return true, nil
}
func (stepsFakePermissions) AllowedMany(_ context.Context, _ Session, checks []PermissionCheck) (map[PermissionCheck]bool, error) {
	answers := map[PermissionCheck]bool{}
	for _, check := range checks {
		answers[check] = true
	}
	return answers, nil
}
func (stepsFakePermissions) Require(context.Context, Session, string, PermissionAction) error {
	return nil
}
func (stepsFakePermissions) RequireRecord(context.Context, Session, string, string, PermissionAction) error {
	return nil
}
func (stepsFakePermissions) VerifyPIN(_ context.Context, _ Session, _ string, pin string) (bool, error) {
	return pin == "1234", nil
}
func (stepsFakePermissions) VerifyPersonPIN(_ context.Context, _ Session, pin string, _ string) (bool, error) {
	return pin == "1234", nil
}

type stepsFakeGuests struct{}

func (stepsFakeGuests) GuestLink(context.Context, Session, string, string) (string, error) {
	return "", &Error{Code: CodeUnavailable, Message: "Guest links need the platform database; memory mode has no guest tables"}
}

type stepsFakeSessions struct{ staffID string }

func (fake *stepsFakeSessions) ValidateAccessToken(context.Context, string) (Session, error) {
	return Session{}, ErrSessionInvalid
}
func (fake *stepsFakeSessions) VerifyPlatformRefreshToken(context.Context, string) (Session, error) {
	return Session{}, ErrSessionInvalid
}
func (fake *stepsFakeSessions) SignInToApp(context.Context, AppSignInRequest) (AppSignInResult, error) {
	return AppSignInResult{}, ErrSessionInvalid
}
func (fake *stepsFakeSessions) RefreshAppSession(context.Context, string, string) (Session, TokenPair, error) {
	return Session{}, TokenPair{}, ErrSessionInvalid
}
func (fake *stepsFakeSessions) RefreshPlatformSession(context.Context, string) (Session, TokenPair, error) {
	return Session{}, TokenPair{}, ErrSessionInvalid
}
func (fake *stepsFakeSessions) SignInPerson(_ context.Context, session Session, userID string, _ string) (Session, TokenPair, error) {
	fake.staffID = userID
	session.staffID = userID
	session.staffName = "Sam"
	return session, TokenPair{}, nil
}
func (fake *stepsFakeSessions) SignOut(context.Context, Session) error { return nil }
func (fake *stepsFakeSessions) ResolveHost(context.Context, string) (HostBinding, error) {
	return HostBinding{Kind: HostPlatform}, nil
}
func (fake *stepsFakeSessions) ListApps(context.Context, Session) ([]AppSummary, error) {
	return nil, nil
}

type stepsFakeCredentials struct{ sent []string }

func (fake *stepsFakeCredentials) Callout(context.Context, Session, string, map[string]Value, string) (CalloutResult, error) {
	return CalloutResult{Status: 200, Body: Record{"Status": "ok"}}, nil
}
func (fake *stepsFakeCredentials) SendMessage(_ context.Context, _ Session, channel Channel, credential string, arguments []string, _ string) (int, error) {
	fake.sent = append(fake.sent, string(channel)+":"+credential+":"+strings.Join(arguments, ","))
	return 200, nil
}
func (fake *stepsFakeCredentials) ConnectedNames(context.Context, Session) ([]string, error) {
	return []string{"SumUp"}, nil
}

type stepsFakeDocuments struct{}

func (stepsFakeDocuments) CreatePDF(context.Context, Session, string, string) (string, error) {
	return "file-1", nil
}

type stepsFakeFlows struct{ ran []string }

func (fake *stepsFakeFlows) RunFlow(_ context.Context, _ Session, flowAPI string, _ map[string]Value) (map[string]Value, error) {
	fake.ran = append(fake.ran, flowAPI)
	return nil, nil
}
func (fake *stepsFakeFlows) RegisterAction(App, string, string, ActionFunc) error { return nil }
func (fake *stepsFakeFlows) ExecuteAction(context.Context, Session, App, string, string, ActionInputs) (ActionResult, error) {
	return ActionResult{}, nil
}
func (fake *stepsFakeFlows) BusinessContext(context.Context, Session, string, string, string) (string, error) {
	return "", nil
}
func (fake *stepsFakeFlows) AvailableSlots(context.Context, Session, map[string]Value, map[string]Value) ([]Record, error) {
	return nil, nil
}
func (fake *stepsFakeFlows) PublishEvent(context.Context, Session, string, map[string]Value) error {
	return nil
}
func (fake *stepsFakeFlows) OrchestrationStage(context.Context, Session, string, map[string]Value) (string, error) {
	return "Approved", nil
}

func stepsTestCore() (*engineCore, *stepsFakeData) {
	data := &stepsFakeData{aggregate: 42}
	core := &engineCore{services: Services{
		Sessions:    &stepsFakeSessions{},
		Guests:      stepsFakeGuests{},
		Data:        data,
		Records:     &stepsFakeRecords{},
		Permissions: stepsFakePermissions{},
		Credentials: &stepsFakeCredentials{},
		Documents:   stepsFakeDocuments{},
		Flows:       &stepsFakeFlows{},
	}}
	return core, data
}

func stepsTestPackage(t *testing.T, bindings map[string]string) *tenantPackage {
	t.Helper()
	pkg := &tenantPackage{}
	pkg.functions.bindings = map[string]*binding{}
	for key, raw := range bindings {
		parsed, err := parseBinding(json.RawMessage(raw))
		if err != nil {
			t.Fatalf("parseBinding %s: %v", key, err)
		}
		pkg.functions.bindings[key] = parsed
	}
	return pkg
}

func actionBinding(steps string) string {
	return `{"kind":"action-flows","events":{"click":{"steps":[` + steps + `]}}}`
}

func runTestBinding(t *testing.T, core *engineCore, pkg *tenantPackage, inputs ActionInputs) (ActionResult, error) {
	t.Helper()
	session := Session{tenantID: "tenant-1", userID: "user-1"}
	return core.runBinding(context.Background(), session, pkg, "TillPage/PayButton/click", "click", inputs)
}

func TestLetAndIf(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"LET","object":"total","values":[{"kind":"literal","value":5}]},
			 {"name":"IF","values":[{"kind":"binary","operator":">","left":{"kind":"reference","scope":"variable","path":["total"],"raw":"total"},"right":{"kind":"literal","value":3}}],
			  "body":[{"name":"INFOSCREEN","message":{"kind":"literal","value":"big"},"style":{"kind":"literal","value":"success"}}],
			  "elseBody":[{"name":"INFOSCREEN","message":{"kind":"literal","value":"small"}}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Effects) != 1 || result.Effects[0].Kind != EffectInfoScreen ||
		result.Effects[0].Message != "big" || result.Effects[0].Style != "success" {
		t.Fatalf("effects = %+v", result.Effects)
	}
	if result.Values["total"] != 5.0 {
		t.Fatalf("total = %v", result.Values["total"])
	}
}

func TestForEachCollection(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"LET","object":"total","values":[{"kind":"literal","value":0}]},
			 {"name":"FOREACH","object":"","alias":"item",
			  "source":{"kind":"call","name":"COLLECTION","category":"data","args":[
			    {"kind":"literal","value":"items"},{"kind":"literal","value":1},
			    {"kind":"literal","value":2},{"kind":"literal","value":3}]},
			  "body":[{"name":"LET","object":"total","values":[
			    {"kind":"binary","operator":"+",
			     "left":{"kind":"reference","scope":"variable","path":["total"],"raw":"total"},
			     "right":{"kind":"reference","scope":"variable","path":["item"],"raw":"item"}}]}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if result.Values["total"] != 6.0 || result.Values["item"] != 3.0 {
		t.Fatalf("values = %+v", result.Values)
	}
}

func TestWhileCap(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"WHILE","values":[{"kind":"literal","value":true}],
			  "body":[{"name":"LET","object":"x","values":[{"kind":"literal","value":1}]}]}`),
	})
	_, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err == nil || !strings.Contains(err.Error(), "1000") {
		t.Fatalf("while cap error = %v", err)
	}
}

func TestConfirmEffectAndBranches(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"LET","object":"before","values":[{"kind":"literal","value":1}]},
			 {"name":"CONFIRMSCREEN","message":{"kind":"literal","value":"Refund?"},
			  "style":{"kind":"literal","value":"danger"},"size":{"kind":"literal","value":"small"},
			  "body":[{"name":"LET","object":"choice","values":[{"kind":"literal","value":"done"}]}],
			  "elseBody":[{"name":"LET","object":"choice","values":[{"kind":"literal","value":"kept"}]}]},
			 {"name":"LET","object":"after","values":[{"kind":"literal","value":2}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if result.Needs != nil || len(result.Effects) != 1 ||
		result.Effects[0].Kind != EffectConfirmScreen ||
		result.Effects[0].Message != "Refund?" ||
		result.Effects[0].Style != "danger" || result.Effects[0].Size != "small" {
		t.Fatalf("confirm result = %+v", result)
	}
	if result.Values["before"] != 1.0 {
		t.Fatalf("before = %v", result.Values["before"])
	}
	if result.Values["after"] != 2.0 {
		t.Fatal("the box shows after the save: the other steps go on")
	}
	yes, no := result.Effects[0].Yes, result.Effects[0].No
	// Yes runs only its own steps: the rest is saved already.
	session := Session{tenantID: "tenant-1", userID: "user-1"}
	result, err = core.runBinding(context.Background(), session, pkg,
		"TillPage/PayButton/click", yes, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if result.Values["choice"] != "done" {
		t.Fatalf("yes values = %+v", result.Values)
	}
	if _, ran := result.Values["before"]; ran {
		t.Fatal("pre-confirm steps must not re-run on the branch")
	}
	if _, ran := result.Values["after"]; ran {
		t.Fatal("steps after the box must not run twice")
	}
	result, err = core.runBinding(context.Background(), session, pkg,
		"TillPage/PayButton/click", no, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if result.Values["choice"] != "kept" {
		t.Fatalf("no values = %+v", result.Values)
	}
}

func TestCalloutSignalAndCachedRerun(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"CALLOUT","object":"SumUp.Start","alias":"result",
			  "fields":[{"field":"Amount","value":{"kind":"literal","value":10}}]},
			 {"name":"INFOSCREEN","message":{"kind":"reference","scope":"object","path":["result","Status"],"raw":"result.Status"}}`),
	})
	_, err := runTestBinding(t, core, pkg, ActionInputs{})
	var signal *calloutSignal
	if !errors.As(err, &signal) {
		t.Fatalf("error = %v, want calloutSignal", err)
	}
	if signal.operation != "SumUp.Start" || signal.fields["Amount"] != 10.0 ||
		signal.key == "" || signal.idempotencyKey == "" {
		t.Fatalf("signal = %+v", signal)
	}
	// Re-run with the cached answer: no signal, alias carries the body.
	ctx := context.WithValue(context.Background(), calloutCacheContextKey{},
		&outsideAnswers{callouts: map[string]CalloutResult{signal.key: {Status: 200, Body: Record{"Status": "ok"}}}})
	session := Session{tenantID: "tenant-1", userID: "user-1"}
	result, err := core.runBinding(ctx, session, pkg, "TillPage/PayButton/click", "click", ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Effects) != 1 || result.Effects[0].Message != "ok" {
		t.Fatalf("cached rerun effects = %+v", result.Effects)
	}
}

func TestGetRecordMiss(t *testing.T) {
	core, data := stepsTestCore()
	data.firstFound = false
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"GETRECORD","object":"Cart","alias":"found",
			  "fields":[{"field":"Name","value":{"kind":"literal","value":"x"}}]},
			 {"name":"IF","values":[{"kind":"call","name":"ISBLANK","category":"universal","args":[
			    {"kind":"reference","scope":"object","path":["found","Id"],"raw":"found.Id"}]}],
			  "body":[{"name":"INFOSCREEN","message":{"kind":"literal","value":"missing"}}]}`),
	})
	result, err := runTestBinding(t, core, pkg, ActionInputs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Effects) != 1 || result.Effects[0].Message != "missing" {
		t.Fatalf("effects = %+v", result.Effects)
	}
	if record, ok := result.Values["found"].(Record); !ok || len(record) != 0 {
		t.Fatalf("found = %#v, want empty Record", result.Values["found"])
	}
}

func TestBindingKindsAndValue(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"expr": `{"kind":"expression","expression":{"kind":"binary","operator":"+","left":{"kind":"literal","value":2},"right":{"kind":"literal","value":3}}}`,
		"data": `{"kind":"data-value","value":"saved"}`,
	})
	session := Session{tenantID: "tenant-1", userID: "user-1"}
	value, err := core.evaluateBindingValue(context.Background(), session, pkg, "expr", ActionInputs{})
	if err != nil || value != 5.0 {
		t.Fatalf("expression value = %v, %v", value, err)
	}
	result, err := core.runBinding(context.Background(), session, pkg, "data", "", ActionInputs{})
	if err != nil || result.Values["value"] != "saved" {
		t.Fatalf("data-value result = %+v, %v", result, err)
	}
	if _, err := parseBinding(json.RawMessage(`{"kind":"nope"}`)); err == nil {
		t.Fatal("unknown binding kind should error")
	}
	if _, err := parseBinding(json.RawMessage(`not json`)); err == nil {
		t.Fatal("malformed binding should error")
	}
}

func TestGuestLinkUnavailable(t *testing.T) {
	core, _ := stepsTestCore()
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"GUESTLINK","object":"","alias":"link","values":[
			  {"kind":"literal","value":"Quidtill"},{"kind":"literal","value":"record-1"}]}`),
	})
	_, err := runTestBinding(t, core, pkg, ActionInputs{})
	var engineError *Error
	if !errors.As(err, &engineError) || engineError.Code != CodeUnavailable {
		t.Fatalf("guestlink error = %v", err)
	}
}

func (fake *stepsFakeData) QueryEach(context.Context, Session, []NamedQuery) (map[string]QueryResult, map[string]error) {
	return nil, nil
}
