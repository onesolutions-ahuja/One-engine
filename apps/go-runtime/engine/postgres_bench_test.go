package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Real-Postgres page-load measurement with the REAL platform SQL:
// schema.sql + core baseline + md_object_access_fast, seeded with a
// Cashier role. No allow-stubbed RBAC functions anywhere; those must
// exist only in tests, and this test no longer needs them. Runs
// only when GO_PUBLISH_TEST_DATABASE_URL points at a throwaway
// database (its public schema is dropped and rebuilt):
//
//	GO_PUBLISH_TEST_DATABASE_URL=postgres://... go test ./engine \
//	  -run TestPostgresPageLoadLatency -count=1 -v
func TestPostgresPageLoadLatency(t *testing.T) {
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

	tenantID := "11111111-1111-4111-8111-111111111111"
	userID := "22222222-2222-4222-8222-222222222222"
	appID := "33333333-3333-4333-8333-333333333333"
	familyID := "44444444-4444-4444-8444-444444444444"
	roleID := "55555555-5555-4555-8555-555555555555"
	setID := "66666666-6666-4666-8666-666666666666"
	refreshToken := "bench-refresh-token-0123456789abcdefghij"

	execScript := func(name, script string) {
		connection, err := pool.Acquire(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer connection.Release()
		results, err := connection.Conn().PgConn().Exec(ctx, script).ReadAll()
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		_ = results
	}
	execScript("reset", `DROP SCHEMA public CASCADE; CREATE SCHEMA public;`)
	for _, path := range []string{
		filepath.Join("..", "..", "server", "src", "system-files", "schema.sql"),
		filepath.Join("..", "..", "server", "src", "system-support", "migrations", "native-storage-compat.sql"),
		filepath.Join("..", "..", "server", "src", "system-support", "migrations", "20261107-core-baseline.sql"),
	} {
		script, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("platform SQL %s: %v", path, err)
		}
		execScript(path, string(script))
	}
	// md_object_access_fast is installed by applySystemMigrations in
	// production (record-access-fast.ts); copy its DDL exactly.
	execScript("md_object_access_fast", `
CREATE OR REPLACE FUNCTION md_object_access_fast(t uuid,u uuid,obj text,act text)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((
  SELECT EXISTS(SELECT 1 FROM md_object_definitions o WHERE o.tenant_id=t AND o.api_name=obj AND o.deleted_at IS NULL)
   AND md_rbac_allowed(t,u,obj,act)
   AND NOT EXISTS(SELECT 1 FROM md_permission_rules pr WHERE pr.tenant_id=t AND pr.resource LIKE 'Record:%')
   AND NOT EXISTS(SELECT 1 FROM md_record_policies rp WHERE rp.tenant_id=t AND rp.object_api=obj
    AND rp.kind='restriction' AND rp.enabled)
   AND NOT EXISTS(SELECT 1 FROM md_field_definitions master WHERE master.tenant_id=t AND master.object_api=obj
    AND master.relationship_type='Master-Detail' AND master.deleted_at IS NULL)
   AND (scope.value IS NULL OR scope.value='all')
   AND (scope.value='all'
    OR md_rbac_allowed(t,u,obj,'modifyAll') OR md_rbac_allowed(t,u,'Record','modifyAll')
    OR (act='read' AND (md_rbac_allowed(t,u,obj,'viewAll') OR md_rbac_allowed(t,u,'Record','viewAll')))
    OR (act='read' AND setting.default_access IN ('Public Read Only','Public Read/Write'))
    OR (act='edit' AND setting.default_access='Public Read/Write'))
  FROM md_users usr
  CROSS JOIN LATERAL (SELECT md_effective_reporting_scope(t,u,obj) AS value) scope
  LEFT JOIN md_sharing_settings setting ON setting.tenant_id=t AND setting.object_api=obj
  WHERE usr.tenant_id=t AND usr.id=u AND usr.enabled AND usr.user_type='internal'
 ),false)
$$;`)

	// App sign-in DDL (app-sign-in-service.ts, copied).
	execScript("app sign-in", `
ALTER TABLE md_sessions ADD COLUMN IF NOT EXISTS app_api text;
ALTER TABLE md_refresh_sessions ADD COLUMN IF NOT EXISTS app_api text;
ALTER TABLE md_refresh_sessions ADD COLUMN IF NOT EXISTS app_signed_in_at timestamptz;
CREATE TABLE IF NOT EXISTS md_app_sign_in_settings(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 expires_after text NOT NULL DEFAULT '1d' CHECK (expires_after IN ('5m','1d','1w','never')),
 updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,app_api));`)

	// App domain DDL (app-domain-service.ts, copied).
	execScript("app domains", `
CREATE TABLE IF NOT EXISTS md_app_domains(
 domain text PRIMARY KEY CHECK (domain=lower(domain)),
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),
 app_api text NOT NULL,
 allow_all_tenants boolean NOT NULL DEFAULT false,
 verification_token text NOT NULL,
 verified_at timestamptz,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,app_api));`)

	// Native metadata tables (native-object-storage.ts DDL, copied).
	execScript("native metadata", `
CREATE TABLE IF NOT EXISTS md_native_objects(
 tenant_id uuid NOT NULL REFERENCES md_tenants(id),object_api text NOT NULL,
 table_name text NOT NULL CHECK(table_name ~ '^md_object_[a-f0-9]{32}$'),
 activated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,object_api));
CREATE TABLE IF NOT EXISTS md_native_fields(
 tenant_id uuid NOT NULL,object_api text NOT NULL,field_api text NOT NULL,
 column_name text CHECK(column_name IS NULL OR column_name ~ '^f_[a-f0-9]{32}$'),
 sql_type text NOT NULL,data_type text NOT NULL,
 PRIMARY KEY(tenant_id,object_api,field_api),
 FOREIGN KEY(tenant_id,object_api) REFERENCES md_native_objects(tenant_id,object_api));`)

	seed := []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO md_tenants (id,slug,name,status) VALUES ($1,'bench','Bench','ACTIVE')`, []any{tenantID}},
		{`INSERT INTO md_users (id,tenant_id,email,password_hash,display_name,time_zone,locale,currency_iso_code)
		  VALUES ($1,$2,'cashier@example.test','x','Cashier','Europe/London','en-GB','GBP')`, []any{userID, tenantID}},
		{`INSERT INTO md_roles (id,tenant_id,api_name,label) VALUES ($1,$2,'Cashier','Cashier')`, []any{roleID, tenantID}},
		{`INSERT INTO md_user_roles (tenant_id,user_id,role_id) VALUES ($1,$2,$3)`, []any{tenantID, userID, roleID}},
		{`INSERT INTO md_permission_sets (id,tenant_id,api_name,label) VALUES ($1,$2,'TillUser','Till User')`, []any{setID, tenantID}},
		{`INSERT INTO md_role_permission_sets (tenant_id,role_id,permission_set_id) VALUES ($1,$2,$3)`, []any{tenantID, roleID, setID}},
		{`INSERT INTO md_permission_rules (tenant_id,permission_set_id,resource,action,effect) VALUES
		  ($1,$2,'App:TILL','read','allow'),($1,$2,'Product','read','allow'),
		  ($1,$2,'Product','viewAll','allow'),($1,$2,'Product.Name','read','allow'),
		  ($1,$2,'Product.Price','read','allow')`, []any{tenantID, setID}},
		{`INSERT INTO md_object_definitions (tenant_id,api_name,label) VALUES ($1,'Product','Product')`, []any{tenantID}},
		{`INSERT INTO md_field_definitions (tenant_id,object_api,api_name,label,data_type) VALUES
		  ($1,'Product','Name','Name','text'),($1,'Product','Price','Price','currency')`, []any{tenantID}},
		{`INSERT INTO md_apps (id,api_name,label) VALUES ($1,'TILL','Till')`, []any{appID}},
		{`INSERT INTO md_app_installations (tenant_id,app_id) VALUES ($1,$2)`, []any{tenantID, appID}},
		{`INSERT INTO md_app_entitlements (tenant_id,app_id,active) VALUES ($1,$2,true)`, []any{tenantID, appID}},
		{`INSERT INTO md_refresh_sessions (tenant_id,user_id,token_hash,expires_at,absolute_expires_at,family_id,last_seen_at)
		  VALUES ($1,$2,$3,now()+interval '30 days',now()+interval '30 days',$4,now())`,
			[]any{tenantID, userID, tokenFingerprint(refreshToken), familyID}},
		{`INSERT INTO md_native_objects (tenant_id,object_api,table_name) VALUES ($1,'Product','md_object_0123456789abcdef0123456789abcdef')`, []any{tenantID}},
		{`INSERT INTO md_native_fields (tenant_id,object_api,field_api,column_name,sql_type,data_type) VALUES
		  ($1,'Product','Name','f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','text','text'),
		  ($1,'Product','Price',NULL,'numeric','currency')`, []any{tenantID}},
		{`CREATE TABLE md_object_0123456789abcdef0123456789abcdef (tenant_id uuid, id uuid,
		  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
		  owner_id uuid, owner_queue_id uuid, record_type_id text, is_clone boolean DEFAULT false,
		  is_deleted boolean DEFAULT false, deleted_at timestamptz, deleted_by uuid,
		  deletion_group_id uuid, deletion_root_id uuid, present_fields text[] DEFAULT '{}',
		  extras jsonb DEFAULT '{}'::jsonb, f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa text,
		  PRIMARY KEY (tenant_id, id))`, nil},
	}
	for _, statement := range seed {
		if _, err := pool.Exec(ctx, statement.sql, statement.args...); err != nil {
			t.Fatalf("seed %.60s: %v", statement.sql, err)
		}
	}
	if _, err := pool.Exec(ctx, `
WITH inserted AS (
  INSERT INTO md_records (tenant_id, object_api, owner_id)
  SELECT $1, 'Product', $2 FROM generate_series(1,100) RETURNING id
)
INSERT INTO md_object_0123456789abcdef0123456789abcdef
  (tenant_id, id, owner_id, present_fields, extras, f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)
SELECT $1, id, $2, ARRAY['Name','Price'],
  jsonb_build_object('Price', 2.50), 'Product ' || row_number() OVER ()
FROM inserted`, tenantID, userID); err != nil {
		t.Fatalf("seed products: %v", err)
	}
	if _, err := pool.Exec(ctx, `ANALYZE`); err != nil {
		t.Fatal(err)
	}

	// Sample package rewritten to the seeded tenant/app ids.
	root := t.TempDir()
	versionDir := filepath.Join(root, "tenants", tenantID, "apps", appID, "versions", "1")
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
		decoded["tenantId"] = tenantID
		decoded["appId"] = appID
		encoded, _ := json.Marshal(decoded)
		if err := os.WriteFile(filepath.Join(versionDir, name), encoded, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server, err := NewServer(ctx, Config{TenantRoot: root, DatabaseURL: databaseURL})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	if server.LoadError() != nil {
		t.Fatalf("package load: %v", server.LoadError())
	}
	handler := server.Handler()
	status, body := requestJSON(t, handler, "POST", "/api/go/auth/app/session", "", map[string]any{
		"app": "TILL", "platformRefreshToken": refreshToken,
	})
	if status != http.StatusOK {
		t.Fatalf("app sign-in status %d body %v", status, body)
	}
	accessToken, _ := body["access_token"].(string)

	// Warm up, then measure layout + preload page data.
	for index := 0; index < 20; index++ {
		requestJSON(t, handler, "GET", "/api/go/apps/TILL/layout", accessToken, nil)
		requestJSON(t, handler, "POST", "/api/go/apps/TILL/pages/home/data", accessToken,
			map[string]any{"values": map[string]any{}})
	}
	const runs = 200
	durations := make([]time.Duration, 0, runs)
	var layoutTotal, dataTotal time.Duration
	var lastBody map[string]any
	for index := 0; index < runs; index++ {
		start := time.Now()
		status, _ := requestJSON(t, handler, "GET", "/api/go/apps/TILL/layout", accessToken, nil)
		if status != http.StatusOK {
			t.Fatalf("layout status %d", status)
		}
		layoutTotal += time.Since(start)
		dataStart := time.Now()
		status, lastBody = requestJSON(t, handler, "POST", "/api/go/apps/TILL/pages/home/data", accessToken,
			map[string]any{"values": map[string]any{}})
		dataTotal += time.Since(dataStart)
		if status != http.StatusOK {
			t.Fatalf("page data status %d body %v", status, lastBody)
		}
		durations = append(durations, time.Since(start))
	}
	data, _ := lastBody["data"].(map[string]any)
	grid, _ := data["home/grid"].(map[string]any)
	if total, _ := grid["Total"].(float64); total != 100 {
		t.Fatalf("preload total %v, want 100: %v", grid["Total"], grid)
	}
	sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
	p50 := durations[runs/2]
	p95 := durations[int(float64(runs)*0.95)]
	t.Logf("Postgres sample page load (layout+preload, 100 products): p50=%s p95=%s layoutAvg=%s dataAvg=%s", p50, p95, layoutTotal/runs, dataTotal/runs)
	fmt.Printf("postgres page load p50=%s p95=%s\n", p50, p95)
}
