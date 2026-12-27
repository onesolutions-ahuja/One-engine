package engine

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// The one rule of a till, for everything a page asks for: this till's own
// copy first; without one, the platform; and when that cannot be reached
// either, only the part of the page that asked says "Go online".
//
// Pages, records, totals and buttons are answered here anyway (/api/go/ui).
// This file is about the calls the live UI makes to the main server (/api):
// reports, pictures, approvals, currencies and field rights. What is changed
// here (a report saved, an approval given, a PIN) is in tilllater.go.

const (
	goOnline      = "Go online to use this"
	tillBodyLimit = 24 << 20
)

//go:embed till/picture-offline.png
var pictureOffline []byte

// heldAnswer keeps an answer until it is known whether it is the one to give.
type heldAnswer struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func newHeldAnswer() *heldAnswer { return &heldAnswer{header: http.Header{}} }

func (held *heldAnswer) Header() http.Header { return held.header }
func (held *heldAnswer) Flush()              {}
func (held *heldAnswer) WriteHeader(status int) {
	if held.status == 0 {
		held.status = status
	}
}
func (held *heldAnswer) Write(data []byte) (int, error) {
	held.WriteHeader(http.StatusOK)
	return held.body.Write(data)
}

// send gives the answer; a refusal in the main server's form ({"error": "words"}).
func (held *heldAnswer) send(writer http.ResponseWriter) {
	content := held.body.Bytes()
	if held.status >= 400 {
		var refusal struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(content, &refusal) == nil && refusal.Error.Message != "" {
			content, _ = json.Marshal(map[string]string{"error": refusal.Error.Message})
			held.header.Del("Content-Length")
		}
	}
	for name, values := range held.header {
		writer.Header()[name] = values
	}
	writer.WriteHeader(max(held.status, 200))
	_, _ = writer.Write(content)
}

// tillLocalRoutes (till): what the platform's main server answers elsewhere.
func (server *Server) tillLocalRoutes(mux *http.ServeMux) {
	reports := "/api/metadata/apps/{app}/"
	for route, run := range map[string]sessionHandler{
		"GET " + reports + "reports":                server.handleReportsList,
		"GET " + reports + "reports/{name}":         server.handleReportGet,
		"GET " + reports + "reports/{name}/access":  server.handleReportAccessGet,
		"POST " + reports + "reports/{name}/run":    server.handleReportRun,
		"POST " + reports + "reports/{name}/export": server.handleReportExport,
		"GET " + reports + "report-folders":         server.handleReportFolders,
		"GET " + reports + "report-principals":      server.handleReportPrincipals,
		"GET " + reports + "report-catalog":         server.handleReportCatalog,
		"POST " + reports + "report-preview":        server.handleReportPreview,
		"GET /api/approvals/inbox":                  uiAnswer(server.approvalInbox),
		"GET /api/metadata/currencies":              uiAnswer(server.currencies),
		"GET /api/metadata/field-access/{object}":   uiAnswer(server.fieldAccess),
		"GET /api/media-assets":                     uiAnswer(server.pictureList),
		"GET /api/media-assets/{id}":                uiAnswer(server.pictureJSON),
		"POST /api/media-assets":                    server.uiSaveFile,
	} {
		mux.HandleFunc(route, server.hereFirst(server.requireSession(run)))
	}
	for route, run := range server.reportWrites() {
		mux.HandleFunc(route, server.hereThenTold("report", run, reportNews))
	}
	mux.HandleFunc("POST /api/approvals/{id}/decision", server.hereThenTold("approval", uiAnswer(server.approvalDecide), approvalNews))
	mux.HandleFunc("POST /api/me/till-pin", server.ownPin)
	for _, route := range []string{"PUT /api/metadata/currencies", "DELETE /api/media-assets/{id}"} {
		mux.HandleFunc(route, server.till.changeThere)
	}
	mux.HandleFunc("GET /api/media-assets/{id}/raw", server.tillPicture)
	mux.HandleFunc("GET /till-picture", server.till.webPicture)
	mux.HandleFunc("GET /till-pictures.js", func(writer http.ResponseWriter, _ *http.Request) {
		writer.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		writer.Header().Set("Cache-Control", "no-cache")
		_, _ = writer.Write([]byte(tillPictureWorker + tillPictureStart))
	})
}

// uiAnswer: a handler that gives its answer as a value.
func uiAnswer(run func(*http.Request, Session) (any, error)) sessionHandler {
	return func(writer http.ResponseWriter, request *http.Request, session Session) {
		answer, err := run(request, session)
		if err != nil {
			writeUIError(writer, err)
			return
		}
		writer.Header().Set("Cache-Control", "private, no-store")
		writeJSON(writer, http.StatusOK, answer)
	}
}

// hereFirst: the till's own answer. What the till does not have (made a
// moment ago elsewhere) or cannot do goes on to the platform.
func (server *Server) hereFirst(run http.HandlerFunc) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		body, err := io.ReadAll(io.LimitReader(request.Body, tillBodyLimit))
		if err != nil {
			return
		}
		held := newHeldAnswer()
		request.Body = io.NopCloser(bytes.NewReader(body))
		run(held, request)
		if held.status < 500 && held.status != http.StatusNotFound {
			held.send(writer)
			return
		}
		request.Body = io.NopCloser(bytes.NewReader(body))
		server.till.forward.ServeHTTP(writer, request)
	}
}

// changeThere: a change only the platform can make (it checks it, and flows
// go on there). The till has its new copy before the page asks again.
func (till *tillSync) changeThere(writer http.ResponseWriter, request *http.Request) {
	held := newHeldAnswer()
	till.forward.ServeHTTP(held, request)
	if held.status > 0 && held.status < 300 {
		till.takeNow(5 * time.Second)
	}
	held.send(writer)
}

// takeNow fetches what is new on the platform, and waits for it this long; it
// goes on behind the scenes.
func (till *tillSync) takeNow(wait time.Duration) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		ctx, stop := context.WithTimeout(context.Background(), 30*time.Second)
		defer stop()
		till.changed.Store(true)
		_ = till.Round(ctx)
	}()
	select {
	case <-done:
	case <-time.After(wait):
	}
}

// ---- answers of the main server, from this till's copy ----

// approvalInbox copies GET /api/approvals/inbox (server.ts).
func (server *Server) approvalInbox(request *http.Request, session Session) (any, error) {
	ctx := request.Context()
	if err := server.services.Permissions.Require(ctx, session, "ApprovalRequest", PermissionRead); err != nil {
		return nil, err
	}
	// Nothing tells the till of a new request: with internet it looks first, for a moment.
	if server.till != nil && server.till.isOnline() {
		server.till.takeNow(tillAnswerWait)
	}
	rows, err := server.core.querierFor(ctx).query(ctx, `SELECT `+approvalColumns+`
FROM md_approval_requests WHERE tenant_id = $1 AND approver_id = $2 AND status = 'Pending'
ORDER BY created_at DESC, id DESC LIMIT 100`, session.tenantID, session.userID)
	if err != nil {
		return nil, err
	}
	requests := make([]map[string]any, len(rows))
	for index, row := range rows {
		requests[index] = approvalView(row)
	}
	return map[string]any{"requests": requests}, nil
}

const approvalColumns = `id::text, group_id::text, object_api, object_label, record_id::text, record_name, flow_api_name, submitted_by::text,
  approver_id::text, status, comments, decision_comments, created_at, decided_at, decided_by::text`

func approvalView(row map[string]any) map[string]any {
	view := map[string]any{"decidedAt": jsTime(row["decided_at"]), "createdAt": jsTime(row["created_at"]), "decidedBy": row["decided_by"],
		"submittedByName": row["submitted_by"]}
	for name, column := range map[string]string{"id": "id", "groupId": "group_id", "objectApiName": "object_api", "objectLabel": "object_label",
		"recordId": "record_id", "recordName": "record_name", "flowApiName": "flow_api_name", "submittedBy": "submitted_by",
		"approverId": "approver_id", "status": "status", "comments": "comments", "decisionComments": "decision_comments"} {
		view[name] = row[column]
	}
	return view
}

// jsTime is a time as JavaScript writes it (toISOString), or nil.
func jsTime(value any) any {
	at, ok := value.(time.Time)
	if !ok {
		return nil
	}
	return at.UTC().Format("2006-01-02T15:04:05.000Z")
}

// currencies copies GET /api/metadata/currencies.
func (server *Server) currencies(request *http.Request, session Session) (any, error) {
	ctx := request.Context()
	if err := server.services.Permissions.Require(ctx, session, "TenantSettings", PermissionRead); err != nil {
		return nil, err
	}
	rows, err := server.core.querierFor(ctx).query(ctx, `
SELECT properties::text AS properties FROM md_tenant_settings
WHERE tenant_id = $1 AND setting_key = 'currencies' AND jsonb_typeof(to_jsonb(properties)) <> 'null'`, session.tenantID)
	if err != nil {
		return nil, err
	}
	if len(rows) > 0 {
		return json.RawMessage(rowString(rows[0], "properties")), nil
	}
	return map[string]any{"corporateCurrency": "USD", "standardVatRate": 20,
		"currencies": []map[string]any{{"currencyIsoCode": "USD", "conversionRate": 1}}}, nil
}

// fieldAccess copies GET /api/metadata/field-access/{object}: what is
// required, and what this person may see and change.
func (server *Server) fieldAccess(request *http.Request, session Session) (any, error) {
	ctx, object := request.Context(), request.PathValue("object")
	if err := uiObject(object); err != nil {
		return nil, err
	}
	rows, err := server.core.querierFor(ctx).query(ctx, `
SELECT f.api_name, COALESCE(NULLIF(f.label, ''), f.api_name) AS label, f.data_type, f.required
FROM md_field_definitions f JOIN md_object_definitions o ON o.tenant_id = f.tenant_id AND o.api_name = f.object_api AND o.deleted_at IS NULL
WHERE f.tenant_id = $1 AND f.object_api = $2 AND f.deleted_at IS NULL`, session.tenantID, object)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, ErrNotFound // not here, or no fields: the platform says which
	}
	actions := []PermissionAction{PermissionRead, PermissionCreate, PermissionEdit}
	checks := []PermissionCheck{}
	for _, action := range actions {
		checks = append(checks, PermissionCheck{Resource: object, Action: action})
	}
	for _, row := range rows {
		for _, action := range actions {
			checks = append(checks, PermissionCheck{Resource: object + "." + rowString(row, "api_name"), Action: action})
		}
	}
	allowed, err := server.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return nil, err
	}
	fields := map[string]any{}
	for _, row := range rows {
		name, kind := rowString(row, "api_name"), rowString(row, "data_type")
		may := func(action PermissionAction) bool {
			return allowed[PermissionCheck{Resource: object, Action: action}] && allowed[PermissionCheck{Resource: object + "." + name, Action: action}]
		}
		// The main server knows a formula here as "Formula(Number)", which it does not count as worked out.
		computed := kind == "autonumber"
		fields[name] = map[string]any{"label": rowString(row, "label"), "required": rowBool(row, "required") && !computed,
			"read": may(PermissionRead), "create": may(PermissionCreate) && !computed,
			"edit": may(PermissionEdit) && allowed[PermissionCheck{Resource: object + "." + name, Action: PermissionRead}] && !computed}
	}
	return map[string]any{"objectApi": object, "fields": fields}, nil
}

// ---- pictures ----

// pictureList copies GET /api/media-assets.
func (server *Server) pictureList(request *http.Request, session Session) (any, error) {
	ctx := request.Context()
	if err := server.services.Permissions.Require(ctx, session, "Files", PermissionRead); err != nil {
		return nil, err
	}
	rows, err := server.core.querierFor(ctx).query(ctx, `
SELECT id::text, name, content_type, byte_size, created_at FROM md_tenant_media_assets
WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 500`, session.tenantID)
	if err != nil {
		return nil, err
	}
	assets := make([]map[string]any, len(rows))
	for index, row := range rows {
		assets[index] = map[string]any{"id": row["id"], "name": row["name"], "contentType": row["content_type"],
			"size": row["byte_size"], "assetRef": "asset:" + rowString(row, "id"), "createdAt": jsTime(row["created_at"])}
	}
	return map[string]any{"assets": assets}, nil
}

// picture: one picture of the till's database, for someone who may see files.
func (server *Server) picture(request *http.Request, session Session) (content []byte, contentType, checksum string, err error) {
	ctx, id := request.Context(), request.PathValue("id")
	if err := server.services.Permissions.Require(ctx, session, "Files", PermissionRead); err != nil {
		return nil, "", "", err
	}
	if !deviceIDPattern.MatchString(id) {
		return nil, "", "", uiInvalid("Invalid media asset ID")
	}
	content, contentType, checksum, found, err := server.core.tenantMediaAsset(ctx, session, id)
	if err == nil && !found {
		err = ErrNotFound
	}
	return content, contentType, checksum, err
}

func (server *Server) pictureJSON(request *http.Request, session Session) (any, error) {
	content, contentType, _, err := server.picture(request, session)
	if err != nil {
		return nil, err
	}
	rows, err := server.core.querierFor(request.Context()).query(request.Context(),
		`SELECT name FROM md_tenant_media_assets WHERE tenant_id = $1 AND id = $2`, session.tenantID, request.PathValue("id"))
	if err != nil || len(rows) == 0 {
		return nil, ErrNotFound
	}
	return map[string]any{"id": request.PathValue("id"), "name": rowString(rows[0], "name"), "contentType": contentType,
		"contentBase64": base64.StdEncoding.EncodeToString(content)}, nil
}

// tillPicture: the copy that was shown before (made to size by the platform),
// then the picture in the till's database, then the platform; and when none
// has it, that picture alone says so.
func (server *Server) tillPicture(writer http.ResponseWriter, request *http.Request) {
	till := server.till
	if till.servedKept(writer, request) {
		return
	}
	held := newHeldAnswer()
	server.requireAssetSession(func(writer http.ResponseWriter, request *http.Request, session Session) {
		content, contentType, checksum, err := server.picture(request, session)
		if err != nil {
			writeUIError(writer, err)
			return
		}
		writer.Header().Set("Content-Type", contentType)
		writer.Header().Set("Cache-Control", "private, max-age=3600")
		writer.Header().Set("X-Content-Type-Options", "nosniff")
		writer.Header().Set("ETag", `"`+limitText(checksum, 32)+`"`)
		_, _ = writer.Write(content)
	})(held, request)
	if held.status < 500 && held.status != http.StatusNotFound {
		held.send(writer)
		if held.status == http.StatusOK && request.URL.Query().Get("w") != "" && till.isOnline() {
			who, key, _ := till.keptAs(request)
			till.freshen(request, who, key) // next time the smaller copy
		}
		return
	}
	there := newHeldAnswer()
	till.forward.ServeHTTP(there, request)
	if there.status >= 500 || there.status == 0 {
		sendPictureOffline(writer)
		return
	}
	there.send(writer)
}

func sendPictureOffline(writer http.ResponseWriter) {
	writer.Header().Set("Content-Type", "image/png")
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("X-Till-Offline", "1")
	_, _ = writer.Write(pictureOffline)
}

func (till *tillSync) isOnline() bool {
	till.stateMu.Lock()
	defer till.stateMu.Unlock()
	return till.state.Online
}

// tillPictureWorker (a service worker) asks for a picture that is a web link
// through the till, which keeps it. It runs by itself, and before the app's
// own worker where the app has one (serveWebBuild).
const tillPictureWorker = `/* On a till: pictures from web links come through the till, which keeps them. */
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||request.destination!=='image'||url.origin===self.location.origin||!/^https?:$/.test(url.protocol))return;
 event.stopImmediatePropagation();
 event.respondWith(fetch('/till-picture?u='+encodeURIComponent(url.href)));
});
`

const tillPictureStart = `self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
`

// tillPictureScript starts it, first thing in the app's page.
const tillPictureScript = `<script>navigator.serviceWorker&&navigator.serviceWorker.register('/till-pictures.js').catch(()=>{})</script>`

// webPicture (till): a picture from a web link, kept in the till's database.
// Only for pages of this computer, and only pictures.
func (till *tillSync) webPicture(writer http.ResponseWriter, request *http.Request) {
	host, _, _ := net.SplitHostPort(request.RemoteAddr)
	address, err := url.Parse(request.URL.Query().Get("u"))
	from := request.Header.Get("Sec-Fetch-Site")
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() || from != "" && from != "same-origin" ||
		err != nil || address.Scheme != "http" && address.Scheme != "https" || address.Host == "" || address.User != nil {
		http.NotFound(writer, request)
		return
	}
	address.Fragment = ""
	link, agent := address.String(), request.Header.Get("User-Agent")
	send := func(contentType string, content []byte) {
		header := writer.Header()
		header.Set("Content-Type", contentType)
		header.Set("Cache-Control", "private, max-age=3600")
		header.Set("X-Content-Type-Options", "nosniff")
		// Opened as a page, a drawing (SVG) can do nothing here.
		header.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
		_, _ = writer.Write(content)
	}
	key := "web:" + link
	rows, err := till.database.query(request.Context(), `SELECT content_type, body, at FROM till_answers WHERE who = '' AND key = $1`, key)
	if err == nil && len(rows) > 0 {
		body, _ := rows[0]["body"].([]byte)
		send(rowString(rows[0], "content_type"), body)
		if at, _ := rows[0]["at"].(time.Time); time.Since(at) > tillFileFresh {
			if _, busy := till.freshening.LoadOrStore(key, true); !busy {
				go func() {
					defer till.freshening.Delete(key)
					_, _, _ = till.fetchPicture(context.Background(), link, agent)
				}()
			}
		}
		return
	}
	contentType, content, status := till.fetchPicture(request.Context(), link, agent)
	switch {
	case status == http.StatusOK:
		send(contentType, content)
	case status == 0:
		sendPictureOffline(writer)
	default:
		http.NotFound(writer, request) // the link itself is wrong
	}
}

// fetchPicture gets a picture from the web and keeps it. Status 0: not reached.
func (till *tillSync) fetchPicture(ctx context.Context, link, agent string) (contentType string, content []byte, status int) {
	ctx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return "", nil, http.StatusNotFound
	}
	request.Header.Set("Accept", "image/*")
	if agent != "" {
		request.Header.Set("User-Agent", agent)
	}
	response, err := till.config.Client.Do(request)
	if err != nil {
		return "", nil, 0
	}
	defer response.Body.Close()
	content, err = io.ReadAll(io.LimitReader(response.Body, tillProxyKeep+1))
	contentType = response.Header.Get("Content-Type")
	switch {
	case err != nil || response.StatusCode >= 500:
		return "", nil, 0
	case response.StatusCode != http.StatusOK || !strings.HasPrefix(strings.ToLower(contentType), "image/") || len(content) > tillProxyKeep:
		return "", nil, http.StatusNotFound
	}
	till.keepAnswer(context.WithoutCancel(ctx), "", "web:"+link, contentType, content)
	return contentType, content, http.StatusOK
}

// checkPicture copies validateTenantImage (record-file-service.ts).
func checkPicture(contentType string, content []byte) error {
	sizes := map[string]func([]byte) (int, int){"image/png": pngSize, "image/gif": gifSize, "image/webp": webpSize, "image/jpeg": jpegSize}
	size, known := sizes[contentType]
	if !known || len(content) == 0 || len(content) > uiFileBytes {
		return uiInvalid("Invalid image format or size")
	}
	signed := map[string]bool{
		"image/png":  bytes.HasPrefix(content, []byte("\x89PNG\r\n\x1a\n")),
		"image/jpeg": bytes.HasPrefix(content, []byte{0xff, 0xd8, 0xff}),
		"image/gif":  bytes.HasPrefix(content, []byte("GIF87a")) || bytes.HasPrefix(content, []byte("GIF89a")),
		"image/webp": len(content) >= 12 && string(content[:4]) == "RIFF" && string(content[8:12]) == "WEBP",
	}
	if !signed[contentType] {
		return uiInvalid("Invalid image content for its declared format")
	}
	if width, height := size(content); width < 1 || height < 1 || width > 8192 || height > 8192 || width*height > 40_000_000 {
		return uiInvalid("Invalid inline image dimensions")
	}
	return nil
}

func pngSize(data []byte) (int, int) {
	if len(data) < 24 {
		return 0, 0
	}
	return int(binary.BigEndian.Uint32(data[16:])), int(binary.BigEndian.Uint32(data[20:]))
}

func gifSize(data []byte) (int, int) {
	if len(data) < 10 {
		return 0, 0
	}
	return int(binary.LittleEndian.Uint16(data[6:])), int(binary.LittleEndian.Uint16(data[8:]))
}

func webpSize(data []byte) (int, int) {
	if len(data) < 30 {
		return 0, 0
	}
	three := func(at int) int { return int(data[at]) | int(data[at+1])<<8 | int(data[at+2])<<16 }
	switch chunk := string(data[12:16]); {
	case chunk == "VP8X":
		return 1 + three(24), 1 + three(27)
	case chunk == "VP8L" && data[20] == 0x2f:
		bits := binary.LittleEndian.Uint32(data[21:])
		return 1 + int(bits&0x3fff), 1 + int(bits>>14&0x3fff)
	case chunk == "VP8 " && data[23] == 0x9d && data[24] == 0x01 && data[25] == 0x2a:
		return int(binary.LittleEndian.Uint16(data[26:]) & 0x3fff), int(binary.LittleEndian.Uint16(data[28:]) & 0x3fff)
	}
	return 0, 0
}

func jpegSize(data []byte) (int, int) {
	for at := 2; at+4 <= len(data); {
		if data[at] != 0xff {
			return 0, 0
		}
		for at < len(data) && data[at] == 0xff {
			at++
		}
		if at >= len(data) {
			return 0, 0
		}
		marker := data[at]
		at++
		if marker == 0xd9 || marker == 0xda {
			return 0, 0
		}
		if marker == 0x01 || marker >= 0xd0 && marker <= 0xd7 {
			continue
		}
		if at+2 > len(data) {
			return 0, 0
		}
		length := int(binary.BigEndian.Uint16(data[at:]))
		if length < 2 || at+length > len(data) {
			return 0, 0
		}
		if marker >= 0xc0 && marker <= 0xcf && marker != 0xc4 && marker != 0xc8 && marker != 0xcc {
			if length < 7 {
				return 0, 0
			}
			return int(binary.BigEndian.Uint16(data[at+5:])), int(binary.BigEndian.Uint16(data[at+3:]))
		}
		at += length
	}
	return 0, 0
}

// takeStartVersions (till): the app versions that waited for this new
// program are used from its first moment, before anything is shown.
func (till *tillSync) takeStartVersions(ctx context.Context) {
	waiting := map[string]int64{}
	if found, err := till.load(ctx, tillStartVersions, &waiting); err != nil || !found {
		return
	}
	switched := till.useVersions(waiting)
	if _, err := till.database.exec(ctx, `DELETE FROM till_state WHERE key = $1`, tillStartVersions); err != nil {
		log.Printf("till: %v", err)
	}
	if switched && till.reload != nil {
		if err := till.reload(); err != nil {
			log.Printf("till: %v", err)
		}
	}
}
