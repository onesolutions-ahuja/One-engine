package engine

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Production must fail closed when the real platform SQL functions
// are missing: permission checks and data queries error, they never
// allow. Allow-stubbed RBAC functions exist only in tests/bench,
// never in production code. Runs against an empty schema in the
// throwaway bench database.
func TestPostgresRBACFailsClosedWithoutPlatformFunctions(t *testing.T) {
	databaseURL := os.Getenv("GO_PUBLISH_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("GO_PUBLISH_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, `DROP SCHEMA IF EXISTS go_publish_empty CASCADE; CREATE SCHEMA go_publish_empty;`); err != nil {
		t.Fatal(err)
	}
	emptyURL := databaseURL
	if strings.Contains(emptyURL, "?") {
		emptyURL += "&"
	} else {
		emptyURL += "?"
	}
	emptyURL += "options=-csearch_path%3Dgo_publish_empty"

	server, err := NewServer(ctx, Config{TenantRoot: t.TempDir(), DatabaseURL: emptyURL})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	session := Session{
		tenantID: "11111111-1111-4111-8111-111111111111",
		userID:   "22222222-2222-4222-8222-222222222222",
		appAPI:   "TILL",
	}
	allowed, err := server.Services().Permissions.Allowed(ctx, session, "Product", PermissionRead)
	if err == nil || allowed {
		t.Fatalf("Allowed without platform functions = %v, err %v; want error, never allow", allowed, err)
	}
	if _, err := server.Services().Permissions.AllowedMany(ctx, session, []PermissionCheck{
		{Resource: "Product", Action: PermissionRead},
	}); err == nil {
		t.Fatal("AllowedMany without platform functions returned no error")
	}
	result, err := server.Services().Data.Query(ctx, session, Query{
		ID: "q1", Object: "Product", Fields: []FieldRef{{Field: "Name"}},
	})
	if err == nil {
		t.Fatalf("Query without platform functions returned %d records, want error", len(result.Records))
	}
	if err := server.Services().Permissions.Require(ctx, session, "Product", PermissionRead); err == nil {
		t.Fatal("Require without platform functions returned no error")
	}
}
