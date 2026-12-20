package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// printServer builds the sample package plus a Receipt Print
// Template page and Files rights, in memory mode.
func printServer(t *testing.T) (*Server, Session) {
	t.Helper()
	root := t.TempDir()
	versionDir := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", "1")
	if err := os.MkdirAll(versionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"manifest.json", "ui.json", "functions.json", "data.json", "permissions.json"} {
		content, err := os.ReadFile(filepath.Join("testdata", "sample", name))
		if err != nil {
			t.Fatal(err)
		}
		var decoded map[string]any
		if err := json.Unmarshal(content, &decoded); err != nil {
			t.Fatal(err)
		}
		switch name {
		case "ui.json":
			pages, _ := decoded["pages"].([]any)
			decoded["pages"] = append(pages, map[string]any{
				"apiName": "Receipt", "variant": nil, "variantKey": "Receipt",
				"label": "Receipt", "pageType": "Print Template",
				"layout": map[string]any{"mode": "free-canvas",
					"canvasWidth": 400.0, "canvasHeight": 600.0,
					"canvasFillColor": "#ffffff"},
				"meta": map[string]any{"apiName": "Receipt",
					"pageType": "Print Template", "targetObject": "Product",
					"layoutMode": "free-canvas", "canvasWidth": 400.0,
					"canvasHeight": 600.0, "canvasFillColor": "#ffffff",
					"status": "Active"},
				"components": []any{
					map[string]any{"id": "title", "type": "smart_label",
						"label": "Title", "visible": true,
						"position": map[string]any{"x": 20.0, "y": 20.0, "width": 360.0, "height": 40.0},
						"properties": map[string]any{
							"textSource": "Receipt for {!Product.Name}",
							"fontSize":   20.0, "fontWeight": "700",
							"textAlign": "center"}},
					map[string]any{"id": "price", "type": "smart_label",
						"label": "Price", "visible": "True",
						"position": map[string]any{"x": 20.0, "y": 80.0, "width": 360.0, "height": 40.0},
						"properties": map[string]any{
							"textSource": map[string]any{"kind": "binding",
								"source": "=TEXT(@Product.Price * 2)"}}},
					map[string]any{"id": "company", "type": "smart_label",
						"label": "Company", "visible": true,
						"position": map[string]any{"x": 20.0, "y": 140.0, "width": 360.0, "height": 40.0},
						"properties": map[string]any{
							"textSource": "@ThisTenant.Company.Name"}},
					map[string]any{"id": "hidden", "type": "smart_label",
						"label": "Hidden", "visible": false,
						"properties": map[string]any{"textSource": "SECRET-HIDDEN"}},
				},
			})
		case "permissions.json":
			roles, _ := decoded["roles"].([]any)
			role, _ := roles[0].(map[string]any)
			role["otherResources"] = []any{
				map[string]any{"resource": "Files", "action": "create", "effect": "allow"},
				map[string]any{"resource": "Files", "action": "read", "effect": "allow"},
			}
			objects, _ := role["objects"].(map[string]any)
			product, _ := objects["Product"].(map[string]any)
			product["viewAll"] = true
		}
		encoded, _ := json.Marshal(decoded)
		if err := os.WriteFile(filepath.Join(versionDir, name), encoded, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{
			Users: []MemoryUser{{
				AccessToken: "cashier-access-token-0123456789abcdef",
				TenantID:    "tnt_1", UserID: "user-1", DisplayName: "Cashier",
			}},
			RolesByUser: map[string][]string{"tnt_1/user-1": {"Cashier"}},
			Records: map[string][]Record{
				"tnt_1/Product": {{"Id": "p1", "Name": "Tea", "Price": 2.5}},
				"tnt_1/Company": {{"Id": "c1", "Name": "Acme Ltd"}},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if server.LoadError() != nil {
		t.Fatalf("package did not load: %v", server.LoadError())
	}
	session, err := server.Services().Sessions.ValidateAccessToken(
		context.Background(), "cashier-access-token-0123456789abcdef")
	if err != nil {
		t.Fatal(err)
	}
	return server, session
}

func TestCreatePDFRendersPrintTemplate(t *testing.T) {
	server, session := printServer(t)
	ctx := context.Background()
	fileID, err := server.Services().Documents.CreatePDF(ctx, session, "Receipt", "p1")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(fileID, "asset:") {
		t.Fatalf("file id %q", fileID)
	}
	asset, err := server.core.readMediaAsset(ctx, session,
		strings.TrimPrefix(fileID, "asset:"))
	if err != nil {
		t.Fatal(err)
	}
	pdf := string(asset.content)
	if !strings.HasPrefix(pdf, "%PDF-1.4") || !strings.Contains(pdf, "%%EOF") {
		t.Fatal("not a PDF")
	}
	for _, want := range []string{"Receipt for Tea", "(5)", "Acme Ltd", "/Helvetica-Bold"} {
		if !strings.Contains(pdf, want) {
			t.Fatalf("PDF missing %q", want)
		}
	}
	if strings.Contains(pdf, "SECRET-HIDDEN") {
		t.Fatal("hidden component rendered")
	}
	// Missing template / bad ids copy main errors.
	if _, err := server.Services().Documents.CreatePDF(ctx, session, "Nope", "p1"); err == nil ||
		!strings.Contains(err.Error(), "Published Print Template unavailable") {
		t.Fatalf("missing template err %v", err)
	}
	if _, err := server.Services().Documents.CreatePDF(ctx, session, "bad-name", "p1"); err == nil ||
		!strings.Contains(err.Error(), "Invalid Print Template or record ID") {
		t.Fatalf("bad template err %v", err)
	}
	if _, err := server.Services().Documents.CreatePDF(ctx, session, "Receipt", "missing"); err == nil {
		t.Fatal("missing record must fail")
	}
}

func TestPrintResolveValueAndImage(t *testing.T) {
	server, session := printServer(t)
	ctx := context.Background()
	record := Record{"Name": "Tea", "Price": 2.5}
	company := map[string]Value{"name": "Acme Ltd"}
	cases := map[string]string{
		"@Name":                                   "Tea",
		"@Product.Name":                           "Tea",
		"Total {!Product.Price} thanks":           "Total 2.5 thanks",
		"@ThisTenant.Company.Name":                "Acme Ltd",
		"=IF(@Product.Price > 2, 'big', 'small')": "big",
	}
	for source, want := range cases {
		got, err := server.core.resolvePrintValue(ctx, session, source, record, "Product", company)
		if err != nil || got != want {
			t.Fatalf("resolve %q = %q, %v; want %q", source, got, err, want)
		}
	}
	for source, wantErr := range map[string]string{
		"@Other.Name":              "another object",
		"@Missing":                 "Print field is unavailable: Missing",
		"@ThisTenant.Company.Nope": "Unknown tenant value",
	} {
		if _, err := server.core.resolvePrintValue(ctx, session, source, record, "Product", company); err == nil ||
			!strings.Contains(err.Error(), wantErr) {
			t.Fatalf("resolve %q err %v, want %q", source, err, wantErr)
		}
	}
	// PNG image element embeds as FlateDecode XObject.
	var pngBytes bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{255, 0, 0, 255})
	if err := png.Encode(&pngBytes, img); err != nil {
		t.Fatal(err)
	}
	page := &printPage{targetObject: "Product", layoutMode: "free-canvas",
		canvasWidth: 400, canvasHeight: 600, canvasFill: "#ffffff"}
	elements := []printElement{{x: 20, y: 20, width: 100, height: 100,
		image: &printImage{contentType: "image/png", content: pngBytes.Bytes()}}}
	pdf := string(vectorPDF(page, elements, 1))
	if !strings.Contains(pdf, "/Subtype /Image") || !strings.Contains(pdf, "FlateDecode") {
		t.Fatal("PNG not embedded")
	}
	if _, err := preparePDFImage(&printImage{contentType: "image/webp",
		content: []byte("RIFFxxxxWEBP")}); err == nil ||
		!strings.Contains(err.Error(), "PNG or JPEG") {
		t.Fatalf("webp err %v", err)
	}
}
