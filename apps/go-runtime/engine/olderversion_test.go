package engine

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A till's program starts anew with an update: the page still open on its
// screen belongs to the version before, which is read from disk again.
func TestPageOpenOnTheVersionBeforeGoesOn(t *testing.T) {
	server, root := sampleServer(t)
	const code = "abcdefghijklmnopqrstuvwxyz012345"
	versions := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions")
	for _, folder := range []string{"code", "pages"} {
		if err := os.MkdirAll(filepath.Join(versions, "1", "live", folder), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	files := map[string]string{
		"live.json":                 `{"builds":{"` + code + `":{"page":"till","variant":"Custom","actions":{},"sets":{}}}}`,
		"live/code/" + code + ".js": "export {}",
	}
	copySampleVersion(t, root, "2")
	for name, content := range files {
		if err := os.WriteFile(filepath.Join(versions, "1", name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server.loader = newPackageLoader(root) // the program started again
	if err := server.loader.reload(); err != nil {
		t.Fatal(err)
	}
	pkg := server.loader.currentByAPI("tnt_1", "TILL")
	if pkg.app.Version != 2 || pkg.before != nil {
		t.Fatalf("version %d is served", pkg.app.Version)
	}
	found, page := pkg.liveCode(code)
	if page == nil || found.app.Version != 1 {
		t.Fatal("the page open on version 1 is not known any more")
	}
	// Version 1 is put back while a page of version 2 is open.
	const newer = "zbcdefghijklmnopqrstuvwxyz012345"
	for _, folder := range []string{"code", "pages"} {
		if err := os.MkdirAll(filepath.Join(versions, "2", "live", folder), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for name, content := range files {
		if err := os.WriteFile(filepath.Join(versions, "2", strings.ReplaceAll(name, code, newer)), []byte(strings.ReplaceAll(content, code, newer)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(versions), "current.json"), []byte(`{"version":1}`), 0o644); err != nil {
		t.Fatal(err)
	}
	server.loader = newPackageLoader(root)
	if err := server.loader.reload(); err != nil {
		t.Fatal(err)
	}
	pkg = server.loader.currentByAPI("tnt_1", "TILL")
	if pkg.app.Version != 1 {
		t.Fatalf("version %d is served", pkg.app.Version)
	}
	if found, page := pkg.liveCode(newer); page == nil || found.app.Version != 2 {
		t.Fatal("the page open on version 2 is not known any more")
	}
	for _, id := range []string{"", "../../1", "ZZcdefghijklmnopqrstuvwxyz012345"} {
		if _, page := pkg.liveCode(id); page != nil {
			t.Fatalf("%q was found", id)
		}
	}
}
