package engine

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The TS app is served from web/: its page is always asked again, its code
// is kept for good, and an old build's file is a plain 404.
func TestWebBuildServesTheTSApp(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "web"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, text := range map[string]string{
		"web/index.html":                 `<base href="/"><script src="app.0123456789abcdef.js"></script>`,
		"web/app.0123456789abcdef.js":    "plain",
		"web/app.0123456789abcdef.js.gz": "zipped",
		"web/build.json":                 `{"version":4}`,
		"functions.json":                 "secret",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server, pkg := &Server{}, &tenantPackage{dir: dir}
	read := func(path, encoding string) *httptest.ResponseRecorder {
		answer, request := httptest.NewRecorder(), httptest.NewRequest("GET", "/shop_go/", nil)
		request.Header.Set("Accept-Encoding", encoding)
		server.serveWebBuild(answer, request, pkg, path, "/shop_go/")
		return answer
	}
	for _, path := range []string{"/", "/pages/till", "/../functions.json", `/..\functions.json`, `/x\..\..\functions.json`, "/C:functions.json"} {
		page := read(path, "gzip")
		if !strings.Contains(page.Body.String(), `<base href="/shop_go/">`) || page.Header().Get("Cache-Control") != "no-cache" {
			t.Fatalf("%s: %v %s", path, page.Header(), page.Body)
		}
	}
	code := read("/app.0123456789abcdef.js", "gzip, br")
	if code.Body.String() != "zipped" || code.Header().Get("Content-Encoding") != "gzip" ||
		!strings.Contains(code.Header().Get("Cache-Control"), "immutable") ||
		!strings.Contains(code.Header().Get("Content-Type"), "javascript") {
		t.Fatalf("%v %s", code.Header(), code.Body)
	}
	if plain := read("/app.0123456789abcdef.js", ""); plain.Body.String() != "plain" {
		t.Fatal(plain.Body)
	}
	if version := read("/build.json", ""); version.Header().Get("Cache-Control") != "no-cache" {
		t.Fatal(version.Header())
	}
	if gone := read("/app.ffffffffffffffff.js", ""); gone.Code != 404 {
		t.Fatalf("an old file answered %d", gone.Code)
	}
}
