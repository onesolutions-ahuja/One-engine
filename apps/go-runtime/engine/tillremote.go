package engine

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Remote control as it was (RustDesk). New till files do not have it: help
// comes over SSH (tillhelp.go). A till with an older file keeps it, and Named
// Devices goes on showing its number and password, until the new file is on it.

type tillRemote struct {
	ID       string `json:"id"`
	Password string `json:"password"`
}

var (
	remoteIDPattern       = regexp.MustCompile(`^[A-Za-z0-9_-]{6,32}$`)
	remotePasswordPattern = regexp.MustCompile(`^[A-Za-z0-9]{8,32}$`)
)

func tillRemoteFile() string {
	if path := os.Getenv("TILL_REMOTE_FILE"); path != "" {
		return path
	}
	return "/etc/quidtill/remote.json"
}

// readTillRemote (till): its number and password; empty until RustDesk has a number.
func readTillRemote() tillRemote {
	var remote tillRemote
	content, err := os.ReadFile(tillRemoteFile())
	if err != nil || json.Unmarshal(content, &remote) != nil ||
		!remoteIDPattern.MatchString(remote.ID) || !remotePasswordPattern.MatchString(remote.Password) {
		return tillRemote{}
	}
	return remote
}

// noRustDesk (till): the till file on this till came without it.
func noRustDesk() bool {
	_, err := os.Stat("/usr/share/rustdesk/rustdesk")
	return errors.Is(err, os.ErrNotExist)
}

// remoteConnected (till): someone sees this screen now: the screen program
// runs (`quidtill view`, only while someone looks), or an older till's
// RustDesk shows its connection window (--cm).
func remoteConnected() bool {
	if tillOnWindows {
		return windowsHelpConnected()
	}
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if name := entry.Name(); name[0] < '0' || name[0] > '9' {
			continue
		}
		line, err := os.ReadFile("/proc/" + entry.Name() + "/cmdline")
		if err != nil {
			continue
		}
		words := strings.Split(string(line), "\x00")
		// Help is signed in: SSH names its process after who is.
		if strings.HasPrefix(words[0], "sshd") && strings.Contains(words[0], ": tillhelp") {
			return true
		}
		if strings.HasSuffix(words[0], "x11vnc") && slices.Contains(words, "-once") {
			return true
		}
		if len(words) > 1 && strings.HasSuffix(words[0], "rustdesk") && strings.HasPrefix(words[1], "--cm") {
			return true
		}
	}
	return false
}

// tillProgram (till): the version of the till file and of this program, for Named Devices.
func tillProgram() string {
	version := strings.TrimSpace(os.Getenv("TILL_VERSION"))
	if built := ownBuilt(); built > 0 {
		version = strings.TrimSpace(version + " (" + time.Unix(built, 0).UTC().Format("2 Jan 15:04") + ")")
	}
	return version
}

// keepTillRemote (platform): the password is sealed like every other secret.
func (core *engineCore) keepTillRemote(ctx context.Context, link tillLink, remote tillRemote) error {
	if !remoteIDPattern.MatchString(remote.ID) || !remotePasswordPattern.MatchString(remote.Password) {
		return &Error{Code: CodeValidation, Message: "Unknown remote control number"}
	}
	sealed, keyID, err := core.encryptCredentialValue(remote.Password)
	if err != nil {
		// The number still helps: the password is on the till's pairing screen.
		if _, saveErr := core.database.exec(ctx, `UPDATE go_till_links SET remote_id = $3 WHERE tenant_id = $1 AND till_id = $2`,
			link.tenantID, link.tillID, remote.ID); saveErr != nil {
			return saveErr
		}
		return err
	}
	_, err = core.database.exec(ctx, `UPDATE go_till_links SET remote_id = $3, remote_secret = $4, remote_key_id = $5
WHERE tenant_id = $1 AND till_id = $2`, link.tenantID, link.tillID, remote.ID, sealed, keyID)
	return err
}

// handleTillRemote (platform, Named Devices): the number and password of one
// till, for someone who manages security. Each look is written down.
func (server *Server) handleTillRemote(writer http.ResponseWriter, request *http.Request, session Session) {
	ctx := request.Context()
	var body struct {
		TillID string `json:"tillId"`
	}
	err := readJSON(request, &body)
	if err == nil {
		err = server.core.ensureTillTables(ctx)
	}
	if err == nil {
		err = server.services.Permissions.Require(ctx, session, "Security", "manage")
	}
	if err == nil && !deviceIDPattern.MatchString(body.TillID) {
		err = &Error{Code: CodeValidation, Message: "Choose a till"}
	}
	var rows []map[string]any
	if err == nil {
		rows, err = server.core.database.query(ctx, `SELECT remote_id, remote_secret, remote_key_id FROM go_till_links
WHERE tenant_id = $1 AND till_id = $2 AND remote_id IS NOT NULL`, session.tenantID, body.TillID)
	}
	if err == nil && len(rows) == 0 {
		err = &Error{Code: CodeNotFound, Message: "This till has no remote control yet"}
	}
	password := ""
	if err == nil {
		sealed, _ := rows[0]["remote_secret"].([]byte)
		password, err = server.core.decryptCredentialValue(sealed, rowString(rows[0], "remote_key_id"))
	}
	if err == nil {
		_, err = server.core.database.exec(ctx, `INSERT INTO md_security_events (tenant_id, actor_user_id, action, details)
VALUES ($1, $2, 'till.remote_shown', jsonb_build_object('tillId', $3::text))`, session.tenantID, session.userID, body.TillID)
	}
	if err != nil {
		writeError(writer, err)
		return
	}
	writer.Header().Set("Cache-Control", "no-store")
	writeJSON(writer, http.StatusOK, map[string]any{"id": rowString(rows[0], "remote_id"), "password": password})
}
