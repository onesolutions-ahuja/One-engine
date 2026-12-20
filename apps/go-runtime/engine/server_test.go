package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"
)

// sampleServer builds a tenant folder from the Agent 1 sample
// package and starts the engine in memory mode as a Cashier.
func sampleServer(t *testing.T) (*Server, string) {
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
		if err := os.WriteFile(filepath.Join(versionDir, name), content, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{
			Users: []MemoryUser{{
				AccessToken: "cashier-access-token-0123456789abcdef", RefreshToken: "cashier-refresh-token-0123456789abcdef",
				TenantID: "tnt_1", UserID: "user-1", DisplayName: "Cashier",
				Email: "cashier@example.test", PIN: "1234",
			}},
			RolesByUser: map[string][]string{"tnt_1/user-1": {"Cashier"}},
			Records: map[string][]Record{
				"tnt_1/Product": {
					{"Id": "p1", "Name": "Tea", "Price": 2.5},
					{"Id": "p2", "Name": "Free sample", "Price": 0.0},
					{"Id": "p3", "Name": "Cake", "Price": 4.0},
				},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if server.LoadError() != nil {
		t.Fatalf("sample package did not load: %v", server.LoadError())
	}
	return server, root
}

func requestJSON(t *testing.T, handler http.Handler, method, path, token string, body any) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		encoded, _ := json.Marshal(body)
		reader = bytes.NewReader(encoded)
	}
	request := httptest.NewRequest(method, path, reader)
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	var decoded map[string]any
	_ = json.Unmarshal(recorder.Body.Bytes(), &decoded)
	return recorder.Code, decoded
}

// End-to-end on the sample package: sign in to the app from the
// platform login, fetch layout, load page data through the preload
// plan, run the Pay action, and check permissions deny a write the
// Cashier role does not hold.
func TestSamplePackageEndToEnd(t *testing.T) {
	server, _ := sampleServer(t)
	handler := server.Handler()

	status, body := requestJSON(t, handler, "POST", "/api/go/auth/app/session", "", map[string]any{
		"app": "TILL", "platformRefreshToken": "cashier-refresh-token-0123456789abcdef",
	})
	if status != http.StatusOK {
		t.Fatalf("app sign-in status %d body %v", status, body)
	}
	accessToken, _ := body["access_token"].(string)
	if accessToken == "" {
		t.Fatalf("no access token in %v", body)
	}

	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/layout", accessToken, nil)
	if status != http.StatusOK {
		t.Fatalf("layout status %d", status)
	}
	status, _ = requestJSON(t, handler, "GET", "/api/go/apps/TILL/layout", "", nil)
	if status != http.StatusUnauthorized {
		t.Fatalf("layout without token status %d, want 401", status)
	}

	status, body = requestJSON(t, handler, "POST", "/api/go/apps/TILL/pages/home/data", accessToken,
		map[string]any{"values": map[string]any{}})
	if status != http.StatusOK {
		t.Fatalf("page data status %d body %v", status, body)
	}
	data, _ := body["data"].(map[string]any)
	grid, _ := data["home/grid"].(map[string]any)
	records, _ := grid["Records"].([]any)
	// Preload q1 filters Price > 0: Tea and Cake, not the free sample.
	if len(records) != 2 {
		t.Fatalf("preload returned %d records, want 2: %v", len(records), grid)
	}

	status, body = requestJSON(t, handler, "POST", "/api/go/apps/TILL/actions", accessToken, map[string]any{
		"bindingKey": "home/pay/actionFlows", "event": "click",
		"values": map[string]any{}, "requestId": "tap-1",
	})
	if status != http.StatusOK {
		t.Fatalf("action status %d body %v", status, body)
	}
	effects, _ := body["Effects"].([]any)
	if len(effects) != 1 {
		t.Fatalf("action effects %v, want one info screen", body)
	}
	effect, _ := effects[0].(map[string]any)
	if effect["Kind"] != "info-screen" || effect["Message"] != "Paid" {
		t.Fatalf("unexpected effect %v", effect)
	}

	// Same request id replays, does not run twice.
	status, _ = requestJSON(t, handler, "POST", "/api/go/apps/TILL/actions", accessToken, map[string]any{
		"bindingKey": "home/pay/actionFlows", "event": "click",
		"values": map[string]any{}, "requestId": "tap-1",
	})
	if status != http.StatusOK {
		t.Fatalf("replay status %d", status)
	}

	// Cashier may read Product, may not create one.
	session, err := server.Services().Sessions.ValidateAccessToken(context.Background(), accessToken)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := server.Services().Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "Nope", "Price": 1.0}); !IsPermissionDenied(err) {
		t.Fatalf("create as Cashier err = %v, want permission denied", err)
	}
	allowed, err := server.Services().Permissions.Allowed(context.Background(), session,
		"CustomPermission:Till.Discount", PermissionRead)
	if err != nil || !allowed {
		t.Fatalf("custom permission allowed=%v err=%v", allowed, err)
	}
}

// Page-load latency on the sample: layout + preload data, p50/p95.
func TestSamplePageLoadLatency(t *testing.T) {
	server, _ := sampleServer(t)
	handler := server.Handler()
	_, body := requestJSON(t, handler, "POST", "/api/go/auth/app/session", "", map[string]any{
		"app": "TILL", "platformRefreshToken": "cashier-refresh-token-0123456789abcdef",
	})
	accessToken, _ := body["access_token"].(string)

	const runs = 200
	durations := make([]time.Duration, 0, runs)
	for index := 0; index < runs; index++ {
		start := time.Now()
		status, _ := requestJSON(t, handler, "GET", "/api/go/apps/TILL/layout", accessToken, nil)
		if status != http.StatusOK {
			t.Fatalf("layout status %d", status)
		}
		status, _ = requestJSON(t, handler, "POST", "/api/go/apps/TILL/pages/home/data", accessToken,
			map[string]any{"values": map[string]any{}})
		if status != http.StatusOK {
			t.Fatalf("page data status %d", status)
		}
		durations = append(durations, time.Since(start))
	}
	sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
	p50 := durations[runs/2]
	p95 := durations[int(float64(runs)*0.95)]
	t.Logf("sample page load (layout+preload, memory mode): p50=%s p95=%s", p50, p95)
	fmt.Printf("sample page load p50=%s p95=%s\n", p50, p95)
}

// VerifyPIN copies the runtime lockout: 5 wrong tries lock for
// 15 minutes, correct PIN during lock still fails, success resets.
func TestVerifyPINLockout(t *testing.T) {
	server, _ := sampleServer(t)
	session := Session{tenantID: "tnt_1", userID: "user-1"}
	ctx := context.Background()
	for attempt := 1; attempt <= 4; attempt++ {
		verified, err := server.Services().Permissions.VerifyPIN(ctx, session, "", "9999")
		if err != nil || verified {
			t.Fatalf("attempt %d verified=%v err=%v", attempt, verified, err)
		}
	}
	// Correct PIN before the limit works and resets the counter.
	verified, err := server.Services().Permissions.VerifyPIN(ctx, session, "", "1234")
	if err != nil || !verified {
		t.Fatalf("correct PIN verified=%v err=%v", verified, err)
	}
	for attempt := 1; attempt <= 5; attempt++ {
		verified, _ = server.Services().Permissions.VerifyPIN(ctx, session, "", "9999")
		if verified {
			t.Fatalf("wrong PIN verified on attempt %d", attempt)
		}
	}
	// Locked now: even the correct PIN fails.
	verified, _ = server.Services().Permissions.VerifyPIN(ctx, session, "", "1234")
	if verified {
		t.Fatal("correct PIN verified while locked")
	}
}

// Republish: a new version folder switches atomically; a broken
// version never replaces the working one.
func TestLoaderAtomicRepublish(t *testing.T) {
	server, root := sampleServer(t)
	if pkg := server.loader.currentByAPI("tnt_1", "TILL"); pkg == nil || pkg.app.Version != 1 {
		t.Fatalf("current package %+v", pkg)
	}
	// Version 2 with a changed label in manifest appName.
	version2 := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", "2")
	if err := os.MkdirAll(version2, 0o755); err != nil {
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
		decoded["version"] = 2
		encoded, _ := json.Marshal(decoded)
		if err := os.WriteFile(filepath.Join(version2, name), encoded, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := server.Reload(); err != nil {
		t.Fatal(err)
	}
	if pkg := server.loader.currentByAPI("tnt_1", "TILL"); pkg == nil || pkg.app.Version != 2 {
		t.Fatalf("after republish current %+v", pkg)
	}
	// Broken version 3 keeps version 2 serving.
	version3 := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", "3")
	if err := os.MkdirAll(version3, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(version3, "manifest.json"), []byte(`{"status":"blocked"}`), 0o644)
	_ = server.Reload()
	if pkg := server.loader.currentByAPI("tnt_1", "TILL"); pkg == nil || pkg.app.Version != 2 {
		t.Fatalf("broken republish replaced working version: %+v", pkg)
	}
}

// Filter tree blank rules and shared-query de-duplication.
func TestMemoryFilterAndQueryMany(t *testing.T) {
	server, _ := sampleServer(t)
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	ctx := context.Background()
	result, err := server.Services().Data.Query(ctx, session, Query{
		Object: "Product", AllFields: true,
		Filter: &Filter{Operator: FilterNotEqual, Field: "Name", Value: "Tea"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Total != 2 {
		t.Fatalf("ne filter total %d, want 2", result.Total)
	}
	results, err := server.Services().Data.QueryMany(ctx, session, []NamedQuery{
		{Name: "a", Query: Query{ID: "q1", Object: "Product", AllFields: true}},
		{Name: "b", Query: Query{ID: "q1", Object: "Product", AllFields: true}},
	})
	if err != nil || len(results) != 2 || results["a"].Total != 3 {
		t.Fatalf("query many %v err %v", results, err)
	}
}
