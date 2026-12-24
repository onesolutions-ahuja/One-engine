package engine

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// copySampleVersion writes the sample package as another version.
func copySampleVersion(t *testing.T, root string, version string) {
	t.Helper()
	versionDir := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", version)
	if err := os.MkdirAll(versionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"manifest.json", "ui.json", "functions.json", "data.json", "permissions.json"} {
		content, err := os.ReadFile(filepath.Join("testdata", "sample", name))
		if err != nil {
			t.Fatal(err)
		}
		content = []byte(strings.ReplaceAll(string(content), `"version": 1`, `"version": `+version))
		if err := os.WriteFile(filepath.Join(versionDir, name), content, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func writePointer(t *testing.T, root, body string) {
	t.Helper()
	path := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "current.json")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestCurrentPointerRollback(t *testing.T) {
	server, root := sampleServer(t)
	copySampleVersion(t, root, "2")
	if err := server.Reload(); err != nil {
		t.Fatal(err)
	}
	if got := server.loader.currentByAPI("tnt_1", "TILL").app.Version; got != 2 {
		t.Fatalf("no pointer: want highest version 2, got %d", got)
	}
	// Instant rollback: flip pointer to 1.
	writePointer(t, root, `{"version":1}`)
	if err := server.Reload(); err != nil {
		t.Fatal(err)
	}
	if got := server.loader.currentByAPI("tnt_1", "TILL").app.Version; got != 1 {
		t.Fatalf("pointer rollback: want 1, got %d", got)
	}
	// Invalid pointer keeps last good version serving.
	writePointer(t, root, `{"version":99}`)
	_ = server.Reload()
	if got := server.loader.currentByAPI("tnt_1", "TILL").app.Version; got != 1 {
		t.Fatalf("bad pointer: want last good 1, got %d", got)
	}
}

// A reload keeps what did not change on disk, reads what did, and a quick
// start leaves the older versions for later.
func TestReloadReadsOnlyChangedVersions(t *testing.T) {
	server, root := sampleServer(t)
	first := server.loader.currentByAPI("tnt_1", "TILL")
	copySampleVersion(t, root, "2")
	if err := server.Reload(); err != nil {
		t.Fatal(err)
	}
	second := server.loader.currentByAPI("tnt_1", "TILL")
	if second.app.Version != 2 || server.loader.version(first.app) != first {
		t.Fatalf("version 1 was read again, or 2 is not served: %d", second.app.Version)
	}
	copySampleVersion(t, root, "2") // written again
	path := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", "2", "ui.json")
	later := time.Now().Add(time.Minute)
	if err := os.Chtimes(path, later, later); err != nil {
		t.Fatal(err)
	}
	if err := server.Reload(); err != nil {
		t.Fatal(err)
	}
	if server.loader.currentByAPI("tnt_1", "TILL") == second {
		t.Fatal("a changed version was not read again")
	}
	// Ten versions on disk: the served one in memory, plus the one served
	// just before it while screens may still be open on it.
	fresh := newPackageLoader(root)
	for version := 3; version <= 10; version++ {
		copySampleVersion(t, root, strconv.Itoa(version))
		if err := fresh.reload(); err != nil {
			t.Fatal(err)
		}
		if err := fresh.reload(); err != nil {
			t.Fatal(err)
		}
		want := 2
		if version == 3 {
			want = 1
		}
		if got := len(fresh.snapshot.Load().versions); got != want {
			t.Fatalf("version %d: %d versions in memory, want %d", version, got, want)
		}
	}
	writePointer(t, root, `{"version": 5}`)
	if err := fresh.reload(); err != nil {
		t.Fatal(err)
	}
	if got := fresh.currentByAPI("tnt_1", "TILL").app.Version; got != 5 {
		t.Fatalf("going back serves version %d, want 5", got)
	}
}

func TestInternalReloadSecret(t *testing.T) {
	server, _ := sampleServer(t)
	handler := server.Handler()
	request := httptest.NewRequest("POST", "/internal/reload", nil)
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("no secret set: want 404, got %d", recorder.Code)
	}
	t.Setenv("GO_RELOAD_SECRET", "test-secret")
	request = httptest.NewRequest("POST", "/internal/reload", nil)
	request.Header.Set("X-Go-Reload-Secret", "wrong")
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("wrong secret: want 404, got %d", recorder.Code)
	}
	request = httptest.NewRequest("POST", "/internal/reload", nil)
	request.Header.Set("X-Go-Reload-Secret", "test-secret")
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("right secret: want 200, got %d", recorder.Code)
	}
}

func TestListAppsGoLabel(t *testing.T) {
	server, _ := sampleServer(t)
	session, err := server.services.Sessions.ValidateAccessToken(
		context.Background(), "cashier-access-token-0123456789abcdef")
	if err != nil {
		t.Fatal(err)
	}
	apps, err := server.services.Sessions.ListApps(context.Background(), session)
	if err != nil {
		t.Fatal(err)
	}
	var labels []string
	for _, app := range apps {
		labels = append(labels, app.Label)
		if app.Go && (app.Label != "Till App (GO)" || app.Version != 1) {
			t.Fatalf("bad GO summary: %+v", app)
		}
	}
	joined := strings.Join(labels, "|")
	if !strings.Contains(joined, "Till App") || !strings.Contains(joined, "Till App (GO)") {
		t.Fatalf("want current + GO labels, got %v", labels)
	}
}

func TestWebPlatformHost404AndHashedNames(t *testing.T) {
	server, _ := sampleServer(t)
	request := httptest.NewRequest("GET", "/", nil)
	request.Host = "unesolutions.co.uk"
	recorder := httptest.NewRecorder()
	server.Handler().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("platform host: want 404, got %d", recorder.Code)
	}
	if !hashedAssetName("main.a1b2c3d4.js") || hashedAssetName("main.js") {
		t.Fatal("hashed asset detection wrong")
	}
}
