package engine

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Step 2: one shared query in a request runs once; a write
// invalidates.
func TestSharedQueryReuseAndWriteInvalidation(t *testing.T) {
	server, _ := sampleServer(t)
	defer server.Close()
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	ctx := withRequestCache(context.Background())
	query := Query{
		ID: "q1", Object: "Product", AllFields: true,
		Filter: &Filter{Operator: FilterGreater, Field: "Price", Value: float64(0)},
	}
	first, err := server.services.Data.Query(ctx, session, query)
	if err != nil {
		t.Fatal(err)
	}
	second, err := server.services.Data.Query(ctx, session, query)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Records) != 2 || len(second.Records) != 2 {
		t.Fatalf("records %d/%d, want 2/2", len(first.Records), len(second.Records))
	}
	// GETRECORD-style shared read (limit 1) reuses the preload page.
	shared := query
	shared.Limit = 1
	one, err := server.services.Data.Query(ctx, session, shared)
	if err != nil || len(one.Records) != 1 {
		t.Fatalf("shared getrecord %v %v", one, err)
	}
	hits, misses := requestCacheFrom(ctx).stats()
	if misses != 1 || hits != 2 {
		t.Fatalf("cache hits %d misses %d, want 2/1 (one underlying query)", hits, misses)
	}
	// Aggregate reuse.
	aggregate := AggregateQuery{
		ID: "a1", Object: "Product", Function: AggregateCount,
		Criteria: []Criterion{{Field: "Price", Operator: FilterGreater, Value: float64(0)}},
	}
	for range 2 {
		value, err := server.services.Data.Aggregate(ctx, session, aggregate)
		if err != nil || value != 2 {
			t.Fatalf("aggregate %v %v", value, err)
		}
	}
	hits, misses = requestCacheFrom(ctx).stats()
	if misses != 2 || hits != 3 {
		t.Fatalf("cache hits %d misses %d, want 3/2", hits, misses)
	}
	// A write attempt invalidates (Cashier create is denied, but
	// invalidation happens before the permission check).
	_, _ = server.services.Records.Create(ctx, session, "Product",
		map[string]Value{"Name": "New", "Price": 1.0})
	if _, err := server.services.Data.Query(ctx, session, query); err != nil {
		t.Fatal(err)
	}
	_, misses = requestCacheFrom(ctx).stats()
	if misses != 3 {
		t.Fatalf("misses %d after write, want 3 (re-queried)", misses)
	}
	// Different filter values are a different entry.
	other := query
	other.Filter = &Filter{Operator: FilterGreater, Field: "Price", Value: float64(3)}
	if _, err := server.services.Data.Query(ctx, session, other); err != nil {
		t.Fatal(err)
	}
	_, misses = requestCacheFrom(ctx).stats()
	if misses != 4 {
		t.Fatalf("misses %d for new filter, want 4", misses)
	}
}

// Step 3: index hint SQL generation.
func TestIndexHintStatements(t *testing.T) {
	native := &nativeObject{
		tableName: "md_object_0123456789abcdef0123456789abcdef",
		fields: map[string]nativeField{
			"Name":  {columnName: "f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", sqlType: "text"},
			"Price": {columnName: "", sqlType: "numeric"},
		},
	}
	statement, ok := indexStatement(native, indexHint{Object: "Product", Field: "Name"})
	if !ok || !strings.Contains(statement, "(tenant_id, \"f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\")") ||
		!strings.Contains(statement, "CREATE INDEX CONCURRENTLY IF NOT EXISTS go_idx_") {
		t.Fatalf("column index %q %v", statement, ok)
	}
	statement, ok = indexStatement(native, indexHint{Object: "Product", Field: "Price"})
	if !ok || !strings.Contains(statement, "(tenant_id, (extras->>'Price'))") {
		t.Fatalf("extras index %q %v", statement, ok)
	}
	// Relationship hint indexes the first-hop field.
	statement, ok = indexStatement(native, indexHint{
		Object: "Order", Field: "Name", RelationshipPath: []string{"Price", "Name"},
	})
	if !ok || !strings.Contains(statement, "extras->>'Price'") {
		t.Fatalf("relationship index %q %v", statement, ok)
	}
	if _, ok := indexStatement(native, indexHint{Object: "Product", Field: "Name; DROP TABLE x"}); ok {
		t.Fatal("unsafe field produced a statement")
	}
	if indexName(native.tableName, "Name") != indexName(native.tableName, "Name") {
		t.Fatal("index name not deterministic")
	}
	// Memory mode ensure is a no-op with no warnings.
	server, _ := sampleServer(t)
	defer server.Close()
	if warnings := server.core.ensurePackageIndexes(context.Background()); warnings != nil {
		t.Fatalf("memory index warnings %v", warnings)
	}
}

// Step 4: missing named credential fails the version at load.
func TestNamedCredentialLoadValidation(t *testing.T) {
	writePackage := func(t *testing.T, root string) {
		t.Helper()
		versionDir := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", "1")
		if err := os.MkdirAll(versionDir, 0o755); err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"manifest.json", "ui.json", "functions.json", "data.json", "permissions.json"} {
			content, err := os.ReadFile(filepath.Join("testdata", "sample", name))
			if err != nil {
				t.Fatal(err)
			}
			if name == "functions.json" {
				var decoded map[string]any
				if err := json.Unmarshal(content, &decoded); err != nil {
					t.Fatal(err)
				}
				decoded["namedCredentials"] = []any{
					map[string]any{"name": "VendorMail", "usedBy": []any{"home/pay"}},
				}
				content, _ = json.Marshal(decoded)
			}
			if err := os.WriteFile(filepath.Join(versionDir, name), content, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	root := t.TempDir()
	writePackage(t, root)
	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory:     &MemoryConfig{},
	})
	if err != nil {
		t.Fatal(err)
	}
	if server.LoadError() == nil || !strings.Contains(server.LoadError().Error(), "VendorMail") {
		t.Fatalf("load error %v, want missing VendorMail", server.LoadError())
	}
	if server.loader.current("tnt_1", "app_1") != nil {
		t.Fatal("package with missing credential is serving")
	}
	server.Close()

	server, err = NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{Credentials: map[string]MemoryCredential{
			"VendorMail": {BaseURL: "https://example.test", AuthType: "None"},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	if server.LoadError() != nil {
		t.Fatalf("load error with credential present: %v", server.LoadError())
	}
	if server.loader.current("tnt_1", "app_1") == nil {
		t.Fatal("package not serving with credential present")
	}
	// Missing credential at send time is a clear error.
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	_, err = server.services.Credentials.SendMessage(context.Background(), session,
		ChannelEmail, "NoSuchCredential", []string{"a@example.test", "Hi", "Body"}, "key-1")
	if err == nil {
		t.Fatal("send with missing credential succeeded")
	}
	// Resolution by name itself fails clearly.
	if _, err := (&credentialService{core: server.core}).loadByName(
		context.Background(), session, "NoSuchCredential"); err == nil ||
		!strings.Contains(err.Error(), "unavailable") {
		t.Fatalf("loadByName missing credential err %v", err)
	}
}

// Step 5: translation locale resolution.
func TestResolveTranslations(t *testing.T) {
	translations := []translation{
		{APIName: "Hello", Language: "en", Value: "Hello"},
		{APIName: "Hello", Language: "fr", Value: "Bonjour"},
		{APIName: "Hello", Language: "fr-CA", Value: "Allo"},
		{APIName: "Bye", Language: "en", Value: "Bye"},
	}
	if got := resolveTranslations(translations, "fr-CA")["Hello"]; got != "Allo" {
		t.Fatalf("exact %q", got)
	}
	// Main exact-only: no base-language or en fallback, case-sensitive.
	if got := resolveTranslations(translations, "fr-FR"); len(got) != 0 {
		t.Fatalf("base fallback must not happen: %v", got)
	}
	if got := resolveTranslations(translations, "de-DE"); len(got) != 0 {
		t.Fatalf("en fallback must not happen: %v", got)
	}
	if got := resolveTranslations(translations, "fr"); got["Hello"] != "Bonjour" || len(got) != 1 {
		t.Fatalf("exact fr only: %v", got)
	}
	if got := resolveTranslations(translations, "FR"); len(got) != 0 {
		t.Fatalf("case-sensitive: %v", got)
	}
	if got := resolveTranslations(nil, "fr"); len(got) != 0 {
		t.Fatalf("empty %v", got)
	}
}

// Step 6: sliding limiter copies main limits.
func TestSlidingLimiter(t *testing.T) {
	limiter := newSlidingLimiter(guestOpenLimit, rateLimitWindow)
	now := time.Now()
	limiter.now = func() time.Time { return now }
	for range guestOpenLimit {
		if !limiter.allow("1.2.3.4") {
			t.Fatal("within limit refused")
		}
	}
	if limiter.allow("1.2.3.4") {
		t.Fatal("over limit allowed")
	}
	if !limiter.allow("5.6.7.8") {
		t.Fatal("other key refused")
	}
	now = now.Add(61 * time.Second)
	if !limiter.allow("1.2.3.4") {
		t.Fatal("window did not slide")
	}
}

// Step 6: cross-tenant reads never cross, memory mode.
func TestCrossTenantMemoryIsolation(t *testing.T) {
	root := t.TempDir()
	for _, tenant := range []string{"tnt_1", "tnt_2"} {
		versionDir := filepath.Join(root, "tenants", tenant, "apps", "app_1", "versions", "1")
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
			decoded["tenantId"] = tenant
			content, _ = json.Marshal(decoded)
			if err := os.WriteFile(filepath.Join(versionDir, name), content, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{
			RolesByUser: map[string][]string{
				"tnt_1/user-1": {"Cashier"}, "tnt_2/user-2": {"Cashier"},
			},
			Records: map[string][]Record{
				"tnt_1/Product": {{"Id": "p1", "Name": "TenantOneTea", "Price": 2.5}},
				"tnt_2/Product": {{"Id": "p1", "Name": "TenantTwoSecret", "Price": 9.0}},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	if server.LoadError() != nil {
		t.Fatal(server.LoadError())
	}
	ctx := context.Background()
	sessionA := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	result, err := server.services.Data.Query(ctx, sessionA, Query{
		ID: "q1", Object: "Product",
		Fields: []FieldRef{{Field: "Name"}, {Field: "Price"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Records) != 1 || result.Records[0]["Name"] != "TenantOneTea" {
		t.Fatalf("cross-tenant query leak: %v", result.Records)
	}
	record, err := server.services.Records.Get(ctx, sessionA, "Product", "p1")
	if err != nil || record["Name"] != "TenantOneTea" {
		t.Fatalf("cross-tenant get %v %v", record, err)
	}
	value, err := server.services.Data.Aggregate(ctx, sessionA, AggregateQuery{
		Object: "Product", Function: AggregateSum, ValueField: FieldRef{Field: "Price"},
	})
	if err != nil || value != 2.5 {
		t.Fatalf("cross-tenant aggregate %v %v", value, err)
	}
	// Guest link for another tenant's record: memory mode is
	// unavailable, never a link.
	if _, err := server.services.Guests.GuestLink(ctx, sessionA, "TILL", "p1"); err == nil {
		t.Fatal("guest link in memory mode should fail clearly")
	}
}

// Step 6: audit helpers — tracked-field diff selection, memory no-op.
func TestAuditHelpers(t *testing.T) {
	changes := changedFields(
		Record{"Id": "p1", "Name": "Tea", "Price": 2.5, "OwnerId": "u1"},
		map[string]Value{"Id": "p1", "Name": "Coffee", "Price": 2.5, "OwnerId": "u2"},
	)
	fields := map[string]bool{}
	for _, change := range changes {
		fields[change.field] = true
	}
	if fields["Id"] || fields["OwnerId"] || !fields["Name"] || !fields["Price"] {
		t.Fatalf("changed fields %v", fields)
	}
	if auditValueText(nil) != nil || auditValueText("") != nil {
		t.Fatal("blank audit value should be nil")
	}
	server, _ := sampleServer(t)
	defer server.Close()
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	if err := server.core.writeFieldHistory(context.Background(), session, "Product", "p1", changes); err != nil {
		t.Fatalf("memory history should no-op: %v", err)
	}
	if err := server.core.writeLifecycleAudit(context.Background(), session, "Product", "p1", "g1", "delete"); err != nil {
		t.Fatalf("memory lifecycle should no-op: %v", err)
	}
}

// Step 5 endpoint: translations served for the session locale.
func TestTranslationsEndpoint(t *testing.T) {
	server, _ := sampleServer(t)
	defer server.Close()
	status, body := requestJSON(t, server.Handler(), "GET",
		"/api/go/apps/TILL/translations", "cashier-access-token-0123456789abcdef", nil)
	if status != 200 {
		t.Fatalf("translations status %d body %v", status, body)
	}
	if _, ok := body["translations"].(map[string]any); !ok {
		t.Fatalf("translations body %v", body)
	}
}
