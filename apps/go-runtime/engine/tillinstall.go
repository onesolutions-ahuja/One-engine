package engine

import (
	"crypto/rand"
	"embed"
	"encoding/base64"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// The till app's installer. Named Devices makes a link for one till; on the
// till, `curl -fsSL <link> | sudo bash` sets it up. The link works once, for
// 30 minutes; it gives the till its key (an older key of that till stops
// working). Everything else the installer needs comes in the one file.

//go:embed till/install.sh till/device.html till/app/main.js till/app/keyboard.js till/app/package.json till/logo.png
var tillInstallFiles embed.FS

const tillInstallLife = 30 * time.Minute

var (
	tillInstallCode = regexp.MustCompile(`^[a-km-np-z2-9]{10}$`)
	tillAppName     = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
)

// handleTillInstallLink: a one-time link to set a till up, for someone who
// manages security.
func (server *Server) handleTillInstallLink(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	var body struct {
		TillID string `json:"tillId"`
		App    string `json:"app"`
	}
	err := readJSON(request, &body)
	if err == nil && !tillAppName.MatchString(body.App) {
		err = &Error{Code: CodeValidation, Message: "Choose the app the till runs"}
	}
	if err == nil {
		err = server.mayEnrollTill(ctx, session, body.TillID)
	}
	if err == nil && server.loader.currentByAPIFold(session.tenantID, body.App) == nil {
		err = &Error{Code: CodeValidation, Message: "Publish GO this app first: the till runs its GO version"}
	}
	if err == nil {
		err = server.giveTillDeviceKey(ctx, session, body.TillID)
	}
	code := ""
	if err == nil {
		code, err = randomCode(10)
	}
	if err == nil {
		_, err = server.core.database.exec(ctx, `
INSERT INTO go_till_install_codes (code_hash, tenant_id, till_id, app_api, created_by, expires_at)
VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 second')`,
			tillTokenHash(code), session.tenantID, body.TillID, body.App, session.userID, int64(tillInstallLife.Seconds()))
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	link := platformAddress(request) + "/api/go/till/" + code
	writeJSON(writer, http.StatusOK, map[string]any{
		"link": link, "command": "curl -fsSL " + link + " | sudo bash",
		"expiresAt": time.Now().Add(tillInstallLife).UTC().Format(time.RFC3339),
	})
}

// handleTillInstaller: the installer for the till the link was made for.
func (server *Server) handleTillInstaller(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	code := request.PathValue("code")
	fail := func(message string) {
		writer.Header().Set("Content-Type", "text/plain; charset=utf-8")
		writer.WriteHeader(http.StatusNotFound)
		fmt.Fprintf(writer, "echo %q >&2; exit 1\n", message)
	}
	if !tillInstallCode.MatchString(code) || server.core.ensureTillTables(ctx) != nil {
		fail("This till link is not right. Make a new one in Named Devices.")
		return
	}
	rows, err := server.core.database.query(ctx, `
UPDATE go_till_install_codes SET used_at = now()
WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
RETURNING tenant_id::text AS tenant, till_id::text AS till, app_api, created_by::text AS person`, tillTokenHash(code))
	if err != nil || len(rows) == 0 {
		fail("This till link was used already or is too old. Make a new one in Named Devices.")
		return
	}
	row := rows[0]
	token, err := server.core.issueTillToken(ctx, rowString(row, "tenant"), rowString(row, "till"), rowString(row, "person"))
	if err != nil {
		fail("The platform could not make the till's key. Make a new link and try again.")
		return
	}
	script, err := tillInstaller(platformAddress(request), token, rowString(row, "app_api"))
	if err != nil {
		writeError(writer, err)
		return
	}
	writer.Header().Set("Content-Type", "text/plain; charset=utf-8")
	writer.Header().Set("Cache-Control", "no-store")
	_, _ = writer.Write([]byte(script))
}

// tillInstaller: the one file. It writes itself to the till first, so that
// it can ask questions while it runs (curl | bash takes the keyboard away).
func tillInstaller(platform, token, app string) (string, error) {
	body, err := tillInstallFiles.ReadFile("till/install.sh")
	if err != nil {
		return "", err
	}
	var script strings.Builder
	script.WriteString("#!/usr/bin/env bash\n# >>> this till\n")
	fmt.Fprintf(&script, "PLATFORM='%s'\nTOKEN='%s'\nTILL_APP='%s'\n", platform, token, app)
	for name, file := range map[string]string{"app_main_js": "till/app/main.js", "app_keyboard_js": "till/app/keyboard.js", "app_package_json": "till/app/package.json", "logo_png": "till/logo.png"} {
		content, err := tillInstallFiles.ReadFile(file)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(&script, "%s(){ cat <<'B64'\n%s\nB64\n}\n", name, base64.StdEncoding.EncodeToString(content))
	}
	script.WriteString("# <<< this till\n")
	script.Write(body)
	full := script.String()
	// Run from a file, with the keyboard.
	return "#!/usr/bin/env bash\nset -e\nfile=$(mktemp /tmp/quidtill-install.XXXXXX)\ncat >\"$file\" <<'QUIDTILL_INSTALLER'\n" +
		full + "QUIDTILL_INSTALLER\nchmod 700 \"$file\"\nexec bash \"$file\" install </dev/tty\n", nil
}

// platformAddress: this platform as the till reaches it.
func platformAddress(request *http.Request) string {
	host := request.Host
	scheme := "https"
	if proto := request.Header.Get("X-Forwarded-Proto"); proto != "" {
		scheme = strings.Split(proto, ",")[0]
	} else if strings.HasPrefix(host, "127.0.0.1") || strings.HasPrefix(host, "localhost") {
		scheme = "http"
	}
	return scheme + "://" + host
}

func randomCode(length int) (string, error) {
	const letters = "abcdefghijkmnpqrstuvwxyz23456789"
	random := make([]byte, length)
	if _, err := rand.Read(random); err != nil {
		return "", err
	}
	for index := range random {
		random[index] = letters[int(random[index])%len(letters)]
	}
	return string(random), nil
}
