package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Package / tenant-media assets for the GO web and shell clients:
//
//	GET /api/go/apps/{app}/assets/{path...}
//
// A page reference the converter packaged arrives as
// assets/<uuid>.<ext> and is served from the package folder. A
// record value (a product photo) still arrives at runtime as
// asset:<uuid> with no extension and may not be in the package at
// all (uploaded after publish, or only referenced by records), so
// the bare uuid — with or without the asset: prefix or an extension
// — resolves through the manifest id -> path mapping first and then
// the tenant's own md_tenant_media_assets row. Auth is the session
// (Bearer header, or ?access_token= for web image loads that cannot
// set headers) plus the same App read packageFor enforces for
// layout; tenant scope comes from the session, never the URL.

var assetUUIDPattern = regexp.MustCompile(
	`(?i)^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.([a-z0-9]{1,8}))?$`)

var assetContentTypePattern = regexp.MustCompile(
	`^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*(;.*)?$`)

// normalizeAssetRequest strips the shapes clients actually send:
// leading slash, a repeated assets/ prefix (base URL already ends
// in assets/), and the asset: prefix of a record value.
func normalizeAssetRequest(raw string) string {
	name := strings.TrimSpace(raw)
	name = strings.TrimPrefix(name, "/")
	for strings.HasPrefix(strings.ToLower(name), "assets/") {
		name = name[len("assets/"):]
	}
	if len(name) > len("asset:") && strings.EqualFold(name[:len("asset:")], "asset:") {
		name = name[len("asset:"):]
	}
	return strings.TrimPrefix(name, "/")
}

// assetUUIDOf returns the lower-case uuid a request names, or ""
// when it names a plain package path instead.
func assetUUIDOf(name string) string {
	match := assetUUIDPattern.FindStringSubmatch(name)
	if match == nil {
		return ""
	}
	return strings.ToLower(match[1])
}

// packageAssetFile resolves a name inside the package assets folder
// only. Anything escaping that folder (../ui.json and friends) is
// refused, where the old assetPath check only kept it in the
// package folder and would happily serve ui.json.
func packageAssetFile(pkg *tenantPackage, name string) (string, bool) {
	assetsDir := filepath.Join(pkg.dir, "assets")
	clean := filepath.Clean("/" + strings.TrimPrefix(name, "/"))
	full := filepath.Join(assetsDir, clean)
	if full != assetsDir &&
		!strings.HasPrefix(full, filepath.Clean(assetsDir)+string(os.PathSeparator)) {
		return "", false
	}
	return full, true
}

// assetContentType picks the served type: the recorded type when it
// is a sane media type, else the file extension, else a sniff of
// the bytes — never a bare octet-stream for a known image.
func assetContentType(recorded, name string, content []byte) string {
	if assetContentTypePattern.MatchString(strings.TrimSpace(recorded)) {
		return strings.TrimSpace(recorded)
	}
	if byExtension := mime.TypeByExtension(strings.ToLower(path.Ext(name))); byExtension != "" {
		return byExtension
	}
	if len(content) > 0 {
		return http.DetectContentType(content)
	}
	return "application/octet-stream"
}

func serveAssetBytes(writer http.ResponseWriter, request *http.Request,
	content []byte, contentType, checksum, cacheControl string) {
	writer.Header().Set("Content-Type", contentType)
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.Header().Set("Content-Disposition", "inline")
	writer.Header().Set("Cache-Control", cacheControl)
	if checksum != "" {
		writer.Header().Set("ETag", `"`+checksum+`"`)
	}
	// ServeContent answers Range and If-None-Match (304) requests.
	http.ServeContent(writer, request, "", time.Time{}, bytes.NewReader(content))
}

func (server *Server) handleAsset(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	name := normalizeAssetRequest(request.PathValue("path"))
	uuid := assetUUIDOf(name)

	// 1. Manifest entry, by id (bare uuid) or by its package path.
	var entry *asset
	for index := range pkg.manifest.Assets {
		candidate := &pkg.manifest.Assets[index]
		candidatePath := normalizeAssetRequest(candidate.Path)
		if (uuid != "" && strings.EqualFold(candidate.ID, uuid)) ||
			candidatePath == name || strings.EqualFold(candidatePath, name) {
			entry = candidate
			break
		}
	}
	fileName := name
	recordedType, checksum := "", ""
	if entry != nil {
		fileName = normalizeAssetRequest(entry.Path)
		recordedType, checksum = entry.ContentType, entry.Checksum
		if uuid == "" {
			uuid = assetUUIDOf(fileName)
		}
	}

	// 2. The package file itself (immutable for this version).
	if filePath, ok := packageAssetFile(pkg, fileName); ok && fileName != "" {
		if content, readErr := os.ReadFile(filePath); readErr == nil {
			if checksum == "" {
				sum := sha256.Sum256(content)
				checksum = hex.EncodeToString(sum[:])
			}
			serveAssetBytes(writer, request, content,
				assetContentType(recordedType, fileName, content), checksum,
				"private, max-age=31536000, immutable")
			return
		} else if entry != nil {
			// Packaged on paper, missing on disk: fall through to
			// the tenant media row instead of a bare 404.
			log.Printf("go-runtime: package asset missing on disk app=%s path=%s err=%v",
				request.PathValue("app"), fileName, readErr)
		}
	}

	// 3. Tenant media by uuid: record images that were never (or
	// not yet) packaged. Tenant scope is the session's.
	if uuid != "" {
		content, contentType, mediaChecksum, found, mediaErr :=
			server.core.tenantMediaAsset(request.Context(), session, uuid)
		if mediaErr != nil {
			writeError(writer, mediaErr)
			return
		}
		if found {
			serveAssetBytes(writer, request, content,
				assetContentType(contentType, name, content), mediaChecksum,
				"private, max-age=86400")
			return
		}
	}

	writeError(writer, ErrNotFound)
}

// tenantMediaAsset reads one md_tenant_media_assets row for the
// session tenant (memory mode: the in-memory media store). The
// caller has already enforced App read; no extra Files permission,
// matching package assets, which serve the same bytes to app
// readers. Integrity is checked against the stored checksum when
// present, as the main runtime's media read does.
func (core *engineCore) tenantMediaAsset(ctx context.Context, session Session, id string) (
	content []byte, contentType, checksum string, found bool, err error) {
	if !core.postgres() {
		if core.memory != nil {
			core.memory.mu.Lock()
			held := core.memory.mediaAssets[session.tenantID+"/"+id]
			core.memory.mu.Unlock()
			if held != nil {
				sum := sha256.Sum256(held.content)
				return held.content, held.contentType, hex.EncodeToString(sum[:]), true, nil
			}
		}
		return nil, "", "", false, nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT name, content_type, byte_size, checksum, content
FROM md_tenant_media_assets WHERE tenant_id = $1 AND id = $2`,
		session.tenantID, id)
	if err != nil {
		return nil, "", "", false, err
	}
	if len(rows) == 0 {
		return nil, "", "", false, nil
	}
	content, _ = rows[0]["content"].([]byte)
	checksum = rowString(rows[0], "checksum")
	if checksum != "" {
		sum := sha256.Sum256(content)
		if hex.EncodeToString(sum[:]) != checksum ||
			(rowInt(rows[0], "byte_size") > 0 && int64(len(content)) != rowInt(rows[0], "byte_size")) {
			return nil, "", "", false, &Error{Code: CodeUnavailable,
				Message: "Media asset integrity check failed"}
		}
	}
	return content, rowString(rows[0], "content_type"), checksum, true, nil
}
