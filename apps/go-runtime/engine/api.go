// Package engine is the contract between generated tenant code and the
// shared GO Publish server.
//
// Generated code (one readable Go file per page, functions kept separate)
// calls only the interfaces in this file. It never touches SQL, never sees
// a secret, and never decides permissions for itself.
//
// Security rules every implementation of these interfaces must keep:
//
//   - The tenant always comes from the validated Session, never from a
//     value the client or generated code supplies.
//   - Every data, record, flow and credential call re-checks permissions
//     on the server, deny by default. PermissionService exists so the UI
//     can show or hide things; it is not a gate generated code can skip,
//     because the data calls enforce the same rules again.
//   - Named credentials are resolved by name inside the server. No method
//     in this package returns a secret, a credential base URL, or a PIN
//     hash, so none of those can reach a client or a tenant package.
//   - A Session can only be created by the engine after it validates a
//     platform token. Generated code can read a Session but cannot forge
//     one for another tenant or user.
package engine

import (
	"context"
	"errors"
	"time"
)

// Value is one field or formula value, matching what the App Studio
// runtime returns today:
//
//	nil, bool, string, float64 (number, currency, percent, rollup),
//	[]Value (collection), Record (record, address, geolocation)
//
// Dates are "2006-01-02" strings and datetimes are RFC 3339 strings,
// exactly as the runtime sends them. A multipicklist is one
// semicolon-joined string. An encrypted text field arrives masked
// unless the user may view encrypted data.
type Value = any

// Record is one object record: system fields (Id, CreatedAt,
// LastModifiedDate, OwnerId, RecordTypeId) plus every field the user
// may read.
//
// An absent key is not the same as a nil value. Absent means the field
// was never set, was cleared, or the user may not read it. Nil is only
// used where the runtime itself sends an explicit null.
type Record map[string]Value

// App identifies one published tenant app version. It is plain data;
// holding an App grants nothing. The engine checks on every call that
// the session tenant matches and that the user may open the app.
type App struct {
	TenantID string
	AppID    string
	AppAPI   string
	Version  int64
}

// Services is everything generated code is given. A page or action
// function receives Services plus the caller's Session, for example:
//
//	func TillPage(ctx context.Context, services engine.Services, session engine.Session) error
type Services struct {
	Sessions     SessionService
	Data         DataService
	Records      RecordService
	Permissions  PermissionService
	Flows        FlowService
	Credentials  CredentialService
	Documents    DocumentService
	Transactions TransactionService
	Guests       GuestService
}

// Error is the one error type generated code and the HTTP layer handle.
// Code is stable for clients; Message is safe to show a user; Field
// names the object field a validation error belongs to, when there is
// one. Cause keeps the internal error for server logs and is never
// sent to a client.
type Error struct {
	Code    string
	Message string
	Field   string
	Cause   error
}

func (err *Error) Error() string {
	if err.Message != "" {
		return err.Message
	}
	return err.Code
}

func (err *Error) Unwrap() error { return err.Cause }

// Is matches by Code, so errors.Is(err, engine.ErrNotFound) works for
// any engine error carrying that code.
func (err *Error) Is(target error) bool {
	other, ok := target.(*Error)
	return ok && err.Code == other.Code
}

// Error codes. The messages copy the words the runtime uses today.
const (
	CodeNotFound         = "not_found"
	CodePermissionDenied = "permission_denied"
	CodeSessionInvalid   = "session_invalid"
	CodeSessionExpired   = "session_expired"
	CodeValidation       = "validation"
	CodeConflict         = "conflict"
	CodeUnavailable      = "unavailable"
)

var (
	// ErrNotFound also covers "exists but you may not see it", so a
	// caller cannot probe for other tenants' or users' records.
	ErrNotFound         = &Error{Code: CodeNotFound, Message: "Record not found"}
	ErrPermissionDenied = &Error{Code: CodePermissionDenied, Message: "Permission denied"}
	ErrSessionInvalid   = &Error{Code: CodeSessionInvalid, Message: "Session is not valid"}
	ErrSessionExpired   = &Error{Code: CodeSessionExpired, Message: "Session has expired"}
	ErrValidation       = &Error{Code: CodeValidation, Message: "Validation failed"}
	ErrConflict         = &Error{Code: CodeConflict, Message: "Record has changed since it was loaded"}
	ErrUnavailable      = &Error{Code: CodeUnavailable, Message: "Service unavailable"}
)

// IsNotFound reports whether err is a not-found engine error.
func IsNotFound(err error) bool { return errors.Is(err, ErrNotFound) }

// IsPermissionDenied reports whether err is a permission-denied error.
func IsPermissionDenied(err error) bool { return errors.Is(err, ErrPermissionDenied) }

// Session is a validated platform identity. Login is always the single
// platform login; an app session is the same person opened into one
// app, never a separate user store.
//
// The fields are private on purpose: only the engine creates a Session,
// after validating a token exactly as the platform does. Roles and
// store assignments are deliberately not fields here, because the
// platform does not put them in a session; permission checks resolve
// them from SQL at check time.
type Session struct {
	pageSession     string
	tenantID        string
	userID          string
	staffID         string
	staffName       string
	familyID        string
	appAPI          string
	profileAPI      string
	displayName     string
	email           string
	timeZone        string
	locale          string
	currencyISOCode string
	managerID       string
	managerName     string
	guest           bool
	expiresAt       time.Time
	lastSeenAt      time.Time
}

func (session Session) TenantID() string { return session.tenantID }
func (session Session) UserID() string   { return session.userID }
func (session Session) StaffID() string  { return session.staffID }

// withoutStaff is the session with the sign-in's own rights: checking
// a PIN reads a Staff Member whoever is on the till now.
func (session Session) withoutStaff() Session {
	session.staffID, session.staffName = "", ""
	return session
}

func (session Session) StaffName() string { return session.staffName }
func (session Session) FamilyID() string  { return session.familyID }

// PageSessionID is @ThisPage.Session.Id. The TS app keeps one per page and
// tab and sends it with each call; every other client is its sign-in.
func (session Session) PageSessionID() string {
	if session.pageSession != "" {
		return session.pageSession
	}
	return session.familyID
}

func (session Session) AppAPI() string          { return session.appAPI }
func (session Session) ProfileAPI() string      { return session.profileAPI }
func (session Session) DisplayName() string     { return session.displayName }
func (session Session) Email() string           { return session.email }
func (session Session) TimeZone() string        { return session.timeZone }
func (session Session) Locale() string          { return session.locale }
func (session Session) CurrencyISOCode() string { return session.currencyISOCode }
func (session Session) ManagerID() string       { return session.managerID }
func (session Session) ManagerName() string     { return session.managerName }
func (session Session) Guest() bool             { return session.guest }
func (session Session) ExpiresAt() time.Time    { return session.expiresAt }
func (session Session) LastSeenAt() time.Time   { return session.lastSeenAt }

// IsPlatformSession reports whether this is the parent platform login
// rather than a session opened into one app.
func (session Session) IsPlatformSession() bool { return session.appAPI == "" }

// TokenPair is a freshly issued access and refresh token. The values
// are secrets: hand them to the client over the sign-in response (or
// the refresh cookie) and never log, store, or put them in a package.
type TokenPair struct {
	AccessToken      string
	RefreshToken     string
	AccessExpiresAt  time.Time
	RefreshExpiresAt *time.Time // nil means the app setting is "never"
}

// String redacts the tokens so a stray log line cannot leak them.
func (tokens TokenPair) String() string   { return "TokenPair{redacted}" }
func (tokens TokenPair) GoString() string { return "engine.TokenPair{redacted}" }

// HostKind says what a request host is bound to.
type HostKind string

const (
	HostPlatform HostKind = "platform" // app switcher is used
	HostTenant   HostKind = "tenant"   // tenant login domain
	HostApp      HostKind = "app"      // custom domain bound to one app
)

// HostBinding is the result of resolving a request host. A custom
// domain is bound to exactly one tenant and app; the platform host
// binds to neither and the app switcher decides.
type HostBinding struct {
	Kind            HostKind
	TenantID        string // app and tenant hosts only
	AppAPI          string // app hosts only
	AllowAllTenants bool   // app host may serve other tenants' users of the same app
}

// AppSummary is one app the signed-in user may open, for the switcher.
type AppSummary struct {
	AppAPI string
	Label  string
	// Go marks the published GO version of the app, shown beside
	// the current app as "<label> (GO)" in the switcher.
	Go      bool
	Version int64
}

// AppSignInRequest opens one app from an existing platform login.
type AppSignInRequest struct {
	PlatformRefreshToken string
	AppAPI               string
	Host                 string // custom-domain binding is enforced against this host
}

// AppSignInResult is the app session plus its tokens.
type AppSignInResult struct {
	Session Session
	Tokens  TokenPair
}

// SessionService validates platform sessions and opens apps from them.
// It has no user store of its own; every method checks the same
// platform session tables and rules the current server checks
// (revoked, expired, idle, MFA, licence, login boundary, app access).
type SessionService interface {
	// ValidateAccessToken checks a Bearer access token and returns the
	// identity behind it. Idle timeout follows the platform rules:
	// platform sessions idle out, app sessions run to the app sign-in
	// expiry setting. The lock-screen idle minutes from the app
	// settings are a client lock, enforced by the shell and web code.
	ValidateAccessToken(ctx context.Context, accessToken string) (Session, error)

	// VerifyPlatformRefreshToken checks a platform refresh token
	// without rotating or consuming it.
	VerifyPlatformRefreshToken(ctx context.Context, refreshToken string) (Session, error)

	// SignInToApp exchanges a platform login for an app session. The
	// app must be installed for the tenant, the user must hold
	// App:<api> read, and a custom domain must be bound to this app
	// (and tenant, unless it allows all tenants).
	SignInToApp(ctx context.Context, request AppSignInRequest) (AppSignInResult, error)

	// RefreshAppSession rotates an app session's tokens. Losing app
	// access ends the session instead of refreshing it.
	RefreshAppSession(ctx context.Context, appAPI string, refreshToken string) (Session, TokenPair, error)

	// RefreshPlatformSession rotates the platform login's tokens.
	RefreshPlatformSession(ctx context.Context, refreshToken string) (Session, TokenPair, error)

	// SignInPerson switches the signed-in person, for SIGNIN.
	// Staff sign-in (StaffMember of the actor, PIN) returns the
	// same session with staff identity set and an empty TokenPair:
	// the token does not change. User sign-in (PIN or password)
	// returns the new session and its tokens. PIN lockout copies
	// the runtime: 5 wrong tries lock for 15 minutes.
	SignInPerson(ctx context.Context, session Session, userID string, pinOrPassword string) (Session, TokenPair, error)

	// SignOut revokes the whole sign-in family, platform and app
	// sessions alike, matching the platform today.
	SignOut(ctx context.Context, session Session) error

	// ResolveHost binds a request host to the platform, a tenant, or
	// one tenant app. Only verified custom domains resolve as app
	// hosts; the platform host never does.
	ResolveHost(ctx context.Context, host string) (HostBinding, error)

	// ListApps returns the apps this user may open, for the platform
	// app switcher. Apps without App:<api> read are left out.
	ListApps(ctx context.Context, session Session) ([]AppSummary, error)
}

// FieldRef names one field, optionally through one relationship hop
// such as Cart.Customer.Name (RelationshipPath ["Customer"], Field
// "Name"). In result records a related field is keyed by its dotted
// path, for example "Customer.Name".
type FieldRef struct {
	Field            string
	RelationshipPath []string
}

// SortField is one sort key. Several may be given; they apply in
// order, nulls last, with the record Id as the final tiebreak, as the
// runtime sorts today.
type SortField struct {
	Field            string
	RelationshipPath []string
	Descending       bool
}

// FilterOperator is one filter operation. The values are the exact
// operator names the converter writes into data.json.
type FilterOperator string

const (
	FilterAnd         FilterOperator = "and"
	FilterOr          FilterOperator = "or"
	FilterNot         FilterOperator = "not"
	FilterEqual       FilterOperator = "eq"
	FilterNotEqual    FilterOperator = "ne"
	FilterLess        FilterOperator = "lt"
	FilterLessEqual   FilterOperator = "lte"
	FilterGreater     FilterOperator = "gt"
	FilterGreaterEq   FilterOperator = "gte"
	FilterContains    FilterOperator = "contains"
	FilterStartsWith  FilterOperator = "startsWith"
	FilterMatches     FilterOperator = "matches" // Excel-style wildcards, as today
	FilterIncludes    FilterOperator = "includes"
	FilterExcludes    FilterOperator = "excludes"
	FilterIn          FilterOperator = "in"
	FilterIsBlank     FilterOperator = "isBlank"
	FilterIsNotBlank  FilterOperator = "isNotBlank"
	FilterIncludesAny FilterOperator = "includesAny"
	// FilterConstTrue / FilterConstFalse are a folded constant test
	// (the converter's const node, or a page-only expression-test
	// evaluated once): every record matches, or none does. They
	// carry no value, so no sentinel ever reaches Postgres.
	FilterConstTrue  FilterOperator = "constTrue"
	FilterConstFalse FilterOperator = "constFalse"
	// FilterExpressionTest is the converter's expression-test node:
	// a test that reads the record itself (field-to-field, or a
	// correlated COUNTIFS/SUMIFS over the record's Id). The data
	// resolver evaluates it per candidate record; see
	// expressionfilter.go.
	FilterExpressionTest FilterOperator = "expression-test"
)

// Filter is a filter tree with every value already evaluated by the
// generated code, so the engine only turns it into one prepared
// statement. And/Or use Children, Not uses Child, a leaf uses Field
// with Value (or Values for in/includesAny). A field-to-field test
// sets OtherField instead of Value.
//
// Blank and wildcard meaning copies the runtime: not-equal and
// is-blank also match records where the field was never set.
type Filter struct {
	Operator          FilterOperator
	Field             string
	RelationshipPath  []string
	Value             Value
	Values            []Value
	OtherField        string
	OtherRelationship []string
	Children          []*Filter
	Child             *Filter

	// Expression-test only: the converted expression, the object
	// whose records it tests, and the page values it may read.
	// Unexported because only the package-data converter builds
	// these; filterFingerprint covers them for cache keys.
	// relatedType is the SQL type of a field read through a lookup, set
	// just before the filter becomes SQL (typeRelatedFilters).
	relatedType string
	// related is the object that lookup points at, when it is known.
	related *nativeObject

	expression       *exprNode
	expressionObject string
	expressionValues map[string]Value
}

// Criterion is one simple field test, as GETRECORD and FOREACH use.
type Criterion struct {
	Field            string
	RelationshipPath []string
	Operator         FilterOperator // empty means eq
	Value            Value
}

// Query is one shared query from data.json, already merged by the
// converter so the same data is never fetched twice. ID is the shared
// query id ("q12") and lets the engine cache and de-duplicate within a
// request; leave it empty for an ad-hoc query.
//
// Fields lists what to fetch; AllFields fetches every readable field
// and wins over Fields. Unreadable fields are stripped by the engine
// either way. Limit 0 means the runtime default; the engine clamps to
// the runtime maximum. Search runs over the object's configured search
// fields only, as today.
type Query struct {
	ID        string
	Object    string
	Fields    []FieldRef
	AllFields bool
	Filter    *Filter
	Sort      []SortField
	Limit     int
	Offset    int
	Cursor    string
	Search    string
}

// QueryResult is one page of records. Total counts every matching
// record the user may see, from the same statement, not a second
// query. NextCursor continues after this page when it is not empty.
type QueryResult struct {
	Records    []Record
	Total      int64
	NextCursor string
}

// NamedQuery pairs a query with the binding key its result belongs to,
// so a page load can ask for everything at once.
type NamedQuery struct {
	Name  string
	Query Query
}

// AggregateFunction is one SUMIFS-style aggregate from data.json.
type AggregateFunction string

const (
	AggregateSum     AggregateFunction = "sum"
	AggregateCount   AggregateFunction = "count"
	AggregateAverage AggregateFunction = "average"
	AggregateMin     AggregateFunction = "min"
	AggregateMax     AggregateFunction = "max"
)

// AggregateQuery is one shared aggregate ("a3") with its criteria
// values already evaluated by the generated code.
type AggregateQuery struct {
	ID         string
	Object     string
	Function   AggregateFunction
	ValueField FieldRef // unused for count
	Criteria   []Criterion
}

// DataService resolves page data. Every call is permission-checked and
// tenant-scoped inside the engine, uses prepared statements, and
// honours record sharing, so generated code cannot widen what a user
// sees by asking differently.
type DataService interface {
	// Query runs one shared query.
	Query(ctx context.Context, session Session, query Query) (QueryResult, error)

	// QueryMany runs a page's preload queries together: identical
	// shared queries run once, the rest run in parallel, and results
	// come back keyed by binding name. One failure fails them all.
	QueryMany(ctx context.Context, session Session, queries []NamedQuery) (map[string]QueryResult, error)

	// QueryEach is QueryMany for a page: a query that fails is named with
	// its error, and the others still give their rows.
	QueryEach(ctx context.Context, session Session, queries []NamedQuery) (map[string]QueryResult, map[string]error)

	// First returns the first record matching the criteria, for
	// GETRECORD. Found is false with an empty Record when nothing
	// matches, matching the runtime's empty-record result.
	First(ctx context.Context, session Session, object string, criteria []Criterion) (record Record, found bool, err error)

	// Aggregate runs one shared aggregate. Count returns the count as
	// a number, as the formula functions do today.
	Aggregate(ctx context.Context, session Session, query AggregateQuery) (float64, error)

	// PicklistValues returns the allowed values for one picklist field,
	// in configured order.
	PicklistValues(ctx context.Context, session Session, object string, field string) ([]string, error)
}

// UpdateOptions carries the offline-sync guard for one update.
type UpdateOptions struct {
	// IfUnmodifiedSince, when set, makes the update fail with
	// ErrConflict if the record changed after this time.
	IfUnmodifiedSince *time.Time
}

// RecordUpdate is one record's new field values in a bulk update.
type RecordUpdate struct {
	ID     string
	Values map[string]Value
}

// RecordService writes records with the full runtime behaviour:
// defaults, validation rules, picklist and reference checks, before
// and after save flows, rollups, autonumber, history and delete
// cascade rules all run inside the write, exactly as today. It is not
// plain SQL CRUD and generated code must not try to replace it.
//
// Writes return the saved record, including defaults and formula
// fields, so callers never re-query to see what was stored.
type RecordService interface {
	Create(ctx context.Context, session Session, object string, values map[string]Value) (Record, error)
	Get(ctx context.Context, session Session, object string, recordID string) (Record, error)
	Update(ctx context.Context, session Session, object string, recordID string, values map[string]Value, options UpdateOptions) (Record, error)
	Delete(ctx context.Context, session Session, object string, recordID string) error

	// Bulk writes run as one transaction with set-based statements,
	// so a FOREACH over a collection is not one query per record.
	CreateMany(ctx context.Context, session Session, object string, values []map[string]Value) ([]Record, error)
	UpdateMany(ctx context.Context, session Session, object string, updates []RecordUpdate) ([]Record, error)
	DeleteMany(ctx context.Context, session Session, object string, recordIDs []string) error
}

// PermissionAction is one action on a resource. The values copy the
// platform permission model: an object resource ("Cart") takes read,
// create, edit, delete, viewAll and modifyAll; a field resource
// ("Cart.Total") takes read, create, edit and delete; "App:Quidtill"
// takes read and manage; "CustomPermission:Till_ManagerOverride"
// takes read.
type PermissionAction string

const (
	PermissionRead      PermissionAction = "read"
	PermissionCreate    PermissionAction = "create"
	PermissionEdit      PermissionAction = "edit"
	PermissionDelete    PermissionAction = "delete"
	PermissionViewAll   PermissionAction = "viewAll"
	PermissionModifyAll PermissionAction = "modifyAll"
	PermissionManage    PermissionAction = "manage"
	PermissionExecute   PermissionAction = "execute"
	PermissionSend      PermissionAction = "send"
)

// PermissionCheck is one resource and action pair.
type PermissionCheck struct {
	Resource string
	Action   PermissionAction
}

// PermissionService answers permission questions for UI and formula
// use (@ThisTenant.Permission...). Decisions are deny by default and
// deny wins, resolved from SQL at check time. The data and record
// services enforce the same decisions on every call regardless of
// what generated code checked first.
type PermissionService interface {
	Allowed(ctx context.Context, session Session, resource string, action PermissionAction) (bool, error)

	// AllowedMany answers many checks in one query, for a page that
	// shows or hides many things at once.
	AllowedMany(ctx context.Context, session Session, checks []PermissionCheck) (map[PermissionCheck]bool, error)

	// Require returns ErrPermissionDenied unless the check passes.
	Require(ctx context.Context, session Session, resource string, action PermissionAction) error

	// RequireRecord checks record-level access (owner, sharing rules,
	// viewAll/modifyAll, record type) for one record.
	RequireRecord(ctx context.Context, session Session, object string, recordID string, action PermissionAction) error

	// VerifyPIN checks a till PIN, for VERIFYPIN. An empty userID
	// checks the signed-in user; otherwise it checks that user or
	// staff member, as the runtime does. It returns only true or
	// false: wrong PIN, no PIN and locked PIN all return false, the
	// failure counter and lockout run server-side, and the PIN itself
	// is never stored or logged.
	VerifyPIN(ctx context.Context, session Session, userID string, pin string) (bool, error)

	// VerifyPersonPIN checks a PIN for a person holding the named
	// role or custom permission, for VERIFYPIN gates. Bool only:
	// wrong, missing and locked all return false, with the same
	// 5-wrong / 15-minute lockout as VerifyPIN.
	VerifyPersonPIN(ctx context.Context, session Session, pin string, roleOrPermission string) (bool, error)
}

// EffectKind is one client-side effect an action asks for. Effects are
// returned to the browser or Flutter shell, never executed on the
// server: screens, dialogs, device commands and printing happen where
// the user is.
type EffectKind string

const (
	EffectScreen        EffectKind = "screen"
	EffectCloseScreen   EffectKind = "close-screen"
	EffectLockScreen    EffectKind = "lock-screen"
	EffectInfoScreen    EffectKind = "info-screen"
	EffectConfirmScreen EffectKind = "confirm-screen"
	EffectSetValue      EffectKind = "set-value"
	EffectSetProperty   EffectKind = "set-property"
	EffectPageValue     EffectKind = "page-value"
	EffectRunOnPage     EffectKind = "run-on-page"
	EffectNavigate      EffectKind = "navigate"
	EffectFilter        EffectKind = "filter"
	EffectDevice        EffectKind = "device"
	EffectPrint         EffectKind = "print"
	EffectPairDisplay   EffectKind = "pair-display"
	EffectPairGuest     EffectKind = "pair-guest"
	EffectFlow          EffectKind = "flow"
	EffectSignIn        EffectKind = "sign-in" // live UI only: the browser signs in
)

// Effect is one client-side effect. Only the fields its Kind uses are
// set: screen uses Page, Mode, RecordID, Tab and Seconds; set-value
// and set-property use Component, Property and Value; device uses
// Device, DeviceCommand and Text; print uses Template, RecordID and
// Device; info-screen uses Message.
type Effect struct {
	Kind          EffectKind
	Page          string
	Mode          string // current, popup, fullscreen, forced, newwindow, second
	RecordID      string
	Tab           string
	Seconds       int
	Message       string
	Component     string
	Property      string
	Value         Value
	Device        string // the Named Device's Id or name
	DeviceCommand string
	Text          string
	Template      string
	Style         string // info/confirm: "" or "danger"
	Size          string // info/confirm: "small", "medium", "large"
	FlowAPI       string // flow: the flow to run after save
	// info/confirm: the event to run after OK or Yes, and after No;
	// blank when nothing follows.
	Yes string
	No  string

	// What the live UI also needs to know: which screen
	// arguments the action gave, and sign-in's own values.
	recordGiven, timeGiven   bool
	signInUser, signInSecret string
	said                     Value // the message as the formula gave it
	textGiven                bool
}

// NeedsKind is a question the client must answer before the action can
// finish, matching the runtime's confirm and location prompts.
type NeedsKind string

const (
	NeedsLocation  NeedsKind = "location"
	NeedsCreatePDF NeedsKind = "create-pdf"
)

// NeedsInput pauses an action: nothing is saved, the client answers,
// and the action runs again with the answer in ActionInputs.Answers
// under Key.
type NeedsInput struct {
	Kind   NeedsKind
	Key    string
	Prompt string
	// Template and RecordID are set for NeedsCreatePDF: what the
	// client must render, exactly as the main runtime's browser
	// CREATEPDF device step does.
	Template string
	RecordID string
}

// ActionInputs is what one action run receives: page and component
// values by name, answers to earlier NeedsInput questions, and the
// client's request id so a double tap cannot run the action twice.
type ActionInputs struct {
	Values    map[string]Value
	Answers   map[string]Value
	RequestID string
	// Live: the action runs for a page of the live UI (livepages.go).
	Live *livePage
	// Continuation is the opaque token the engine issued when this
	// action was scheduled after WAIT. Empty on a normal tap.
	Continuation string
}

// ActionResult is what one action run returns. Warnings carries
// post-commit failures the user should see without undoing the save,
// such as the runtime's "Saved, but not sent" message.
// WaitRequest asks the engine to pause this action, for WAIT.
// The engine creates a durable scheduled job and later calls
// ExecuteAction again with ActionInputs.Continuation set, so
// generated code resumes at ResumeStep, exactly as the main
// runtime's durable WAIT job resumes the action. Seconds is the
// delay, 1 second to 365 days.
type WaitRequest struct {
	Seconds    int
	ResumeStep string
}

type ActionResult struct {
	Values   map[string]Value
	Effects  []Effect
	Warnings []string
	Needs    *NeedsInput
	Wait     *WaitRequest
	// Written: every record this action saved or removed, in order. The
	// TS app draws them without reading its lists again.
	Written []WrittenRecord `json:"-"`
	// Created: the rows the action's own steps made, in order, so a
	// page that already drew them knows their saved ids.
	Created []CreatedRecord
}

// WrittenRecord names one saved record; Operation is create, update or
// delete.
type WrittenRecord struct {
	Object    string
	ID        string
	Operation string
}

type CreatedRecord struct {
	Object string
	ID     string
}

// ActionFunc is one generated action function. It must be safe to run
// again from the start: when an action makes a callout, the engine
// rolls the transaction back, makes the call outside it, and re-runs
// the action with the cached answer, exactly as the runtime does
// today. Apart from engine calls, an ActionFunc keeps no side effects
// of its own.
type ActionFunc func(ctx context.Context, services Services, session Session, inputs ActionInputs) (ActionResult, error)

// FlowService runs flows and generated actions on the server.
type FlowService interface {
	// RunFlow runs one autolaunched flow by API name on the server.
	// Immediate FLOW is a client effect after save (EffectFlow),
	// as in the main runtime; RunFlow is for after WAIT and
	// generated server code. Flow:<api> execute is checked inside.
	RunFlow(ctx context.Context, session Session, flowAPI string, inputs map[string]Value) (map[string]Value, error)

	// RegisterAction makes one generated action callable by its
	// binding key and event. The package loader calls this when a
	// tenant version is loaded; a republish registers the new version
	// and switches to it atomically.
	RegisterAction(app App, bindingKey string, event string, action ActionFunc) error

	// ExecuteAction runs one registered action for the Flutter shell
	// and web code: one transaction, effects returned to the client,
	// messages sent after commit, callouts by rollback and re-run.
	ExecuteAction(ctx context.Context, session Session, app App, bindingKey string, event string, inputs ActionInputs) (ActionResult, error)

	// BusinessContext reads or writes the actor's own business
	// context selection, for Get/Set/Clear Context flow elements.
	// Action is "get", "set" or "clear". Actor-only: a user can
	// only see and change their own selection
	// (md_user_context_selections), as in the main runtime.
	// Get returns the selected record id, "" when none.
	BusinessContext(ctx context.Context, session Session, action string, contextAPI string, recordID string) (string, error)

	// AvailableSlots lists bookable slots, for Get Available Slots.
	// Config and inputs carry the element config exactly as saved
	// (duration, window, resource); availability guard semantics
	// copy the main runtime.
	AvailableSlots(ctx context.Context, session Session, config map[string]Value, inputs map[string]Value) ([]Record, error)

	// PublishEvent publishes one platform event, for Publish
	// Platform Event. Subscribers run as in the main runtime;
	// forbidden in before-save and platform-event-triggered flows.
	PublishEvent(ctx context.Context, session Session, eventAPI string, values map[string]Value) error

	// OrchestrationStage pauses at an orchestration stage and
	// returns the resume label ("Approved" or "Rejected") once
	// the stage completes, copying main ANY/ALL semantics.
	OrchestrationStage(ctx context.Context, session Session, stage string, values map[string]Value) (string, error)
}

// Channel is one message channel. The values copy the formula command
// names.
type Channel string

const (
	ChannelEmail    Channel = "EMAIL"
	ChannelWhatsApp Channel = "WHATSAPP"
	ChannelSMS      Channel = "SMS"
)

// CalloutResult is one connector callout's answer. The body is the
// provider response only; it never contains the credential.
type CalloutResult struct {
	Status int
	Body   Value
}

// CredentialService uses named credentials without ever exposing them.
// The credential is found by name in the tenant's encrypted store,
// decrypted in server memory at call time, and injected into the
// outbound request. Generated code sees names and answers, never
// secrets or base URLs.
type CredentialService interface {
	// Callout runs one connector operation, named
	// "Connector.Operation" as the CALLOUT command writes it. The
	// idempotency key makes a re-run safe. NamedCredential read and
	// HTTPCallout execute are checked inside.
	Callout(ctx context.Context, session Session, operation string, fields map[string]Value, idempotencyKey string) (CalloutResult, error)

	// SendMessage sends one email, WhatsApp or SMS through the named
	// credential. Arguments keep the formula order: email is to,
	// subject, body, then attachments; WhatsApp and SMS are to,
	// message. Inside a transaction the send is queued and happens
	// after commit, in order, as today; a send failure then becomes
	// an ActionResult warning, not a rollback. It returns the
	// provider status.
	SendMessage(ctx context.Context, session Session, channel Channel, credentialName string, arguments []string, idempotencyKey string) (int, error)

	// ConnectedNames lists the tenant's connected credential names,
	// for CONNECTED(). Names only, never values.
	ConnectedNames(ctx context.Context, session Session) ([]string, error)
}

// DocumentService makes server-side documents.
type DocumentService interface {
	// CreatePDF renders one record with its print template on the
	// server and returns the stored file id. Immediate CREATEPDF
	// is a client device step (NeedsCreatePDF) as in the main
	// runtime; this is for CREATEPDF after WAIT. Printing itself
	// is a client effect (EffectPrint).
	CreatePDF(ctx context.Context, session Session, object string, recordID string) (fileID string, err error)
}

// GuestService issues guest links, for GUESTLINK. Security manage,
// guest access on and the record readable by the actor are checked
// inside; any live link for the app and record is revoked first.
// The returned string is the guest URL; its secret is shown once
// and only its hash is stored.
type GuestService interface {
	GuestLink(ctx context.Context, session Session, appAPIName string, recordID string) (string, error)
}

// TransactionOptions controls one action transaction.
type TransactionOptions struct {
	// RequestID makes the whole transaction idempotent: the same
	// request id from the same session runs once, however many times
	// the client sends it.
	RequestID string
}

// TransactionService gives generated actions the runtime's transaction
// behaviour: all record writes in one action commit together or roll
// back together, nested calls join with a savepoint, messages queue
// until after commit, and a PIN failure counter still commits even
// when the action rolls back.
type TransactionService interface {
	InTransaction(ctx context.Context, session Session, options TransactionOptions, run func(services Services) error) error

	// Rollback rolls back to the flow-start savepoint, for Roll
	// Back Records. Variables are not rolled back, as in main.
	Rollback(ctx context.Context, session Session) error
}
