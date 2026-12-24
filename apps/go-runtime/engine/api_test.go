package engine

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

// Stub implementations prove every interface can be implemented as
// written and that generated code can call through Services.

type stubSessions struct{}

func (stubSessions) ValidateAccessToken(context.Context, string) (Session, error) {
	return Session{tenantID: "tenant-1", userID: "user-1"}, nil
}
func (stubSessions) VerifyPlatformRefreshToken(context.Context, string) (Session, error) {
	return Session{}, nil
}
func (stubSessions) SignInToApp(context.Context, AppSignInRequest) (AppSignInResult, error) {
	return AppSignInResult{}, nil
}
func (stubSessions) RefreshAppSession(context.Context, string, string) (Session, TokenPair, error) {
	return Session{}, TokenPair{}, nil
}
func (stubSessions) RefreshPlatformSession(context.Context, string) (Session, TokenPair, error) {
	return Session{}, TokenPair{}, nil
}
func (stubSessions) SignInPerson(_ context.Context, session Session, _ string, _ string) (Session, TokenPair, error) {
	return session, TokenPair{}, nil
}
func (stubSessions) SignOut(context.Context, Session) error { return nil }
func (stubSessions) ResolveHost(context.Context, string) (HostBinding, error) {
	return HostBinding{Kind: HostPlatform}, nil
}
func (stubSessions) ListApps(context.Context, Session) ([]AppSummary, error) { return nil, nil }

type stubData struct{}

func (stubData) Query(_ context.Context, session Session, query Query) (QueryResult, error) {
	if session.TenantID() == "" || query.Object == "" {
		return QueryResult{}, ErrPermissionDenied
	}
	return QueryResult{Records: []Record{{"Id": "record-1", "Name": "Tea"}}, Total: 1}, nil
}
func (stubData) QueryMany(ctx context.Context, session Session, queries []NamedQuery) (map[string]QueryResult, error) {
	results := make(map[string]QueryResult, len(queries))
	for _, named := range queries {
		result, err := stubData{}.Query(ctx, session, named.Query)
		if err != nil {
			return nil, err
		}
		results[named.Name] = result
	}
	return results, nil
}
func (stubData) First(context.Context, Session, string, []Criterion) (Record, bool, error) {
	return Record{}, false, nil
}
func (stubData) Aggregate(context.Context, Session, AggregateQuery) (float64, error) {
	return 0, nil
}
func (stubData) PicklistValues(context.Context, Session, string, string) ([]string, error) {
	return []string{"Open", "Paid"}, nil
}

type stubRecords struct{ created []map[string]Value }

func (records *stubRecords) Create(_ context.Context, _ Session, _ string, values map[string]Value) (Record, error) {
	records.created = append(records.created, values)
	return Record{"Id": "record-1"}, nil
}
func (stubRecords) Get(context.Context, Session, string, string) (Record, error) {
	return nil, ErrNotFound
}
func (stubRecords) Update(context.Context, Session, string, string, map[string]Value, UpdateOptions) (Record, error) {
	return Record{}, nil
}
func (stubRecords) Delete(context.Context, Session, string, string) error { return nil }
func (stubRecords) CreateMany(context.Context, Session, string, []map[string]Value) ([]Record, error) {
	return nil, nil
}
func (stubRecords) UpdateMany(context.Context, Session, string, []RecordUpdate) ([]Record, error) {
	return nil, nil
}
func (stubRecords) DeleteMany(context.Context, Session, string, []string) error { return nil }

type stubPermissions struct{}

func (stubPermissions) Allowed(context.Context, Session, string, PermissionAction) (bool, error) {
	return false, nil
}
func (stubPermissions) AllowedMany(_ context.Context, _ Session, checks []PermissionCheck) (map[PermissionCheck]bool, error) {
	answers := make(map[PermissionCheck]bool, len(checks))
	for _, check := range checks {
		answers[check] = false
	}
	return answers, nil
}
func (stubPermissions) Require(context.Context, Session, string, PermissionAction) error {
	return ErrPermissionDenied
}
func (stubPermissions) RequireRecord(context.Context, Session, string, string, PermissionAction) error {
	return ErrPermissionDenied
}
func (stubPermissions) VerifyPersonPIN(context.Context, Session, string, string) (bool, error) {
	return false, nil
}
func (stubPermissions) VerifyPIN(context.Context, Session, string, string) (bool, error) {
	return false, nil
}

type stubFlows struct{}

func (stubFlows) RunFlow(context.Context, Session, string, map[string]Value) (map[string]Value, error) {
	return nil, nil
}
func (stubFlows) RegisterAction(App, string, string, ActionFunc) error { return nil }
func (stubFlows) ExecuteAction(context.Context, Session, App, string, string, ActionInputs) (ActionResult, error) {
	return ActionResult{}, nil
}
func (stubFlows) BusinessContext(context.Context, Session, string, string, string) (string, error) {
	return "", nil
}
func (stubFlows) AvailableSlots(context.Context, Session, map[string]Value, map[string]Value) ([]Record, error) {
	return nil, nil
}
func (stubFlows) PublishEvent(context.Context, Session, string, map[string]Value) error {
	return nil
}
func (stubFlows) OrchestrationStage(context.Context, Session, string, map[string]Value) (string, error) {
	return "Approved", nil
}

type stubCredentials struct{}

func (stubCredentials) Callout(context.Context, Session, string, map[string]Value, string) (CalloutResult, error) {
	return CalloutResult{Status: 200}, nil
}
func (stubCredentials) SendMessage(context.Context, Session, Channel, string, []string, string) (int, error) {
	return 200, nil
}
func (stubCredentials) ConnectedNames(context.Context, Session) ([]string, error) {
	return nil, nil
}

type stubDocuments struct{}

func (stubDocuments) CreatePDF(context.Context, Session, string, string) (string, error) {
	return "file-1", nil
}

type stubGuests struct{}

func (stubGuests) GuestLink(context.Context, Session, string, string) (string, error) {
	return "/guest/0123456789abcdef0123456789abcdef.secret", nil
}

type stubTransactions struct{ services Services }

func (transactions stubTransactions) InTransaction(_ context.Context, _ Session, _ TransactionOptions, run func(Services) error) error {
	return run(transactions.services)
}
func (stubTransactions) Rollback(context.Context, Session) error { return nil }

var (
	_ SessionService     = stubSessions{}
	_ DataService        = stubData{}
	_ RecordService      = (*stubRecords)(nil)
	_ PermissionService  = stubPermissions{}
	_ FlowService        = stubFlows{}
	_ CredentialService  = stubCredentials{}
	_ DocumentService    = stubDocuments{}
	_ GuestService       = stubGuests{}
	_ TransactionService = stubTransactions{}
)

func TestGeneratedActionCallsThroughServices(t *testing.T) {
	records := &stubRecords{}
	services := Services{
		Sessions:    stubSessions{},
		Data:        stubData{},
		Records:     records,
		Permissions: stubPermissions{},
		Flows:       stubFlows{},
		Credentials: stubCredentials{},
		Documents:   stubDocuments{},
		Guests:      stubGuests{},
	}
	services.Transactions = stubTransactions{services: services}

	session, err := services.Sessions.ValidateAccessToken(context.Background(), "token")
	if err != nil {
		t.Fatal(err)
	}
	if session.TenantID() != "tenant-1" || !session.IsPlatformSession() {
		t.Fatalf("unexpected session: tenant %q app %q", session.TenantID(), session.AppAPI())
	}

	// One generated action: query the page data, then write in a
	// transaction and return a client effect.
	action := func(ctx context.Context, services Services, session Session, inputs ActionInputs) (ActionResult, error) {
		page, err := services.Data.QueryMany(ctx, session, []NamedQuery{
			{Name: "TillPage/CartGrid", Query: Query{ID: "q1", Object: "Cart", AllFields: true}},
		})
		if err != nil {
			return ActionResult{}, err
		}
		if page["TillPage/CartGrid"].Total != 1 {
			return ActionResult{}, errors.New("page data missing")
		}
		var result ActionResult
		err = services.Transactions.InTransaction(ctx, session, TransactionOptions{RequestID: inputs.RequestID},
			func(tx Services) error {
				cart, err := tx.Records.Create(ctx, session, "Cart", map[string]Value{"Total": 9.75})
				if err != nil {
					return err
				}
				result.Effects = append(result.Effects, Effect{
					Kind: EffectPrint, Template: "Receipt", RecordID: cart["Id"].(string),
				})
				return nil
			})
		return result, err
	}

	result, err := action(context.Background(), services, session, ActionInputs{RequestID: "tap-1"})
	if err != nil {
		t.Fatal(err)
	}
	if len(records.created) != 1 || len(result.Effects) != 1 || result.Effects[0].Kind != EffectPrint {
		t.Fatalf("unexpected action result: created %d effects %+v", len(records.created), result.Effects)
	}
}

func TestErrorCodesMatchByCode(t *testing.T) {
	err := &Error{Code: CodeNotFound, Message: "Record not found", Cause: errors.New("sql: no rows")}
	if !errors.Is(err, ErrNotFound) || !IsNotFound(err) {
		t.Fatal("not-found error did not match ErrNotFound")
	}
	if IsPermissionDenied(err) {
		t.Fatal("not-found error matched permission denied")
	}
}

func TestTokenPairStringRedactsSecrets(t *testing.T) {
	tokens := TokenPair{
		AccessToken:     "access-secret",
		RefreshToken:    "refresh-secret",
		AccessExpiresAt: time.Now(),
	}
	if strings.Contains(tokens.String(), "secret") || strings.Contains(tokens.GoString(), "secret") {
		t.Fatal("token pair string leaked a secret")
	}
}

func (stubData) QueryEach(context.Context, Session, []NamedQuery) (map[string]QueryResult, map[string]error) {
	return nil, nil
}
