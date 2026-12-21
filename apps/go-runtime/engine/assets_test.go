package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var pngBytes = []byte("\x89PNG\r\n\x1a\nfake-png-body")
var jpegBytes = []byte("\xff\xd8\xff\xe0fake-jpeg-body")

// asset:<uuid> images load in GO web: packaged files by path, bare
// uuid and asset: prefix; record images missing from the package
// from tenant media; content-type from extension when the manifest
// has none; auth by Bearer or ?access_token=, never anonymous.
func TestHandleAssetShapesAndAuth(t *testing.T) {
	server, _ := sampleServer(t)
	handler := server.Handler()
	_, body := requestJSON(t, handler, "POST", "/api/go/auth/app/session", "", map[string]any{
		"app": "TILL", "platformRefreshToken": "cashier-refresh-token-0123456789abcdef",
	})
	token, _ := body["access_token"].(string)
	if token == "" {
		t.Fatalf("no access token in %v", body)
	}

	packagedID := "123e4567-e89b-42d3-a456-426614174000"
	recordOnlyID := "123e4567-e89b-42d3-a456-426614174001"
	pkg := server.loader.currentByAPI("tnt_1", "TILL")
	if pkg == nil {
		t.Fatal("sample package not loaded")
	}
	assetsDir := filepath.Join(pkg.dir, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assetsDir, packagedID+".png"), pngBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	// Manifest entry with no content type: extension must supply it.
	pkg.manifest.Assets = []asset{
		{ID: packagedID, Path: "assets/" + packagedID + ".png", Name: "logo.png"},
	}
	// Record image that is not in the package at all.
	if server.core.memory.mediaAssets == nil {
		server.core.memory.mediaAssets = map[string]*printImage{}
	}
	server.core.memory.mediaAssets["tnt_1/"+recordOnlyID] =
		&printImage{contentType: "image/jpeg", content: jpegBytes}

	get := func(path, bearer string) *httptest.ResponseRecorder {
		request := httptest.NewRequest("GET", path, nil)
		if bearer != "" {
			request.Header.Set("Authorization", "Bearer "+bearer)
		}
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	base := "/api/go/apps/TILL/assets/"
	for _, path := range []string{
		base + packagedID + ".png",             // packaged path
		base + packagedID,                      // bare uuid, no extension
		base + "asset:" + packagedID,           // record value shape
		base + "assets/" + packagedID + ".png", // repeated prefix
	} {
		recorder := get(path, token)
		if recorder.Code != http.StatusOK {
			t.Fatalf("GET %s status %d body %s", path, recorder.Code, recorder.Body.String())
		}
		if recorder.Body.String() != string(pngBytes) {
			t.Fatalf("GET %s body %q, want the png bytes", path, recorder.Body.String())
		}
		if contentType := recorder.Header().Get("Content-Type"); contentType != "image/png" {
			t.Fatalf("GET %s content-type %q, want image/png", path, contentType)
		}
		if recorder.Header().Get("ETag") == "" {
			t.Fatalf("GET %s has no ETag", path)
		}
	}

	// Tenant-media fallback for an unpackaged record image.
	recorder := get(base+"asset:"+recordOnlyID, token)
	if recorder.Code != http.StatusOK || recorder.Body.String() != string(jpegBytes) {
		t.Fatalf("record image status %d body %q", recorder.Code, recorder.Body.String())
	}
	if contentType := recorder.Header().Get("Content-Type"); contentType != "image/jpeg" {
		t.Fatalf("record image content-type %q, want image/jpeg", contentType)
	}

	// Web image loads that cannot set headers use ?access_token=.
	if recorder := get(base+packagedID+"?access_token="+token, ""); recorder.Code != http.StatusOK {
		t.Fatalf("query-token asset status %d", recorder.Code)
	}
	// Anonymous and bad-token requests stay refused.
	if recorder := get(base+packagedID, ""); recorder.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous asset status %d, want 401", recorder.Code)
	}
	if recorder := get(base+packagedID+"?access_token=nope", ""); recorder.Code != http.StatusUnauthorized {
		t.Fatalf("bad query-token asset status %d, want 401", recorder.Code)
	}
	// Unknown uuid is a clean 404.
	unknown := "123e4567-e89b-42d3-a456-426614174999"
	if recorder := get(base+unknown, token); recorder.Code != http.StatusNotFound {
		t.Fatalf("unknown asset status %d, want 404", recorder.Code)
	}

	// If-None-Match with the served ETag is a 304.
	first := get(base+packagedID, token)
	request := httptest.NewRequest("GET", base+packagedID, nil)
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("If-None-Match", first.Header().Get("ETag"))
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusNotModified {
		t.Fatalf("If-None-Match status %d, want 304", recorder.Code)
	}
}

// The assets folder is the boundary: ../ui.json never serves.
func TestPackageAssetFileTraversal(t *testing.T) {
	pkg := &tenantPackage{dir: filepath.Join("root", "versions", "1")}
	for _, name := range []string{"../ui.json", "../../manifest.json", "sub/../../ui.json", "/../ui.json"} {
		full, ok := packageAssetFile(pkg, name)
		assetsDir := filepath.Join(pkg.dir, "assets")
		if ok && !strings.HasPrefix(full, assetsDir+string(os.PathSeparator)) {
			t.Fatalf("packageAssetFile(%q) = %q escapes the assets folder", name, full)
		}
	}
	if full, ok := packageAssetFile(pkg, "logo.png"); !ok ||
		full != filepath.Join(pkg.dir, "assets", "logo.png") {
		t.Fatalf("packageAssetFile(logo.png) = %q, %v", full, ok)
	}
}

// Postgres tenant-media fallback: tenant-scoped row, stored
// content type, checksum integrity enforced.
func TestTenantMediaAssetPostgres(t *testing.T) {
	sum := sha256.Sum256(jpegBytes)
	core := &engineCore{database: &fakeQuerier{rows: []map[string]any{{
		"name": "photo.jpg", "content_type": "image/jpeg",
		"byte_size": int64(len(jpegBytes)), "checksum": hex.EncodeToString(sum[:]),
		"content": jpegBytes,
	}}}}
	content, contentType, checksum, found, err := core.tenantMediaAsset(
		context.Background(), Session{tenantID: "tnt_1"}, "123e4567-e89b-42d3-a456-426614174001")
	if err != nil || !found || string(content) != string(jpegBytes) ||
		contentType != "image/jpeg" || checksum != hex.EncodeToString(sum[:]) {
		t.Fatalf("tenantMediaAsset = %q %q %q found=%v err=%v",
			content, contentType, checksum, found, err)
	}

	core.database = &fakeQuerier{rows: []map[string]any{{
		"name": "photo.jpg", "content_type": "image/jpeg",
		"byte_size": int64(len(jpegBytes)), "checksum": strings.Repeat("0", 64),
		"content": jpegBytes,
	}}}
	if _, _, _, _, err := core.tenantMediaAsset(
		context.Background(), Session{tenantID: "tnt_1"}, "123e4567-e89b-42d3-a456-426614174001",
	); err == nil {
		t.Fatal("checksum mismatch served anyway")
	}

	core.database = &fakeQuerier{rows: nil}
	if _, _, _, found, err := core.tenantMediaAsset(
		context.Background(), Session{tenantID: "tnt_1"}, "123e4567-e89b-42d3-a456-426614174001",
	); err != nil || found {
		t.Fatalf("missing media found=%v err=%v, want not found", found, err)
	}
}
