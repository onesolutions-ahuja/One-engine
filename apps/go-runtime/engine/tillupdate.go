package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Till updates. A version published with Publish GO is a folder
// (tenants/<t>/apps/<app>/versions/<n>, the web build inside). The till
// downloads a new one as soon as it is published, file by file (a file it
// already has from the last version is copied, not downloaded), and starts
// using it at the time set in App Studio "Updates" (md_app_update_settings).
// Off: it keeps the version it has. The till's own program (this server) is
// updated the same way, when the platform runs the same kind of machine.

// tillAppFile is one file of a version, as the till checks it.
type tillAppFile struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type tillAppVersion struct {
	AppID      string        `json:"appId"`
	AppAPI     string        `json:"appApi"`
	Version    int64         `json:"version"`
	AutoUpdate bool          `json:"autoUpdate"`
	At         string        `json:"at"`
	Files      []tillAppFile `json:"files"`
}

type tillRuntime struct {
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
	Built  int64  `json:"built,omitempty"` // when its code was saved (seconds): a till only goes forward
}

// builtAt is set when the program is built (-ldflags -X): the time of its commit.
var builtAt string

func ownBuilt() int64 {
	built, _ := strconv.ParseInt(builtAt, 10, 64)
	return built
}

type tillAppsAnswer struct {
	TillID  string           `json:"tillId"` // the till (Named Device) this is
	Apps    []tillAppVersion `json:"apps"`
	Runtime *tillRuntime     `json:"runtime,omitempty"`
	// RemoteKept: the platform has this till's remote control number.
	RemoteKept bool `json:"remoteKept,omitempty"`
}

// tillFile: an answer that is a file, not JSON (requireTill sends it as it is).
type tillFile struct{ path string }

// versionFiles: a version never changes once written, so its list is worked out once.
var versionFiles sync.Map // dir + stamp -> []tillAppFile

func listVersionFiles(dir, stamp string) ([]tillAppFile, error) {
	if known, ok := versionFiles.Load(dir + "\x00" + stamp); ok {
		return known.([]tillAppFile), nil
	}
	files := []tillAppFile{}
	err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		sum, size, err := fileSHA256(path)
		if err != nil {
			return err
		}
		relative, _ := filepath.Rel(dir, path)
		files = append(files, tillAppFile{Path: filepath.ToSlash(relative), Size: size, SHA256: sum})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	versionFiles.Store(dir+"\x00"+stamp, files)
	return files, nil
}

func fileSHA256(path string) (string, int64, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer file.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, file)
	return hex.EncodeToString(hash.Sum(nil)), size, err
}

var runtimeSum struct {
	once sync.Once
	sum  tillRuntime
	path string
}

// ownRuntime: this program's file and its checksum.
func ownRuntime() (tillRuntime, string) {
	runtimeSum.once.Do(func() {
		path, err := os.Executable()
		if err != nil {
			return
		}
		if sum, size, err := fileSHA256(path); err == nil {
			runtimeSum.sum, runtimeSum.path = tillRuntime{SHA256: sum, Size: size, Built: ownBuilt()}, path
		}
	})
	return runtimeSum.sum, runtimeSum.path
}

var (
	tillKind     = regexp.MustCompile(`^(linux|windows)-(amd64|arm64)$`)
	runtimesMu   sync.Mutex
	runtimesSeen = map[string]struct {
		at  time.Time
		sum tillRuntime
	}{}
)

// runtimeFor: this program for a till's kind of computer, and its file. The
// platform may run on another kind (ARM) than the tills (Intel): the deploy
// builds the tills' one beside its own, go-runtime-<os>-<arch>.
func runtimeFor(system, arch string) (tillRuntime, string) {
	own, path := ownRuntime()
	if system == runtime.GOOS && arch == runtime.GOARCH {
		return own, path
	}
	kind := system + "-" + arch
	if path == "" || !tillKind.MatchString(kind) {
		return tillRuntime{}, ""
	}
	path += "-" + kind
	info, err := os.Stat(path)
	if err != nil {
		return tillRuntime{}, ""
	}
	runtimesMu.Lock()
	defer runtimesMu.Unlock()
	if seen := runtimesSeen[path]; seen.at.Equal(info.ModTime()) && seen.sum.SHA256 != "" {
		return seen.sum, path
	}
	sum, size, err := fileSHA256(path)
	if err != nil {
		return tillRuntime{}, ""
	}
	seen := runtimesSeen[path]
	// Built with this one, from the same code.
	seen.at, seen.sum = info.ModTime(), tillRuntime{SHA256: sum, Size: size, Built: own.Built}
	runtimesSeen[path] = seen
	return seen.sum, path
}

// tillApps (platform): the live version of each of the company's apps, with
// its files and update setting, and this program when the till can run it.
func (core *engineCore) tillApps(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		OS      string      `json:"os"`
		Arch    string      `json:"arch"`
		Program string      `json:"program"`
		Remote  *tillRemote `json:"remote"`
		// NoRemote: this till has no RustDesk any more; its number and password are forgotten.
		NoRemote bool `json:"noRemote"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	settings := map[string]map[string]any{}
	if columns, err := core.tableColumns(ctx, "md_app_update_settings"); err != nil {
		return nil, err
	} else if columns["auto_update"] {
		rows, err := core.database.query(ctx, `SELECT lower(app_api) AS app, auto_update, update_at FROM md_app_update_settings WHERE tenant_id = $1`, link.tenantID)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			settings[rowString(row, "app")] = row
		}
	}
	answer := tillAppsAnswer{TillID: link.tillID, Apps: []tillAppVersion{}}
	for _, pkg := range core.loader.all() {
		if pkg.app.TenantID != link.tenantID {
			continue
		}
		files, err := listVersionFiles(pkg.dir, pkg.stamp)
		if err != nil {
			return nil, err
		}
		version := tillAppVersion{AppID: pkg.app.AppID, AppAPI: pkg.app.AppAPI, Version: pkg.app.Version, AutoUpdate: true, At: "03:00", Files: files}
		if row, ok := settings[strings.ToLower(pkg.app.AppAPI)]; ok {
			version.AutoUpdate, version.At = rowBool(row, "auto_update"), rowString(row, "update_at")
		}
		answer.Apps = append(answer.Apps, version)
	}
	if sum, _ := runtimeFor(body.OS, body.Arch); sum.SHA256 != "" {
		answer.Runtime = &sum
	}
	if body.Program != "" && len(body.Program) <= 40 {
		if _, err := core.database.exec(ctx, `UPDATE go_till_links SET program = $3 WHERE tenant_id = $1 AND till_id = $2 AND program IS DISTINCT FROM $3`,
			link.tenantID, link.tillID, body.Program); err != nil {
			return nil, err
		}
	}
	if body.NoRemote && body.Remote == nil {
		if _, err := core.database.exec(ctx, `UPDATE go_till_links SET remote_id = NULL, remote_secret = NULL, remote_key_id = NULL
WHERE tenant_id = $1 AND till_id = $2 AND remote_id IS NOT NULL`, link.tenantID, link.tillID); err != nil {
			return nil, err
		}
	}
	if body.Remote != nil {
		if err := core.keepTillRemote(ctx, link, *body.Remote); err != nil {
			log.Printf("till: remote control of till %s was not kept: %v", link.tillID, err)
		} else {
			answer.RemoteKept = true
		}
	}
	return answer, nil
}

// tillAppFileAnswer (platform): one file of a live version, or this program.
func (core *engineCore) tillAppFileAnswer(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		AppID   string `json:"appId"`
		Version int64  `json:"version"`
		Path    string `json:"path"`
		Runtime bool   `json:"runtime"`
		OS      string `json:"os"`
		Arch    string `json:"arch"`
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	if body.Runtime {
		if body.OS == "" { // an older till asks only when the platform is of its own kind
			body.OS, body.Arch = runtime.GOOS, runtime.GOARCH
		}
		if _, path := runtimeFor(body.OS, body.Arch); path != "" {
			return tillFile{path}, nil
		}
		return nil, &Error{Code: CodeNotFound, Message: "No program to send"}
	}
	for _, pkg := range core.loader.all() {
		if pkg.app.TenantID != link.tenantID || pkg.app.AppID != body.AppID || pkg.app.Version != body.Version {
			continue
		}
		files, err := listVersionFiles(pkg.dir, pkg.stamp)
		if err != nil {
			return nil, err
		}
		for _, file := range files { // only a file of the list: no ../ anywhere
			if file.Path == body.Path {
				return tillFile{filepath.Join(pkg.dir, filepath.FromSlash(file.Path))}, nil
			}
		}
	}
	return nil, &Error{Code: CodeNotFound, Message: "This file is not in the live version"}
}

// ---- the till's side ----

const (
	tillUpdateEvery  = time.Minute // a check for a new version: a small list, fine on 4G
	tillKeepVersions = 10
)

// updateLoop: check now, then every few minutes, and at once when told.
func (till *tillSync) updateLoop(ctx context.Context) {
	said := ""
	for ctx.Err() == nil {
		err := till.update(ctx)
		if err != nil && err.Error() != said {
			said = err.Error()
			log.Printf("till: update: %s", said)
		} else if err == nil {
			said = ""
		}
		wait := tillEvery(tillUpdateEvery)
		if till.pending() {
			wait = tillEvery(30 * time.Second) // a version waits for its time
		}
		select {
		case <-ctx.Done():
		case <-till.checkApps:
		case <-time.After(wait):
		}
	}
}

func (till *tillSync) pending() bool {
	till.stateMu.Lock()
	defer till.stateMu.Unlock()
	return till.waitingVersions > 0
}

// update: download what is new, then switch what is due.
func (till *tillSync) update(ctx context.Context) error {
	if till.root == "" {
		return nil
	}
	var answer tillAppsAnswer
	question := map[string]any{"os": runtime.GOOS, "arch": runtime.GOARCH, "program": tillProgram()}
	remote := readTillRemote()
	if remote.ID != "" && remote != till.remoteTold {
		question["remote"] = remote
	}
	if remote.ID == "" && noRustDesk() {
		question["noRemote"] = true
	}
	if err := till.ask(ctx, "apps", question, &answer); err != nil {
		return err
	}
	if answer.RemoteKept {
		till.remoteTold = remote
	}
	till.stateMu.Lock()
	now := till.updateNow
	till.updateNow = false
	till.stateMu.Unlock()
	if answer.TillID != "" {
		till.stateMu.Lock()
		till.tillRecord = answer.TillID
		till.stateMu.Unlock()
		_ = keepTillState(ctx, till.database, "till", answer.TillID)
	}
	// The program goes before the app: a new app may need what only the new program can do.
	program := answer.Runtime != nil && wantsRuntime(*answer.Runtime)
	waiting, switched, due := 0, false, map[string]int64{}
	var firstErr error
	keep := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	tenant := till.tenantID()
	if tenant == "" {
		return nil // the first copy has not brought the company yet
	}
	for _, app := range answer.Apps {
		appsDir := filepath.Join(till.root, "tenants", tenant, "apps")
		current := currentVersion(appsDir, app.AppID)
		if current == app.Version {
			keep(till.forgetWaiting(ctx, app.AppID))
			continue
		}
		dir := filepath.Join(appsDir, app.AppID, "versions", strconv.FormatInt(app.Version, 10))
		if err := till.download(ctx, app, current == 0, dir, filepath.Join(appsDir, app.AppID, "versions", strconv.FormatInt(current, 10))); err != nil {
			keep(err)
			continue
		}
		key := fmt.Sprintf("update:%s:%d", app.AppID, app.Version)
		var since time.Time
		if found, err := till.load(ctx, key, &since); err != nil {
			keep(err)
			continue
		} else if !found {
			since = time.Now()
			keep(keepTillState(ctx, till.database, key, since))
		}
		// The first version goes in at once: with none there is nothing to sell with.
		if current != 0 && !now && !(app.AutoUpdate && dueSince(since, app.At, time.Now())) {
			waiting++
			continue
		}
		if program && current != 0 {
			due[app.AppID] = app.Version
			waiting++
			continue
		}
		switched = till.useVersions(map[string]int64{app.AppID: app.Version}) || switched
	}
	till.stateMu.Lock()
	till.waitingVersions = waiting
	till.state.NewVersions, till.state.Getting = waiting, 0
	till.stateMu.Unlock()
	if switched && till.reload != nil {
		keep(till.reload())
	}
	if program {
		keep(till.updateRuntime(ctx, *answer.Runtime, answer.Apps, now, due))
	}
	// Only now may the window open again: never while this program is about to stop.
	till.stateMu.Lock()
	restarting := till.state.Restarting
	if switched && !restarting {
		till.state.Switched++
	}
	till.stateMu.Unlock()
	if switched && !restarting {
		till.stampVersions()
	}
	return firstErr
}

// stampVersions: this program and the versions in use, as one short text.
func (till *tillSync) stampVersions() {
	have, _ := ownRuntime()
	hash := sha256.New()
	fmt.Fprintf(hash, "%s", have.SHA256)
	if tenant := till.tenantID(); till.root != "" && tenant != "" {
		pointers, _ := filepath.Glob(filepath.Join(till.root, "tenants", tenant, "apps", "*", "current.json"))
		slices.Sort(pointers)
		for _, pointer := range pointers {
			content, _ := os.ReadFile(pointer)
			fmt.Fprintf(hash, "|%s", content)
		}
	}
	till.stateMu.Lock()
	till.stamp = hex.EncodeToString(hash.Sum(nil))[:16]
	till.stateMu.Unlock()
}

// tenantID: the company's folder, from the till's copy of md_tenants (it
// holds only its own company).
func (till *tillSync) tenantID() string {
	till.stateMu.Lock()
	known := till.tenant
	till.stateMu.Unlock()
	if known != "" {
		return known
	}
	rows, err := till.database.query(context.Background(), `SELECT id::text AS id FROM md_tenants LIMIT 2`)
	if err != nil || len(rows) != 1 {
		return ""
	}
	known = rowString(rows[0], "id")
	till.stateMu.Lock()
	till.tenant = known
	till.stateMu.Unlock()
	return known
}

// dueSince: has the clock passed the update time (HH:MM, local) since the
// version arrived? A till that was off at that time switches when it is next on.
func dueSince(since time.Time, at string, now time.Time) bool {
	clock, err := time.ParseInLocation("15:04", at, time.Local)
	if err != nil {
		return false
	}
	local := since.In(time.Local)
	next := time.Date(local.Year(), local.Month(), local.Day(), clock.Hour(), clock.Minute(), 0, 0, time.Local)
	if !next.After(local) {
		next = next.AddDate(0, 0, 1)
	}
	return !now.Before(next)
}

func currentVersion(appsDir, appID string) int64 {
	if version, found, err := readCurrentPointer(appsDir, appID); found && err == nil {
		return version
	}
	return 0
}

func writeCurrentPointer(appsDir, appID string, version int64) error {
	path := filepath.Join(appsDir, appID, "current.json")
	temporary := path + ".part"
	if err := os.WriteFile(temporary, []byte(fmt.Sprintf(`{"version":%d}`, version)), 0o644); err != nil {
		return err
	}
	return renameFile(temporary, path)
}

// download: the version's files into dir. A file the old version has with
// the same checksum is copied from it; the rest come from the platform.
// The folder appears only when complete.
func (till *tillSync) download(ctx context.Context, app tillAppVersion, first bool, dir, old string) error {
	if _, err := os.Stat(filepath.Join(dir, "manifest.json")); err == nil {
		return nil
	}
	part := dir + ".part"
	if err := os.MkdirAll(part, 0o755); err != nil {
		return err
	}
	// An app is about a thousand small files: one after the other, each with its
	// trip to the platform, a new till waited for minutes.
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	var (
		group    sync.WaitGroup
		mu       sync.Mutex
		firstErr error
		done     int
	)
	files := make(chan tillAppFile)
	for range tillDownloadsAtOnce {
		group.Add(1)
		go func() {
			defer group.Done()
			for file := range files {
				err := till.downloadFile(ctx, app, file, part, old)
				mu.Lock()
				if err != nil && firstErr == nil {
					firstErr = err
					stop()
				}
				done++
				if first {
					till.stateMu.Lock()
					till.state.Getting = max(1, done*100/len(app.Files))
					till.stateMu.Unlock()
				}
				mu.Unlock()
			}
		}()
	}
	for _, file := range app.Files {
		if ctx.Err() != nil {
			break
		}
		files <- file
	}
	close(files)
	group.Wait()
	if firstErr == nil {
		firstErr = ctx.Err()
	}
	if firstErr != nil {
		return firstErr
	}
	return renameFile(part, dir)
}

const tillDownloadsAtOnce = 8

func (till *tillSync) downloadFile(ctx context.Context, app tillAppVersion, file tillAppFile, part, old string) error {
	if !filepath.IsLocal(filepath.FromSlash(file.Path)) {
		return fmt.Errorf("version %d: bad file name %q", app.Version, file.Path)
	}
	target := filepath.Join(part, filepath.FromSlash(file.Path))
	if sum, _, err := fileSHA256(target); err == nil && sum == file.SHA256 {
		return nil // from an earlier try
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	from := filepath.Join(old, filepath.FromSlash(file.Path))
	if sum, _, err := fileSHA256(from); err == nil && sum == file.SHA256 {
		return copyFile(from, target)
	}
	return till.fetchFile(ctx, map[string]any{"appId": app.AppID, "version": app.Version, "path": file.Path}, target, file.SHA256)
}

func copyFile(from, to string) error {
	source, err := os.Open(from)
	if err != nil {
		return err
	}
	defer source.Close()
	target, err := os.Create(to)
	if err != nil {
		return err
	}
	if _, err := io.Copy(target, source); err != nil {
		target.Close()
		return err
	}
	return target.Close()
}

// fetchFile: one file from the platform, checked before it is kept.
func (till *tillSync) fetchFile(ctx context.Context, body any, target, want string) error {
	encoded, _ := json.Marshal(body)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, till.config.Platform+"/api/go/till-sync/file", strings.NewReader(string(encoded)))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Till "+till.config.Token)
	request.Header.Set("Content-Type", "application/json")
	response, err := till.config.Client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusForbidden || response.StatusCode == http.StatusUnauthorized {
		return errTillBlocked
	}
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("file: HTTP %d", response.StatusCode)
	}
	temporary := target + ".part"
	file, err := os.Create(temporary)
	if err != nil {
		return err
	}
	hash := sha256.New()
	_, err = io.Copy(io.MultiWriter(file, hash), response.Body)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil && hex.EncodeToString(hash.Sum(nil)) != want {
		err = errors.New("a downloaded file does not match; it is tried again later")
	}
	if err != nil {
		os.Remove(temporary)
		return err
	}
	return renameFile(temporary, target)
}

// pruneVersions keeps the newest few versions, and always the one in use.
func pruneVersions(versionsDir string, inUse int64) {
	entries, err := os.ReadDir(versionsDir)
	if err != nil {
		return
	}
	numbers := []int64{}
	for _, entry := range entries {
		if number, err := strconv.ParseInt(entry.Name(), 10, 64); err == nil && entry.IsDir() {
			numbers = append(numbers, number)
		}
	}
	sort.Slice(numbers, func(i, j int) bool { return numbers[i] > numbers[j] })
	for index, number := range numbers {
		if index >= tillKeepVersions && number != inUse {
			os.RemoveAll(filepath.Join(versionsDir, strconv.FormatInt(number, 10)))
		}
	}
}

// forgetWaiting: since when versions of this app waited. A version that is put
// back later waits for the update time again, as a new one does; with its old
// date the till would switch in the middle of the day.
func (till *tillSync) forgetWaiting(ctx context.Context, appID string) error {
	_, err := till.database.exec(ctx, `DELETE FROM till_state WHERE starts_with(key, $1)`, "update:"+appID+":")
	return err
}

// useVersions: the apps run these versions from now on.
func (till *tillSync) useVersions(versions map[string]int64) (switched bool) {
	appsDir := filepath.Join(till.root, "tenants", till.tenantID(), "apps")
	for app, version := range versions {
		if _, err := os.Stat(filepath.Join(appsDir, app, "versions", strconv.FormatInt(version, 10))); err != nil {
			continue // not (or no longer) here: the next check brings it
		}
		if err := writeCurrentPointer(appsDir, app, version); err != nil {
			log.Printf("till: %v", err)
			continue
		}
		log.Printf("till: app %s now uses version %d", app, version)
		switched = true
		if err := till.forgetWaiting(context.Background(), app); err != nil {
			log.Printf("till: %v", err)
		}
		pruneVersions(filepath.Join(appsDir, app, "versions"), version)
	}
	return switched
}

// wantsRuntime: the platform has a newer program for this till, and the
// system here starts it again after it stops (systemd).
func wantsRuntime(want tillRuntime) bool {
	have, path := ownRuntime()
	return path != "" && have.SHA256 != want.SHA256 && os.Getenv("INVOCATION_ID") != "" &&
		(have.Built == 0 || want.Built > have.Built) // a till file may be ahead of the platform
}

// tillStartVersions: app versions the new program uses from its start (takeStartVersions).
const tillStartVersions = "update:at-start"

// updateRuntime: a new program is downloaded beside this one and put in its
// place at the update time of the apps (the earliest that is on); then this
// program stops and the system starts the new one, with the app versions that
// are due.
func (till *tillSync) updateRuntime(ctx context.Context, want tillRuntime, apps []tillAppVersion, now bool, versions map[string]int64) error {
	_, path := ownRuntime()
	next := path + ".new"
	if sum, _, err := fileSHA256(next); err != nil || sum != want.SHA256 {
		if err := till.fetchFile(ctx, map[string]any{"runtime": true, "os": runtime.GOOS, "arch": runtime.GOARCH}, next, want.SHA256); err != nil {
			return err
		}
	}
	if err := os.Chmod(next, 0o755); err != nil {
		return err
	}
	key := "update:runtime:" + want.SHA256
	var since time.Time
	if found, err := till.load(ctx, key, &since); err != nil {
		return err
	} else if !found {
		since = time.Now()
		if err := keepTillState(ctx, till.database, key, since); err != nil {
			return err
		}
	}
	due := now || len(versions) > 0
	for _, app := range apps {
		if app.AutoUpdate && dueSince(since, app.At, time.Now()) {
			due = true
		}
	}
	if !due {
		return nil
	}
	if err := keepTillState(ctx, till.database, tillStartVersions, versions); err != nil {
		return err
	}
	if err := putProgram(next, path); err != nil {
		return err
	}
	till.stateMu.Lock()
	till.state.Restarting = true
	till.stateMu.Unlock()
	log.Printf("till: a new program is in place; starting it")
	go func() {
		time.Sleep(4 * time.Second) // the window has seen it by now
		if StopProgram != nil {
			StopProgram()
			time.Sleep(3 * time.Second) // what is being answered is finished first
			os.Exit(0)
		}
		if self, err := os.FindProcess(os.Getpid()); err == nil && self.Signal(syscall.SIGTERM) == nil {
			time.Sleep(3 * time.Second) // what is being answered is finished first
		}
		os.Exit(0)
	}()
	return nil
}
