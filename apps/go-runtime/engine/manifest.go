package engine

import (
	"net/http"
	"sort"
	"strconv"
	"strings"
)

// App manifest for the Flutter shell: everything it needs to start
// (or decide its offline cache is stale) in one small answer,
// without fetching the whole layout. Session required and App read
// enforced exactly like layout; no tenant id, no secrets, no
// credential names.
//
//	GET /api/go/apps/{app}/manifest
//	{app, appId, name, version, status, homePage,
//	 pages:[{apiName,label,pageType,variants:[variantKey]}],
//	 locale, timeZone, currency, translations:{apiName:value},
//	 permissionsFingerprint,
//	 assets:[{id,path,name,contentType,checksum,byteSize,url}],
//	 layoutUrl, translationsUrl, reportsUrl}
func (server *Server) handleManifest(writer http.ResponseWriter, request *http.Request, session Session) {
	appAPI := request.PathValue("app")
	pkg, err := server.packageFor(request.Context(), session, appAPI)
	if err != nil {
		writeError(writer, err)
		return
	}
	writer.Header().Set("X-Go-Publish-Version", strconv.FormatInt(pkg.app.Version, 10))
	locale := session.Locale()

	type manifestPage struct {
		APIName  string   `json:"apiName"`
		Label    string   `json:"label"`
		PageType string   `json:"pageType"`
		Variants []string `json:"variants"`
	}
	pagesByName := map[string]*manifestPage{}
	var pageOrder []string
	for _, page := range pkg.ui.Pages {
		entry := pagesByName[page.APIName]
		if entry == nil {
			entry = &manifestPage{APIName: page.APIName, Label: page.Label,
				PageType: page.PageType, Variants: []string{}}
			pagesByName[page.APIName] = entry
			pageOrder = append(pageOrder, page.APIName)
		}
		if entry.Label == "" {
			entry.Label = page.Label
		}
		if entry.PageType == "" {
			entry.PageType = page.PageType
		}
		variant := page.VariantKey
		if variant == "" && page.Variant != nil {
			variant = *page.Variant
		}
		if variant == "" {
			variant = page.APIName
		}
		seen := false
		for _, held := range entry.Variants {
			if held == variant {
				seen = true
			}
		}
		if !seen {
			entry.Variants = append(entry.Variants, variant)
		}
	}
	// Manifest page list fills anything ui.json pages missed.
	for _, name := range pkg.manifest.Pages {
		if pagesByName[name] == nil {
			pagesByName[name] = &manifestPage{APIName: name, Variants: []string{name}}
			pageOrder = append(pageOrder, name)
		}
	}
	pages := make([]manifestPage, 0, len(pageOrder))
	for _, name := range pageOrder {
		pages = append(pages, *pagesByName[name])
	}

	assets := make([]map[string]any, 0, len(pkg.manifest.Assets))
	for _, asset := range pkg.manifest.Assets {
		path := strings.TrimPrefix(asset.Path, "assets/")
		assets = append(assets, map[string]any{
			"id": asset.ID, "path": asset.Path, "name": asset.Name,
			"contentType": asset.ContentType, "checksum": asset.Checksum,
			"byteSize": asset.ByteSize,
			"url":      "/api/go/apps/" + appAPI + "/assets/" + path,
		})
	}
	sort.Slice(assets, func(i, j int) bool {
		return assets[i]["path"].(string) < assets[j]["path"].(string)
	})

	name := pkg.manifest.AppName
	if name == "" {
		name = appAPI
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"app": appAPI, "appId": pkg.app.AppID, "name": name,
		"version": pkg.app.Version, "status": pkg.manifest.Status,
		"homePage": pkg.homePage(), "pages": pages,
		"locale": locale, "timeZone": session.TimeZone(),
		"currency":     session.CurrencyISOCode(),
		"translations": resolveTranslations(pkg.ui.Translations, locale),
		// Offline caches clear when permissions change.
		"permissionsFingerprint": server.core.permissionsFingerprint(request.Context(), session),
		"assets":                 assets,
		"layoutUrl":              "/api/go/apps/" + appAPI + "/layout",
		"translationsUrl":        "/api/go/apps/" + appAPI + "/translations",
		"reportsUrl":             "/api/go/apps/" + appAPI + "/reports",
	})
}
