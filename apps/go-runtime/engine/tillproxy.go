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
			return till.put(ctx, tx, "md_session_staff", answer.Staff, "tenant_id, family_id")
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
	forward.ModifyResponse = func(response *http.Response) error {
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
		request := response.Request
		if response.StatusCode != http.StatusOK || strings.Contains(response.Header.Get("Content-Type"), "event-stream") ||
			response.ContentLength > tillProxyKeep {
			return nil
		}
		renewal := request.Method == http.MethodPost && isRenewal(request.URL.Path)
		if request.Method != http.MethodGet && !renewal {
			return nil
		}
		body, err := io.ReadAll(io.LimitReader(response.Body, tillProxyKeep+1))
		response.Body.Close()
		response.Body = io.NopCloser(bytes.NewReader(body))
		if err != nil || len(body) > tillProxyKeep || response.Header.Get("Content-Encoding") != "" {
			return nil
		}
		if renewal {
			var session struct {
				RefreshToken string `json:"refresh_token"`
			}
			if json.Unmarshal(body, &session) == nil && session.RefreshToken != "" {
				till.keepAnswer(context.WithoutCancel(request.Context()), "renewal", tokenFingerprint(session.RefreshToken), response.Header.Get("Content-Type"), body)
			}
			return nil
		}
		till.keepAnswer(context.WithoutCancel(request.Context()), till.whoAsks(request), request.URL.RequestURI(), response.Header.Get("Content-Type"), body)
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
		if request.Method == http.MethodPost && isRenewal(request.URL.Path) {
			// The body is read again when there is no internet.
			body, _ := io.ReadAll(io.LimitReader(request.Body, 1<<20))
			request.Body = io.NopCloser(bytes.NewReader(body))
			request = request.WithContext(context.WithValue(request.Context(), renewalBodyKey{}, body))
		}
		if request.Method == http.MethodGet && keptFirst(request.URL.Path) && till.servedKept(writer, request) {
			return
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

// tillKeptFor: a kept picture is asked for again after this long.
const tillKeptFor = 24 * time.Hour

// servedKept writes the till's own copy when it has a recent one.
func (till *tillSync) servedKept(writer http.ResponseWriter, request *http.Request) bool {
	rows, err := till.database.query(request.Context(), `SELECT content_type, body FROM till_answers
WHERE who = $1 AND key = $2 AND at > now() - $3 * interval '1 second'`,
		till.whoAsks(request), request.URL.RequestURI(), int64(tillKeptFor.Seconds()))
	if err != nil || len(rows) == 0 {
		return false
	}
	body, _ := rows[0]["body"].([]byte)
	writer.Header().Set("Content-Type", rowString(rows[0], "content_type"))
	writer.Header().Set("Cache-Control", "private, max-age=3600")
	writer.WriteHeader(http.StatusOK)
	_, _ = writer.Write(body)
	return true
}

type renewalBodyKey struct{}

// isRenewal: the calls that renew a sign-in (platform and app sign-in).
func isRenewal(path string) bool {
	return path == "/api/auth/refresh" || path == "/api/auth/app/refresh"
}

// whoAsks: kept answers are each person's own.
func (till *tillSync) whoAsks(request *http.Request) string {
	token := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
	if token == "" || token == request.Header.Get("Authorization") {
		token = request.URL.Query().Get("access_token")
	}
	if token == "" {
		return ""
	}
	rows, err := till.database.query(context.Background(), `SELECT user_id::text AS who FROM md_sessions WHERE token_hash = $1`, tokenFingerprint(token))
	if err == nil && len(rows) == 0 && till.copySession(request.Context(), token) {
		rows, err = till.database.query(context.Background(), `SELECT user_id::text AS who FROM md_sessions WHERE token_hash = $1`, tokenFingerprint(token))
	}
	if err != nil || len(rows) == 0 {
		return "?" + tokenFingerprint(token)
	}
	return rowString(rows[0], "who")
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
	if request.Method == http.MethodGet {
		rows, err := till.database.query(ctx, `SELECT content_type, body FROM till_answers WHERE who = $1 AND key = $2`,
			till.whoAsks(request), request.URL.RequestURI())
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
	message := "No internet: this needs the platform"
	if request.URL.Path == "/api/auth/app/sign-in" || request.URL.Path == "/api/auth/login" {
		message = "No internet: signing in needs the platform once"
	}
	writeJSON(writer, http.StatusServiceUnavailable, map[string]any{"error": message})
}

var tillAccessLife = 15 * time.Minute

// renewHere: with no internet a sign-in the till has is renewed by the till.
// The renewal key stays the same, so the platform's renewal goes on working
// once the internet is back; the sign-in still ends at its expiry.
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
	kept, err := till.database.query(ctx, `SELECT body FROM till_answers WHERE who = 'renewal' AND key = $1`, hash)
	if err != nil || len(kept) == 0 {
		return false
	}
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
	if _, err := till.database.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, family_id, app_api)
VALUES ($1, $2, $3, now() + $4 * interval '1 second', $5, $6, $7)`,
		rowString(row, "tenant"), rowString(row, "person"), tokenFingerprint(access), int64(life.Seconds()),
		rowBool(row, "mfa_verified"), rowString(row, "family"), appAPI); err != nil {
		log.Printf("till: a sign-in could not be renewed: %v", err)
		return false
	}
	var answer map[string]any
	keptBody, _ := kept[0]["body"].([]byte)
	if json.Unmarshal(keptBody, &answer) != nil {
		return false
	}
	answer["access_token"] = access
	answer["expires_in"] = int64(life.Seconds())
	answer["offline"] = true
	writeJSON(writer, http.StatusOK, answer)
	return true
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
	return transport
}
