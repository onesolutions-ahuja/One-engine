package engine

import (
	"context"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline"
)

// Config starts the shared GO Publish server. One server serves every
// tenant: packages come from TenantRoot, identity, permissions and
// data come from the platform database, and tenant isolation is
// enforced from the validated session on every call.
type Config struct {
	// TenantRoot holds tenants/<tenantId>/apps/<appId>/versions/<n>/.
	TenantRoot string
	// QuickStart answers before the index hints are in place; the caller
	// runs Reload for them.
	QuickStart bool
	// DatabaseURL is the platform Postgres database. Empty selects
	// memory mode (tests and the sample package), which must never
	// serve real tenants.
	DatabaseURL string
	// PlatformHost is the parent login host. Default copies the
	// platform: METADRIVE_PLATFORM_WEB_HOST or unesolutions.co.uk.
	PlatformHost string
	// CredentialKeys decrypts named credentials, by key id. Values
	// are 32-byte AES keys from the server environment, never from a
	// tenant package.
	CredentialKeys map[string][]byte
	// Memory seeds memory mode.
	Memory *MemoryConfig
	// HTTPClient makes credential callouts. Default is a client with
	// the runtime's timeout and no redirect following.
	HTTPClient *http.Client
}

// MemoryConfig seeds memory mode: static users, records and role
// assignments for tests and the sample package.
type MemoryConfig struct {
	Users       []MemoryUser
	Records     map[string][]Record // "<tenantId>/<Object>" -> records
	RolesByUser map[string][]string // "<tenantId>/<userId>" -> package role names
	Credentials map[string]MemoryCredential
	// BusinessCalendars is tenantId -> business-calendar setting
	// properties (timezone, holidays, weeklyHours), memory mode.
	BusinessCalendars map[string]map[string]Value
	// ApprovalProcesses is "<tenantId>/<apiName>" -> approval
	// process properties (active, objectApiName, approverUserIds).
	ApprovalProcesses map[string]map[string]Value
	// ConnectorProviders is "<tenantId>/<apiName>" -> connector
	// provider properties (credentialName, providerType,
	// operations), memory mode. Postgres reads
	// md_system_definitions kind 'connector-providers'.
	ConnectorProviders map[string]map[string]Value
	// Reports seeds memory-mode app reports (reports.go); Postgres
	// mode reads md_app_reports and friends instead.
	Reports []ReportDefinition
	// ReportFolders seeds memory-mode report folders.
	ReportFolders []MemoryReportFolder
	// ReportPrincipals is "<tenantId>/<userId>" -> extra share
	// principal keys (for example "permission_set:Sales") in
	// memory mode; role principals come from RolesByUser.
	ReportPrincipals map[string][]string
	// AllowInsecureCallouts lets tests call a local http server.
	// Production callouts are https-only with SSRF guards.
	AllowInsecureCallouts bool
}

// MemoryUser is one static memory-mode identity.
type MemoryUser struct {
	AccessToken  string
	RefreshToken string
	TenantID     string
	UserID       string
	StaffID      string
	StaffName    string
	ProfileAPI   string
	DisplayName  string
	Email        string
	AppAPI       string // set for an app session token
	PIN          string // hashed at startup, never kept in plain text
	StaffPIN     string
	Guest        bool
}

// MemoryCredential is one static named credential for tests.
type MemoryCredential struct {
	BaseURL       string
	AuthType      string
	HeaderName    string
	Secret        string
	Configuration map[string]string
}

// Server is the shared engine for every tenant.
type Server struct {
	reloadMu *sync.Mutex // one reload at a time
	config   Config
	loader   *packageLoader
	database *postgresStore
	core     *engineCore
	services Services
	till     *tillSync       // this server is a till's own (till.go)
	pairing  *tillPairing    // a till app with no key yet shows a code (tillpair.go)
	lines    *tillline.Relay // help lines to tills (tillhelp.go)
}

// testCallouts lets a test's own server (publishGoParity.test.ts) call a pretend
// provider on this machine. Only a build with -ldflags -X can set it: no
// setting or package of a running server reaches it.
var testCallouts string

// NewServer loads tenant packages and wires every service.
func NewServer(ctx context.Context, config Config) (*Server, error) {
	if config.PlatformHost == "" {
		config.PlatformHost = os.Getenv("METADRIVE_PLATFORM_WEB_HOST")
	}
	if config.PlatformHost == "" {
		config.PlatformHost = "unesolutions.co.uk"
	}
	config.PlatformHost = strings.ToLower(strings.TrimSpace(config.PlatformHost))
	server := &Server{reloadMu: &sync.Mutex{}, config: config, loader: newPackageLoader(config.TenantRoot)}
	core := &engineCore{
		loader:              server.loader,
		platformHost:        config.PlatformHost,
		actions:             map[string]ActionFunc{},
		idempotent:          map[string]*idempotentResult{},
		actionsMu:           &sync.RWMutex{},
		idemMu:              &sync.Mutex{},
		nativeMeta:          &sync.Map{},
		decisions:           &sync.Map{},
		decisionRounds:      &atomic.Int64{},
		deviceTills:         &deviceTills{},
		live:                newLiveHub(),
		pendingMu:           &sync.Mutex{},
		pendingSignIns:      map[string]pendingSignIn{},
		passwordFailures:    map[string]passwordFail{},
		waitMu:              &sync.Mutex{},
		waitPayloads:        map[string]continuationPayload{},
		httpClient:          config.HTTPClient,
		guestOpenLimiter:    newSlidingLimiter(guestOpenLimit, rateLimitWindow),
		screenStartLimiter:  newSlidingLimiter(screenStartLimit, rateLimitWindow),
		pairingLimiter:      newSlidingLimiter(pairingLimit, rateLimitWindow),
		pairingMu:           &sync.Mutex{},
		memoryPairings:      map[string]*memoryPairing{},
		memoryGuestLinks:    map[string]*memoryGuestLink{},
		memoryScreenDevices: map[string]*memoryScreenDevice{},
		flowSvcMu:           &sync.Mutex{},
		contextSelections:   map[string]string{},
		orchestrationStage:  map[string]*orchestrationStageState{},
	}
	core.live.rights = core.forgetDecisions
	if core.httpClient == nil {
		core.httpClient = &http.Client{
			Timeout: 30 * time.Second,
			CheckRedirect: func(request *http.Request, via []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}
	if config.DatabaseURL != "" {
		database, err := openPostgres(ctx, config.DatabaseURL)
		if err != nil {
			return nil, err
		}
		server.database = database
		core.database = database
		core.credentialKeys = credentialKeysFromEnvironment(config.CredentialKeys)
	} else {
		core.memory = newMemoryState(config.Memory)
		core.allowInsecureCallouts = config.Memory != nil && config.Memory.AllowInsecureCallouts
	}
	core.allowInsecureCallouts = core.allowInsecureCallouts || testCallouts != ""
	server.core = core
	// Like main: a missing named credential never stops the app serving.
	// The action that uses it fails with main's error at call time; here
	// it is only logged so the owner can see it.
	server.loader.validate = func(pkg *tenantPackage) error {
		if err := core.validatePackageCredentials(ctx, pkg); err != nil {
			log.Printf("go-runtime: warning: %v", err)
		}
		return nil
	}
	server.services = core.buildServices()
	core.services = server.services
	core.startContinuationPoller()
	if err := server.loader.reload(); err != nil {
		// A broken package must not stop other tenants serving; the
		// loader already kept the last good version of that app.
		server.core.loadError = err
	}
	if !config.QuickStart {
		server.core.loadWarnings = core.ensurePackageIndexes(ctx)
	}
	return server, nil
}

// Services returns the interfaces generated code calls.
func (server *Server) Services() Services { return server.services }

// Reload rescans the tenant folders and atomically switches every
// app to its newest valid version. In-flight requests finish on the
// version they started with.
func (server *Server) Reload() error {
	server.reloadMu.Lock()
	defer server.reloadMu.Unlock()
	err := server.loader.reload()
	server.core.loadError = err
	server.core.loadWarnings = server.core.ensurePackageIndexes(context.Background())
	return err
}

// WatchCurrentPointers polls current.json mtimes and reloads on
// change (republish/rollback without restart). Blocks until ctx ends.
func (server *Server) WatchCurrentPointers(ctx context.Context) {
	known := server.loader.currentPointerMtimes()
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			latest := server.loader.currentPointerMtimes()
			changed := len(latest) != len(known)
			if !changed {
				for path, mtime := range latest {
					if known[path] != mtime {
						changed = true
						break
					}
				}
			}
			if changed {
				known = latest
				_ = server.Reload()
			}
		}
	}
}

// LoadWarnings is non-blocking package load problems, such as an
// index hint that could not be created. Serving continues.
func (server *Server) LoadWarnings() []string { return server.core.loadWarnings }

// LoadError is the last package load problem, if any. Other tenants
// keep serving.
func (server *Server) LoadError() error { return server.core.loadError }

// Close stops the scheduled-action poller and releases the pool.
func (server *Server) Close() {
	if server.core != nil && server.core.pollerStop != nil {
		close(server.core.pollerStop)
		server.core.pollerStop = nil
	}
	if server.database != nil {
		server.database.close()
	}
}

// engineCore is the shared state behind every service.
type engineCore struct {
	loader       *packageLoader
	database     querier
	memory       *memoryState
	platformHost string
	services     Services
	loadError    error
	loadWarnings []string

	credentialKeys        map[string][]byte
	allowInsecureCallouts bool
	httpClient            *http.Client

	actionsMu  *sync.RWMutex
	actions    map[string]ActionFunc
	idempotent map[string]*idempotentResult
	idemMu     *sync.Mutex
	nativeMeta *sync.Map // tenant/object -> *nativeObject
	decisions  *sync.Map // tenant/user/resource/action -> cachedDecision
	// How many times the decisions were forgotten (permissions.go).
	decisionRounds *atomic.Int64
	// Which till each device is, for a few seconds (devicetill.go).
	deviceTills *deviceTills
	// ownTill (a till app): the Named Device this computer was linked to.
	// It is always this computer's till, whoever signs in.
	ownTill func() string
	// till (a till app): what only the platform can do is asked there (tillplatform.go).
	till *tillSync
	live *liveHub

	// Sign-in token parking and password lockout (signin.go), WAIT
	// interpreter payloads awaiting scheduling (steps.go/flows.go),
	// and the scheduled-action poller (continuation.go).
	pendingMu        *sync.Mutex
	pendingSignIns   map[string]pendingSignIn
	passwordFailures map[string]passwordFail
	waitMu           *sync.Mutex
	waitPayloads     map[string]continuationPayload
	pollerStop       chan struct{}
	scheduledSeen    map[string]bool

	// Guest open / screen start / pairing rate limits (main
	// limits, ratelimit.go) and memory-mode pairing + guest-link
	// stores (pairing.go, guestopen.go).
	guestOpenLimiter    *slidingLimiter
	screenStartLimiter  *slidingLimiter
	pairingLimiter      *slidingLimiter
	pairingMu           *sync.Mutex
	memoryPairings      map[string]*memoryPairing
	memoryGuestLinks    map[string]*memoryGuestLink
	memoryScreenDevices map[string]*memoryScreenDevice

	// Flow services (flowservices.go): memory-mode context
	// selections, published events and orchestration stages, plus
	// the transaction frame Rollback rolls back to. txFrame is set
	// only on the core copy bound to one InTransaction call.
	flowSvcMu          *sync.Mutex
	contextSelections  map[string]string
	publishedEvents    []publishedEvent
	platformEventQueue []publishedEvent
	orchestrationStage map[string]*orchestrationStageState
	txFrame            *txFrame
	outer              *engineCore // the server itself, when this core is a transaction's
}

type idempotentResult struct {
	done   chan struct{}
	result ActionResult
	err    error
}

func (core *engineCore) postgres() bool { return core.database != nil }

// querierFor returns the transaction querier when the context carries
// one, so every service call inside an action joins its transaction.
func (core *engineCore) querierFor(ctx context.Context) querier {
	if tx, ok := ctx.Value(txContextKey{}).(querier); ok && tx != nil {
		return tx
	}
	return core.database
}

type txContextKey struct{}
type postCommitContextKey struct{}
type calloutCacheContextKey struct{}

// postCommitQueue collects message sends that must happen after the
// action transaction commits, in order, as the runtime does.
type postCommitQueue struct {
	mu       sync.Mutex
	sends    []func() error
	jobs     []func() error
	warnings []string
}

// addJob queues work that must happen after commit but is not a
// message send (for example scheduling a WAIT continuation).
func (queue *postCommitQueue) addJob(job func() error) {
	queue.mu.Lock()
	defer queue.mu.Unlock()
	queue.jobs = append(queue.jobs, job)
}

func (queue *postCommitQueue) add(send func() error) {
	queue.mu.Lock()
	defer queue.mu.Unlock()
	queue.sends = append(queue.sends, send)
}

func (queue *postCommitQueue) run() []string {
	queue.mu.Lock()
	sends := queue.sends
	jobs := queue.jobs
	queue.sends = nil
	queue.jobs = nil
	queue.mu.Unlock()
	var warnings []string
	for _, send := range sends {
		if err := send(); err != nil {
			warnings = append(warnings, "Saved, but not sent - "+err.Error())
		}
	}
	for _, job := range jobs {
		if err := job(); err != nil {
			warnings = append(warnings, "Saved, but the wait could not be scheduled - "+err.Error())
		}
	}
	return warnings
}

func postCommitFrom(ctx context.Context) *postCommitQueue {
	queue, _ := ctx.Value(postCommitContextKey{}).(*postCommitQueue)
	return queue
}

// buildServices wires every service to one core. A transaction uses
// a core copy bound to its transaction querier.
func (core *engineCore) buildServices() Services {
	return Services{
		Sessions:     &sessionService{core: core},
		Data:         &dataService{core: core},
		Records:      &recordService{core: core},
		Permissions:  &permissionService{core: core},
		Flows:        &flowService{core: core},
		Credentials:  &credentialService{core: core},
		Documents:    &documentService{core: core},
		Guests:       &guestService{core: core},
		Transactions: &transactionService{core: core},
	}
}
