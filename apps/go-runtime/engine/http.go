package engine

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	slashpath "path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// HTTP API for the Flutter shell (step 9): host binding, app sign-in
// from the platform login, app switcher, layout fetch, page data
// (preload plan), on-demand queries, actions and assets. Offline
// sync is deliberately not here yet (owner: sync interface later);
// the endpoint answers clearly instead of half-syncing.

func (server *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", server.handleHealth)
	server.tillRoutes(mux)
	mux.HandleFunc("POST /internal/reload", server.handleInternalReload)
	mux.HandleFunc("GET /{path...}", server.handleWeb)
	mux.HandleFunc("GET /api/go/host", server.handleHost)
	mux.HandleFunc("POST /api/go/auth/app/session", server.handleAppSession)
	mux.HandleFunc("POST /api/go/auth/app/refresh", server.handleAppRefresh)
	mux.HandleFunc("POST /api/go/auth/refresh", server.handlePlatformRefresh)
	mux.HandleFunc("POST /api/go/auth/sign-out", server.requireSession(server.handleSignOut))
	mux.HandleFunc("POST /api/go/auth/guest/open", server.handleGuestOpen)
	mux.HandleFunc("POST /api/go/auth/screen/start", server.handleScreenStart)
	mux.HandleFunc("POST /api/go/auth/screen/poll", server.handleScreenPoll)
	mux.HandleFunc("POST /api/go/auth/screen/resume", server.handleScreenResume)
	mux.HandleFunc("POST /api/go/screens/approve", server.requireSession(server.handleScreenApprove))
	mux.HandleFunc("POST /api/go/screens/list", server.requireSession(server.handleScreenList))
	mux.HandleFunc("POST /api/go/screens/rename", server.requireSession(server.handleScreenRename))
	mux.HandleFunc("POST /api/go/screens/revoke", server.requireSession(server.handleScreenRevoke))
	mux.HandleFunc("POST /api/go/screens/session", server.requireSession(server.handleScreenSession))
	mux.HandleFunc("POST /api/go/screens/current-session", server.requireSession(server.handleScreenCurrentSession))
	mux.HandleFunc("POST /api/go/screens/tab", server.requireSession(server.handleScreenTab))
	mux.HandleFunc("POST /api/go/screens/value", server.requireSession(server.handleScreenValue))
	mux.HandleFunc("POST /api/go/screens/run", server.requireSession(server.handleScreenRun))
	mux.HandleFunc("POST /api/go/screens/corner", server.requireSession(server.handleScreenCorner))
	mux.HandleFunc("GET /api/go/apps", server.requireSession(server.handleApps))
	mux.HandleFunc("GET /api/go/apps/{app}/manifest", server.requireSession(server.handleManifest))
	mux.HandleFunc("GET /api/go/apps/{app}/layout", server.requireSession(server.handleLayout))
	mux.HandleFunc("GET /api/go/apps/{app}/translations", server.requireSession(server.handleTranslations))
	mux.HandleFunc("POST /api/go/apps/{app}/pages/{page}/data", server.requireSession(server.handlePageData))
	mux.HandleFunc("POST /api/go/apps/{app}/live", server.requireSession(server.handleLive))
	mux.HandleFunc("POST /api/go/apps/{app}/till", server.requireSession(server.handleTill))
	mux.HandleFunc("POST /api/go/apps/{app}/till/assign", server.requireSession(server.handleTillAssign))
	mux.HandleFunc("POST /api/go/apps/{app}/device", server.requireSession(server.handleDevice))
	mux.HandleFunc("POST /api/go/apps/{app}/paper", server.requireSession(server.handlePaper))
	mux.HandleFunc("POST /api/go/apps/{app}/flows/{flow}/run", server.requireSession(server.handleFlow))
	mux.HandleFunc("GET /api/go/apps/{app}/pages/{page}/plan", server.requireSession(server.handlePagePlan))
	mux.HandleFunc("POST /api/go/apps/{app}/pages/{page}/held", server.requireSession(server.handlePageHeld))
	mux.HandleFunc("POST /api/go/apps/{app}/data/query", server.requireSession(server.handleDataQuery))
	mux.HandleFunc("POST /api/go/apps/{app}/actions", server.requireSession(server.handleAction))
	mux.HandleFunc("GET /api/go/apps/{app}/assets/{path...}", server.requireAssetSession(server.handleAsset))
	mux.HandleFunc("POST /api/go/apps/{app}/sync", server.requireSession(server.handleSync))
	mux.HandleFunc("GET /api/go/apps/{app}/reports", server.requireSession(server.handleReportsList))
	mux.HandleFunc("GET /api/go/apps/{app}/reports/{name}", server.requireSession(server.handleReportGet))
	mux.HandleFunc("POST /api/go/apps/{app}/reports/{name}/run", server.requireSession(server.handleReportRun))
	mux.HandleFunc("POST /api/go/apps/{app}/reports/{name}/export", server.requireSession(server.handleReportExport))
	mux.HandleFunc("GET /api/go/apps/{app}/report-folders", server.requireSession(server.handleReportFolders))
	mux.HandleFunc("PUT /api/go/apps/{app}/reports/{name}", server.requireSession(server.handleReportSave))
	mux.HandleFunc("DELETE /api/go/apps/{app}/reports/{name}", server.requireSession(server.handleReportDelete))
	mux.HandleFunc("PUT /api/go/apps/{app}/reports/{name}/folder", server.requireSession(server.handleReportFolderMove))
	mux.HandleFunc("GET /api/go/apps/{app}/reports/{name}/access", server.requireSession(server.handleReportAccessGet))
	mux.HandleFunc("PUT /api/go/apps/{app}/reports/{name}/access", server.requireSession(server.handleReportAccessPut))
	mux.HandleFunc("PUT /api/go/apps/{app}/reports/{name}/owner", server.requireSession(server.handleReportOwnerPut))
	mux.HandleFunc("POST /api/go/apps/{app}/report-folders", server.requireSession(server.handleReportFolderCreate))
	mux.HandleFunc("DELETE /api/go/apps/{app}/report-folders/{folder}", server.requireSession(server.handleReportFolderDelete))
	mux.HandleFunc("GET /api/go/apps/{app}/report-principals", server.requireSession(server.handleReportPrincipals))
	mux.HandleFunc("POST /api/go/apps/{app}/report-preview", server.requireSession(server.handleReportPreview))
	mux.HandleFunc("GET /api/go/apps/{app}/report-catalog", server.requireSession(server.handleReportCatalog))
	server.registerUIRoutes(mux)
	return mux
}

type sessionContextKey struct{}

func (server *Server) requireSession(next func(http.ResponseWriter, *http.Request, Session)) http.HandlerFunc {
	return server.requireSessionToken(next, false)
}

// requireAssetSession is requireSession for the read-only asset
// route, additionally accepting ?access_token= : a web image load
// cannot always set an Authorization header, and without this the
// GO web build's images 401 even for a signed-in user. The token is
// the same short-lived access token, validated the same way; no
// other route accepts it in the URL.
func (server *Server) requireAssetSession(next func(http.ResponseWriter, *http.Request, Session)) http.HandlerFunc {
	return server.requireSessionToken(next, true)
}

func (server *Server) requireSessionToken(next func(http.ResponseWriter, *http.Request, Session), allowQueryToken bool) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		token := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
		if token == "" || token == request.Header.Get("Authorization") {
			token = ""
			if allowQueryToken {
				token = request.URL.Query().Get("access_token")
			}
		}
		if token == "" {
			writeError(writer, ErrSessionInvalid)
			return
		}
		ctx := WithClientIP(request.Context(), clientAddress(request))
		if origin := request.Header.Get("Origin"); origin != "" {
			ctx = WithOrigin(ctx, origin)
		}
		session, err := server.services.Sessions.ValidateAccessToken(ctx, token)
		if errors.Is(err, ErrSessionInvalid) && server.till != nil && server.till.copySession(ctx, token) {
			session, err = server.services.Sessions.ValidateAccessToken(ctx, token) // signed in on the platform
		}
		if err != nil {
			writeError(writer, err)
			return
		}
		next(writer, request.WithContext(ctx), session)
	}
}

func clientAddress(request *http.Request) string {
	if forwarded := request.Header.Get("X-Forwarded-For"); forwarded != "" {
		return strings.TrimSpace(strings.Split(forwarded, ",")[0])
	}
	host, _, err := net.SplitHostPort(request.RemoteAddr)
	if err != nil {
		return request.RemoteAddr
	}
	return host
}

func writeJSON(writer http.ResponseWriter, status int, value any) {
	writer.Header().Set("Content-Type", "application/json")
	writer.Header().Set("Cache-Control", "no-store")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(value)
}

func writeError(writer http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	code, message, field := "internal", "The request failed", ""
	var engineError *Error
	if errors.As(err, &engineError) {
		code, message, field = engineError.Code, engineError.Message, engineError.Field
		switch engineError.Code {
		case CodeNotFound:
			status = http.StatusNotFound
		case CodePermissionDenied:
			status = http.StatusForbidden
		case CodeSessionInvalid, CodeSessionExpired:
			status = http.StatusUnauthorized
		case CodeValidation:
			status = http.StatusBadRequest
		case CodeConflict:
			status = http.StatusConflict
		case CodeUnavailable:
			status = http.StatusServiceUnavailable
		}
	}
	// Every 5xx is logged with its reason: the client only ever
	// sees the safe message above, so without this line a 503 in
	// production has no diagnosable cause in the server log.
	if status >= 500 {
		log.Printf("go-runtime: HTTP %d code=%s field=%q message=%q err=%v",
			status, code, field, message, err)
	}
	writeJSON(writer, status, map[string]any{
		"error": map[string]any{"code": code, "message": message, "field": field},
	})
}

func readJSON(request *http.Request, target any) error {
	body, err := io.ReadAll(io.LimitReader(request.Body, 1<<20))
	if err != nil {
		return err
	}
	if len(body) == 0 {
		return nil
	}
	return json.Unmarshal(body, target)
}

func (server *Server) handleHealth(writer http.ResponseWriter, request *http.Request) {
	apps := server.loader.all()
	writeJSON(writer, http.StatusOK, map[string]any{"ok": true, "apps": len(apps)})
}

func (server *Server) handleHost(writer http.ResponseWriter, request *http.Request) {
	host := request.URL.Query().Get("host")
	if host == "" {
		host = request.Host
	}
	binding, err := server.services.Sessions.ResolveHost(request.Context(), host)
	if err != nil {
		writeError(writer, err)
		return
	}
	// Public answer: never expose the tenant id.
	writeJSON(writer, http.StatusOK, map[string]any{
		"kind": binding.Kind, "app": binding.AppAPI, "allowAllTenants": binding.AllowAllTenants,
	})
}

type appSessionRequest struct {
	App                  string `json:"app"`
	PlatformRefreshToken string `json:"platformRefreshToken"`
	RefreshToken         string `json:"refreshToken"`
}

func tokenResponse(session Session, tokens TokenPair, app string) map[string]any {
	response := map[string]any{
		"access_token": tokens.AccessToken, "refresh_token": tokens.RefreshToken,
		"token_type": "Bearer", "app": app,
		"expires_in": int64(time.Until(tokens.AccessExpiresAt) / time.Second),
		"user": map[string]any{
			"id": session.userID, "displayName": session.displayName,
			"email": session.email, "staffId": session.staffID, "staffName": session.staffName,
		},
	}
	if tokens.RefreshExpiresAt != nil {
		response["session_expires_at"] = tokens.RefreshExpiresAt.Unix()
	} else {
		response["session_expires_at"] = nil
	}
	return response
}

func (server *Server) handleAppSession(writer http.ResponseWriter, request *http.Request) {
	var body appSessionRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	ctx := WithClientIP(request.Context(), clientAddress(request))
	result, err := server.services.Sessions.SignInToApp(ctx, AppSignInRequest{
		PlatformRefreshToken: body.PlatformRefreshToken, AppAPI: body.App, Host: request.Host,
	})
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, tokenResponse(result.Session, result.Tokens, body.App))
}

func (server *Server) handleAppRefresh(writer http.ResponseWriter, request *http.Request) {
	var body appSessionRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	ctx := WithClientIP(request.Context(), clientAddress(request))
	session, tokens, err := server.services.Sessions.RefreshAppSession(ctx, body.App, body.RefreshToken)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, tokenResponse(session, tokens, body.App))
}

func (server *Server) handlePlatformRefresh(writer http.ResponseWriter, request *http.Request) {
	var body appSessionRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	ctx := WithClientIP(request.Context(), clientAddress(request))
	session, tokens, err := server.services.Sessions.RefreshPlatformSession(ctx, body.RefreshToken)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, tokenResponse(session, tokens, ""))
}

func (server *Server) handleSignOut(writer http.ResponseWriter, request *http.Request, session Session) {
	if err := server.services.Sessions.SignOut(request.Context(), session); err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"ok": true})
}

func (server *Server) handleApps(writer http.ResponseWriter, request *http.Request, session Session) {
	apps, err := server.services.Sessions.ListApps(request.Context(), session)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"apps": apps})
}

// packageFor checks the session may open this app and returns its
// current package.
func (server *Server) packageFor(ctx context.Context, session Session, appAPI string) (*tenantPackage, error) {
	if session.appAPI != "" && session.appAPI != appAPI {
		return nil, ErrPermissionDenied
	}
	if err := server.services.Permissions.Require(ctx, session, "App:"+appAPI, PermissionRead); err != nil {
		return nil, err
	}
	pkg := server.loader.currentByAPI(session.tenantID, appAPI)
	if pkg == nil {
		return nil, &Error{Code: CodeNotFound, Message: "App package is not published"}
	}
	return pkg, nil
}

func (server *Server) handleLayout(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	etag := fmt.Sprintf(`"v%d"`, pkg.app.Version)
	writer.Header().Set("ETag", etag)
	writer.Header().Set("X-Go-Publish-Version", fmt.Sprint(pkg.app.Version))
	writer.Header().Set("X-Permissions-Fingerprint",
		server.core.permissionsFingerprint(request.Context(), session))
	if request.Header.Get("If-None-Match") == etag {
		writer.WriteHeader(http.StatusNotModified)
		return
	}
	writer.Header().Set("Content-Type", "application/json")
	writer.Header().Set("Cache-Control", "private, no-cache")
	_, _ = writer.Write(pkg.ui.raw)
}

// handleTranslations serves ui.json translations resolved for the
// session locale (exact, then base language, then en). Layout stays
// raw ui.json unchanged.
func (server *Server) handleTranslations(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	locale := session.Locale()
	writer.Header().Set("X-Go-Publish-Version", fmt.Sprint(pkg.app.Version))
	writeJSON(writer, http.StatusOK, map[string]any{
		"version":      pkg.app.Version,
		"locale":       locale,
		"translations": resolveTranslations(pkg.ui.Translations, locale),
	})
}

type pageDataRequest struct {
	Values map[string]Value `json:"values"`
	// Changed names the page values that changed since the page last
	// asked: only what reads them is answered. Empty = the whole page.
	Changed []string `json:"changed"`
	// Live names components that show other people's changes by
	// themselves: only what their objects feed is answered.
	Live []string `json:"live"`
	// Objects someone else saved: what shows them is answered again.
	Objects []string `json:"objects"`
	// Hold: the page shows taps at once, so the rows it holds go along.
	Hold bool `json:"hold"`
}

func (server *Server) handlePageData(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	var body pageDataRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	body.Values = server.fillPageValues(request.Context(), request, session, body.Values)
	page := request.PathValue("page")
	plan := pkg.pagePlan(page)
	if plan == nil {
		writeJSON(writer, http.StatusOK, map[string]any{
			"page": page, "version": pkg.app.Version, "data": map[string]any{},
		})
		return
	}
	if len(body.Changed) > 0 || len(body.Live) > 0 || len(body.Objects) > 0 {
		ctx := withRequestCache(request.Context())
		for _, object := range append(pkg.liveObjects(plan.Page, body.Live), body.Objects...) {
			noteWrittenObject(ctx, object)
		}
		ids, changed, err := server.changedDataFor(ctx, session, pkg, page, body.Values, body.Changed)
		if err != nil {
			writeError(writer, err)
			return
		}
		answer := map[string]any{
			"page": page, "version": pkg.app.Version, "data": changed, "changedQueryIds": ids,
		}
		if body.Hold {
			answer["held"] = server.heldFor(ctx, session, pkg, plan.Page, body.Values, changed, nil,
				false, writtenObjects(ctx), body.Changed)
		}
		writeJSON(writer, http.StatusOK, answer)
		return
	}
	if pkg.sells(page) {
		server.core.reportSale(request.Context(), session, body.Values)
	}
	data, err := server.runPreload(withRequestCache(request.Context()), session, pkg, plan, body.Values)
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"page": page, "version": pkg.app.Version, "data": data,
		"onDemand": plan.OnDemand, "aggregateOnDemand": plan.AggregateOnDemand,
		// Offline caches clear when permissions change.
		"permissionsFingerprint": server.core.permissionsFingerprint(request.Context(), session),
	})
}

// liveObjects are the objects the named components of a page show.
func (pkg *tenantPackage) liveObjects(page string, components []string) []string {
	if len(components) == 0 {
		return nil
	}
	wanted := map[string]bool{}
	for _, id := range components {
		wanted[page+"/"+id] = true
	}
	found := map[string]bool{}
	objects := []string{}
	for _, shared := range pkg.data.queriesByID {
		for _, key := range shared.Bindings {
			parts := strings.SplitN(key, "/", 3)
			if len(parts) < 2 || !wanted[parts[0]+"/"+parts[1]] || shared.Object == "" || found[shared.Object] {
				continue
			}
			found[shared.Object] = true
			objects = append(objects, shared.Object)
		}
	}
	return objects
}

// pagePlan finds a page's load plan; variant keys (home.Desktop) and
// plain page names both resolve.
func (pkg *tenantPackage) pagePlan(page string) *preloadPlan {
	if page == "" {
		return nil
	}
	if plan := pkg.data.preloadByPage[page]; plan != nil {
		return plan
	}
	for index := range pkg.data.Preload {
		if strings.HasPrefix(pkg.data.Preload[index].Page, page+".") {
			return &pkg.data.Preload[index]
		}
	}
	return nil
}

// stopsPage: an error of the whole request (signed out, the person left), not
// of one component.
func stopsPage(ctx context.Context, err error) bool {
	var known *Error
	return ctx.Err() != nil || errors.As(err, &known) &&
		(known.Code == CodeSessionInvalid || known.Code == CodeSessionExpired)
}

// componentFailed notes a component whose own data could not be read: it
// shows nothing, the rest of the page works. The server log names it.
func componentFailed(keys []string, err error) {
	log.Printf("go-runtime: no data for %s: %v", strings.Join(keys, ", "), err)
}

func (server *Server) runPreload(ctx context.Context, session Session, pkg *tenantPackage, plan *preloadPlan, values map[string]Value) (map[string]any, error) {
	data := map[string]any{}
	keysOf := func(bindings []string, key string) []string {
		if len(bindings) == 0 {
			return []string{key}
		}
		return bindings
	}
	var named []NamedQuery
	wanted := plan.Preload
	if plan.Kind == "on-demand" {
		// The pop-up or print page itself is open now.
		wanted = append(append([]string{}, wanted...), plan.OnDemand...)
	}
	for _, queryID := range wanted {
		shared := pkg.data.queriesByID[queryID]
		if shared == nil || !shared.shownOn(plan.Page) {
			continue
		}
		if shared.Kind == "picklist" {
			// The field's own list of choices, never the records.
			choices, err := server.services.Data.PicklistValues(ctx, session, shared.Object, shared.Field)
			if err != nil {
				if stopsPage(ctx, err) {
					return nil, err
				}
				componentFailed(keysOf(shared.Bindings, shared.Key), err)
				continue
			}
			for _, bindingKey := range shared.Bindings {
				data[bindingKey] = choices
			}
			continue
		}
		keys := keysOf(shared.Bindings, shared.Key)
		query, err := server.convertSharedQuery(ctx, shared, session, values)
		if err != nil {
			if stopsPage(ctx, err) {
				return nil, err
			}
			componentFailed(keys, err)
			for _, key := range keys {
				data[key] = QueryResult{Records: []Record{}}
			}
			continue
		}
		for _, key := range keys {
			named = append(named, NamedQuery{Name: key, Query: query})
		}
	}
	results, failed := server.services.Data.QueryEach(ctx, session, named)
	for name, result := range results {
		data[name] = result
	}
	for name, err := range failed {
		if stopsPage(ctx, err) {
			return nil, err
		}
		componentFailed([]string{name}, err)
		data[name] = QueryResult{Records: []Record{}}
	}
	totals := []*sharedAggregate{}
	for _, aggregateID := range plan.AggregatePreload {
		if shared := pkg.data.aggregatesByID[aggregateID]; shared != nil && shared.shownOn(plan.Page) {
			totals = append(totals, shared)
		}
	}
	for _, answer := range server.runAggregates(ctx, session, totals, values) {
		keys := keysOf(answer.shared.Bindings, answer.shared.Key)
		if answer.err != nil {
			if stopsPage(ctx, answer.err) {
				return nil, answer.err
			}
			componentFailed(keys, answer.err)
			continue
		}
		for _, key := range keys {
			data[key] = answer.value
		}
	}
	server.resolvePageBindings(ctx, session, pkg, plan.Page, values, data, nil)
	if err := server.resolveLinkedFields(ctx, session, pkg, plan.Page, data); err != nil {
		return nil, err
	}
	return data, nil
}

func (server *Server) runAggregate(ctx context.Context, session Session, shared *sharedAggregate, values map[string]Value) (float64, error) {
	criteria := make([]Criterion, 0, len(shared.Criteria))
	for _, criterion := range shared.Criteria {
		value, err := server.evaluateFilterValue(ctx, criterion.Value, session, values)
		if err != nil {
			return 0, err
		}
		field, path := converterFieldPath(criterion.Field, criterion.RelationshipPath)
		criteria = append(criteria, Criterion{
			Field: field, RelationshipPath: path, Operator: FilterEqual, Value: value,
		})
	}
	query := AggregateQuery{
		ID: shared.ID, Object: shared.Object,
		Function: AggregateFunction(shared.Aggregate), Criteria: criteria,
	}
	if shared.ValueField != nil {
		query.ValueField = FieldRef{Field: shared.ValueField.Field}
	}
	return server.services.Data.Aggregate(ctx, session, query)
}

type dataQueryRequest struct {
	QueryID string           `json:"queryId"`
	Values  map[string]Value `json:"values"`
	// Sort overrides the shared query sort (table server-sort):
	// [{field, descending}] or [{field, direction:"asc"|"desc"}],
	// field may be a dotted lookup path the query already reads.
	Sort []sortRequestField `json:"sort"`
	// Limit/Offset page the sorted result (table paging).
	Limit  int `json:"limit"`
	Offset int `json:"offset"`
}

type sortRequestField struct {
	Field      string `json:"field"`
	Descending bool   `json:"descending"`
	Direction  string `json:"direction"`
}

func (server *Server) handleDataQuery(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	var body dataQueryRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	body.Values = server.fillPageValues(request.Context(), request, session, body.Values)
	if shared := pkg.data.queriesByID[body.QueryID]; shared != nil {
		query, err := server.convertSharedQuery(request.Context(), shared, session, body.Values)
		if err != nil {
			writeError(writer, err)
			return
		}
		if len(body.Sort) > 0 {
			sortFields, err := server.validateSortOverride(request.Context(), session, pkg, shared, body.Sort)
			if err != nil {
				writeError(writer, err)
				return
			}
			query.Sort = sortFields
			// A sorted page is not the cached shared-query page.
			query.ID = ""
		}
		if body.Limit > 0 {
			query.Limit = body.Limit
			query.ID = ""
		}
		if body.Offset > 0 {
			query.Offset = body.Offset
			query.ID = ""
		}
		result, err := server.services.Data.Query(withRequestCache(request.Context()), session, query)
		if err != nil {
			writeError(writer, err)
			return
		}
		writeJSON(writer, http.StatusOK, result)
		return
	}
	if shared := pkg.data.aggregatesByID[body.QueryID]; shared != nil {
		value, err := server.runAggregate(withRequestCache(request.Context()), session, shared, body.Values)
		if err != nil {
			writeError(writer, err)
			return
		}
		writeJSON(writer, http.StatusOK, map[string]any{"value": value})
		return
	}
	writeError(writer, &Error{Code: CodeNotFound, Message: "Unknown query " + body.QueryID})
}

type actionRequest struct {
	Page       string           `json:"page"`
	BindingKey string           `json:"bindingKey"`
	Event      string           `json:"event"`
	Values     map[string]Value `json:"values"`
	Answers    map[string]Value `json:"answers"`
	RequestID  string           `json:"requestId"`
	// Changed: page values that changed since the page last asked.
	Changed []string `json:"changed"`
	// Hold: the page shows taps at once, so the rows it holds go along.
	Hold bool `json:"hold"`
	// Client names the open app, so it is not told of its own saves.
	Client string `json:"client"`
}

func (server *Server) handleAction(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	var body actionRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	event := body.Event
	if event == "" {
		event = "click"
	}
	ctx := withClientID(withRequestCache(request.Context()), body.Client)
	body.Values = server.fillPageValues(ctx, request, session, body.Values)
	result, err := server.services.Flows.ExecuteAction(ctx, session, pkg.app,
		body.BindingKey, event, ActionInputs{
			Values: body.Values, Answers: body.Answers, RequestID: body.RequestID,
		})
	if err != nil {
		writeError(writer, err)
		return
	}
	// Changed data: only shared queries touching objects this
	// action wrote, so clients update those components and never
	// re-read the whole page after a tap.
	after := pageValuesAfter(ctx, body.Values)
	if writtenObjects(ctx)[tillObject] {
		// This device may be another till now.
		after = server.fillPageValues(ctx, request, session, clonePageValues(after))
	}
	names := append(changedPageNames(body.Values, after), body.Changed...)
	changedIDs, changedData, changedErr := server.changedDataFor(ctx, session, pkg, body.Page, after, names)
	if changedErr != nil {
		changedIDs, changedData = []string{}, map[string]any{}
		result.Warnings = append(result.Warnings, "Changed data could not be refreshed")
	}
	var held map[string]any
	if plan := pkg.pagePlan(body.Page); body.Hold && plan != nil {
		held = server.heldFor(ctx, session, pkg, plan.Page, after, changedData, nil,
			false, writtenObjects(ctx), names)
	}
	// SIGNIN tokens: ActionResult has no token field (approved
	// api.go), so SignInPerson parks them on the core and they are
	// surfaced once here, beside the action result.
	if pending, ok := server.core.takePendingSignIn(session); ok {
		response := map[string]any{"result": result,
			"changedQueryIds": changedIDs, "changedData": changedData, "held": held,
			"permissionsFingerprint": server.core.permissionsFingerprint(request.Context(), session)}
		if pending.tokens.AccessToken != "" {
			response["access_token"] = pending.tokens.AccessToken
			response["refresh_token"] = pending.tokens.RefreshToken
			response["expires_in"] = int(time.Until(pending.tokens.AccessExpiresAt) / time.Second)
		}
		if pending.session.staffID != "" {
			response["staff"] = map[string]any{
				"id": pending.session.staffID, "name": pending.session.staffName,
			}
		}
		writeJSON(writer, http.StatusOK, response)
		return
	}
	encoded, _ := json.Marshal(result)
	response := map[string]any{}
	_ = json.Unmarshal(encoded, &response)
	response["changedQueryIds"] = changedIDs
	response["changedData"] = changedData
	response["held"] = held
	response["permissionsFingerprint"] = server.core.permissionsFingerprint(request.Context(), session)
	writeJSON(writer, http.StatusOK, response)
}

// handleAsset lives in assets.go (package files + tenant media).

// handleSync lives in sync.go.

// converterFieldPath translates a data.json field reference into
// the engine shape (RelationshipPath [lookup], Field relatedField).
// The converter writes a direct field as field=Active,
// relationshipPath=[Active], and a relationship hop as
// field=Location, relationshipPath=[Location, Code] -- the field is
// the lookup and the path ends with the related field. Reading that
// as engine shape would test Location.Location instead of
// Location.Code.
func converterFieldPath(field string, path []string) (string, []string) {
	if len(path) == 2 && path[0] == field && path[1] != field {
		return path[1], []string{path[0]}
	}
	if len(path) > 0 && path[len(path)-1] == field {
		path = path[:len(path)-1]
	}
	return field, path
}

// convertSharedQuery turns one data.json shared query into an engine
// query with filter values evaluated from page inputs and session.
func (server *Server) convertSharedQuery(ctx context.Context, shared *sharedQuery, session Session, values map[string]Value) (Query, error) {
	query := Query{ID: shared.ID, Object: shared.Object, AllFields: shared.AllFields}
	for _, field := range shared.Fields {
		name, path := converterFieldPath(field.Field, field.RelationshipPath)
		query.Fields = append(query.Fields, FieldRef{Field: name, RelationshipPath: path})
	}
	for _, sortField := range shared.Sort {
		name, path := converterFieldPath(sortField.Field, sortField.RelationshipPath)
		query.Sort = append(query.Sort, SortField{
			Field: name, RelationshipPath: path,
			Descending: sortField.Direction == "desc",
		})
	}
	if shared.Limit != nil {
		query.Limit = *shared.Limit
	}
	if len(shared.Filter) > 0 && string(shared.Filter) != "null" {
		filter, err := server.convertFilter(ctx, shared.Object, shared.Filter, session, values)
		if err != nil {
			return Query{}, err
		}
		query.Filter = filter
	}
	return query, server.scopeQuery(ctx, shared, session, values, &query)
}

func (server *Server) convertFilter(ctx context.Context, object string, raw json.RawMessage, session Session, values map[string]Value) (*Filter, error) {
	var node struct {
		Op               string            `json:"op"`
		Field            string            `json:"field"`
		RelationshipPath []string          `json:"relationshipPath"`
		Value            json.RawMessage   `json:"value"`
		Children         []json.RawMessage `json:"children"`
		Child            json.RawMessage   `json:"child"`
		Condition        json.RawMessage   `json:"condition"`
		Then             json.RawMessage   `json:"then"`
		Else             json.RawMessage   `json:"else"`
		Expression       json.RawMessage   `json:"expression"`
		Blank            bool              `json:"blank"`
	}
	if err := json.Unmarshal(raw, &node); err != nil {
		return nil, err
	}
	switch node.Op {
	case "and", "or":
		filter := &Filter{Operator: FilterOperator(node.Op)}
		for _, child := range node.Children {
			converted, err := server.convertFilter(ctx, object, child, session, values)
			if err != nil {
				return nil, err
			}
			filter.Children = append(filter.Children, converted)
		}
		return filter, nil
	case "not":
		child, err := server.convertFilter(ctx, object, node.Child, session, values)
		if err != nil {
			return nil, err
		}
		return &Filter{Operator: FilterNot, Child: child}, nil
	case "const":
		value, err := server.evaluateFilterValue(ctx, node.Value, session, values)
		if err != nil {
			return nil, err
		}
		if truthy(value) {
			return &Filter{Operator: FilterConstTrue}, nil
		}
		// No sentinel value: a "\x00never" Id bound as a Postgres
		// parameter is an invalid UTF-8 byte sequence (the
		// smart_customers 500), and a constant needs no parameter.
		return &Filter{Operator: FilterConstFalse}, nil
	case "if":
		condition, err := server.evaluateFilterValue(ctx, node.Condition, session, values)
		if err != nil {
			return nil, err
		}
		if truthy(condition) {
			return server.convertFilter(ctx, object, node.Then, session, values)
		}
		if len(node.Else) > 0 {
			return server.convertFilter(ctx, object, node.Else, session, values)
		}
		return &Filter{Operator: FilterConstTrue}, nil
	case "expression-test":
		var expression exprNode
		if err := json.Unmarshal(node.Expression, &expression); err != nil {
			return nil, &Error{Code: CodeUnavailable,
				Message: "Unsupported filter expression: " + err.Error()}
		}
		if !expressionRowDependent(&expression) {
			// A page-only test (@ThisPage.cart.Value <> "", a
			// page-only aggregate): evaluate once, exactly as the
			// web runtime folds it to a truth constant.
			value, err := server.evaluateFilterValue(ctx, node.Expression, session, values)
			if err != nil {
				return nil, err
			}
			if truthy(value) {
				return &Filter{Operator: FilterConstTrue}, nil
			}
			return &Filter{Operator: FilterConstFalse}, nil
		}
		// Reads the record itself: the data resolver evaluates it
		// per candidate record (expressionfilter.go), with the page
		// values it may also read carried along.
		copied := make(map[string]Value, len(values))
		for key, value := range values {
			copied[key] = value
		}
		return &Filter{
			Operator:         FilterExpressionTest,
			expression:       &expression,
			expressionObject: object,
			expressionValues: copied,
		}, nil
	}
	field, path := converterFieldPath(node.Field, node.RelationshipPath)
	filter := &Filter{
		Operator: FilterOperator(node.Op), Field: field, RelationshipPath: path,
	}
	if len(node.Value) > 0 {
		value, err := server.evaluateFilterValue(ctx, node.Value, session, values)
		if err != nil {
			return nil, err
		}
		if list, ok := value.([]any); ok {
			filter.Values = list
		}
		filter.Value = value
	}
	return filter, nil
}

// evaluateFilterValue evaluates one filter or aggregate criteria
// value with the full formula evaluator (expr.go), the same one
// action steps use for their criteria: literals, references
// (ThisTenant/ThisPage/session/page values), unary and binary
// operations and calls such as BLANKVALUE, ISBLANK, IF and TEXT,
// including data calls (COUNTIFS and friends) through the server
// core. Only a truly unsupported expression fails, as unavailable
// with the evaluator's reason.
func (server *Server) evaluateFilterValue(ctx context.Context, raw json.RawMessage, session Session, values map[string]Value) (Value, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	if trimmed := strings.TrimSpace(string(raw)); !strings.HasPrefix(trimmed, "{") {
		// A plain scalar or list filter value, not an expression node.
		var scalar any
		if err := json.Unmarshal(raw, &scalar); err != nil {
			return nil, &Error{Code: CodeUnavailable,
				Message: "Unsupported filter expression: " + err.Error()}
		}
		return scalar, nil
	}
	var node exprNode
	if err := json.Unmarshal(raw, &node); err != nil {
		return nil, &Error{Code: CodeUnavailable,
			Message: "Unsupported filter expression: " + err.Error()}
	}
	state := newActionState(server.core, session, nil, ActionInputs{Values: values})
	value, err := state.eval(ctx, &node)
	if err != nil {
		var engineError *Error
		if errors.As(err, &engineError) {
			return nil, err
		}
		return nil, &Error{Code: CodeUnavailable,
			Message: "Unsupported filter expression: " + err.Error()}
	}
	return value, nil
}

// handleInternalReload reloads tenant packages without restart.
// Guarded by GO_RELOAD_SECRET; unset secret = endpoint disabled.
func (server *Server) handleInternalReload(writer http.ResponseWriter, request *http.Request) {
	secret := os.Getenv("GO_RELOAD_SECRET")
	if secret == "" || subtle.ConstantTimeCompare(
		[]byte(request.Header.Get("X-Go-Reload-Secret")), []byte(secret)) != 1 {
		http.NotFound(writer, request)
		return
	}
	if err := server.Reload(); err != nil {
		writeJSON(writer, http.StatusOK, map[string]any{"ok": false, "warning": err.Error()})
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"ok": true})
}

// handleWeb serves the generated web build (web/ in the version
// folder) for a bound custom domain. Platform/API hosts and apps
// without a web build keep existing behaviour (404).
// goAppPath matches the platform-domain address of a GO app: /quidtill_go/...
var goAppPath = regexp.MustCompile(`^/([A-Za-z][A-Za-z0-9_]*)_go(/.*)?$`)

// tenantCookie names the tenant whose GO build the platform launcher opened.
// The web build is code only (no data); every data call still needs the
// user's own session, so this cookie only picks which build to serve.
var tenantCookieValue = regexp.MustCompile(`^[0-9a-fA-F-]{36}$`)

func (server *Server) handleWeb(writer http.ResponseWriter, request *http.Request) {
	if strings.HasPrefix(request.URL.Path, "/api/") || strings.HasPrefix(request.URL.Path, "/internal/") {
		http.NotFound(writer, request)
		return
	}
	// Platform domain: /<app>_go/ beside the current app, tenant from the
	// launcher's cookie.
	if match := goAppPath.FindStringSubmatch(request.URL.Path); match != nil {
		if match[2] == "" {
			http.Redirect(writer, request, request.URL.Path+"/", http.StatusFound)
			return
		}
		tenant := ""
		if cookie, err := request.Cookie("go_tenant"); err == nil && tenantCookieValue.MatchString(cookie.Value) {
			tenant = cookie.Value
		} else if server.till != nil {
			tenant = server.till.tenantID() // a till has one company
		}
		pkg := server.loader.currentByAPIFold(tenant, match[1])
		if pkg == nil {
			if server.till != nil {
				http.NotFound(writer, request)
				return
			}
			serveFindApp(writer, request, match[1], match[2])
			return
		}
		server.serveWebBuild(writer, request, pkg, match[2], "/"+match[1]+"_go/")
		return
	}
	binding, err := server.services.Sessions.ResolveHost(request.Context(), request.Host)
	if err != nil || binding.Kind != HostApp {
		http.NotFound(writer, request)
		return
	}
	pkg := server.loader.currentByAPI(binding.TenantID, binding.AppAPI)
	if pkg == nil {
		http.NotFound(writer, request)
		return
	}
	server.serveWebBuild(writer, request, pkg, request.URL.Path, "/")
}

// insideFolder: the file a page asks for, as a path that stays in its folder;
// "" when there is no such. Windows also takes \ and drive letters as a path.
func insideFolder(asked string) string {
	relative := strings.TrimPrefix(slashpath.Clean("/"+asked), "/")
	if strings.ContainsAny(relative, "\\:") || !filepath.IsLocal(filepath.FromSlash(relative)) {
		return ""
	}
	return filepath.FromSlash(relative)
}

// serveWebBuild serves the TS web build (web/) of a package: index.html and
// app.<hash>.js / .css, each with a .gz beside it. base is where the app
// lives on this host, written into index.html so its files load from there.
func (server *Server) serveWebBuild(writer http.ResponseWriter, request *http.Request, pkg *tenantPackage, path string, base string) {
	webDir := filepath.Join(pkg.dir, "web")
	relative := insideFolder(path)
	full := filepath.Join(webDir, relative)
	info, err := os.Stat(full)
	if relative == "" || err != nil || info.IsDir() {
		// A file of an older build that is gone must say so: the app's
		// first page in its place would be read as code.
		if filepath.Ext(relative) == ".js" || filepath.Ext(relative) == ".css" {
			http.NotFound(writer, request)
			return
		}
		full, relative = filepath.Join(webDir, "index.html"), "index.html"
	}
	contentType := mime.TypeByExtension(filepath.Ext(full))
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	writer.Header().Set("Content-Type", contentType)
	writer.Header().Set("X-Go-Publish-Version", fmt.Sprint(pkg.app.Version))
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	if relative == "index.html" {
		content, err := os.ReadFile(full)
		if err != nil {
			http.NotFound(writer, request)
			return
		}
		writer.Header().Set("Cache-Control", "no-cache")
		content = baseHref.ReplaceAll(content, []byte(`<base href="`+base+`">`))
		if server.till != nil {
			content = bytes.Replace(content, []byte("<head>"), []byte("<head>"+server.tillScripts(request.Context())), 1)
		}
		_, _ = writer.Write(content)
		return
	}
	if server.till != nil && relative == "metadrive-sw.js" {
		content, err := os.ReadFile(full)
		if err != nil {
			http.NotFound(writer, request)
			return
		}
		writer.Header().Set("Cache-Control", "no-cache")
		_, _ = writer.Write(append([]byte(tillPictureWorker), content...))
		return
	}
	if hashedAssetName(filepath.Base(relative)) {
		writer.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		writer.Header().Set("Cache-Control", "no-cache")
	}
	writer.Header().Set("Vary", "Accept-Encoding")
	if strings.Contains(request.Header.Get("Accept-Encoding"), "gzip") {
		if content, err := os.ReadFile(full + ".gz"); err == nil {
			writer.Header().Set("Content-Encoding", "gzip")
			_, _ = writer.Write(content)
			return
		}
	}
	content, err := os.ReadFile(full)
	if err != nil {
		http.NotFound(writer, request)
		return
	}
	_, _ = writer.Write(content)
}

var baseHref = regexp.MustCompile(`<base href="[^"]*">`)

// hashedAssetName matches build-hashed names like main.a1b2c3d4.js.
func hashedAssetName(name string) bool {
	parts := strings.Split(name, ".")
	if len(parts) < 3 {
		return false
	}
	hash := parts[len(parts)-2]
	if len(hash) < 6 {
		return false
	}
	for _, char := range hash {
		if !(char >= '0' && char <= '9' || char >= 'a' && char <= 'f' || char >= 'A' && char <= 'F' || char == '-' || char == '_') {
			return false
		}
	}
	return true
}
