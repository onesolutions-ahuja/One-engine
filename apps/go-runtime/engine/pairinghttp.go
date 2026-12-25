package engine

import (
	"errors"
	"net/http"
	"strings"
	"time"
)

// Guest/pairing/screen HTTP endpoints, mirroring the main runtime
// routes and payloads under the GO prefix:
//
//	POST /api/go/auth/guest/open    {token}            (main /api/auth/guest/open)
//	POST /api/go/auth/screen/start  {screenKey}        (main /api/auth/screen/start)
//	POST /api/go/auth/screen/poll   {poll}             (main /api/auth/screen/poll)
//	POST /api/go/auth/screen/resume {key}              (main /api/auth/screen/resume)
//	POST /api/go/screens/approve    {code,deviceKey,appId,pageApiName,name}
//	                                or {code,guestRecordId,appId,name}   (main /api/screens/approve)
//	POST /api/go/screens/list       {deviceKey} or {guestRecordId}
//	POST /api/go/screens/rename     {id,name,deviceKey}
//	POST /api/go/screens/revoke     {id,deviceKey}
//	POST /api/go/screens/session    {deviceKey,sessionId}        (main /api/screens/session)
//	POST /api/go/screens/current-session {mirrorKey}             (main /api/screens/current-session)
//	POST /api/go/screens/tab        {deviceKey,page,multiPage,tab}
//	POST /api/go/screens/value      {deviceKey,page,component,property,value}
//	POST /api/go/screens/run        {deviceKey,page,sub}
//	POST /api/go/screens/corner     {screenKey,mirrorKey}
//
// Errors on these routes keep main's {error: "message"} shape.
// Rate limits copy main exactly: guest open 30/min/IP and screen
// start 30/min/IP (429, successes and blocked counted), pairing
// approve 10/min per tenant+user (400).

func writePlainError(writer http.ResponseWriter, status int, message string) {
	writeJSON(writer, status, map[string]any{"error": message})
}

func writePairingError(writer http.ResponseWriter, err error) {
	var actionError *userActionError
	if errors.As(err, &actionError) {
		writePlainError(writer, actionError.status, actionError.message)
		return
	}
	var engineError *Error
	if errors.As(err, &engineError) {
		status := http.StatusBadRequest
		switch engineError.Code {
		case CodePermissionDenied:
			status = http.StatusForbidden
		case CodeNotFound:
			status = http.StatusNotFound
		case CodeUnavailable:
			status = http.StatusServiceUnavailable
		case CodeConflict:
			status = http.StatusConflict
		}
		writePlainError(writer, status, engineError.Message)
		return
	}
	writePlainError(writer, http.StatusInternalServerError, "The request failed")
}

// sendScreenSession mirrors main: refresh token in its cookie,
// access_token + expires_in beside the target fields. The GO API
// also returns refresh_token in JSON for non-browser shells, as
// the other GO auth endpoints do.
func sendScreenSession(writer http.ResponseWriter, request *http.Request, body map[string]any, tokens TokenPair, cookie string) {
	if cookie == "" {
		cookie = "md_refresh"
	}
	writer.Header().Set("Set-Cookie", refreshCookie(request, cookie, tokens.RefreshToken))
	body["access_token"] = tokens.AccessToken
	body["refresh_token"] = tokens.RefreshToken
	body["expires_in"] = int64(time.Until(tokens.AccessExpiresAt) / time.Second)
	writeJSON(writer, http.StatusOK, body)
}

// refreshCookie keeps a sign-in going in this browser, as the main server sets it.
func refreshCookie(request *http.Request, name, token string) string {
	sameSite, secure := "Lax", ""
	if origin := request.Header.Get("Origin"); origin != "" && !strings.Contains(origin, "://"+request.Host) {
		sameSite, secure = "None", "; Secure"
	}
	if strings.HasPrefix(siteOf(request), "https://") {
		secure = "; Secure"
	}
	return name + "=" + token + "; HttpOnly; Path=/api/auth; Max-Age=2592000; SameSite=" + sameSite + secure
}

func (server *Server) handleGuestOpen(writer http.ResponseWriter, request *http.Request) {
	if server.core.guestOpenLimiter == nil {
		server.core.guestOpenLimiter = newSlidingLimiter(guestOpenLimit, rateLimitWindow)
	}
	if !server.core.guestOpenLimiter.allow(clientAddress(request)) {
		writePlainError(writer, http.StatusTooManyRequests, rateLimitMessage)
		return
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	ctx := WithClientIP(request.Context(), clientAddress(request))
	target, tokens, err := server.core.guestOpen(ctx, body.Token)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	sendScreenSession(writer, request, target, tokens, "md_guest_refresh")
}

func (server *Server) handleScreenStart(writer http.ResponseWriter, request *http.Request) {
	if server.core.screenStartLimiter == nil {
		server.core.screenStartLimiter = newSlidingLimiter(screenStartLimit, rateLimitWindow)
	}
	if !server.core.screenStartLimiter.allow(clientAddress(request)) {
		writePlainError(writer, http.StatusTooManyRequests, screenStartError)
		return
	}
	var body struct {
		ScreenKey string `json:"screenKey"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	answer, err := server.core.screenStart(request.Context(), body.ScreenKey)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, answer)
}

func (server *Server) handleScreenPoll(writer http.ResponseWriter, request *http.Request) {
	var body struct {
		Poll string `json:"poll"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	ctx := WithClientIP(request.Context(), clientAddress(request))
	answer, tokens, err := server.core.screenPoll(ctx, body.Poll)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	if answer["status"] != "paired" {
		writeJSON(writer, http.StatusOK, answer)
		return
	}
	sendScreenSession(writer, request, answer, tokens, "")
}

func (server *Server) handleScreenResume(writer http.ResponseWriter, request *http.Request) {
	var body struct {
		Key string `json:"key"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	ctx := WithClientIP(request.Context(), clientAddress(request))
	answer, tokens, err := server.core.screenResume(ctx, body.Key)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	sendScreenSession(writer, request, answer, tokens, "")
}

type screenApproveRequest struct {
	Code          string `json:"code"`
	DeviceKey     string `json:"deviceKey"`
	AppID         string `json:"appId"`
	Page          string `json:"pageApiName"`
	Name          string `json:"name"`
	GuestRecordID string `json:"guestRecordId"`
}

func (server *Server) handleScreenApprove(writer http.ResponseWriter, request *http.Request, session Session) {
	var body screenApproveRequest
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	ctx := request.Context()
	if body.GuestRecordID != "" {
		guest, err := server.core.pairingGuestFor(ctx, session, body.AppID, body.GuestRecordID)
		if err != nil {
			writePairingError(writer, err)
			return
		}
		screen, err := server.core.screenApproveGuest(ctx, session, body.Code, guest, body.AppID, body.Name)
		if err != nil {
			writePairingError(writer, err)
			return
		}
		writeJSON(writer, http.StatusOK, screen)
		return
	}
	// A till app: the screen got its code from the platform.
	if own := server.tillDeviceKey(ctx, session); own != "" {
		body.DeviceKey = own
	}
	if server.screenApproveOnPlatform(writer, request, body) {
		return
	}
	device, err := server.core.pairingDeviceFor(ctx, session, body.DeviceKey)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	bearer := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
	screen, err := server.core.screenApprove(ctx, session, server.core.sessionMFA(ctx, bearer),
		body.Code, device, body.AppID, body.Page, body.Name)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, screen)
}

func (server *Server) handleScreenList(writer http.ResponseWriter, request *http.Request, session Session) {
	var body struct {
		DeviceKey     string `json:"deviceKey"`
		GuestRecordID string `json:"guestRecordId"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	ctx := request.Context()
	if body.GuestRecordID != "" {
		if err := server.services.Permissions.Require(ctx, session, "Security", PermissionManage); err != nil {
			writePairingError(writer, err)
			return
		}
		screens, err := server.core.screenList(ctx, session, body.GuestRecordID)
		if err != nil {
			writePairingError(writer, err)
			return
		}
		writeJSON(writer, http.StatusOK, map[string]any{"screens": screens, "device": ""})
		return
	}
	device, err := server.core.pairingDeviceFor(ctx, session, body.DeviceKey)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	screens, err := server.core.screenList(ctx, session, device.id)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"screens": screens, "device": device.name})
}

// mayChangeScreen: the till the screen is paired with, or a
// Security manager (main mayChangeScreen).
func (server *Server) mayChangeScreen(request *http.Request, session Session, id, deviceKey string) error {
	ctx := request.Context()
	if allowed, err := server.services.Permissions.Allowed(ctx, session, "Security", PermissionManage); err == nil && allowed {
		return nil
	}
	device, err := server.core.pairingDeviceFor(ctx, session, deviceKey)
	if err == nil {
		paired, err := server.core.screenPairedDevice(ctx, session, id)
		if err == nil && paired != "" && paired == device.id {
			return nil
		}
	}
	return &userActionError{
		message: "Only the till this screen is paired with, or someone who manages Security, can change it",
		status:  400,
	}
}

func (server *Server) handleScreenRename(writer http.ResponseWriter, request *http.Request, session Session) {
	var body struct {
		ID        string `json:"id"`
		Name      string `json:"name"`
		DeviceKey string `json:"deviceKey"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	if err := server.mayChangeScreen(request, session, body.ID, body.DeviceKey); err != nil {
		writePairingError(writer, err)
		return
	}
	renamed, err := server.core.screenRename(request.Context(), session, body.ID, body.Name)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"renamed": renamed})
}

func (server *Server) handleScreenRevoke(writer http.ResponseWriter, request *http.Request, session Session) {
	var body struct {
		ID        string `json:"id"`
		DeviceKey string `json:"deviceKey"`
	}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return
	}
	if err := server.mayChangeScreen(request, session, body.ID, body.DeviceKey); err != nil {
		writePairingError(writer, err)
		return
	}
	revoked, err := server.core.screenRevoke(request.Context(), session, body.ID)
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"revoked": revoked})
}

// Screen mirror handlers (main /api/screens/session,
// current-session, tab, value, run, corner), all signed-in, no
// rate limit in main. Bodies decode as generic maps so wrong types
// fail with main's exact messages, as main's typeof checks do.

func readMirrorBody(writer http.ResponseWriter, request *http.Request) (map[string]any, bool) {
	body := map[string]any{}
	if err := readJSON(request, &body); err != nil {
		writePlainError(writer, http.StatusBadRequest, "Invalid request body")
		return nil, false
	}
	return body, true
}

func (server *Server) handleScreenSession(writer http.ResponseWriter, request *http.Request, session Session) {
	body, ok := readMirrorBody(writer, request)
	if !ok {
		return
	}
	if err := server.core.screenReportSession(request.Context(), session, body["deviceKey"], body["sessionId"]); err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"ok": true})
}

func (server *Server) handleScreenCurrentSession(writer http.ResponseWriter, request *http.Request, session Session) {
	body, ok := readMirrorBody(writer, request)
	if !ok {
		return
	}
	answer, err := server.core.screenCurrentSession(request.Context(), session, body["mirrorKey"])
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, answer)
}

func (server *Server) handleScreenTab(writer http.ResponseWriter, request *http.Request, session Session) {
	body, ok := readMirrorBody(writer, request)
	if !ok {
		return
	}
	screens, err := server.core.screenShowTab(request.Context(), session,
		body["deviceKey"], body["page"], body["multiPage"], body["tab"])
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"screens": screens})
}

func (server *Server) handleScreenValue(writer http.ResponseWriter, request *http.Request, session Session) {
	body, ok := readMirrorBody(writer, request)
	if !ok {
		return
	}
	screens, err := server.core.screenShowValue(request.Context(), session,
		body["deviceKey"], body["page"], body["component"], body["property"], body["value"])
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"screens": screens})
}

func (server *Server) handleScreenRun(writer http.ResponseWriter, request *http.Request, session Session) {
	body, ok := readMirrorBody(writer, request)
	if !ok {
		return
	}
	screens, err := server.core.screenRunSub(request.Context(), session,
		body["deviceKey"], body["page"], body["sub"])
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"screens": screens})
}

func (server *Server) handleScreenCorner(writer http.ResponseWriter, request *http.Request, session Session) {
	body, ok := readMirrorBody(writer, request)
	if !ok {
		return
	}
	answer, err := server.core.screenCornerCode(request.Context(), session, body["screenKey"], body["mirrorKey"])
	if err != nil {
		writePairingError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, answer)
}
