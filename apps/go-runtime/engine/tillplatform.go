package engine

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// What a till cannot do alone. Two ways to the platform, both with the till's
// own key:
//
//	do    now, and the answer is needed: a card machine or another connector
//	      (its keys never leave the platform), an email or text message, a
//	      receipt for a printer that fetches its jobs from the platform
//	tell  when there is internet, kept until then: a sign-in made here with a
//	      PIN, who is working, a sign-out, a PDF made here
//
// The platform checks everything again as the person who asked.

const tillTellDDL = `
CREATE TABLE IF NOT EXISTS till_tell (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  body jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
)`

// tillWork is one thing the platform does for a till.
type tillWork struct {
	Kind       string           `json:"kind"` // callout, http, message, print
	User       string           `json:"user"`
	Staff      string           `json:"staff,omitempty"`
	Operation  string           `json:"operation,omitempty"`
	Fields     map[string]Value `json:"fields,omitempty"`
	Key        string           `json:"key,omitempty"` // asked again with the same key it is done once
	Credential string           `json:"credential,omitempty"`
	Method     string           `json:"method,omitempty"`
	Path       string           `json:"path,omitempty"`
	Body       string           `json:"body,omitempty"`
	MaxBody    int              `json:"maxBody,omitempty"`
	Channel    string           `json:"channel,omitempty"`
	Arguments  []string         `json:"arguments,omitempty"`
	Printer    string           `json:"printer,omitempty"`
	Command    string           `json:"command,omitempty"`
	Text       string           `json:"text,omitempty"`
	Image      string           `json:"image,omitempty"`
}

type tillWorkAnswer struct {
	Status int    `json:"status"`
	Body   Value  `json:"body"`
	Code   string `json:"code,omitempty"`
	Error  string `json:"error,omitempty"`
}

// ---- the platform's side ----

// tillPerson: the person a till acts for, as they are on the platform now.
func (core *engineCore) tillPerson(ctx context.Context, link tillLink, user string) (Session, error) {
	if !deviceIDPattern.MatchString(user) {
		return Session{}, &Error{Code: CodeValidation, Message: "Unknown person"}
	}
	rows, err := core.database.query(ctx, `SELECT 1 AS found FROM md_users
WHERE tenant_id = $1 AND id = $2 AND enabled = true AND (locked_until IS NULL OR locked_until <= now())`, link.tenantID, user)
	if err != nil {
		return Session{}, err
	}
	if len(rows) == 0 {
		return Session{}, &Error{Code: CodePermissionDenied, Message: "This person cannot sign in any more"}
	}
	return core.identity(ctx, Session{tenantID: link.tenantID, userID: user}), nil
}

// tillDo (platform): one connector call, message or print job for a till.
// A refusal is an answer, with its words, not an HTTP error.
func (core *engineCore) tillDo(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var work tillWork
	if err := readTillJSON(request, &work); err != nil {
		return nil, err
	}
	session, err := core.tillPerson(ctx, link, work.User)
	if err != nil {
		return tillWorkRefused(0, err), nil
	}
	service := &credentialService{core: core}
	switch work.Kind {
	case "callout":
		result, err := service.Callout(ctx, session, work.Operation, work.Fields, work.Key)
		if err != nil {
			return tillWorkRefused(result.Status, err), nil
		}
		return tillWorkAnswer{Status: result.Status, Body: result.Body}, nil
	case "http":
		if err := service.requireUse(ctx, session); err != nil {
			return tillWorkRefused(0, err), nil
		}
		result, err := service.callCredential(ctx, session, work.Credential, work.Method, work.Path, work.Body, work.Fields, work.Key, min(max(work.MaxBody, 0), 65536))
		if err != nil {
			return tillWorkRefused(result.Status, err), nil
		}
		return tillWorkAnswer{Status: result.Status, Body: result.Body}, nil
	case "message":
		status, err := service.sendMessageNow(ctx, session, Channel(work.Channel), work.Credential, work.Arguments, work.Key)
		if err != nil {
			return tillWorkRefused(status, err), nil
		}
		return tillWorkAnswer{Status: status}, nil
	case "print":
		if err := core.queueDeviceJob(ctx, session, work.Printer, work.Command, work.Text, work.Image); err != nil {
			return tillWorkRefused(0, err), nil
		}
		return tillWorkAnswer{Status: http.StatusOK}, nil
	}
	return nil, &Error{Code: CodeValidation, Message: "Unknown work"}
}

func tillWorkRefused(status int, err error) tillWorkAnswer {
	answer := tillWorkAnswer{Status: status, Code: CodeUnavailable, Error: "The platform could not do this now"}
	var known *Error
	if errors.As(err, &known) {
		answer.Code, answer.Error = known.Code, known.Message
	} else {
		log.Printf("till: work for a till failed: %v", err)
	}
	return answer
}

// tillNews is one thing a till tells: only hashes of sign-in keys, never a key.
type tillNews struct {
	Kind string `json:"kind"` // signin, staff, signout, file
	User string `json:"user,omitempty"`
	// Family: the sign-in; Before: the one it goes on from (same till).
	Family         string    `json:"family,omitempty"`
	Before         string    `json:"before,omitempty"`
	Access         string    `json:"access,omitempty"`
	Refresh        string    `json:"refresh,omitempty"`
	AccessExpires  time.Time `json:"accessExpires,omitempty"`
	RefreshExpires time.Time `json:"refreshExpires,omitempty"`
	Staff          string    `json:"staff,omitempty"`
	At             time.Time `json:"at,omitempty"`
	ID             string    `json:"id,omitempty"`
	Name           string    `json:"name,omitempty"`
	Content        string    `json:"content,omitempty"`
	ContentType    string    `json:"contentType,omitempty"` // of a picture; none: a PDF
	// What was changed here (tilllater.go): a call, or a PIN's hash (Before: the one it had).
	Method string `json:"method,omitempty"`
	Path   string `json:"path,omitempty"`
	Hash   string `json:"hash,omitempty"`
	// Record: told after this record of the till was sent.
	Record string `json:"record,omitempty"`
	// Worker: the staff member who changed the PIN.
	Worker string `json:"worker,omitempty"`
	// Own: they changed their own, with the PIN they had. App: an app's sign-in.
	Own bool   `json:"own,omitempty"`
	App string `json:"app,omitempty"`
}

var tillHashPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// tillTold (platform): what happened on a till that the platform must know.
// refused: it is not right and is not asked again.
func (core *engineCore) tillTold(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var news tillNews
	if err := readTillJSON(request, &news); err != nil {
		return nil, err
	}
	var err error
	switch news.Kind {
	case "signin":
		err = core.tillSignedIn(ctx, link, news)
	case "renew":
		err = core.tillRenewed(ctx, link, news)
	case "staff":
		err = core.tillStaffIn(ctx, link, news)
	case "signout":
		if !deviceIDPattern.MatchString(news.Family) {
			err = &Error{Code: CodeValidation, Message: "Unknown sign-in"}
			break
		}
		for _, table := range []string{"md_sessions", "md_refresh_sessions"} {
			if _, err = core.database.exec(ctx, `UPDATE `+table+` SET revoked_at = now()
WHERE tenant_id = $1 AND family_id = $2 AND revoked_at IS NULL`, link.tenantID, news.Family); err != nil {
				break
			}
		}
	case "file":
		err = core.tillFileIn(ctx, link, news)
	case "approval":
		err = core.tillApprovalIn(ctx, link, news)
	case "approval-ask":
		err = core.tillApprovalAsked(ctx, link, news)
	case "pin":
		err = core.tillPinIn(ctx, link, news)
	default:
		err = &Error{Code: CodeValidation, Message: "Unknown news"}
	}
	var known *Error
	if errors.As(err, &known) && known.Code != CodeUnavailable {
		log.Printf("till: %s of till %s refused: %s", news.Kind, link.tillID, known.Message)
		return map[string]any{"refused": known.Message}, nil
	}
	return map[string]any{"ok": err == nil}, err
}

// tillSignedIn: someone signed in on the till with their PIN. The till checked
// it against its copy; here the person must still be allowed in, have a PIN,
// and the sign-in never lives longer than one made here.
func (core *engineCore) tillSignedIn(ctx context.Context, link tillLink, news tillNews) error {
	refuse := func(why string) error { return &Error{Code: CodePermissionDenied, Message: why} }
	if !deviceIDPattern.MatchString(news.Family) || !deviceIDPattern.MatchString(news.User) ||
		!tillHashPattern.MatchString(news.Access) || !tillHashPattern.MatchString(news.Refresh) {
		return &Error{Code: CodeValidation, Message: "Unknown sign-in"}
	}
	policy := core.readSessionPolicy(ctx, link.tenantID)
	if policy.requireMFA {
		return mfaSignInError()
	}
	return core.database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT 1 AS found FROM md_users u JOIN md_tenants t ON t.id = u.tenant_id AND t.status = 'ACTIVE'
WHERE u.tenant_id = $1 AND u.id = $2 AND u.enabled = true AND u.till_pin_hash IS NOT NULL
  AND md_user_licensed(u.tenant_id, u.id) AND (u.locked_until IS NULL OR u.locked_until <= now())`, link.tenantID, news.User)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return refuse("This person cannot sign in with a PIN")
		}
		// The till sends it again when an answer was lost: the same sign-in is fine, another's is not.
		taken, err := tx.query(ctx, `SELECT user_id::text AS person, tenant_id::text AS tenant, token_hash FROM md_refresh_sessions
WHERE family_id = $1 OR token_hash = $2 LIMIT 1`, news.Family, news.Refresh)
		if err != nil {
			return err
		}
		if len(taken) > 0 {
			if rowString(taken[0], "tenant") == link.tenantID && rowString(taken[0], "person") == news.User {
				return nil
			}
			return refuse("This sign-in belongs to someone else")
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, family_id)
SELECT $1, $2, $3, LEAST($4::timestamptz, now() + $5 * interval '1 minute'), false, $6 WHERE $4::timestamptz > now()`,
			link.tenantID, news.User, news.Access, news.AccessExpires, policy.accessMinutes, news.Family); err != nil {
			return err
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_refresh_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, absolute_expires_at, family_id)
SELECT $1, $2, $3, LEAST($4::timestamptz, now() + $5 * interval '1 minute'), false,
  LEAST($4::timestamptz, now() + $5 * interval '1 minute'), $6 WHERE $4::timestamptz > now()`,
			link.tenantID, news.User, news.Refresh, news.RefreshExpires, policy.refreshMinutes, news.Family); err != nil {
			return err
		}
		if deviceIDPattern.MatchString(news.Before) {
			if _, err := tx.exec(ctx, `
INSERT INTO md_session_groups (tenant_id, family_id, login_group)
SELECT $1, $2, COALESCE((SELECT login_group FROM md_session_groups WHERE tenant_id = $1 AND family_id = $3), $3)
WHERE EXISTS (SELECT 1 FROM md_refresh_sessions WHERE tenant_id = $1 AND family_id = $3)
ON CONFLICT (tenant_id, family_id) DO NOTHING`, link.tenantID, news.Family, news.Before); err != nil {
				return err
			}
		}
		_, err = tx.exec(ctx, `INSERT INTO md_security_events (tenant_id, actor_user_id, subject_user_id, action, details)
VALUES ($1, $2, $2, 'till.signin', jsonb_build_object('tillId', $3::text))`, link.tenantID, news.User, link.tillID)
		return err
	})
}

// tillRenewed: the till goes on with a sign-in it has. Here it must not have
// been ended (then none of its renewal keys is left), and the person must still
// be allowed in. The till's time counts, not the browser's idle minutes.
func (core *engineCore) tillRenewed(ctx context.Context, link tillLink, news tillNews) error {
	if !deviceIDPattern.MatchString(news.Family) || !deviceIDPattern.MatchString(news.User) ||
		!tillHashPattern.MatchString(news.Access) || !tillHashPattern.MatchString(news.Refresh) {
		return &Error{Code: CodeValidation, Message: "Unknown sign-in"}
	}
	policy := core.readSessionPolicy(ctx, link.tenantID)
	return core.database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT bool_or(r.mfa_verified) AS mfa FROM md_refresh_sessions r
JOIN md_users u ON u.tenant_id = r.tenant_id AND u.id = r.user_id JOIN md_tenants t ON t.id = u.tenant_id AND t.status = 'ACTIVE'
WHERE r.tenant_id = $1 AND r.family_id = $2 AND r.user_id = $3 AND r.app_api IS NULL AND r.revoked_at IS NULL
  AND u.enabled = true AND md_user_licensed(u.tenant_id, u.id) AND (u.locked_until IS NULL OR u.locked_until <= now())
HAVING count(*) > 0`, link.tenantID, news.Family, news.User)
		if err != nil {
			return err
		}
		if len(rows) == 0 || policy.requireMFA && !rowBool(rows[0], "mfa") {
			return &Error{Code: CodePermissionDenied, Message: "This sign-in has ended"}
		}
		if _, err := tx.exec(ctx, `
INSERT INTO md_sessions (tenant_id, user_id, token_hash, expires_at, mfa_verified, family_id)
SELECT $1, $2, $3, LEAST($4::timestamptz, now() + $5 * interval '1 minute'), $6, $7
WHERE $4::timestamptz > now() AND NOT EXISTS (SELECT 1 FROM md_sessions WHERE token_hash = $3)`,
			link.tenantID, news.User, news.Access, news.AccessExpires, policy.accessMinutes, rowBool(rows[0], "mfa"), news.Family); err != nil {
			return err
		}
		// The key the till holds goes on, also when the answer that replaced it was lost.
		_, err = tx.exec(ctx, `
UPDATE md_refresh_sessions SET last_seen_at = now(), revoked_at = NULL, expires_at = GREATEST(expires_at, now() + $5 * interval '1 second'),
  absolute_expires_at = GREATEST(absolute_expires_at, now() + $5 * interval '1 second')
WHERE tenant_id = $1 AND family_id = $2 AND user_id = $3 AND (revoked_at IS NULL OR token_hash = $4)`,
			link.tenantID, news.Family, news.User, news.Refresh, int64(tillSignInLife.Seconds()))
		return err
	})
}

// tillStaffIn: who is working under a sign-in, checked on the till by PIN.
func (core *engineCore) tillStaffIn(ctx context.Context, link tillLink, news tillNews) error {
	if !deviceIDPattern.MatchString(news.Family) || !deviceIDPattern.MatchString(news.Staff) {
		return &Error{Code: CodeValidation, Message: "Unknown staff member"}
	}
	rows, err := core.database.query(ctx, `SELECT user_id::text AS person FROM md_refresh_sessions
WHERE tenant_id = $1 AND family_id = $2 AND revoked_at IS NULL AND expires_at > now() LIMIT 1`, link.tenantID, news.Family)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return &Error{Code: CodePermissionDenied, Message: "That sign-in has ended"}
	}
	session, err := core.tillPerson(ctx, link, rowString(rows[0], "person"))
	if err != nil {
		return err
	}
	staff, err := core.staffPerson(ctx, session, news.Staff)
	if err != nil {
		return err
	}
	if staff == nil || staff.status != "ok" {
		return &Error{Code: CodePermissionDenied, Message: "This staff member cannot sign in"}
	}
	_, err = core.database.exec(ctx, `
INSERT INTO md_session_staff (tenant_id, family_id, staff_member_id, staff_name, signed_in_at)
VALUES ($1, $2, $3, $4, LEAST($5::timestamptz, now()))
ON CONFLICT (tenant_id, family_id) DO UPDATE SET staff_member_id = EXCLUDED.staff_member_id,
  staff_name = EXCLUDED.staff_name, signed_in_at = EXCLUDED.signed_in_at
WHERE md_session_staff.signed_in_at <= EXCLUDED.signed_in_at`,
		link.tenantID, news.Family, news.Staff, staff.name, news.At)
	return err
}

// tillFileIn: a PDF made on the till or a picture added there, kept under the same id.
func (core *engineCore) tillFileIn(ctx context.Context, link tillLink, news tillNews) error {
	content, err := base64.StdEncoding.DecodeString(news.Content)
	if err != nil || !deviceIDPattern.MatchString(news.ID) {
		return &Error{Code: CodeValidation, Message: "Invalid PDF document content"}
	}
	session, err := core.tillPerson(ctx, link, news.User)
	if err != nil {
		return err
	}
	if news.ContentType == "" {
		news.ContentType = "application/pdf"
	}
	// A till that has not had its update yet sends the picture as it came.
	if news.ContentType != "application/pdf" && checkPicture(news.ContentType, content) == nil {
		content = shrinkPicture(news.ContentType, content)
	}
	_, err = core.storeMediaAs(ctx, session, news.ID, news.Name, news.ContentType, content)
	return err
}

// ---- the till's side ----

var (
	errTillNeedsInternet = &Error{Code: CodeUnavailable, Message: goOnline}
	errTillNeedsUpdate   = &Error{Code: CodeUnavailable, Message: "The platform needs its update before the till can do this"}
)

// doOnPlatform: the platform does it now, as this person.
func (till *tillSync) doOnPlatform(ctx context.Context, session Session, work tillWork) (CalloutResult, error) {
	work.User, work.Staff = session.userID, session.staffID
	// What it may speak of (a sign-in, a PDF to attach) must be there first.
	if err := till.tell(ctx); err != nil {
		log.Printf("till: %s waits: %v", work.Kind, err)
		if errors.Is(err, errPlatformOlder) {
			return CalloutResult{}, errTillNeedsUpdate
		}
		return CalloutResult{}, errTillNeedsInternet
	}
	var answer tillWorkAnswer
	if err := till.ask(ctx, "do", work, &answer); err != nil {
		log.Printf("till: %s %s: %v", work.Kind, work.Operation+work.Credential, err)
		if errors.Is(err, errTillBlocked) {
			return CalloutResult{}, &Error{Code: CodePermissionDenied, Message: "This till is blocked"}
		}
		if errors.Is(err, errPlatformOlder) {
			return CalloutResult{}, errTillNeedsUpdate
		}
		return CalloutResult{}, errTillNeedsInternet
	}
	result := CalloutResult{Status: answer.Status, Body: answer.Body}
	if answer.Error != "" {
		return result, &Error{Code: answer.Code, Message: answer.Error}
	}
	// A connector's answer is a record: formulas read its fields.
	if fields, ok := result.Body.(map[string]any); ok && work.Kind == "callout" {
		result.Body = Record(fields)
	}
	return result, nil
}

// keepNews: told as soon as there is internet. tx: with the save it speaks of.
func (till *tillSync) keepNews(ctx context.Context, tx querier, news tillNews) error {
	encoded, err := json.Marshal(news)
	if err != nil {
		return err
	}
	_, err = tx.exec(ctx, `INSERT INTO till_tell (kind, body) VALUES ($1, $2::jsonb)`, news.Kind, string(encoded))
	return err
}

// tell sends what is kept, oldest first.
func (till *tillSync) tell(ctx context.Context) error {
	till.tellMu.Lock()
	defer till.tellMu.Unlock()
	for {
		rows, err := till.database.query(ctx, `
SELECT id, kind, body::text AS body FROM till_tell t
WHERE t.body->>'record' IS NULL OR NOT EXISTS (SELECT 1 FROM till_outbox o WHERE o.record_id::text = t.body->>'record')
  AND NOT EXISTS (SELECT 1 FROM till_push p WHERE p.record_ids @> ARRAY[(t.body->>'record')::uuid])
ORDER BY id LIMIT 1`)
		if err != nil || len(rows) == 0 {
			return err
		}
		var news tillNews
		if err := json.Unmarshal([]byte(rowString(rows[0], "body")), &news); err != nil {
			return err
		}
		if news.Kind == "file" { // the file itself is kept once, in the till's files
			file, err := till.database.query(ctx, `SELECT content FROM md_tenant_media_assets WHERE tenant_id = (SELECT id FROM md_tenants) AND id = $1`, news.ID)
			if err != nil {
				return err
			}
			if len(file) > 0 {
				content, _ := file[0]["content"].([]byte)
				news.Content = base64.StdEncoding.EncodeToString(content)
			}
		}
		var answer struct {
			Refused string `json:"refused"`
		}
		if err := till.ask(ctx, "tell", news, &answer); err != nil {
			return fmt.Errorf("tell: %w", err)
		}
		if answer.Refused != "" {
			log.Printf("till: the platform refused a %s: %s", news.Kind, answer.Refused)
			if news.Kind == "signin" || news.Kind == "renew" { // not allowed there, so not here either
				if err := till.endSignIn(ctx, news.Family); err != nil {
					return err
				}
			}
		}
		if err := till.database.transaction(ctx, func(tx querier) error {
			if err := till.told(ctx, tx, news.Kind); err != nil {
				return err
			}
			_, err := tx.exec(ctx, `DELETE FROM till_tell WHERE id = $1`, rowInt(rows[0], "id"))
			return err
		}); err != nil {
			return err
		}
		if len(newsTables[news.Kind]) > 0 {
			go till.takeNow(0) // the platform's version of it, once this is done
		}
	}
}

func (till *tillSync) endSignIn(ctx context.Context, family string) error {
	for _, table := range []string{"md_sessions", "md_refresh_sessions"} {
		if _, err := till.database.exec(ctx, `UPDATE `+table+` SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, family); err != nil {
			return err
		}
	}
	return nil
}

// signOutHere: signing out ends the sign-in on this till at once, with or
// without internet. Returns the sign-ins that ended.
func (till *tillSync) signOutHere(request *http.Request) []string {
	ctx := context.WithoutCancel(request.Context())
	var body struct {
		App          string `json:"app"`
		RefreshToken string `json:"refresh_token"`
	}
	raw, _ := ctx.Value(renewalBodyKey{}).([]byte)
	_ = json.Unmarshal(raw, &body)
	cookieName := "md_refresh"
	if request.URL.Path == "/api/auth/app/sign-out" {
		cookieName = "md_app_" + body.App
	}
	hashes := []string{tokenFingerprint(strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer "))}
	if body.RefreshToken != "" {
		hashes = append(hashes, tokenFingerprint(body.RefreshToken))
	} else if cookie, err := request.Cookie(cookieName); err == nil {
		hashes = append(hashes, tokenFingerprint(cookie.Value))
	}
	families := []string{}
	rows, err := till.database.query(ctx, `SELECT family_id::text AS family FROM md_sessions WHERE token_hash = ANY($1)
UNION SELECT family_id::text FROM md_refresh_sessions WHERE token_hash = ANY($1)`, hashes)
	for _, row := range rows {
		families = append(families, rowString(row, "family"))
		if err == nil {
			err = till.endSignIn(ctx, rowString(row, "family"))
		}
	}
	if err != nil {
		log.Printf("till: sign-out: %v", err)
	}
	return families
}

// tellRenewal: only the newest renewal of a sign-in matters (a till without
// internet for a week made hundreds), and it goes at once when it can.
func (till *tillSync) tellRenewal(ctx context.Context, news tillNews) error {
	err := till.database.transaction(ctx, func(tx querier) error {
		if _, err := tx.exec(ctx, `DELETE FROM till_tell WHERE kind = 'renew' AND body->>'family' = $1 AND at < now() - interval '1 hour'`, news.Family); err != nil {
			return err
		}
		return till.keepNews(ctx, tx, news)
	})
	if err == nil {
		go func() {
			telling, stop := context.WithTimeout(context.Background(), 20*time.Second)
			defer stop()
			_ = till.tell(telling)
		}()
	}
	return err
}

// hasNews: something is waiting to be told.
func (till *tillSync) hasNews(ctx context.Context) bool {
	rows, err := till.database.query(ctx, `SELECT 1 AS yes FROM till_tell LIMIT 1`)
	return err == nil && len(rows) > 0
}

// staffPassword: SIGNIN with a password instead of a PIN. The till has no
// passwords; the platform checks it and gives the sign-in.
func (till *tillSync) staffPassword(writer http.ResponseWriter, request *http.Request, person, secret string) {
	encoded, _ := json.Marshal(map[string]string{"userId": person, "secret": secret})
	again := request.Clone(request.Context())
	again.URL.Path, again.URL.RawPath, again.RequestURI = "/api/me/staff-signin", "", ""
	again.Body, again.ContentLength = io.NopCloser(bytes.NewReader(encoded)), int64(len(encoded))
	again.Header.Set("Content-Type", "application/json")
	till.forward.ServeHTTP(writer, again)
}

// logTillRefusal: on a till nobody sees the browser's own messages, so a call
// refused as wrong is written in the till's log: which one, and why. Never
// what was typed (no search text, no values).
func (server *Server) logTillRefusal(request *http.Request, err error) {
	var known *Error
	if server.till == nil || !errors.As(err, &known) || known.Code != CodeValidation {
		return
	}
	fields := []string{}
	var filters []struct {
		Field    string `json:"field"`
		Operator string `json:"operator"`
	}
	_ = json.Unmarshal([]byte(request.URL.Query().Get("filters")), &filters)
	for _, filter := range filters {
		fields = append(fields, limitText(filter.Field+" "+filter.Operator, 80))
	}
	log.Printf("till: refused %s %s sort=%q filters=%q: %s", request.Method, request.URL.Path,
		limitText(request.URL.Query().Get("sortField"), 80), fields, limitText(err.Error(), 300))
}
