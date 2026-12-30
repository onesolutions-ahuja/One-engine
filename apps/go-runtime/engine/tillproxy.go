package engine

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"
)

// The till's own server answers the app's pages, records, totals and buttons
// from its own database (/api/go/...). The GO app also calls the main server
// (/api/...: signing in, the app's settings, pictures, live changes). On a
// till those calls go on to the platform while there is internet; each good
// answer to a GET is kept, and with no internet the kept answer is given.
// A sign-in made on the platform is copied to the till the first time it is
// used, and with no internet the till renews it itself, until the app's
// "Sign-in expires after" ends it. Signing in for the first time needs internet.

const tillProxyKeep = 8 << 20 // answers larger than this are not kept

const tillAnswersDDL = `
CREATE TABLE IF NOT EXISTS till_answers (
  who text NOT NULL,
  key text NOT NULL,
  status integer NOT NULL,
  content_type text NOT NULL DEFAULT '',
  body bytea NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (who, key)
)`

// tillSessionCopy (platform): a sign-in of this till's company, with its
// renewal keys, for the till to accept and renew offline.
func (core *engineCore) tillSessionCopy(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		Token string `json:"token"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	rows, err := core.database.query(ctx, `
SELECT to_jsonb(s) AS session, s.family_id::text AS family
FROM md_sessions s
WHERE s.token_hash = $1 AND s.tenant_id = $2 AND s.expires_at > now() AND s.revoked_at IS NULL`,
		tokenFingerprint(body.Token), link.tenantID)
	if err != nil || len(rows) == 0 {
		return map[string]any{"found": false}, err
	}
	family := rowString(rows[0], "family")
	refresh, err := core.database.query(ctx, `
SELECT COALESCE(jsonb_agg(to_jsonb(r)), '[]') AS rows FROM md_refresh_sessions r
WHERE r.tenant_id = $1 AND r.family_id = $2 AND r.revoked_at IS NULL AND r.expires_at > now()`, link.tenantID, family)
	if err != nil {
		return nil, err
	}
	staff, err := core.database.query(ctx, `
SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]') AS rows FROM md_session_staff x WHERE x.tenant_id = $1 AND x.family_id = $2`, link.tenantID, family)
	if err != nil {
		staff = nil // an older platform without staff sign-ins
	}
	answer := map[string]any{"found": true, "session": rows[0]["session"], "refresh": refresh[0]["rows"]}
	if len(staff) > 0 {
		answer["staff"] = staff[0]["rows"]
	}
	return answer, nil
}

// copySession (till): fetch a sign-in the till does not have yet. A token the
// platform does not know is not asked about again for a minute.
func (till *tillSync) copySession(ctx context.Context, token string) bool {
	hash := tokenFingerprint(token)
	if until, refused := till.unknownTokens.Load(hash); refused && time.Now().Before(until.(time.Time)) {
		return false
	}
	var answer struct {
		Found   bool            `json:"found"`
		Session json.RawMessage `json:"session"`
		Refresh json.RawMessage `json:"refresh"`
		Staff   json.RawMessage `json:"staff"`
	}
	askCtx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	if err := till.ask(askCtx, "session", map[string]string{"token": token}, &answer); err != nil || !answer.Found {
		if err == nil {
			till.unknownTokens.Store(hash, time.Now().Add(time.Minute))
		}
		return false
	}
	err := till.copying(ctx, func(tx querier) error {
		if err := till.put(ctx, tx, "md_sessions", json.RawMessage("["+string(answer.Session)+"]"), "id"); err != nil {
			return err
		}
		if err := till.put(ctx, tx, "md_refresh_sessions", answer.Refresh, "id"); err != nil {
			return err
		}
		if len(answer.Staff) > 2 {
			// Who is working may have changed here since: the later one counts.
			_, err := tx.exec(ctx, `
INSERT INTO md_session_staff (tenant_id, family_id, staff_member_id, staff_name, signed_in_at)
SELECT tenant_id, family_id, staff_member_id, staff_name, signed_in_at FROM jsonb_populate_recordset(NULL::md_session_staff, $1::jsonb)
ON CONFLICT (tenant_id, family_id) DO UPDATE SET staff_member_id = EXCLUDED.staff_member_id,
  staff_name = EXCLUDED.staff_name, signed_in_at = EXCLUDED.signed_in_at
WHERE md_session_staff.signed_in_at < EXCLUDED.signed_in_at`, string(answer.Staff))
			return err
		}
		return nil
	})
	if err != nil {
		log.Printf("till: a sign-in could not be copied: %v", err)
		return false
	}
	return true
}

// proxy (till): /api/... that this server does not answer itself.
func (till *tillSync) proxy() http.Handler {
	platform, _ := url.Parse(till.config.Platform)
	forward := httputil.NewSingleHostReverseProxy(platform)
	forward.FlushInterval = -1 // live changes stream as they come
	direct := forward.Director
	forward.Director = func(request *http.Request) {
		direct(request)
		request.Host = platform.Host
		request.Header.Del("X-Forwarded-For")
		// The app runs at this computer's own address; to the platform the call
		// is the till's, from the platform's own page (it refuses other origins).
		if request.Header.Get("Origin") != "" {
			request.Header.Set("Origin", platform.Scheme+"://"+platform.Host)
		}
		if referer := request.Header.Get("Referer"); referer != "" {
			if parsed, err := url.Parse(referer); err == nil {
				parsed.Scheme, parsed.Host = platform.Scheme, platform.Host
				request.Header.Set("Referer", parsed.String())
			}
		}
	}
	forward.Transport = till.config.Client.Transport
	if forward.Transport == nil {
		forward.Transport = tillTransport()
	}
	if transport, ok := forward.Transport.(*http.Transport); ok {
		// A line that is up but dead must not leave a page waiting for ever.
		transport = transport.Clone()
		transport.ResponseHeaderTimeout = 30 * time.Second
		forward.Transport = transport
	}
	forward.ModifyResponse = func(response *http.Response) error {
		request := response.Request
		signsIn := request.Method == http.MethodPost && isSignIn(request.URL.Path)
		// The app runs on this computer's own address, over http: a cookie the
		// platform marks for its https name would never come back.
		if cookies := response.Header.Values("Set-Cookie"); len(cookies) > 0 {
			response.Header.Del("Set-Cookie")
			for _, cookie := range cookies {
				parts := []string{}
				for _, part := range strings.Split(cookie, ";") {
					name := strings.ToLower(strings.TrimSpace(part))
					if name == "secure" || strings.HasPrefix(name, "domain=") {
						continue
					}
					parts = append(parts, part)
				}
				response.Header.Add("Set-Cookie", strings.Join(parts, ";"))
			}
		}
		if response.StatusCode != http.StatusOK || strings.Contains(response.Header.Get("Content-Type"), "event-stream") ||
			response.ContentLength > tillProxyKeep {
			return nil
		}
		if request.Method != http.MethodGet && !signsIn {
			return nil
		}
		body, err := io.ReadAll(io.LimitReader(response.Body, tillProxyKeep+1))
		response.Body.Close()
		response.Body = io.NopCloser(bytes.NewReader(body))
		if err != nil || len(body) > tillProxyKeep || response.Header.Get("Content-Encoding") != "" {
			return nil
		}
		if signsIn {
			till.keepSignIn(context.WithoutCancel(request.Context()), request.URL, body)
			return nil
		}
		who, key, _ := till.keptAs(request)
		till.keepAnswer(context.WithoutCancel(request.Context()), who, key, response.Header.Get("Content-Type"), body)
		return nil
	}
	forward.ErrorHandler = func(writer http.ResponseWriter, request *http.Request, err error) {
		if errors.Is(request.Context().Err(), context.Canceled) {
			return
		}
		till.offline(writer, request)
	}
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		request.Header.Del("Accept-Encoding") // kept answers are plain
		renewal, signsOut := isRenewal(request.URL.Path), isSignOut(request.URL.Path)
		if request.Method == http.MethodPost && (renewal || signsOut) {
			// The body is read again when there is no internet.
			body, _ := io.ReadAll(io.LimitReader(request.Body, 1<<20))
			request.Body = io.NopCloser(bytes.NewReader(body))
			ctx := context.WithValue(request.Context(), renewalBodyKey{}, body)
			if renewal { // a till with a weak line goes on by itself
				limited, stop := context.WithTimeout(ctx, 15*time.Second)
				defer stop()
				ctx = limited
			}
			request = request.WithContext(ctx)
			// The till's own sign-in is renewed by the till, with or without internet: it
			// never waits for the platform, and a lost answer never signs a shop out.
			if request.URL.Path == "/api/auth/refresh" && request.Header.Get("X-Une-Guest") != "1" && till.renewHere(writer, request) {
				return
			}
			if signsOut {
				request = request.WithContext(context.WithValue(ctx, signedOutKey{}, till.signOutHere(request)))
			}
		}
		if request.Method == http.MethodGet && till.servedKept(writer, request) {
			return
		}
		if request.Method == http.MethodPost && request.URL.Path == "/api/page-errors" {
			till.passOn(request) // nobody waits for this answer
			writer.WriteHeader(http.StatusNoContent)
			return
		}
		if request.Method == http.MethodGet && (keptAnswer(request.URL.Path) || keptForAll(request.URL.Path)) {
			request.Header.Del("If-None-Match") // the till wants the answer itself, to keep it
			request.Header.Del("If-Modified-Since")
		}
		// A sign-in made here with a PIN: the platform hears of it before it is asked anything with it.
		if till.hasNews(request.Context()) {
			telling, stop := context.WithTimeout(request.Context(), 5*time.Second)
			if err := till.tell(telling); err != nil {
				log.Printf("till: %v", err)
			}
			stop()
		}
		forward.ServeHTTP(writer, request)
	})
}

// keptFirst: files that do not change once made (pictures, icons, fonts).
// The till shows its own copy at once instead of fetching it from the
// platform each time a page opens.
func keptFirst(path string) bool {
	return strings.HasPrefix(path, "/api/media-assets/") || strings.HasPrefix(path, "/smart-icons/") || strings.HasPrefix(path, "/fonts/")
}

// keptAnswer: who this is and how the app is set, everything a page needs to
// open. They change only with the shop's set-up, which the till is told of:
// its own copy is as good until then. A page that opened from the platform
// stood empty for as long as the line was slow, and its waiting calls held up
// the till's own (a browser keeps six lines to one address).
func keptAnswer(path string) bool {
	switch path {
	case "/api/auth/me", "/api/metadata/landing-bootstrap", "/api/component-library", "/api/tenant/brand",
		"/api/go-publish/apps", "/api/actions/global":
		return true
	}
	return strings.HasPrefix(path, "/api/apps/") && strings.HasSuffix(path, "/runtime-metadata") ||
		strings.HasPrefix(path, "/api/metadata/field-access/")
}

// keptForAll: the same for everyone, asked every half minute by each open page.
func keptForAll(path string) bool {
	return path == "/api/health" || path == "/frontend-release.json"
}

// passOn sends a call to the platform behind the scenes.
func (till *tillSync) passOn(request *http.Request) {
	body, err := io.ReadAll(io.LimitReader(request.Body, 1<<20))
	if err != nil {
		return
	}
	path, headers := request.URL.RequestURI(), request.Header.Clone()
	go func() {
		ctx, stop := context.WithTimeout(context.Background(), 30*time.Second)
		defer stop()
		again, err := http.NewRequestWithContext(ctx, request.Method, till.config.Platform+path, bytes.NewReader(body))
		if err != nil {
			return
		}
		for _, name := range []string{"Authorization", "Content-Type", "User-Agent"} {
			if value := headers.Get(name); value != "" {
				again.Header.Set(name, value)
			}
		}
		if platform, err := url.Parse(till.config.Platform); err == nil {
			again.Header.Set("Origin", platform.Scheme+"://"+platform.Host)
		}
		if response, err := till.config.Client.Do(again); err == nil {
			response.Body.Close()
		}
	}()
}

const (
	tillFileFresh   = 24 * time.Hour // a kept picture is asked for again after this long
	tillAnswerFresh = time.Minute    // and an answer; the kept one is shown meanwhile
	// After a change of the set-up the new answer is waited for this long, then the kept one is shown.
	tillAnswerWait = 1500 * time.Millisecond
)

// setupChanged: answers kept until now may be out of date.
func (till *tillSync) setupChanged(ctx context.Context) {
	now := time.Now()
	till.stateMu.Lock()
	till.setupAt = now
	till.stateMu.Unlock()
	_ = keepTillState(ctx, till.database, "setupAt", now)
}

// servedKept writes the till's own copy when it has a good one, and asks for
// a newer one behind the scenes when it is not fresh.
func (till *tillSync) servedKept(writer http.ResponseWriter, request *http.Request) bool {
	file, answer := keptFirst(request.URL.Path), keptAnswer(request.URL.Path)
	everyone := keptForAll(request.URL.Path)
	if !file && !answer && !everyone {
		return false
	}
	who, key, signedIn := till.keptAs(request)
	if answer && !signedIn {
		return false // the app must renew its sign-in: the platform says so
	}
	kept := func() ([]map[string]any, error) {
		return till.database.query(request.Context(), `SELECT content_type, body, at FROM till_answers WHERE who = $1 AND key = $2`, who, key)
	}
	rows, err := kept()
	if err == nil && len(rows) == 0 && answer && till.staffAnswer(request.Context(), who, key) {
		rows, err = kept()
	}
	if err != nil || len(rows) == 0 {
		return false
	}
	at, _ := rows[0]["at"].(time.Time)
	if everyone {
		if time.Since(at) > tillAnswerFresh {
			till.freshen(request, who, key)
		}
		body, _ := rows[0]["body"].([]byte)
		writer.Header().Set("Content-Type", rowString(rows[0], "content_type"))
		writer.Header().Set("Cache-Control", "no-store")
		_, _ = writer.Write(body)
		return true
	}
	fresh, cache := tillFileFresh, "private, max-age=3600"
	if answer {
		till.stateMu.Lock()
		old := !at.After(till.setupAt)
		till.stateMu.Unlock()
		fresh, cache = tillAnswerFresh, "private, no-store"
		if old {
			select {
			case <-till.freshen(request, who, key):
				if now, err := kept(); err == nil && len(now) > 0 {
					rows = now
					at, _ = rows[0]["at"].(time.Time)
				}
			case <-time.After(tillAnswerWait): // it comes behind the scenes
			case <-request.Context().Done():
				return true
			}
		}
	}
	if time.Since(at) > fresh {
		till.freshen(request, who, key)
	}
	body, _ := rows[0]["body"].([]byte)
	writer.Header().Set("Content-Type", rowString(rows[0], "content_type"))
	writer.Header().Set("Cache-Control", cache)
	writer.WriteHeader(http.StatusOK)
	_, _ = writer.Write(body)
	return true
}

// freshen asks the platform again for a kept answer, one at a time each. The
// channel closes when that is done.
func (till *tillSync) freshen(request *http.Request, who, key string) <-chan struct{} {
	done := make(chan struct{})
	if running, busy := till.freshening.LoadOrStore(who+"\x00"+key, done); busy {
		return running.(chan struct{})
	}
	path, bearer := request.URL.RequestURI(), request.Header.Get("Authorization")
	go func() {
		defer close(done)
		defer till.freshening.Delete(who + "\x00" + key)
		ctx, stop := context.WithTimeout(context.Background(), 30*time.Second)
		defer stop()
		again, err := http.NewRequestWithContext(ctx, http.MethodGet, till.config.Platform+path, nil)
		if err != nil {
			return
		}
		if bearer != "" {
			again.Header.Set("Authorization", bearer)
		}
		response, err := till.config.Client.Do(again)
		if err != nil {
			return // no internet: the kept one stays
		}
		defer response.Body.Close()
		body, err := io.ReadAll(io.LimitReader(response.Body, tillProxyKeep+1))
		if err == nil && response.StatusCode == http.StatusOK && len(body) <= tillProxyKeep {
			till.keepAnswer(ctx, who, key, response.Header.Get("Content-Type"), body)
		}
	}()
	return done
}

type renewalBodyKey struct{}
type signedOutKey struct{}

// isRenewal: the calls that renew a sign-in (platform and app sign-in).
func isRenewal(path string) bool {
	return path == "/api/auth/refresh" || path == "/api/auth/app/refresh"
}

// isSignIn: the calls that answer with a new sign-in.
func isSignIn(path string) bool {
	switch path {
	case "/api/auth/login", "/api/auth/mfa/verify", "/api/auth/app/sign-in", "/api/auth/app/session", "/api/auth/till-device/unlock", "/api/me/staff-signin":
		return true
	}
	return isRenewal(path)
}

func isSignOut(path string) bool {
	return path == "/api/auth/logout" || path == "/api/auth/app/sign-out"
}

// keepSignIn: a sign-in the platform just gave. The till takes its copy now,
// so it goes on if the internet stops a moment later, and keeps what came
// with it (without the keys) for the renewals it makes itself.
func (till *tillSync) keepSignIn(ctx context.Context, address *url.URL, body []byte) {
	var answer map[string]any
	if json.Unmarshal(body, &answer) != nil {
		return
	}
	access, _ := answer["access_token"].(string)
	if access == "" {
		return
	}
	who, _, known := till.sessionOf(ctx, access)
	if !known {
		return
	}
	if isRenewal(address.Path) {
		// Without the keys, and without the app's settings: those have their own answer
		// (runtime-metadata), kept fresh.
		for _, name := range []string{"access_token", "refresh_token", "till_device"} {
			delete(answer, name)
		}
		till.keepAppSettings(ctx, who, address, answer)
		if kept, err := json.Marshal(answer); err == nil {
			till.keepAnswer(ctx, who, "renewal:"+address.RequestURI(), "application/json", kept)
		}
	}
}

// sessionOf: whose sign-in this is, and who works under it. A sign-in made on
// the platform is copied first.
func (till *tillSync) sessionOf(ctx context.Context, token string) (who, staff string, live bool) {
	look := func() ([]map[string]any, error) {
		return till.database.query(context.WithoutCancel(ctx), `SELECT s.user_id::text AS who, w.staff_member_id::text AS staff,
  s.expires_at > now() AND s.revoked_at IS NULL AS live, s.tenant_id::text AS tenant
FROM md_sessions s LEFT JOIN md_session_staff w ON w.tenant_id = s.tenant_id AND w.family_id = s.family_id
WHERE s.token_hash = $1`, tokenFingerprint(token))
	}
	rows, err := look()
	if err == nil && len(rows) == 0 && till.copySession(ctx, token) {
		rows, err = look()
	}
	if err != nil || len(rows) == 0 {
		return "?" + tokenFingerprint(token), "", false
	}
	who, staff = rowString(rows[0], "who"), rowString(rows[0], "staff")
	if staff != "" {
		if user, _, err := staffUser(context.WithoutCancel(ctx), till.database, rowString(rows[0], "tenant"), who, staff, nil); err == nil {
			who = user
		}
	}
	return who, staff, rowBool(rows[0], "live")
}

// keptAs: kept answers are each person's own; "who am I" also each staff member's.
func (till *tillSync) keptAs(request *http.Request) (who, key string, live bool) {
	key = request.URL.RequestURI()
	token := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
	if token == "" || token == request.Header.Get("Authorization") {
		token = request.URL.Query().Get("access_token")
		// The key itself is not part of what was asked.
		if token != "" {
			query := request.URL.Query()
			query.Del("access_token")
			key = request.URL.Path + "?" + query.Encode()
		}
	}
	if token == "" {
		return "", key, false
	}
	who, staff, live := till.sessionOf(request.Context(), token)
	if request.URL.Path == "/api/auth/me" && staff != "" {
		key += "#" + staff
	}
	return who, key, live
}

// whoAsks copies a sign-in made on the platform, so this server knows it.
func (till *tillSync) whoAsks(request *http.Request) {
	_, _, _ = till.keptAs(request)
}

func (till *tillSync) keepAnswer(ctx context.Context, who, key, contentType string, body []byte) {
	if _, err := till.database.exec(ctx, `
INSERT INTO till_answers (who, key, status, content_type, body) VALUES ($1, $2, 200, $3, $4)
ON CONFLICT (who, key) DO UPDATE SET content_type = EXCLUDED.content_type, body = EXCLUDED.body, at = now()`,
		who, key, contentType, body); err != nil {
		log.Printf("till: an answer could not be kept: %v", err)
	}
}

// offline: no internet. A kept answer, a renewed sign-in, or a plain refusal.
func (till *tillSync) offline(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	if request.Method == http.MethodPost && isRenewal(request.URL.Path) {
		if till.renewHere(writer, request) {
			return
		}
		writeJSON(writer, http.StatusUnauthorized, map[string]any{"error": "Sign in again when the till has internet"})
		return
	}
	if families, signsOut := ctx.Value(signedOutKey{}).([]string); signsOut {
		// Signed out here already; the platform hears of it when there is internet.
		for _, family := range families {
			if err := till.keepNews(context.WithoutCancel(ctx), till.database, tillNews{Kind: "signout", Family: family}); err != nil {
				log.Printf("till: sign-out: %v", err)
			}
		}
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	if request.Method == http.MethodGet {
		who, key, _ := till.keptAs(request)
		rows, err := till.database.query(ctx, `SELECT content_type, body FROM till_answers WHERE who = $1 AND key = $2`, who, key)
		if err == nil && len(rows) > 0 {
			writer.Header().Set("Content-Type", rowString(rows[0], "content_type"))
			writer.Header().Set("Cache-Control", "no-store")
			writer.Header().Set("X-Till-Offline", "1")
			body, _ := rows[0]["body"].([]byte)
			writer.WriteHeader(http.StatusOK)
			_, _ = writer.Write(body)
			return
		}
	}
	message := goOnline
	if request.URL.Path == "/api/auth/app/sign-in" || request.URL.Path == "/api/auth/login" {
		message = "No internet: signing in needs the platform once"
	}
	writeJSON(writer, http.StatusServiceUnavailable, map[string]any{"error": message})
}

var tillAccessLife = 15 * time.Minute

// tillSignInLife: how long a till stays signed in after it was last used. The
// till itself is let in (and shut out) by the platform; who works on it signs
// in with a PIN. The platform's own times are for browsers.
const tillSignInLife = 30 * 24 * time.Hour

// renewHere: a sign-in the till has is renewed by the till. The renewal key
// stays the same, and the platform is told behind the scenes: it goes on with
// it unless that sign-in was ended there (signed out, blocked, person gone).
func (till *tillSync) renewHere(writer http.ResponseWriter, request *http.Request) bool {
	ctx := request.Context()
	var body struct {
		App          string `json:"app"`
		RefreshToken string `json:"refresh_token"`
	}
	raw, _ := ctx.Value(renewalBodyKey{}).([]byte)
	_ = json.Unmarshal(raw, &body)
	refresh := body.RefreshToken
	if refresh == "" {
		for _, cookie := range request.Cookies() {
			if (body.App != "" && cookie.Name == "md_app_"+body.App) || (body.App == "" && strings.HasSuffix(cookie.Name, "refresh")) {
				refresh = cookie.Value
			}
		}
	}
	if refresh == "" {
		return false
	}
	hash := tokenFingerprint(refresh)
	rows, err := till.database.query(ctx, `
SELECT r.tenant_id::text AS tenant, r.user_id::text AS person, r.family_id::text AS family, r.mfa_verified,
  LEAST(r.expires_at, r.absolute_expires_at) AS ends,
  (SELECT s.app_api FROM md_sessions s WHERE s.tenant_id = r.tenant_id AND s.family_id = r.family_id ORDER BY s.expires_at DESC LIMIT 1) AS app_api
FROM md_refresh_sessions r
WHERE r.token_hash = $1 AND r.revoked_at IS NULL AND r.expires_at > now() AND r.absolute_expires_at > now()`, hash)
	if err != nil || len(rows) == 0 {
		return false
	}
	row := rows[0]
	ends, _ := row["ends"].(time.Time)
	life := min(tillAccessLife, time.Until(ends))
	if life <= time.Second {
		return false
	}
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		return false
	}
	access := base64.RawURLEncoding.EncodeToString(random)
	var appAPI any
	if value := rowString(row, "app_api"); value != "" {
		appAPI = value
	}
	platformSignIn := request.URL.Path == "/api/auth/refresh"
	if platformSignIn {
		life = tillAccessLife
		if _, err := till.database.exec(ctx, `
UPDATE md_refresh_sessions SET last_seen_at = now(), expires_at = GREATEST(expires_at, now() + $3 * interval '1 second'),
  absolute_expires_at = GREATEST(absolute_expires_at, now() + $3 * interval '1 second')
WHERE tenant_id = $1 AND family_id = $2 AND revoked_at IS NULL`, rowString(row, "tenant"), rowString(row, "family"), int64(tillSignInLife.Seconds())); err != nil {
			log.Printf("till: a sign-in could not be renewed: %v", err)
			return false
		}
	}
	if _, err := till.database.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, family_id, app_api)
VALUES ($1, $2, $3, now() + $4 * interval '1 second', $5, $6, $7)`,
		rowString(row, "tenant"), rowString(row, "person"), tokenFingerprint(access), int64(life.Seconds()),
		rowBool(row, "mfa_verified"), rowString(row, "family"), appAPI); err != nil {
		log.Printf("till: a sign-in could not be renewed: %v", err)
		return false
	}
	if platformSignIn {
		if err := till.tellRenewal(ctx, tillNews{Kind: "renew", User: rowString(row, "person"), Family: rowString(row, "family"),
			Access: tokenFingerprint(access), AccessExpires: time.Now().Add(life), Refresh: hash}); err != nil {
			log.Printf("till: a renewal is not told: %v", err)
		}
		writer.Header().Set("Set-Cookie", refreshCookie(request, "md_refresh", refresh))
	}
	// What came with the last renewal of this person, if any.
	answer := map[string]any{"token_type": "Bearer", "userId": rowString(row, "person")}
	kept, err := till.database.query(ctx, `SELECT body FROM till_answers WHERE who = $1 AND key LIKE 'renewal:%'
ORDER BY key = $2 DESC, at DESC LIMIT 1`, rowString(row, "person"), "renewal:"+request.URL.RequestURI())
	if err == nil && len(kept) > 0 {
		content, _ := kept[0]["body"].([]byte)
		_ = json.Unmarshal(content, &answer)
		till.keepAppSettings(ctx, rowString(row, "person"), request.URL, answer) // kept by an older till
	}
	if body.RefreshToken != "" {
		answer["refresh_token"] = refresh
	}
	answer["access_token"] = access
	answer["expires_in"] = int64(life.Seconds())
	if !platformSignIn {
		answer["offline"] = true
	}
	writeJSON(writer, http.StatusOK, answer)
	return true
}

// keepAppSettings takes the app's settings out of a renewal's answer: they
// have an answer of their own, which the till keeps fresh.
func (till *tillSync) keepAppSettings(ctx context.Context, who string, address *url.URL, answer map[string]any) {
	settings, app := answer["appRuntime"], address.Query().Get("app")
	for _, name := range []string{"appRuntime", "page", "landing"} {
		delete(answer, name)
	}
	if settings == nil || app == "" {
		return
	}
	content, err := json.Marshal(settings)
	if err != nil {
		return
	}
	if _, err := till.database.exec(ctx, `
INSERT INTO till_answers (who, key, status, content_type, body, at) VALUES ($1, $2, 200, 'application/json', $3, now() - interval '1 day')
ON CONFLICT (who, key) DO NOTHING`, who, "/api/apps/"+url.PathEscape(app)+"/runtime-metadata", content); err != nil {
		log.Printf("till: the app's settings could not be kept: %v", err)
	}
}

// platformCall (till): one call to the platform with the person's own
// sign-in, for what lives only there (a screen's pairing code).
func (till *tillSync) platformCall(ctx context.Context, path, bearer string, body any) (int, []byte, error) {
	data, err := json.Marshal(body)
	if err != nil {
		return 0, nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, till.config.Platform+path, bytes.NewReader(data))
	if err != nil {
		return 0, nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+bearer)
	if platform, err := url.Parse(till.config.Platform); err == nil {
		request.Header.Set("Origin", platform.Scheme+"://"+platform.Host)
	}
	response, err := till.config.Client.Do(request)
	if err != nil {
		return 0, nil, err
	}
	defer response.Body.Close()
	answer, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	return response.StatusCode, answer, err
}

// screenApproveOnPlatform (till): a screen shows a code it got from the
// platform, so the platform pairs it. Writes the answer; false when this is
// not a till.
func (server *Server) screenApproveOnPlatform(writer http.ResponseWriter, request *http.Request, body screenApproveRequest) bool {
	if server.till == nil {
		return false
	}
	bearer := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
	status, answer, err := server.till.platformCall(request.Context(), "/api/go/ui/screens/approve", bearer, body)
	if err != nil {
		log.Printf("till: a screen could not be paired: %v", err)
		writeJSON(writer, http.StatusServiceUnavailable, map[string]any{"error": "No internet: pairing a screen needs the platform"})
		return true
	}
	if status != http.StatusOK {
		log.Printf("till: the platform did not pair a screen (%d): %s", status, limitText(string(answer), 300))
	}
	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(status)
	_, _ = writer.Write(answer)
	return true
}

// tillProxies: /api/... that goes on to the platform (the till answers /api/go/ itself).
func tillProxies(path string) bool {
	return strings.HasPrefix(path, "/api/") && !strings.HasPrefix(path, "/api/go/")
}

// tillTransport: a till reaches the platform over IPv4 first. Shop lines
// often carry an IPv6 route that connects and then drops (connection reset by
// peer); IPv6 is tried only when IPv4 cannot connect at all.
func tillTransport() *http.Transport {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	dialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		if conn, err := dialer.DialContext(ctx, "tcp4", address); err == nil {
			return conn, nil
		}
		return dialer.DialContext(ctx, network, address)
	}
	transport.MaxIdleConnsPerHost = 2 * tillDownloadsAtOnce
	return transport
}
