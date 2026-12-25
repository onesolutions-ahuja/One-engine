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
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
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
}

type tillAppsAnswer struct {
	TillID  string           `json:"tillId"` // the till (Named Device) this is
	Apps    []tillAppVersion `json:"apps"`
	Runtime *tillRuntime     `json:"runtime,omitempty"`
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
			runtimeSum.sum, runtimeSum.path = tillRuntime{SHA256: sum, Size: size}, path
		}
	})
	return runtimeSum.sum, runtimeSum.path
}

// tillApps (platform): the live version of each of the company's apps, with
// its files and update setting, and this program when the till can run it.
func (core *engineCore) tillApps(ctx context.Context, link tillLink, request *http.Request) (any, error) {
	var body struct {
		OS   string `json:"os"`
		Arch string `json:"arch"`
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
	if body.OS == runtime.GOOS && body.Arch == runtime.GOARCH {
		if sum, _ := ownRuntime(); sum.SHA256 != "" {
			answer.Runtime = &sum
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
	}
	if err := readTillJSON(request, &body); err != nil {
		return nil, err
	}
	if body.Runtime {
		if _, path := ownRuntime(); path != "" {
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
		wait := tillUpdateEvery
		if till.pending() {
			wait = 30 * time.Second // a version waits for its time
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
	if err := till.ask(ctx, "apps", map[string]string{"os": runtime.GOOS, "arch": runtime.GOARCH}, &answer); err != nil {
		return err
	}
	if answer.TillID != "" {
		till.stateMu.Lock()
		till.tillRecord = answer.TillID
		till.stateMu.Unlock()
		_ = keepTillState(ctx, till.database, "till", answer.TillID)
	}
	waiting, switched := 0, false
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
			continue
		}
		dir := filepath.Join(appsDir, app.AppID, "versions", strconv.FormatInt(app.Version, 10))
		if err := till.download(ctx, app, dir, filepath.Join(appsDir, app.AppID, "versions", strconv.FormatInt(current, 10))); err != nil {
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
		if current != 0 && !(app.AutoUpdate && dueSince(since, app.At, time.Now())) {
			waiting++
			continue
		}
		if err := writeCurrentPointer(appsDir, app.AppID, app.Version); err != nil {
			keep(err)
			continue
		}
		log.Printf("till: %s now uses version %d", app.AppAPI, app.Version)
		switched = true
		pruneVersions(filepath.Join(appsDir, app.AppID, "versions"), app.Version)
	}
	till.stateMu.Lock()
	till.waitingVersions = waiting
	till.state.NewVersions = waiting
	if switched {
		till.state.Switched++
	}
	till.stateMu.Unlock()
	if switched && till.reload != nil {
		keep(till.reload())
	}
	if answer.Runtime != nil {
		keep(till.updateRuntime(ctx, *answer.Runtime, answer.Apps))
	}
	return firstErr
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
	return os.Rename(temporary, path)
}

// download: the version's files into dir. A file the old version has with
// the same checksum is copied from it; the rest come from the platform.
// The folder appears only when complete.
func (till *tillSync) download(ctx context.Context, app tillAppVersion, dir, old string) error {
	if _, err := os.Stat(filepath.Join(dir, "manifest.json")); err == nil {
		return nil
	}
	part := dir + ".part"
	if err := os.MkdirAll(part, 0o755); err != nil {
		return err
	}
	for _, file := range app.Files {
		if !filepath.IsLocal(filepath.FromSlash(file.Path)) {
			return fmt.Errorf("version %d: bad file name %q", app.Version, file.Path)
		}
		target := filepath.Join(part, filepath.FromSlash(file.Path))
		if sum, _, err := fileSHA256(target); err == nil && sum == file.SHA256 {
			continue // from an earlier try
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		from := filepath.Join(old, filepath.FromSlash(file.Path))
		if sum, _, err := fileSHA256(from); err == nil && sum == file.SHA256 {
			if err := copyFile(from, target); err != nil {
				return err
			}
			continue
		}
		body := map[string]any{"appId": app.AppID, "version": app.Version, "path": file.Path}
		if err := till.fetchFile(ctx, body, target, file.SHA256); err != nil {
			return err
		}
	}
	return os.Rename(part, dir)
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
	return os.Rename(temporary, target)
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

// updateRuntime: a new program is downloaded beside this one and put in its
// place at the update time of the apps (the earliest that is on); then this
// program stops and the system starts the new one. Only under systemd, which
// starts it again.
func (till *tillSync) updateRuntime(ctx context.Context, want tillRuntime, apps []tillAppVersion) error {
	have, path := ownRuntime()
	if path == "" || have.SHA256 == want.SHA256 || os.Getenv("INVOCATION_ID") == "" {
		return nil
	}
	next := path + ".new"
	if sum, _, err := fileSHA256(next); err != nil || sum != want.SHA256 {
		if err := till.fetchFile(ctx, map[string]any{"runtime": true}, next, want.SHA256); err != nil {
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
	due := false
	for _, app := range apps {
		if app.AutoUpdate && dueSince(since, app.At, time.Now()) {
			due = true
		}
	}
	if !due {
		return nil
	}
	if err := os.Rename(next, path); err != nil {
		return err
	}
	log.Printf("till: a new program is in place; starting it")
	go func() {
		time.Sleep(time.Second)
		os.Exit(0)
	}()
	return nil
}
