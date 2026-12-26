package engine

import (
	"os"
	"path/filepath"
	"testing"
)

// The till pairs its own second screen with the app's customer display page.
func TestPairDisplayPage(t *testing.T) {
	dir := t.TempDir()
	pkg := &tenantPackage{dir: dir}
	pkg.ui.Pages = []uiPage{{APIName: "home"}, {APIName: "smart_till_customer_display"}}
	// No PAIRDISPLAY in the app: the page named as a customer display.
	if got := pkg.pairDisplayPage(); got != "smart_till_customer_display" {
		t.Fatalf("by name: %q", got)
	}
	// The shared UI names PAIRDISPLAY too: it never counts.
	if err := os.MkdirAll(filepath.Join(dir, "web"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "web", "a.js"), []byte(`{name:"PAIRDISPLAY",parameters:["home"]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := pkg.pairDisplayPage(); got != "smart_till_customer_display" {
		t.Fatalf("web counted: %q", got)
	}
	// The page the app's own PAIRDISPLAY shows, in page code or steps.
	for _, text := range []string{`await $.ui("PAIRDISPLAY", "Home");`, `{"op":"PAIRDISPLAY","object":"home"}`, `PAIRDISPLAY(home)`} {
		if err := os.WriteFile(filepath.Join(dir, "functions.json"), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := pkg.pairDisplayPage(); got != "home" {
			t.Fatalf("%s: %q", text, got)
		}
	}
}
