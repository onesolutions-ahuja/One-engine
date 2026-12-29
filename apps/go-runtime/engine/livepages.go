package engine

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// The pages of a GO app, for the live UI. Publish GO wrote them once
// (go-live-pages.ts): which page file opens on which screen, each page's own
// code file, and which Go action stands behind each button. A page call here
// is a file; only rows, totals and buttons reach the database.

const (
	liveSetRows   = 500 // rows kept per set (RECORD_SET_LIMIT)
	liveMaxTotals = 500 // totals in one call
	liveMaxBody   = 8 << 20
	heldMaxValues = 400
)

type liveChoice struct {
	By     map[string]string `json:"by"`
	Custom *struct {
		File string `json:"file"`
		Min  int    `json:"min"`
		Max  int    `json:"max"`
	} `json:"custom"`
}

type liveSet struct {
	Object      string   `json:"object"`
	Parent      string   `json:"parent"`
	ParentField string   `json:"parentField"`
	Fields      []string `json:"fields"`
}

type liveAction struct {
	BindingKey string `json:"bindingKey"`
	Event      string `json:"event"`
	// Main: its formula could not be converted, so the main server runs it.
	// The publish names each one.
	Main bool `json:"main"`
}

// liveCode is one page's code file as the Go server knows it.
type liveCode struct {
	id      string
	Page    string                `json:"page"`
	Variant string                `json:"variant"`
	Actions map[string]liveAction `json:"actions"`
	Sets    map[string]liveSet    `json:"sets"`
	Typed   []string              `json:"typed"`
	Owned   []string              `json:"owned"`
	// keys finds the live UI's name of a Go action (binding + event).
	keys map[liveAction]string
}

type liveApp struct {
	Pages     map[string]liveChoice `json:"pages"`
	Popups    map[string]liveChoice `json:"popups"`
	Prints    map[string]liveChoice `json:"prints"`
	Homes     map[string]liveChoice `json:"homes"`
	Summaries json.RawMessage       `json:"summaries"`
	Builds    map[string]*liveCode  `json:"builds"`
	byPage    map[string]*liveCode
}

func loadLiveApp(dir string) (*liveApp, error) {
	path := filepath.Join(dir, "live.json")
	content, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	app := &liveApp{byPage: map[string]*liveCode{}}
	if err == nil {
		err = json.Unmarshal(content, app)
	}
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	for id, code := range app.Builds {
		code.id, code.keys = id, map[liveAction]string{}
		for key, action := range code.Actions {
			code.keys[liveAction{BindingKey: action.BindingKey, Event: action.Event}] = key
		}
		app.byPage[code.Page+"."+code.Variant] = code
	}
	return app, nil
}

func (server *Server) registerLiveRoutes(mux *http.ServeMux, handle func(string, func(*http.Request, Session) (any, error))) {
	file := func(route string, find func(*http.Request, Session, *tenantPackage) (string, error)) {
		mux.HandleFunc("GET "+uiPrefix+"/apps/{app}/"+route, server.requireSession(
			func(writer http.ResponseWriter, request *http.Request, session Session) {
				pkg, err := server.livePackage(request, session)
				var name string
				if err == nil {
					name, err = find(request, session, pkg)
				}
				if err != nil {
					writeUIError(writer, err)
					return
				}
				writer.Header().Set("Cache-Control", "private, no-store")
				writer.Header().Set("Vary", "Authorization, Cookie, Accept-Encoding")
				serveLiveFile(writer, request, filepath.Join(pkg.dir, "live", "pages", name+".json"), "application/json")
			}))
	}
	named := func(choices func(*liveApp) map[string]liveChoice, missing string, byWidth bool) func(*http.Request, Session, *tenantPackage) (string, error) {
		return func(request *http.Request, _ Session, pkg *tenantPackage) (string, error) {
			choice := choices(pkg.live)[request.PathValue("page")]
			name, err := choice.open(request, byWidth)
			if err == nil && name == "" {
				err = &Error{Code: CodeNotFound, Message: missing}
			}
			return name, err
		}
	}
	file("pages/{page}", named(func(app *liveApp) map[string]liveChoice { return app.Pages }, "Page not found", true))
	file("in-screen-pages/{page}", named(func(app *liveApp) map[string]liveChoice { return app.Popups }, "In-Screen Page not found", false))
	file("print-templates/{page}", named(func(app *liveApp) map[string]liveChoice { return app.Prints }, "In-Screen Page not found", false))
	file("home-page", server.liveHome)
	// The page behind a code file, for the calls the main server answers.
	file("code-page/{build}", func(request *http.Request, _ Session, pkg *tenantPackage) (string, error) {
		found, code := pkg.liveCode(request.PathValue("build"))
		if code == nil || found != pkg {
			return "", &Error{Code: CodeNotFound, Message: "Page not found"}
		}
		return code.Page + "." + code.Variant, nil
	})
	mux.HandleFunc("GET "+uiPrefix+"/page-builds/{app}/{build}", server.livePageBuild)
	handle("GET /apps/{app}/page-summaries", func(request *http.Request, session Session) (any, error) {
		pkg, err := server.livePackage(request, session)
		if err != nil {
			return nil, err
		}
		// As the live app: who may not read page definitions is told of none.
		if allowed, err := server.services.Permissions.Allowed(request.Context(), session, "PageDefinition", PermissionRead); err != nil || !allowed {
			return map[string]any{"pages": []any{}}, err
		}
		return map[string]any{"pages": pkg.live.Summaries}, nil
	})
	handle("POST /apps/{app}/page-script", server.livePageScript)
	handle("POST /apps/{app}/page-code/sets", server.liveSetsCall)
	handle("POST /apps/{app}/page-code/aggregates", server.liveTotalsCall)
	handle("POST /apps/{app}/page-code/groups", server.liveGroupsCall)
	handle("POST /apps/{app}/page-code/execute", server.liveExecute)
}

func (server *Server) livePackage(request *http.Request, session Session) (*tenantPackage, error) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err == nil && pkg.live == nil {
		err = &Error{Code: CodeNotFound, Message: "This app was published before its pages moved to the Go server. Publish GO again."}
	}
	return pkg, err
}

// --- pages ---

var liveFactors = map[string]string{"": "Desktop", "Desktop": "Desktop", "Tablet": "Tablet",
	"Phone": "Phone", "Mobile": "Phone", "Custom": "Custom"}

// open is the page file for the screen that asks.
func (choice liveChoice) open(request *http.Request, byWidth bool) (string, error) {
	query := request.URL.Query()
	factor, known := liveFactors[query.Get("formFactor")]
	if !known {
		return "", uiInvalid("Invalid form factor")
	}
	if byWidth && choice.Custom != nil && factor != "Custom" {
		width, err := strconv.Atoi(query.Get("viewportWidth"))
		if err == nil && width >= 320 && width <= 10000 && width >= choice.Custom.Min && width <= choice.Custom.Max {
			return choice.Custom.File, nil
		}
	}
	return choice.By[factor], nil
}

func (server *Server) liveHome(request *http.Request, session Session, pkg *tenantPackage) (string, error) {
	choice := pkg.live.Homes[""]
	if len(pkg.live.Homes) > 1 {
		rows, err := server.core.querierFor(request.Context()).query(request.Context(),
			`SELECT profile_id::text AS profile_id FROM md_user_profiles WHERE tenant_id = $1 AND user_id = $2`,
			session.tenantID, session.userID)
		if err != nil {
			return "", err
		}
		if len(rows) > 0 {
			if own, ok := pkg.live.Homes[rowString(rows[0], "profile_id")]; ok {
				choice = own
			}
		}
	}
	name, err := choice.open(request, true)
	if err == nil && name == "" {
		err = &Error{Code: CodeNotFound, Message: "Page not found"}
	}
	return name, err
}

func serveLiveFile(writer http.ResponseWriter, request *http.Request, path, contentType string) {
	writer.Header().Set("Content-Type", contentType)
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	if strings.Contains(request.Header.Get("Accept-Encoding"), "gzip") {
		if content, err := os.ReadFile(path + ".gz"); err == nil {
			writer.Header().Set("Content-Encoding", "gzip")
			_, _ = writer.Write(content)
			return
		}
	}
	content, err := os.ReadFile(path)
	if err != nil {
		http.NotFound(writer, request)
		return
	}
	_, _ = writer.Write(content)
}

var liveBuildPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{32}$`)

// livePageBuild serves a page's code by its hash. A script request carries
// no sign-in; as on the main server the hash is the key, and it is design
// only: no rows are in it.
func (server *Server) livePageBuild(writer http.ResponseWriter, request *http.Request) {
	id := strings.TrimSuffix(request.PathValue("build"), ".js")
	if liveBuildPattern.MatchString(id) {
		for _, pkg := range server.loader.all() {
			if found, code := pkg.liveCode(id); code != nil && found.app.AppAPI == request.PathValue("app") {
				writer.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
				writer.Header().Set("Vary", "Accept-Encoding")
				serveLiveFile(writer, request, filepath.Join(found.dir, "live", "code", id+".js"), "text/javascript; charset=utf-8")
				return
			}
		}
	}
	writer.Header().Set("Cache-Control", "no-store")
	http.NotFound(writer, request)
}

// liveCode finds a page's code in this version, or in the one before it: a
// page that was open during a publish keeps working.
func (pkg *tenantPackage) liveCode(id string) (*tenantPackage, *liveCode) {
	for _, one := range []*tenantPackage{pkg, pkg.before, pkg.older.Load()} {
		if one != nil && one.live != nil && one.live.Builds[id] != nil {
			return one, one.live.Builds[id]
		}
	}
	if older := pkg.olderWith(id); older != nil {
		return older, older.live.Builds[id]
	}
	return nil, nil
}

// olderWith reads the version this code came from again, when it is still on
// disk. A till's program starts anew with an update, and then knew nothing of
// the page open on its screen: every button there said to reload.
func (pkg *tenantPackage) olderWith(id string) *tenantPackage {
	if !liveBuildPattern.MatchString(id) || pkg.dir == "" {
		return nil
	}
	found, _ := filepath.Glob(filepath.Join(filepath.Dir(pkg.dir), "*", "live", "code", id+".js"))
	if len(found) == 0 {
		return nil
	}
	pkg.olderMu.Lock()
	defer pkg.olderMu.Unlock()
	if older := pkg.older.Load(); older != nil && older.live != nil && older.live.Builds[id] != nil {
		return older
	}
	for _, file := range slices.Backward(found) {
		dir := filepath.Dir(filepath.Dir(filepath.Dir(file)))
		version, err := strconv.ParseInt(filepath.Base(dir), 10, 64)
		if err != nil || version == pkg.app.Version { // a newer one: an earlier version was put back
			continue
		}
		older, err := loadPackage(dir, pkg.app.TenantID, pkg.app.AppID, version)
		if err != nil || older.live == nil || older.live.Builds[id] == nil {
			continue
		}
		pkg.older.Store(older)
		return older
	}
	return nil
}

func (server *Server) livePageScript(request *http.Request, session Session) (any, error) {
	pkg, err := server.livePackage(request, session)
	if err != nil {
		return nil, err
	}
	var body struct {
		Variant string `json:"variant"`
		Page    struct {
			APIName string `json:"apiName"`
		} `json:"page"`
	}
	if err := readLiveJSON(request, &body); err != nil {
		return nil, uiInvalid("Invalid page")
	}
	if body.Variant == "" {
		body.Variant = "Desktop"
	}
	code := pkg.live.byPage[body.Page.APIName+"."+body.Variant]
	if code == nil {
		return nil, &Error{Code: CodeNotFound, Message: "Page not found"}
	}
	sum := sha256.Sum256([]byte("go" + code.id))
	return map[string]any{"ticket": base64.RawURLEncoding.EncodeToString(sum[:]), "buildId": code.id}, nil
}

func readLiveJSON(request *http.Request, target any) error {
	content, err := io.ReadAll(io.LimitReader(request.Body, liveMaxBody))
	if err != nil {
		return err
	}
	return json.Unmarshal(content, target)
}

// --- the page's calls ---

// liveRequest is what the live UI sends with each page-code call.
type liveRequest struct {
	SessionID string                     `json:"sessionId"`
	State     map[string]json.RawMessage `json:"state"`
	RowObject string                     `json:"rowObject"`
	Shown     map[string][]string        `json:"shown"`
	DeviceKey string                     `json:"deviceKey"`
	MirrorKey string                     `json:"mirrorKey"`
	Event     map[string]Value           `json:"event"`
	TimeZone  string                     `json:"timeZone"`
	Device    map[string]Value           `json:"device"`
}

type liveSetRead struct {
	Key      string              `json:"key"`
	Criteria [][]json.RawMessage `json:"criteria"`
}

type liveCall struct {
	BuildID    string            `json:"buildId"`
	Key        string            `json:"key"`
	Request    liveRequest       `json:"request"`
	Sets       []liveSetRead     `json:"sets"`
	ShownOnly  bool              `json:"shownOnly"`
	Aggregates []json.RawMessage `json:"aggregates"`
	Items      []json.RawMessage `json:"items"`
	Live       json.RawMessage   `json:"live"`
}

// liveCallOf reads the call and finds the page's code; code is nil when the
// page was published again since it was opened.
func (server *Server) liveCallOf(request *http.Request, session *Session) (*tenantPackage, *liveCode, liveCall, error) {
	var call liveCall
	pkg, err := server.livePackage(request, *session)
	if err != nil {
		return nil, nil, call, err
	}
	if err := readLiveJSON(request, &call); err != nil {
		return nil, nil, call, uiInvalid("Invalid request body")
	}
	// The sale of this page and tab, as its lists filter on it.
	if guestRecordPattern.MatchString(call.Request.SessionID) {
		session.pageSession = call.Request.SessionID
	}
	if _, err := time.LoadLocation(call.Request.TimeZone); err == nil && call.Request.TimeZone != "" {
		session.timeZone = call.Request.TimeZone // the device's own clock
	}
	found, code := pkg.liveCode(call.BuildID)
	return found, code, call, nil
}

// withChildSets says which sets are among the first or held for the rows of one that is.
func (code *liveCode) withChildSets(first func(set liveSet) bool) func(key string) bool {
	return func(key string) bool {
		for range code.Sets {
			set, known := code.Sets[key]
			if !known {
				return false
			}
			if first(set) {
				return true
			}
			key = set.Parent
		}
		return false
	}
}

// shownLookup is a set held for the records the shown rows point at (@shown:CartLine.Product).
func shownLookup(set liveSet) bool {
	object, held := strings.CutPrefix(set.Parent, shownRows)
	return held && strings.Contains(object, ".")
}

// liveSets reads the rows a page keeps, parents before their children. wanted leaves some out.
func (server *Server) liveSets(ctx context.Context, session Session, code *liveCode, reads []liveSetRead,
	shown map[string][]string, wanted func(key string) bool) (map[string]any, error) {
	type answer struct {
		rows     []Record
		complete bool
	}
	found, asked := map[string]answer{}, map[string]liveSetRead{}
	for _, read := range reads {
		if _, known := code.Sets[read.Key]; known && (wanted == nil || wanted(read.Key)) {
			asked[read.Key] = read
		}
	}
	for len(asked) > 0 {
		var ready []liveSetRead
		for key, read := range asked {
			parent := code.Sets[key].Parent
			_, waiting := asked[parent]
			if _, known := found[parent]; parent == "" || known || strings.HasPrefix(parent, shownRows) || !waiting {
				ready = append(ready, read)
			}
		}
		if len(ready) == 0 {
			break // a set can only wait for itself in a broken file
		}
		answers, failures := make([]answer, len(ready)), make([]error, len(ready))
		inParallel(ctx, len(ready), func(index int) {
			read := ready[index]
			set := code.Sets[read.Key]
			var parents []string
			if strings.HasPrefix(set.Parent, shownRows) {
				parents = shown[strings.TrimPrefix(set.Parent, shownRows)]
			} else if set.Parent != "" {
				for _, row := range found[set.Parent].rows {
					parents = append(parents, toText(row["Id"]))
				}
			}
			answers[index].rows, answers[index].complete, failures[index] =
				server.liveSet(ctx, session, set, read.Criteria, parents)
		})
		for index, read := range ready {
			if failures[index] != nil {
				return nil, failures[index]
			}
			found[read.Key] = answers[index]
			delete(asked, read.Key)
		}
	}
	out := map[string]any{}
	for key, one := range found {
		rows := one.rows
		if fields := code.Sets[key].Fields; fields != nil {
			rows = onlyFields(rows, fields)
		}
		out[key] = map[string]any{"rows": rows, "complete": one.complete}
	}
	return out, nil
}

// onlyFields keeps what the page's code reads ("Product.Name" keeps Product).
func onlyFields(rows []Record, fields []string) []Record {
	keep := map[string]bool{}
	for _, field := range fields {
		keep[strings.ToLower(field)] = true
	}
	out := make([]Record, len(rows))
	for index, row := range rows {
		out[index] = Record{}
		for name, value := range row {
			start, _, _ := strings.Cut(strings.ToLower(name), ".")
			if keep[start] {
				out[index][name] = value
			}
		}
	}
	return out
}

func (server *Server) liveSet(ctx context.Context, session Session, set liveSet, criteria [][]json.RawMessage,
	parents []string) ([]Record, bool, error) {
	filter, err := liveCriteria(criteria)
	if err != nil {
		return nil, false, err
	}
	if err := server.uiMayFilter(ctx, session, set.Object, filter); err != nil {
		return nil, false, err
	}
	rows, complete := []Record{}, true
	read := func(filter *Filter) error {
		cursor, count := "", 0
		for {
			page, err := server.services.Data.Query(ctx, session, Query{Object: set.Object, AllFields: true,
				Filter: filter, Limit: 100, Cursor: cursor})
			if err != nil {
				return err
			}
			rows = append(rows, page.Records...)
			if count += len(page.Records); count >= liveSetRows {
				complete = complete && page.Total <= int64(count)
				return nil
			}
			if len(page.Records) < 100 || page.NextCursor == "" || int64(count) >= page.Total {
				return nil
			}
			cursor = page.NextCursor
		}
	}
	if set.Parent == "" {
		err = read(filter)
	} else {
		var ids []string
		for _, id := range parents {
			if guestRecordPattern.MatchString(id) && len(ids) < liveSetRows {
				ids = append(ids, id)
			}
		}
		for chunk := range slices.Chunk(ids, 100) {
			some := &Filter{Operator: FilterAnd, Children: append(slices.Clone(filter.Children),
				&Filter{Operator: FilterIn, Field: set.ParentField, Values: anyValues(chunk)})}
			if err = read(some); err != nil {
				break
			}
		}
	}
	if err != nil {
		return nil, false, err
	}
	return rows, complete, server.uiRecords(ctx, session, set.Object, rows...)
}

func anyValues(texts []string) []Value {
	values := make([]Value, len(texts))
	for index, text := range texts {
		values[index] = text
	}
	return values
}

// mainAnswer sends the page to the main server with this call (requests.ts).
var mainAnswer = map[string]any{"ok": false, "main": true}

var staleAnswer = func(more map[string]any) map[string]any {
	more["ok"], more["stale"] = false, true
	return more
}

func (server *Server) liveSetsCall(request *http.Request, session Session) (any, error) {
	_, code, call, err := server.liveCallOf(request, &session)
	if err != nil {
		return nil, err
	}
	if code == nil {
		return staleAnswer(map[string]any{"sets": map[string]any{}}), nil
	}
	ctx := withRequestCache(request.Context())
	var wanted func(key string) bool
	if call.ShownOnly {
		// The page names the shown rows that changed: only their sets are read.
		wanted = code.withChildSets(func(set liveSet) bool {
			object, held := strings.CutPrefix(set.Parent, shownRows)
			_, named := call.Request.Shown[object]
			return held && named
		})
	}
	sets, err := server.liveSets(ctx, session, code, call.Sets, call.Request.Shown, wanted)
	if err != nil {
		return nil, err
	}
	answer := map[string]any{"ok": true, "sets": sets}
	if len(call.Aggregates) > 0 {
		if answer["values"], err = server.liveTotals(ctx, session, call.Aggregates); err != nil {
			return nil, err
		}
	}
	return answer, nil
}

func (server *Server) liveTotalsCall(request *http.Request, session Session) (any, error) {
	_, code, call, err := server.liveCallOf(request, &session)
	if err != nil {
		return nil, err
	}
	if code == nil {
		return staleAnswer(map[string]any{"values": []any{}}), nil
	}
	values, err := server.liveTotals(withRequestCache(request.Context()), session, call.Items)
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "values": values}, nil
}

// --- buttons ---

func (server *Server) liveExecute(request *http.Request, session Session) (any, error) {
	pkg, code, call, err := server.liveCallOf(request, &session)
	if err != nil {
		return nil, err
	}
	if code == nil {
		return staleAnswer(map[string]any{"error": "This page was republished; reload it"}), nil
	}
	failed := func(message string) map[string]any {
		return map[string]any{"ok": false, "error": message, "changes": []any{},
			"state": map[string]any{}, "effects": []any{}, "sets": map[string]any{}}
	}
	action, known := code.Actions[call.Key]
	if !known || action.Main {
		return mainAnswer, nil
	}
	// The tap goes to this login's other screens now, before the save, and
	// its answer replaces it there.
	batch, predicted := readLiveTap(call.Live)
	from := liveTap{Batch: batch, Changes: predicted}
	if deviceKeyPattern.MatchString(call.Request.DeviceKey) {
		from.Device = call.Request.DeviceKey
	}
	if len(call.Request.SessionID) <= 80 {
		from.Session = call.Request.SessionID
	}
	if len(predicted) > 0 {
		server.core.live.relay(session, "preview", from)
	}
	settled := false
	settle := func(ok bool, changes []liveTapChange) {
		if batch != "" && !settled {
			settled = true
			from.OK, from.Changes = &ok, changes
			server.core.live.relay(session, "settled", from)
		}
	}
	asksDevice := false
	defer func() {
		if !asksDevice {
			settle(false, nil) // nothing was saved: it is taken back
		}
	}()
	ctx := withRequestCache(request.Context())
	live := newLivePage(code, call.Request)
	values, err := server.liveValues(ctx, request, session, call.Request)
	if err != nil {
		return nil, err
	}
	result, err := server.services.Flows.ExecuteAction(ctx, session, pkg.app, action.BindingKey, action.Event,
		ActionInputs{Values: values, Answers: call.Request.Device, Live: live})
	if err != nil {
		if errors.Is(err, ErrSessionInvalid) {
			return nil, err
		}
		return failed(liveErrorText(err)), nil
	}
	if result.Needs != nil {
		asksDevice = true // not an answer yet: the page sends the action again
		answer := failed("")
		delete(answer, "error")
		name, args := "LOCATION", []any{}
		if result.Needs.Kind == NeedsCreatePDF {
			name, args = "CREATEPDF", []any{result.Needs.Template, result.Needs.RecordID}
		}
		answer["needs"] = map[string]any{"name": name, "args": args, "key": result.Needs.Key}
		return answer, nil
	}
	changes := server.uiChanges(ctx, session, result.Written)
	settle(true, tapChangesOf(changes))
	sets := map[string]any{}
	if len(changes) > 0 {
		// Not the records the shown rows point at: the page keeps those current from what was saved.
		lookups := code.withChildSets(shownLookup)
		if sets, err = server.liveSets(ctx, session, code, call.Sets, call.Request.Shown,
			func(key string) bool { return !lookups(key) }); err != nil {
			return nil, err
		}
	}
	answer := map[string]any{"ok": true, "changes": changes, "state": liveState(result.Effects),
		"effects": liveEffects(code, action, result.Effects), "sets": sets}
	if len(result.Warnings) > 0 {
		answer["error"] = strings.Join(result.Warnings, "; ")
	}
	return answer, nil
}

// tapChangesOf: the saved rows for the other screens; copies, as this answer
// is still being written.
func tapChangesOf(changes []any) []liveTapChange {
	encoded, err := json.Marshal(changes)
	var rows []liveTapChange
	if err != nil || len(encoded) > liveTapBytes || json.Unmarshal(encoded, &rows) != nil {
		return nil
	}
	return checkedTapChanges(rows)
}

// liveErrorText is why an action stopped, in the words the live UI shows. What
// the database itself says stays inside.
func liveErrorText(err error) string {
	var known *Error
	var database *pgconn.PgError
	if errors.As(err, &known) || errors.As(err, &database) || errors.Is(err, context.Canceled) ||
		errors.Is(err, context.DeadlineExceeded) || errors.Is(err, pgx.ErrTxClosed) {
		return uiErrorText(err)
	}
	return err.Error()
}

// liveState is what the action set on its own page, in the live UI's shape.
func liveState(effects []Effect) map[string]any {
	state := map[string]any{}
	under := func(parent map[string]any, name string) map[string]any {
		child, _ := parent[name].(map[string]any)
		if child == nil {
			child = map[string]any{}
			parent[name] = child
		}
		return child
	}
	for _, effect := range effects {
		value := effect.Value
		if value == nil {
			value = ""
		}
		switch {
		case effect.Kind == EffectSetValue:
			under(state, "componentValues")[effect.Component] = value
		case effect.Kind == EffectSetProperty:
			property, known := liveProperties[strings.ToLower(effect.Property)]
			if !known {
				state[effect.Property] = value
				continue
			}
			if property == "Disabled" || property == "Visible" {
				value = truthy(value)
			} else {
				value = toText(value)
			}
			under(under(under(state, "componentProperties"), strings.ToLower(effect.Component)), "set")[property] = value
		}
	}
	return state
}

// liveProperties: what a component shows and code may set (UI_PROPERTIES).
var liveProperties = func() map[string]string {
	names := map[string]string{}
	for _, name := range []string{"Caption", "Disabled", "Visible", "BackgroundColor", "TextColor", "BorderColor",
		"IconColor", "Icon", "UnderlineColor"} {
		names[strings.ToLower(name)] = name
	}
	return names
}()

// liveEffects are the action's screen steps, each with exactly the values
// the page's own code gives it (generateCode.ts, $.ui).
func liveEffects(code *liveCode, action liveAction, effects []Effect) []any {
	key := func(event string) string {
		if event == "" {
			return ""
		}
		return code.keys[liveAction{BindingKey: action.BindingKey, Event: event}]
	}
	out := []any{}
	for _, effect := range effects {
		name, args := "", []any{}
		switch effect.Kind {
		case EffectScreen:
			name, args = "SCREEN", []any{effect.Page, effect.Mode}
			if effect.recordGiven || effect.Component != "" {
				args = append(args, effect.RecordID)
			}
			if effect.Component != "" {
				args = append(args, effect.Component, effect.Tab)
			}
			if effect.timeGiven {
				args = append(args, strconv.Itoa(effect.Seconds))
			}
		case EffectCloseScreen:
			if name = "CLOSESCREEN"; strings.EqualFold(effect.Mode, "second") {
				args = append(args, "second")
			}
		case EffectLockScreen:
			name = "LOCKSCREEN"
		case EffectSignIn:
			if name, args = "SIGNIN", []any{effect.signInUser, effect.signInSecret}; effect.Page != "" {
				args = append(args, effect.Page)
			}
		case EffectInfoScreen, EffectConfirmScreen:
			if name = "INFO"; effect.Kind == EffectConfirmScreen {
				name = "CONFIRM"
			}
			args = []any{effect.said, key(effect.Yes), key(effect.No), "", "", effect.Style, effect.Size}
		case EffectPageValue:
			name, args = "PAGEVALUE", []any{effect.Page, effect.Component, effect.Property, effect.Value}
		case EffectRunOnPage:
			name, args = "RUNONPAGE", []any{effect.Page, effect.Component}
		case EffectNavigate:
			name, args = "NAVIGATE", []any{effect.Component, effect.Value}
		case EffectFilter:
			name, args = "FILTER", []any{effect.Component, effect.Value}
		case EffectDevice:
			if name, args = "DEVICE", []any{effect.Device, effect.DeviceCommand}; effect.textGiven {
				args = append(args, effect.Text)
			}
		case EffectPrint:
			if name, args = "PRINT", []any{effect.Template, effect.RecordID}; effect.Device != "" {
				args = append(args, effect.Device)
			}
		case EffectPairDisplay:
			name, args = "PAIRDISPLAY", []any{effect.Page}
		case EffectPairGuest:
			name, args = "PAIRGUEST", []any{effect.Page, effect.RecordID}
		case EffectFlow:
			name, args = "FLOW", []any{effect.FlowAPI}
		default:
			continue // values and properties: liveState
		}
		out = append(out, map[string]any{"name": name, "args": args})
	}
	return out
}

// --- what the page holds ---

// liveValues turns the page's state into the values Go formulas read
// (parsePageCodeRequest and ServerScope in page-code-runtime.ts).
func (server *Server) liveValues(ctx context.Context, request *http.Request, session Session, sent liveRequest) (map[string]Value, error) {
	values := map[string]Value{}
	page := childMap(values, "ThisPage")
	count := 0
	for name, raw := range sent.State {
		var value any
		if !uiNamePattern.MatchString(name) || json.Unmarshal(raw, &value) != nil {
			continue
		}
		switch typed := value.(type) {
		case nil, string, float64, bool:
			if count++; count <= 80 {
				values[name] = typed
			}
		case map[string]any:
			switch name {
			case "collectionSelections":
				for component, picked := range typed {
					fields, ok := picked.(map[string]any)
					if !ok {
						continue
					}
					child := childMap(page, component)
					selected := childMap(child, "Selected")
					if _, given := fields["Text"]; !given {
						fields["Text"] = fields["Name"]
					}
					for field, one := range fields {
						switch one.(type) {
						case nil, string, float64, bool:
							putValue(child, field, one)
							putValue(selected, field, one)
						}
					}
				}
			case "componentProperties":
				for component, parts := range typed {
					held, _ := parts.(map[string]any)
					for _, part := range []string{"auto", "set"} { // what code set wins
						given, _ := held[part].(map[string]any)
						for _, property := range []string{"Caption", "Disabled", "Visible"} {
							one, ok := given[property]
							if !ok || one == nil {
								continue
							}
							if property != "Caption" {
								one = truthy(one)
							}
							putValue(childMap(page, component), property, one)
						}
					}
				}
			}
		}
	}
	page["Input"] = map[string]any{"recordId": toText(values["recordId"])}
	page["Device"] = map[string]any{"Key": sent.DeviceKey, "MirrorKey": sent.MirrorKey}
	tap := map[string]any{"recordId": sent.Event["recordId"]}
	for _, name := range []string{"value", "index", "label"} {
		if value, ok := sent.Event[name]; ok && value != nil {
			tap[name] = value
		}
	}
	// The tapped row is read again with this person's rights: nothing about
	// it comes from the browser.
	if id := toText(tap["recordId"]); guestRecordPattern.MatchString(id) && uiNamePattern.MatchString(sent.RowObject) {
		record, err := server.services.Records.Get(ctx, session, sent.RowObject, id)
		if err == nil {
			record = maps.Clone(record)
			if err := server.uiRecords(ctx, session, sent.RowObject, record); err != nil {
				return nil, err
			}
			row := map[string]any(record)
			tap["record"], values[sent.RowObject] = row, row
		} else if !IsNotFound(err) {
			return nil, err
		}
	}
	values["event"] = tap
	cart := toText(values["activeCartId"])
	values = server.fillPageValues(ctx, request, session, values)
	if guestRecordPattern.MatchString(cart) {
		putValue(childMap(page, "Session"), "CartId", cart)
	}
	return values, nil
}

// livePage is the page an action runs for: whose turn it is, and the values
// the server keeps itself instead of taking them from the browser
// (page-session-values.ts, same table and names).
type livePage struct {
	page, session, turn string
	rowObject           string // the Object of the tapped row
	typed, owned        map[string]bool
}

func newLivePage(code *liveCode, sent liveRequest) *livePage {
	live := &livePage{page: code.Page, session: sent.SessionID, rowObject: sent.RowObject,
		typed: map[string]bool{}, owned: map[string]bool{}}
	for _, name := range code.Typed {
		live.typed[name] = true
	}
	for _, name := range code.Owned {
		live.owned[name] = true
	}
	if sent.SessionID != "" {
		live.turn = "session:" + sent.SessionID
	} else if deviceKeyPattern.MatchString(sent.DeviceKey) {
		live.turn = "device:" + sent.DeviceKey
	}
	return live
}

// unset is a page value nobody gave: a value saved under its own name
// (@ThisPage.Pay.CartTotal), else the default.
func (live *livePage) unset(values map[string]Value, property string) Value {
	if value, ok := values[property]; ok {
		return value
	}
	if strings.EqualFold(property, "Visible") {
		return true
	}
	return nil
}

var heldScope = regexp.MustCompile(`^[A-Za-z0-9_\-:.]{1,80}$`)

func (live *livePage) scope() string {
	if heldScope.MatchString(live.session) {
		return live.session
	}
	return "*"
}

type heldEntry struct {
	V  Value `json:"v"`
	At int64 `json:"at"`
}

// begin takes the page's turn (its taps save one after another, on both
// servers) and puts the kept values in place of what the browser sent.
func (live *livePage) begin(ctx context.Context, core *engineCore, session Session, values map[string]Value) error {
	if live == nil || !core.postgres() {
		return nil
	}
	db := core.querierFor(ctx)
	if live.turn != "" {
		if _, err := db.exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
			"page-action:"+session.tenantID+":"+live.turn); err != nil {
			return err
		}
	}
	page := childMap(values, "ThisPage")
	for name := range live.owned {
		child := childMap(page, name)
		putValue(child, "Value", "")
		putValue(child, "Text", "")
	}
	if !guestRecordPattern.MatchString(session.familyID) {
		return nil
	}
	rows, err := db.query(ctx, `SELECT page_values::text AS page_values FROM md_page_session_values
WHERE tenant_id = $1 AND family_id = $2 AND page = $3 AND scope = ANY($4::text[]) AND updated_at > now() - interval '1 day'`,
		session.tenantID, session.familyID, live.page, []string{live.scope(), "*"})
	if err != nil {
		return err
	}
	newest := map[string]heldEntry{}
	for _, row := range rows {
		var held map[string]heldEntry
		if json.Unmarshal([]byte(rowString(row, "page_values")), &held) != nil {
			continue
		}
		for name, entry := range held {
			if known, ok := newest[name]; !ok || entry.At >= known.At {
				newest[name] = entry
			}
		}
	}
	for name, entry := range newest {
		kind, own, _ := strings.Cut(name, ":")
		if entry.V == nil {
			entry.V = ""
		}
		switch {
		case kind == "s":
			values[own] = entry.V
		case kind == "v" && !live.typed[own]:
			child := childMap(page, own)
			putValue(child, "Value", entry.V)
			putValue(child, "Text", toText(entry.V))
		}
	}
	return nil
}

// keep saves what the action set, in the action's own transaction.
func (live *livePage) keep(ctx context.Context, core *engineCore, session Session, effects []Effect) error {
	if live == nil || !core.postgres() || !guestRecordPattern.MatchString(session.familyID) {
		return nil
	}
	now := time.Now().UnixMilli()
	type place struct{ page, scope string }
	writes := map[place]map[string]heldEntry{}
	add := func(at place, name string, value Value) {
		if writes[at] == nil {
			writes[at] = map[string]heldEntry{}
		}
		switch typed := value.(type) {
		case string:
			if letters := []rune(typed); len(letters) > 4000 {
				value = string(letters[:4000])
			}
		case float64, int, int64, bool:
		default:
			value = ""
		}
		if len(writes[at]) < heldMaxValues {
			writes[at][name] = heldEntry{V: value, At: now}
		}
	}
	mine := place{live.page, live.scope()}
	for _, effect := range effects {
		switch effect.Kind {
		case EffectSetValue:
			add(mine, "v:"+strings.ToLower(effect.Component), effect.Value)
		case EffectSetProperty:
			if _, shown := liveProperties[strings.ToLower(effect.Property)]; !shown {
				add(mine, "s:"+effect.Property, effect.Value)
			}
		case EffectPageValue:
			if strings.EqualFold(effect.Property, "Value") && uiNamePattern.MatchString(effect.Component) {
				add(place{effect.Page, "*"}, "v:"+strings.ToLower(effect.Component), effect.Value)
			}
		}
	}
	for at, held := range writes {
		content, err := json.Marshal(held)
		if err != nil {
			return err
		}
		if _, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_page_session_values(tenant_id, family_id, page, scope, page_values) VALUES($1, $2, $3, $4, $5::jsonb)
ON CONFLICT(tenant_id, family_id, page, scope) DO UPDATE
SET page_values = md_page_session_values.page_values || EXCLUDED.page_values, updated_at = now()`,
			session.tenantID, session.familyID, at.page, at.scope, string(content)); err != nil {
			return err
		}
	}
	return nil
}
