package engine

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Pairing a till app, like pairing a screen: the till (installed from the
// one quidtill.deb, no key yet) shows a 4-character code for 10 minutes and
// keeps a secret of its own. Someone who manages security types the code in
// Named Devices and picks the till; the till then collects its key with its
// secret, once. The code alone gets nobody the key. Only hashes are stored.

const tillPairMinutes = 10

// No 0/O, 1/I/L: easy to read on a till's screen; any case may be typed.
const tillPairLetters = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

var (
	tillPairCode   = regexp.MustCompile(`^[2-9A-HJKMNP-Z]{4}$`)
	tillPairSecret = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
)

const tillPairDDL = `
CREATE TABLE IF NOT EXISTS go_till_pairings (
  code_hash text PRIMARY KEY,
  secret_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  tenant_id uuid,
  till_id uuid,
  app_api text,
  approved_by uuid,
  approved_at timestamptz
)`

var tillPairOnce sync.Map

func (core *engineCore) ensureTillPairTable(ctx context.Context) error {
	if err := core.ensureTillTables(ctx); err != nil {
		return err
	}
	if _, done := tillPairOnce.Load(core.database); done {
		return nil
	}
	if _, err := core.database.exec(ctx, tillPairDDL); err != nil {
		return err
	}
	tillPairOnce.Store(core.database, true)
	return nil
}

// handleTillPairStart (platform, no sign-in): a code and the till's secret.
func (server *Server) handleTillPairStart(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	if err := server.core.ensureTillPairTable(ctx); err != nil {
		writeError(writer, err)
		return
	}
	_, _ = server.core.database.exec(ctx, `DELETE FROM go_till_pairings WHERE expires_at < now() - interval '1 hour'`)
	waiting, err := server.core.database.query(ctx, `SELECT count(*) AS n FROM go_till_pairings WHERE expires_at > now() AND approved_at IS NULL`)
	if err != nil {
		writeError(writer, err)
		return
	}
	if rowInt(waiting[0], "n") > 2000 { // the codes would get easy to guess
		writeError(writer, &Error{Code: CodeUnavailable, Message: "Too many tills are pairing; try again in a few minutes"})
		return
	}
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		writeError(writer, err)
		return
	}
	secret := base64.RawURLEncoding.EncodeToString(random)
	for try := 0; try < 8; try++ {
		code, err := tillPairNewCode()
		if err != nil {
			writeError(writer, err)
			return
		}
		// A code in use (even an old one not yet cleared) is never given twice.
		changed, err := server.core.database.exec(ctx, `
INSERT INTO go_till_pairings (code_hash, secret_hash, expires_at) VALUES ($1, $2, now() + $3 * interval '1 minute')
ON CONFLICT (code_hash) DO NOTHING`, tillTokenHash(code), tillTokenHash(secret), tillPairMinutes)
		if err != nil {
			writeError(writer, err)
			return
		}
		if changed == 1 {
			writeJSON(writer, http.StatusOK, map[string]any{"code": code, "secret": secret, "expiresIn": tillPairMinutes * 60})
			return
		}
	}
	writeError(writer, &Error{Code: CodeUnavailable, Message: "No free code; try again"})
}

// handleTillPairPoll (platform, the till's secret): the key, once, after approval.
func (server *Server) handleTillPairPoll(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	var body struct {
		Secret string `json:"secret"`
	}
	if err := readJSON(request, &body); err != nil || !tillPairSecret.MatchString(body.Secret) {
		writeError(writer, ErrSessionInvalid)
		return
	}
	if err := server.core.ensureTillPairTable(ctx); err != nil {
		writeError(writer, err)
		return
	}
	var answer map[string]any
	err := server.core.database.transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
DELETE FROM go_till_pairings WHERE secret_hash = $1 AND approved_at IS NOT NULL
RETURNING tenant_id::text AS tenant, till_id::text AS till, app_api, approved_by::text AS person`, tillTokenHash(body.Secret))
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			waiting, err := tx.query(ctx, `SELECT 1 FROM go_till_pairings WHERE secret_hash = $1 AND expires_at > now()`, tillTokenHash(body.Secret))
			if err != nil {
				return err
			}
			answer = map[string]any{"paired": false, "gone": len(waiting) == 0}
			return nil
		}
		row := rows[0]
		token := make([]byte, 32)
		if _, err := rand.Read(token); err != nil {
			return err
		}
		key := fmt.Sprintf("%x", token)
		if _, err := tx.exec(ctx, `
INSERT INTO go_till_links (tenant_id, till_id, token_hash, created_by) VALUES ($1, $2, $3, $4)
ON CONFLICT (tenant_id, till_id) DO UPDATE SET token_hash = EXCLUDED.token_hash,
  created_by = EXCLUDED.created_by, created_at = now()`,
			rowString(row, "tenant"), rowString(row, "till"), tillTokenHash(key), rowString(row, "person")); err != nil {
			return err
		}
		answer = map[string]any{"paired": true, "token": key, "app": rowString(row, "app_api")}
		return nil
	})
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, answer)
}

// handleTillPair (platform, Named Devices): the code shown on the till, for this till and app.
func (server *Server) handleTillPair(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	var body struct {
		Code   string `json:"code"`
		TillID string `json:"tillId"`
		App    string `json:"app"`
	}
	err := readJSON(request, &body)
	code := strings.ToUpper(strings.TrimSpace(body.Code))
	if err == nil && !server.core.allowPairingTry(session) {
		err = pairingFail("Too many tries. Wait a minute and try again.")
	}
	if err == nil && !tillAppName.MatchString(body.App) {
		err = &Error{Code: CodeValidation, Message: "Choose the app the till runs"}
	}
	if err == nil {
		err = server.mayEnrollTill(ctx, session, body.TillID)
	}
	if err == nil {
		err = server.core.ensureTillPairTable(ctx)
	}
	if err == nil && server.loader.currentByAPIFold(session.tenantID, body.App) == nil {
		err = &Error{Code: CodeValidation, Message: "Publish GO this app first: the till runs its GO version"}
	}
	var changed int64
	if err == nil && tillPairCode.MatchString(code) {
		changed, err = server.core.database.exec(ctx, `
UPDATE go_till_pairings SET tenant_id = $2, till_id = $3, app_api = $4, approved_by = $5, approved_at = now()
WHERE code_hash = $1 AND expires_at > now() AND approved_at IS NULL`,
			tillTokenHash(code), session.tenantID, body.TillID, body.App, session.userID)
	}
	if err == nil && changed == 0 {
		err = &Error{Code: CodeValidation, Message: "That code is not right or is too old. Look at the till's screen again."}
	}
	if err == nil {
		err = server.giveTillDeviceKey(ctx, session, body.TillID)
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"paired": true})
}

func tillPairNewCode() (string, error) {
	random := make([]byte, 4)
	if _, err := rand.Read(random); err != nil {
		return "", err
	}
	for index := range random {
		random[index] = tillPairLetters[int(random[index])%len(tillPairLetters)]
	}
	return string(random), nil
}

// ---- the till's side, before it has a key ----

// TillKey is what a paired till keeps (TILL_TOKEN_FILE).
type TillKey struct {
	Token string `json:"token"`
	App   string `json:"app"`
}

// ReadTillKey: the till's key, if it is paired.
func ReadTillKey(path string) (TillKey, bool) {
	var key TillKey
	content, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(content, &key) != nil || len(key.Token) != 64 {
		return TillKey{}, false
	}
	return key, true
}

type tillPairing struct {
	platform string
	keyFile  string
	client   *http.Client
	mu       sync.Mutex
	code     string
	expires  time.Time
	online   bool
	paired   chan TillKey
}

// StartTillPairing: the till shows a code until it is paired, then keeps its
// key and returns it on Paired. The server then starts again as a till.
func (server *Server) StartTillPairing(ctx context.Context, platform, keyFile string) <-chan TillKey {
	pairing := &tillPairing{platform: strings.TrimRight(platform, "/"), keyFile: keyFile,
		client: &http.Client{Timeout: 30 * time.Second, Transport: tillTransport()}, paired: make(chan TillKey, 1)}
	server.pairing = pairing
	go pairing.run(ctx)
	return pairing.paired
}

func (pairing *tillPairing) run(ctx context.Context) {
	said := ""
	for ctx.Err() == nil {
		var start struct {
			Code      string `json:"code"`
			Secret    string `json:"secret"`
			ExpiresIn int    `json:"expiresIn"`
		}
		if err := pairing.ask(ctx, "start", map[string]string{}, &start); err != nil {
			pairing.set("", time.Time{}, false)
			if err.Error() != said {
				said = err.Error()
				log.Printf("till: pairing: %s", said)
			}
			sleepFor(ctx, 5*time.Second)
			continue
		}
		said = ""
		// A new code a little before the old one ends, so the screen never shows a dead one.
		until := time.Now().Add(time.Duration(start.ExpiresIn)*time.Second - 30*time.Second)
		pairing.set(start.Code, until, true)
		for ctx.Err() == nil && time.Now().Before(until) {
			sleepFor(ctx, 2*time.Second)
			var poll struct {
				Paired bool   `json:"paired"`
				Gone   bool   `json:"gone"`
				Token  string `json:"token"`
				App    string `json:"app"`
			}
			if err := pairing.ask(ctx, "poll", map[string]string{"secret": start.Secret}, &poll); err != nil {
				continue // the line broke for a moment; the code is still good
			}
			if poll.Paired {
				key := TillKey{Token: poll.Token, App: poll.App}
				if err := pairing.keep(key); err != nil {
					log.Printf("till: the key could not be kept: %v", err)
					sleepFor(ctx, 5*time.Second)
					break
				}
				log.Printf("till: paired for %s", key.App)
				pairing.paired <- key
				return
			}
			if poll.Gone {
				break
			}
		}
	}
}

func sleepFor(ctx context.Context, wait time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(wait):
	}
}

func (pairing *tillPairing) set(code string, expires time.Time, online bool) {
	pairing.mu.Lock()
	pairing.code, pairing.expires, pairing.online = code, expires, online
	pairing.mu.Unlock()
}

func (pairing *tillPairing) keep(key TillKey) error {
	content, _ := json.Marshal(key)
	if err := os.MkdirAll(filepath.Dir(pairing.keyFile), 0o700); err != nil {
		return err
	}
	temporary := pairing.keyFile + ".part"
	if err := os.WriteFile(temporary, content, 0o600); err != nil {
		return err
	}
	return renameFile(temporary, pairing.keyFile)
}

func (pairing *tillPairing) ask(ctx context.Context, path string, body, answer any) error {
	encoded, _ := json.Marshal(body)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, pairing.platform+"/api/go/till-pair/"+path, bytes.NewReader(encoded))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := pairing.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: HTTP %d", path, response.StatusCode)
	}
	return json.NewDecoder(response.Body).Decode(answer)
}

func (pairing *tillPairing) status() map[string]any {
	pairing.mu.Lock()
	defer pairing.mu.Unlock()
	remote := readTillRemote()
	return map[string]any{"till": true, "paired": false, "ready": false, "online": pairing.online, "code": pairing.code,
		"remoteId": remote.ID, "remotePassword": remote.Password, "remote": remoteConnected(), "window": tillWindowStamp()}
}

// handleTillPairPage (till): the screen a new till shows.
func (server *Server) handleTillPairPage(writer http.ResponseWriter, _ *http.Request) {
	writer.Header().Set("Content-Type", "text/html; charset=utf-8")
	writer.Header().Set("Cache-Control", "no-store")
	fmt.Fprintf(writer, `<!doctype html><html lang="en"><meta charset="utf-8"><title>Quidtill</title>
<style>html,body{height:100%%;margin:0;background:#fff;color:#111827;font:500 24px system-ui,sans-serif}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:28px}
img{width:min(520px,50vw)}#c{font:700 120px ui-monospace,monospace;letter-spacing:.25em;margin-left:.25em}
p{margin:0 24px;max-width:780px;line-height:1.45}small{color:#6b7280}
#r{font-size:20px;color:#374151}#r b{font-family:ui-monospace,monospace;letter-spacing:.06em}
button{font:inherit;padding:14px 28px;border:1px solid #d1d5db;border-radius:12px;background:#fff;color:#111827}</style>
<img src="%s" alt="Quidtill"><p>Link this till: on your computer open <b>Named Devices</b>,<br>press <b>Link till app</b> on this till and type this code.</p>
<div id="c">····</div><small id="m">Getting a code…</small>
<div id="r" hidden>Remote help (RustDesk): ID <b id="ri"></b> &nbsp; password <b id="rp"></b></div>
<button type="button" onclick="window.open('/till-device')">Device settings (Wi-Fi, screen, time)</button>
<script>
async function look(){
 try{const s=await (await fetch('/api/go/till-sync/status',{cache:'no-store'})).json();
  document.getElementById('r').hidden=!s.remoteId;
  document.getElementById('ri').textContent=(s.remoteId||'').replace(/(\d{3})(?=\d)/g,'$1 ');
  document.getElementById('rp').textContent=s.remotePassword||'';
  if(s.paired!==false){
   document.querySelector('p').textContent='This till is linked.';document.getElementById('c').hidden=true;
   document.getElementById('m').textContent=!s.online&&s.ready!==true?'No internet. It goes on by itself when it is back.':!s.ready?'Copying the shop…':s.getting?'Getting the app… '+s.getting+'%%':'Opening the till…';
   setTimeout(look,1000);return;}
  document.getElementById('c').textContent=s.code||'····';
  document.getElementById('m').textContent=s.code?'The code changes by itself every 10 minutes.':'No internet. Check the cable, or choose the Wi-Fi in Device settings; the code shows when it is back.';
 }catch{}
 setTimeout(look,1500);
}
look();
</script></html>`, tillLogo())
}

// giveTillDeviceKey: a till app is its own device. Its Named Device gets a
// device key when it has none, so the app never asks "which till is this?"
// and customer displays pair with it. A key the till already has is kept.
func (server *Server) giveTillDeviceKey(ctx context.Context, session Session, tillID string) error {
	record, err := server.services.Records.Get(ctx, session, tillObject, tillID)
	if err != nil {
		return err
	}
	if deviceKeyPattern.MatchString(toText(record["DeviceId"])) {
		return nil
	}
	if _, err := server.services.Records.Update(ctx, session, tillObject, tillID, map[string]Value{"DeviceId": "till-app-" + tillID}, UpdateOptions{}); err != nil {
		// Linking still works; the app then asks which till it is, as in a browser.
		log.Printf("till: no device key for %s: %v", tillID, err)
	}
	return nil
}

// tillDeviceKey (till): this till's device key, "" when it is not a till app
// or its Named Device has none yet.
func (server *Server) tillDeviceKey(ctx context.Context, session Session) string {
	if server.till == nil {
		return ""
	}
	id := server.till.thisTill()
	if id == "" {
		return ""
	}
	record, err := server.services.Records.Get(ctx, session, tillObject, id)
	if err != nil {
		return ""
	}
	if key := toText(record["DeviceId"]); deviceKeyPattern.MatchString(key) {
		return key
	}
	return ""
}

// handleOwnTillCurrent (till): @ThisPage.Till for the till window. The till
// is the one linked in Named Devices; until the link is known it answers as
// a browser would (the page may ask which till this is).
func (server *Server) handleOwnTillCurrent(writer http.ResponseWriter, request *http.Request, session Session) {
	var body struct {
		DeviceKey string `json:"deviceKey"`
	}
	_ = readJSON(request, &body)
	ctx := request.Context()
	deviceKey := body.DeviceKey
	if own := server.tillDeviceKey(ctx, session); own != "" {
		deviceKey = own
	}
	if !deviceKeyPattern.MatchString(deviceKey) {
		writeJSON(writer, http.StatusOK, map[string]any{"till": nil, "tills": []any{}, "mirrorKey": ""})
		return
	}
	till, mirrorKey := server.core.tillOfDevice(ctx, session, deviceKey)
	if toText(till["Id"]) == "" {
		writeJSON(writer, http.StatusOK, map[string]any{"till": nil, "tills": []any{}, "mirrorKey": mirrorKey})
		return
	}
	writer.Header().Set("Cache-Control", "private, no-store")
	writeJSON(writer, http.StatusOK, map[string]any{"till": till, "tills": []any{}, "mirrorKey": mirrorKey})
}

// pairDisplayApp: the app as a screen names it, by its API name (as the app
// itself pairs one): the screen then opens this app's own address.
func pairDisplayApp(pkg *tenantPackage) string {
	if pkg.manifest.AppAPIName != "" {
		return pkg.manifest.AppAPIName
	}
	return pkg.app.AppID
}

var pairDisplayNear = regexp.MustCompile(`PAIRDISPLAY.{0,160}`)
var pageWord = regexp.MustCompile(`[A-Za-z][A-Za-z0-9_]{0,79}`)

// pairDisplayPage: the page this app's PAIRDISPLAY shows (its customer
// display). The app's files say it in several forms (formula text, page code,
// steps), so the first page of this app named soon after the word counts.
func (pkg *tenantPackage) pairDisplayPage() string {
	pages := map[string]string{}
	for _, page := range pkg.ui.Pages {
		pages[strings.ToLower(page.APIName)] = page.APIName
	}
	for _, name := range pkg.manifest.Pages {
		if _, known := pages[strings.ToLower(name)]; !known {
			pages[strings.ToLower(name)] = name
		}
	}
	found := ""
	_ = filepath.WalkDir(pkg.dir, func(path string, entry os.DirEntry, err error) error {
		if err != nil || found != "" {
			return nil
		}
		if entry.IsDir() {
			if entry.Name() == "web" { // the shared UI, not this app
				return filepath.SkipDir
			}
			return nil
		}
		if ext := filepath.Ext(path); ext != ".json" && ext != ".js" {
			return nil
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return nil
		}
		for _, near := range pairDisplayNear.FindAll(content, -1) {
			for _, word := range pageWord.FindAll(near[len("PAIRDISPLAY"):], -1) {
				if name, known := pages[strings.ToLower(string(word))]; known {
					found = name
					return nil
				}
			}
		}
		return nil
	})
	if found != "" {
		return found
	}
	// No PAIRDISPLAY in the app: its customer display page, by name.
	names := make([]string, 0, len(pages))
	for _, name := range pages {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		plain := strings.ReplaceAll(strings.ToLower(name), "_", "")
		if strings.Contains(plain, "customerdisplay") {
			return name
		}
	}
	return ""
}

// handleTillPairDisplay (till): the till's own second screen is paired with
// the till by itself, showing the page the app's PAIRDISPLAY shows. The
// till window calls this with the cashier's sign-in and the code the second
// screen shows; no one types it.
func (server *Server) handleTillPairDisplay(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	var body struct {
		Code string `json:"code"`
		App  string `json:"app"`
	}
	if err := readJSON(request, &body); err != nil || server.till == nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Only a till app pairs its own screen"})
		return
	}
	pkg := server.loader.currentByAPIFold(session.tenantID, body.App)
	if pkg == nil {
		writeError(writer, &Error{Code: CodeNotFound, Message: "App package is not published"})
		return
	}
	page := pkg.pairDisplayPage()
	if page == "" {
		writeError(writer, &Error{Code: CodeValidation, Message: "The app has no customer display page (PAIRDISPLAY)"})
		return
	}
	own := server.tillDeviceKey(ctx, session)
	if own == "" {
		writeError(writer, &Error{Code: CodeValidation, Message: "This till is not linked in Named Devices yet"})
		return
	}
	// The second screen got its code from the platform: the platform pairs it.
	server.screenApproveOnPlatform(writer, request, screenApproveRequest{
		Code: body.Code, DeviceKey: own, AppID: pairDisplayApp(pkg), Page: page, Name: "Customer display"})
}
