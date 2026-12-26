package engine

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline"
)

// Help for a till from anywhere, with nothing for the shop to do. Two ways,
// each a service of its own on the till, both to the till's own SSH, which
// opens with a key in tillline/support.keys, or with the help code that a
// manager of the shop made in Named Devices: for that one till, for a day:
//
//	the private network  Tailscale. A linked till asks here for a key to join
//	                     it; the platform makes one that works once.
//	the help line        through this platform (package tillline), for when
//	                     the private network does not work.

// tillLineName: a till as the exchange knows it.
func tillLineName(link tillLink) string { return link.tenantID + "/" + link.tillID }

func (server *Server) tillHelpRoutes(mux *http.ServeMux) {
	if server.lines == nil {
		server.lines = tillline.NewRelay(tillline.SupportKeys())
	}
	mux.HandleFunc("POST "+tillline.Path+"/wait", server.requireTill(func(ctx context.Context, link tillLink, _ *http.Request) (any, error) {
		return server.lines.Wait(ctx, tillLineName(link)), nil
	}))
	mux.HandleFunc("POST "+tillline.Path+"/key", server.requireTill(server.core.tillHelpKey))
	mux.HandleFunc("POST /api/go/till-sync/help", server.requireSession(server.handleTillHelpCode))
	mux.HandleFunc("POST /api/go/till-sync/net", server.requireTill(server.core.tillNetKey))
	mux.HandleFunc("POST "+tillline.Path+"/list", server.handleTillHelpList)
	mux.HandleFunc("POST "+tillline.Path+"/open", server.handleTillHelpOpen)
	mux.HandleFunc("GET "+tillline.Path+"/{line}/down", server.lines.Down)
	mux.HandleFunc("POST "+tillline.Path+"/{line}/up", server.lines.Up)
}

const tillHelpDDL = `
CREATE TABLE IF NOT EXISTS go_till_help (
  public_key text PRIMARY KEY,
  tenant_id uuid NOT NULL,
  till_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz
)`

const tillHelpHours = 24

var tillHelpOnce sync.Map

func (core *engineCore) ensureTillHelp(ctx context.Context) error {
	if err := core.ensureTillTables(ctx); err != nil {
		return err
	}
	if _, done := tillHelpOnce.Load(core.database); done {
		return nil
	}
	if _, err := core.database.exec(ctx, tillHelpDDL); err != nil {
		return err
	}
	tillHelpOnce.Store(core.database, true)
	return nil
}

// tillHelpCode: the till a help code is for, while it counts; nil: no such code.
type tillHelpCode struct {
	link  tillLink
	by    string
	until time.Time
}

func (core *engineCore) tillHelpCode(ctx context.Context, key ed25519.PublicKey) (*tillHelpCode, error) {
	if len(key) != ed25519.PublicKeySize {
		return nil, nil
	}
	rows, err := core.database.query(ctx, `
SELECT h.tenant_id::text AS tenant, h.till_id::text AS till, h.created_by::text AS person, h.expires_at
FROM go_till_help h JOIN go_till_links l ON l.tenant_id = h.tenant_id AND l.till_id = h.till_id AND l.blocked_at IS NULL
WHERE h.public_key = $1 AND h.ended_at IS NULL AND h.expires_at > now()`, tillline.KeyLine(key))
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	until, _ := rows[0]["expires_at"].(time.Time)
	return &tillHelpCode{link: tillLink{tenantID: rowString(rows[0], "tenant"), tillID: rowString(rows[0], "till")},
		by: rowString(rows[0], "person"), until: until}, nil
}

// handleTillHelpCode (Named Devices): a help code for one till, for a day. It
// is shown once; a new one ends the one before. stop: help ends now.
func (server *Server) handleTillHelpCode(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	var body struct {
		TillID string `json:"tillId"`
		Stop   bool   `json:"stop"`
	}
	err := readJSON(request, &body)
	if err == nil && !deviceIDPattern.MatchString(body.TillID) {
		err = &Error{Code: CodeValidation, Message: "Choose a till"}
	}
	if err == nil {
		err = server.core.ensureTillHelp(ctx)
	}
	if err == nil {
		err = server.services.Permissions.Require(ctx, session, "Security", "manage")
	}
	var linked []map[string]any
	if err == nil {
		linked, err = server.core.database.query(ctx, `SELECT blocked_at IS NOT NULL AS blocked FROM go_till_links WHERE tenant_id = $1 AND till_id = $2`, session.tenantID, body.TillID)
	}
	if err == nil && len(linked) == 0 {
		err = &Error{Code: CodeNotFound, Message: "This till does not have the app"}
	}
	if err == nil && !body.Stop && rowBool(linked[0], "blocked") {
		err = &Error{Code: CodeValidation, Message: "This till is blocked. Unblock it first."}
	}
	code, until := "", time.Now().Add(tillHelpHours*time.Hour).UTC()
	var public ed25519.PublicKey
	if err == nil && !body.Stop {
		code, public, err = tillline.NewCode()
	}
	if err == nil {
		err = server.core.database.transaction(ctx, func(tx querier) error {
			if _, err := tx.exec(ctx, `UPDATE go_till_help SET ended_at = now() WHERE tenant_id = $1 AND till_id = $2 AND ended_at IS NULL`,
				session.tenantID, body.TillID); err != nil {
				return err
			}
			action := "till.help_stopped"
			if !body.Stop {
				action = "till.help_code"
				if _, err := tx.exec(ctx, `INSERT INTO go_till_help (public_key, tenant_id, till_id, created_by, expires_at) VALUES ($1, $2, $3, $4, $5)`,
					tillline.KeyLine(public), session.tenantID, body.TillID, session.userID, until); err != nil {
					return err
				}
			}
			_, err := tx.exec(ctx, `INSERT INTO md_security_events (tenant_id, actor_user_id, action, details)
VALUES ($1, $2, $3, jsonb_build_object('tillId', $4::text))`, session.tenantID, session.userID, action, body.TillID)
			return err
		})
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	if server.lines != nil { // whoever was in with the code before is out
		server.lines.EndTill(tillLineName(tillLink{tenantID: session.tenantID, tillID: body.TillID}))
	}
	writer.Header().Set("Cache-Control", "no-store")
	if body.Stop {
		writeJSON(writer, http.StatusOK, map[string]any{"stopped": true})
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"code": code, "until": until.Format(time.RFC3339)})
}

// tillHelpKey (the till's SSH asks, at each sign-in): is this the key of a
// help code for this till that still counts?
func (core *engineCore) tillHelpKey(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		Key string `json:"key"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	if err := core.ensureTillHelp(ctx); err != nil {
		return nil, err
	}
	keys := tillline.ParseKeys(body.Key)
	if len(keys) != 1 {
		return map[string]bool{"allowed": false}, nil
	}
	code, err := core.tillHelpCode(ctx, keys[0])
	return map[string]bool{"allowed": code != nil && code.link == link}, err
}

// helper: who asks has a support key (any till), or a help code (its own till).
func (server *Server) helper(request *http.Request, action string) (tillline.Signed, *tillHelpCode, error) {
	var question tillline.Signed
	if err := readJSON(request, &question); err != nil {
		return question, nil, err
	}
	ctx := request.Context()
	if err := server.core.ensureTillHelp(ctx); err != nil {
		return question, nil, err
	}
	code, err := server.core.tillHelpCode(ctx, question.Key)
	if err != nil {
		return question, nil, err
	}
	host := request.Host
	if name, _, err := net.SplitHostPort(host); err == nil {
		host = name
	}
	more := []ed25519.PublicKey{}
	if code != nil && (action == "list" || question.Till == tillLineName(code.link)) {
		more = append(more, question.Key)
	}
	if err := server.lines.Check(question, action, strings.ToLower(host), more...); err != nil {
		return question, nil, &Error{Code: CodePermissionDenied, Message: err.Error()}
	}
	return question, code, nil
}

type helpTill struct {
	Till    string     `json:"till"` // company/till, as open takes it
	Company string     `json:"company"`
	Name    string     `json:"name"`
	Network string     `json:"network"` // its name on the private network
	Online  bool       `json:"online"`
	Blocked bool       `json:"blocked"`
	Seen    *time.Time `json:"seen,omitempty"`
}

// handleTillHelpList: every till of every company, for someone with a support key.
func (server *Server) handleTillHelpList(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	_, code, err := server.helper(request, "list")
	var rows []map[string]any
	if err == nil {
		rows, err = server.core.database.query(ctx, `
SELECT l.tenant_id::text AS tenant, l.till_id::text AS till, l.created_by::text AS person, l.last_sync_at AS seen,
  l.blocked_at IS NOT NULL AS blocked, t.name AS company
FROM go_till_links l JOIN md_tenants t ON t.id = l.tenant_id ORDER BY t.name, l.created_at`)
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	tills := []helpTill{}
	for _, row := range rows {
		link := tillLink{tenantID: rowString(row, "tenant"), tillID: rowString(row, "till")}
		if code != nil && code.link != link {
			continue
		}
		till := helpTill{Till: tillLineName(link), Company: rowString(row, "company"), Name: link.tillID,
			Network: tillNetName(link), Online: server.lines.Online(tillLineName(link)), Blocked: rowBool(row, "blocked")}
		// The name as the person who linked it sees it.
		session := server.core.identity(ctx, Session{tenantID: link.tenantID, userID: rowString(row, "person")})
		if record, err := server.services.Records.Get(ctx, session, tillObject, link.tillID); err == nil && toText(record["Name"]) != "" {
			till.Name = toText(record["Name"])
		}
		if seen, ok := row["seen"].(time.Time); ok {
			till.Seen = &seen
		}
		tills = append(tills, till)
	}
	writer.Header().Set("Cache-Control", "no-store")
	writeJSON(writer, http.StatusOK, map[string]any{"tills": tills})
}

// handleTillHelpOpen: a line to one till. Each is written in the security log.
func (server *Server) handleTillHelpOpen(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	question, code, err := server.helper(request, "open")
	tenant, till, _ := strings.Cut(question.Till, "/")
	if err == nil && (!deviceIDPattern.MatchString(tenant) || !deviceIDPattern.MatchString(till)) {
		err = &Error{Code: CodeValidation, Message: "Choose a till"}
	}
	var linked []map[string]any
	if err == nil {
		linked, err = server.core.database.query(ctx, `SELECT 1 AS yes FROM go_till_links WHERE tenant_id = $1 AND till_id = $2 AND blocked_at IS NULL`, tenant, till)
	}
	if err == nil && len(linked) == 0 {
		err = &Error{Code: CodeNotFound, Message: "This till is not linked, or it is blocked"}
	}
	var call tillline.Call
	if err == nil {
		if call, err = server.lines.Open(question.Till); err != nil {
			err = &Error{Code: CodeUnavailable, Message: err.Error()}
		}
	}
	if err == nil { // not written down: the caller gets no key to it, and it ends unused
		by := "support key"
		if code != nil {
			by = "help code"
			time.AfterFunc(time.Until(code.until), func() { server.lines.EndTill(question.Till) }) // the day is over
		}
		_, err = server.core.database.exec(ctx, `INSERT INTO md_security_events (tenant_id, actor_user_id, action, details)
SELECT tenant_id, created_by, 'till.help_opened', jsonb_build_object('tillId', till_id::text, 'by', $3::text)
FROM go_till_links WHERE tenant_id = $1 AND till_id = $2`, tenant, till, by)
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	log.Printf("till: help line opened to %s", question.Till)
	writer.Header().Set("Cache-Control", "no-store")
	writeJSON(writer, http.StatusOK, call)
}

// ---- the private network ----

const tillNetTag = "tag:till"

var (
	tailscaleAPI = "https://api.tailscale.com"
	netKeysMu    sync.Mutex
	netKeysGiven = map[string]time.Time{}
	notNetName   = regexp.MustCompile(`[^a-z0-9]`)
)

// tillNetName: the till's name on the private network.
func tillNetName(link tillLink) string {
	id := notNetName.ReplaceAllString(strings.ToLower(link.tillID), "")
	return "till-" + id[:min(12, len(id))]
}

type tillNetAnswer struct {
	Key  string `json:"key,omitempty"` // "" when the platform has no private network set up
	Name string `json:"name"`
	Tag  string `json:"tag"`
}

// tillNetKey (platform): a key with which this till joins the private network,
// once, in the next ten minutes. The platform's own key (TILL_TAILSCALE_ID and
// TILL_TAILSCALE_SECRET, a Tailscale OAuth client that may only make keys for
// tag:till) never leaves it.
func (core *engineCore) tillNetKey(ctx context.Context, link tillLink, _ *http.Request) (any, error) {
	answer := tillNetAnswer{Name: tillNetName(link), Tag: tillNetTag}
	id, secret := os.Getenv("TILL_TAILSCALE_ID"), os.Getenv("TILL_TAILSCALE_SECRET")
	if id == "" || secret == "" {
		return answer, nil
	}
	name := tillLineName(link)
	netKeysMu.Lock()
	recent := time.Since(netKeysGiven[name]) < time.Minute
	if !recent {
		netKeysGiven[name] = time.Now()
	}
	netKeysMu.Unlock()
	if recent {
		return nil, &Error{Code: CodeUnavailable, Message: "Ask again in a minute"}
	}
	key, err := tailscaleKey(ctx, id, secret)
	if err != nil {
		log.Printf("till: no private network key for %s: %v", name, err)
		return nil, &Error{Code: CodeUnavailable, Message: "The private network gives no key now"}
	}
	answer.Key = key
	return answer, nil
}

func tailscaleKey(ctx context.Context, id, secret string) (string, error) {
	ctx, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	var token struct {
		AccessToken string `json:"access_token"`
	}
	form := url.Values{"client_id": {id}, "client_secret": {secret}}
	if err := askTailscale(ctx, "/api/v2/oauth/token", "application/x-www-form-urlencoded", "", []byte(form.Encode()), &token); err != nil {
		return "", err
	}
	body, _ := json.Marshal(map[string]any{
		"expirySeconds": 600, "description": "Quidtill till",
		"capabilities": map[string]any{"devices": map[string]any{"create": map[string]any{
			"reusable": false, "ephemeral": false, "preauthorized": true, "tags": []string{tillNetTag}}}},
	})
	var made struct {
		Key string `json:"key"`
	}
	if err := askTailscale(ctx, "/api/v2/tailnet/-/keys", "application/json", token.AccessToken, body, &made); err != nil {
		return "", err
	}
	if made.Key == "" {
		return "", errors.New("no key in the answer")
	}
	return made.Key, nil
}

func askTailscale(ctx context.Context, path, kind, token string, body []byte, answer any) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, tailscaleAPI+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", kind)
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: HTTP %d", path, response.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(answer)
}

// ---- the till's side ----

// tillHelpReady: this till's SSH for help answers.
func tillHelpReady(ctx context.Context) bool {
	dialer := net.Dialer{Timeout: time.Second}
	conn, err := dialer.DialContext(ctx, "tcp", "127.0.0.1:2222")
	if err != nil {
		return false
	}
	conn.Close()
	return true
}
