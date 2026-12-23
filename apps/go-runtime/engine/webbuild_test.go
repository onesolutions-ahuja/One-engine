package engine

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A new publish is seen at once: the page names its files with the build.
func TestWebBuildNamesItsBuild(t *testing.T) {
	dir := t.TempDir()
	web := filepath.Join(dir, "web", "build", "web")
	if err := os.MkdirAll(web, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, text := range map[string]string{
		"index.html":           `<script src="go_device.js"></script><script src="flutter_bootstrap.js" async></script>`,
		"flutter_bootstrap.js": `_flutter.buildConfig = {"builds":[{"mainJsPath":"main.dart.js"}]};`,
		"main.dart.js":         "1",
	} {
		if err := os.WriteFile(filepath.Join(web, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server, pkg := &Server{}, &tenantPackage{dir: dir}
	read := func(path string) string {
		answer := httptest.NewRecorder()
		server.serveWebBuild(answer, httptest.NewRequest("GET", "/shop_go"+path, nil), pkg, path, "/shop_go/")
		return answer.Body.String()
	}
	page, start := read("/"), read("/flutter_bootstrap.js")
	for _, want := range []string{`src="go_device.js?v=`, `src="flutter_bootstrap.js?v=`} {
		if !strings.Contains(page, want) {
			t.Fatalf("%s not in %s", want, page)
		}
	}
	if !strings.Contains(start, `"mainJsPath":"main.dart.js?v=`) {
		t.Fatal(start)
	}
}
