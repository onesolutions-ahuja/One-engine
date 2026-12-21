package engine

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"os"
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
	mux.HandleFunc("POST /api/go/apps/{app}/data/query", server.requireSession(server.handleDataQuery))
	mux.HandleFunc("POST /api/go/apps/{app}/actions", server.requireSession(server.handleAction))
	mux.HandleFunc("GET /api/go/apps/{app}/assets/{path...}", server.requireSession(server.handleAsset))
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
	return mux
}

type sessionContextKey struct{}

func (server *Server) requireSession(next func(http.ResponseWriter, *http.Request, Session)) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		token := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
		if token == "" || token == request.Header.Get("Authorization") {
			writeError(writer, ErrSessionInvalid)
			return
		}
		ctx := WithClientIP(request.Context(), clientAddress(request))
		if origin := request.Header.Get("Origin"); origin != "" {
			ctx = WithOrigin(ctx, origin)
		}
		session, err := server.services.Sessions.ValidateAccessToken(ctx, token)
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
	page := request.PathValue("page")
	plan := pkg.data.preloadByPage[page]
	if plan == nil {
		// Variant keys and plain page names both resolve.
		for _, candidate := range pkg.data.Preload {
			if strings.HasPrefix(candidate.Page, page+".") || candidate.Page == page {
				plan = &candidate
				break
			}
		}
	}
	if plan == nil {
		writeJSON(writer, http.StatusOK, map[string]any{
			"page": page, "version": pkg.app.Version, "data": map[string]any{},
		})
		return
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

func (server *Server) runPreload(ctx context.Context, session Session, pkg *tenantPackage, plan *preloadPlan, values map[string]Value) (map[string]any, error) {
	var named []NamedQuery
	for _, queryID := range plan.Preload {
		shared := pkg.data.queriesByID[queryID]
		if shared == nil {
			continue
		}
		query, err := convertSharedQuery(shared, session, values)
		if err != nil {
			return nil, err
		}
		for _, bindingKey := range shared.Bindings {
			named = append(named, NamedQuery{Name: bindingKey, Query: query})
		}
		if len(shared.Bindings) == 0 {
			named = append(named, NamedQuery{Name: shared.Key, Query: query})
		}
	}
	results, err := server.services.Data.QueryMany(ctx, session, named)
	if err != nil {
		return nil, err
	}
	data := map[string]any{}
	for name, result := range results {
		data[name] = result
	}
	for _, aggregateID := range plan.AggregatePreload {
		shared := pkg.data.aggregatesByID[aggregateID]
		if shared == nil {
			continue
		}
		value, err := server.runAggregate(ctx, session, shared, values)
		if err != nil {
			return nil, err
		}
		for _, bindingKey := range shared.Bindings {
			data[bindingKey] = value
		}
		if len(shared.Bindings) == 0 {
			data[shared.Key] = value
		}
	}
	return data, nil
}

func (server *Server) runAggregate(ctx context.Context, session Session, shared *sharedAggregate, values map[string]Value) (float64, error) {
	criteria := make([]Criterion, 0, len(shared.Criteria))
	for _, criterion := range shared.Criteria {
		value, err := evaluateSimpleExpression(criterion.Value, session, values)
		if err != nil {
			return 0, err
		}
		criteria = append(criteria, Criterion{
			Field: criterion.Field, Operator: FilterEqual, Value: value,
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
	if shared := pkg.data.queriesByID[body.QueryID]; shared != nil {
		query, err := convertSharedQuery(shared, session, body.Values)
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
	ctx := withRequestCache(request.Context())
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
	changedIDs, changedData, changedErr := server.changedDataFor(ctx, session, pkg, body.Page, body.Values)
	if changedErr != nil {
		changedIDs, changedData = []string{}, map[string]any{}
		result.Warnings = append(result.Warnings, "Changed data could not be refreshed")
	}
	// SIGNIN tokens: ActionResult has no token field (approved
	// api.go), so SignInPerson parks them on the core and they are
	// surfaced once here, beside the action result.
	if pending, ok := server.core.takePendingSignIn(session); ok {
		response := map[string]any{"result": result,
			"changedQueryIds": changedIDs, "changedData": changedData,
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
	response["permissionsFingerprint"] = server.core.permissionsFingerprint(request.Context(), session)
	writeJSON(writer, http.StatusOK, response)
}

func (server *Server) handleAsset(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	path, ok := pkg.assetPath("assets/" + request.PathValue("path"))
	if !ok {
		writeError(writer, ErrNotFound)
		return
	}
	content, err := os.ReadFile(path)
	if err != nil {
		writeError(writer, ErrNotFound)
		return
	}
	contentType := "application/octet-stream"
	for _, asset := range pkg.manifest.Assets {
		if asset.Path == "assets/"+request.PathValue("path") && asset.ContentType != "" {
			contentType = asset.ContentType
		}
	}
	writer.Header().Set("Content-Type", contentType)
	writer.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = writer.Write(content)
	_ = filepath.Base
}

func (server *Server) handleSync(writer http.ResponseWriter, request *http.Request, session Session) {
	writeError(writer, &Error{Code: CodeUnavailable,
		Message: "Offline sync is not available yet; queued actions replay through the actions endpoint"})
}

// convertSharedQuery turns one data.json shared query into an engine
// query with filter values evaluated from page inputs and session.
func convertSharedQuery(shared *sharedQuery, session Session, values map[string]Value) (Query, error) {
	query := Query{ID: shared.ID, Object: shared.Object, AllFields: shared.AllFields}
	for _, field := range shared.Fields {
		// Converter relationshipPath ends with the field itself;
		// a longer path is a relationship hop.
		path := field.RelationshipPath
		if len(path) > 0 && path[len(path)-1] == field.Field {
			path = path[:len(path)-1]
		}
		query.Fields = append(query.Fields, FieldRef{Field: field.Field, RelationshipPath: path})
	}
	for _, sortField := range shared.Sort {
		path := sortField.RelationshipPath
		if len(path) > 0 && path[len(path)-1] == sortField.Field {
			path = path[:len(path)-1]
		}
		query.Sort = append(query.Sort, SortField{
			Field: sortField.Field, RelationshipPath: path,
			Descending: sortField.Direction == "desc",
		})
	}
	if shared.Limit != nil {
		query.Limit = *shared.Limit
	}
	if len(shared.Filter) > 0 && string(shared.Filter) != "null" {
		filter, err := convertFilter(shared.Filter, session, values)
		if err != nil {
			return Query{}, err
		}
		query.Filter = filter
	}
	return query, nil
}

func convertFilter(raw json.RawMessage, session Session, values map[string]Value) (*Filter, error) {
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
			converted, err := convertFilter(child, session, values)
			if err != nil {
				return nil, err
			}
			filter.Children = append(filter.Children, converted)
		}
		return filter, nil
	case "not":
		child, err := convertFilter(node.Child, session, values)
		if err != nil {
			return nil, err
		}
		return &Filter{Operator: FilterNot, Child: child}, nil
	case "const":
		value, err := evaluateSimpleExpression(node.Value, session, values)
		if err != nil {
			return nil, err
		}
		if truthy(value) {
			return &Filter{Operator: FilterAnd}, nil
		}
		return &Filter{Operator: FilterOr, Children: []*Filter{
			{Operator: FilterEqual, Field: "Id", Value: "\x00never"},
		}}, nil
	case "if":
		condition, err := evaluateSimpleExpression(node.Condition, session, values)
		if err != nil {
			return nil, err
		}
		if truthy(condition) {
			return convertFilter(node.Then, session, values)
		}
		if len(node.Else) > 0 {
			return convertFilter(node.Else, session, values)
		}
		return &Filter{Operator: FilterAnd}, nil
	case "expression-test":
		// Field-to-field and computed tests need the full expression
		// evaluator over each record; memory mode can do it, the SQL
		// builder cannot yet. Fail clearly.
		return nil, &Error{Code: CodeUnavailable,
			Message: "Expression-test filters are not supported by the data resolver yet"}
	}
	path := node.RelationshipPath
	if len(path) > 0 && path[len(path)-1] == node.Field {
		path = path[:len(path)-1]
	}
	filter := &Filter{
		Operator: FilterOperator(node.Op), Field: node.Field, RelationshipPath: path,
	}
	if len(node.Value) > 0 {
		value, err := evaluateSimpleExpression(node.Value, session, values)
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

// evaluateSimpleExpression handles the expression shapes filter
// values use: literals, session/page references and simple binary
// operations. The full evaluator lives in expr.go for actions.
func evaluateSimpleExpression(raw json.RawMessage, session Session, values map[string]Value) (Value, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var node struct {
		Kind     string          `json:"kind"`
		Value    json.RawMessage `json:"value"`
		Scope    string          `json:"scope"`
		Path     []string        `json:"path"`
		Operator string          `json:"operator"`
		Left     json.RawMessage `json:"left"`
		Right    json.RawMessage `json:"right"`
	}
	if err := json.Unmarshal(raw, &node); err != nil {
		// A plain scalar filter value.
		var scalar any
		if err := json.Unmarshal(raw, &scalar); err != nil {
			return nil, err
		}
		return scalar, nil
	}
	switch node.Kind {
	case "literal":
		var value any
		if err := json.Unmarshal(node.Value, &value); err != nil {
			return nil, err
		}
		return value, nil
	case "reference":
		key := strings.Join(node.Path, ".")
		switch node.Scope {
		case "session":
			if key == "Id" || key == "Session.Id" {
				return session.familyID, nil
			}
			return values["session."+key], nil
		case "ThisTenant":
			if len(node.Path) >= 2 && node.Path[0] == "User" {
				switch node.Path[1] {
				case "Id":
					return session.userID, nil
				case "Email":
					return session.email, nil
				case "StaffId":
					return session.staffID, nil
				}
			}
			if len(node.Path) >= 2 && node.Path[0] == "Company" && node.Path[1] == "Id" {
				return session.tenantID, nil
			}
			return values[node.Scope+"."+key], nil
		default:
			if value, ok := values[key]; ok {
				return value, nil
			}
			return values[node.Scope+"."+key], nil
		}
	case "binary":
		left, err := evaluateSimpleExpression(node.Left, session, values)
		if err != nil {
			return nil, err
		}
		right, err := evaluateSimpleExpression(node.Right, session, values)
		if err != nil {
			return nil, err
		}
		leftNumber, _ := numberValue(left)
		rightNumber, _ := numberValue(right)
		switch node.Operator {
		case "+":
			return leftNumber + rightNumber, nil
		case "-":
			return leftNumber - rightNumber, nil
		case "*":
			return leftNumber * rightNumber, nil
		case "/":
			if rightNumber == 0 {
				return nil, &Error{Code: CodeValidation, Message: "Division by zero"}
			}
			return leftNumber / rightNumber, nil
		case "&":
			return fmt.Sprint(left) + fmt.Sprint(right), nil
		case "=", "==":
			return valuesEqual(left, right), nil
		case "<>", "!=":
			return !valuesEqual(left, right), nil
		case ">":
			return compareValues(left, right) > 0, nil
		case ">=":
			return compareValues(left, right) >= 0, nil
		case "<":
			return compareValues(left, right) < 0, nil
		case "<=":
			return compareValues(left, right) <= 0, nil
		case "AND":
			return truthy(left) && truthy(right), nil
		case "OR":
			return truthy(left) || truthy(right), nil
		}
	}
	return nil, &Error{Code: CodeUnavailable, Message: "Unsupported filter expression " + node.Kind}
}

// truthy copies page truthiness: false only for false, nil, 0, "",
// "0" and "FALSE" in any case.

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
		cookie, err := request.Cookie("go_tenant")
		if err != nil || !tenantCookieValue.MatchString(cookie.Value) {
			http.NotFound(writer, request)
			return
		}
		pkg := server.loader.currentByAPIFold(cookie.Value, match[1])
		if pkg == nil {
			http.NotFound(writer, request)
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

// serveWebBuild serves the Flutter web build (web/build/web) of a package.
// base is where the app lives on this host; index.html's <base href> is
// rewritten to it so assets load from the right path.
func (server *Server) serveWebBuild(writer http.ResponseWriter, request *http.Request, pkg *tenantPackage, path string, base string) {
	webDir := filepath.Join(pkg.dir, "web", "build", "web")
	if info, err := os.Stat(filepath.Join(webDir, "index.html")); err != nil || info.IsDir() {
		http.NotFound(writer, request)
		return
	}
	relative := strings.TrimPrefix(filepath.Clean("/"+path), "/")
	full := filepath.Join(webDir, relative)
	if relative == "" || !strings.HasPrefix(full, filepath.Clean(webDir)+string(os.PathSeparator)) {
		full = filepath.Join(webDir, "index.html")
		relative = "index.html"
	}
	if info, err := os.Stat(full); err != nil || info.IsDir() {
		// SPA fallback.
		full = filepath.Join(webDir, "index.html")
		relative = "index.html"
	}
	content, err := os.ReadFile(full)
	if err != nil {
		http.NotFound(writer, request)
		return
	}
	if relative == "index.html" && base != "/" {
		content = baseHref.ReplaceAll(content, []byte(`<base href="`+base+`">`))
	}
	contentType := mime.TypeByExtension(filepath.Ext(full))
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	writer.Header().Set("Content-Type", contentType)
	writer.Header().Set("X-Go-Publish-Version", fmt.Sprint(pkg.app.Version))
	if relative == "index.html" {
		writer.Header().Set("Cache-Control", "no-cache")
	} else if strings.Contains(relative, "/assets/") || hashedAssetName(filepath.Base(relative)) {
		writer.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		writer.Header().Set("Cache-Control", "public, max-age=3600")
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
