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

// Real-Postgres page-load measurement. Runs only when
// GO_PUBLISH_TEST_DATABASE_URL points at a throwaway database:
//
//	GO_PUBLISH_TEST_DATABASE_URL=postgres://... go test ./engine \
//	  -run TestPostgresPageLoadLatency -count=1 -v
//
// It creates the minimal platform tables and functions the engine
// calls (RBAC/access functions return allow; the real ones live in
// platform SQL), seeds the sample app with 100 products, then
// measures layout + preload page data over HTTP.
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
	refreshToken := "bench-refresh-token-0123456789abcdefghij"

	schema := `
DROP TABLE IF EXISTS md_sessions, md_refresh_sessions, md_security_events,
  md_session_staff, md_session_policies, md_tenant_mfa_policies,
  md_user_mfa_secrets, md_webauthn_credentials, md_password_policies,
  md_user_profiles, md_profiles, md_users, md_tenants, md_apps,
  md_app_installations, md_app_entitlements, md_tenant_app_metadata,
  md_app_sign_in_settings, md_native_objects, md_native_fields,
  md_records, md_object_0123456789abcdef0123456789abcdef, md_app_domains, md_tenant_domains CASCADE;
CREATE TABLE md_tenants (id uuid PRIMARY KEY, status text, name text);
CREATE TABLE md_users (id uuid PRIMARY KEY, tenant_id uuid, email text,
  display_name text, enabled boolean DEFAULT true, locked_until timestamptz,
  password_changed_at timestamptz DEFAULT now(), time_zone text, locale text,
  currency_iso_code text, reports_to_user_id uuid, landing_app_api text,
  till_pin_hash text, till_pin_failures int DEFAULT 0, till_pin_locked_until timestamptz);
CREATE TABLE md_profiles (tenant_id uuid, id uuid, api_name text, label text);
CREATE TABLE md_user_profiles (tenant_id uuid, user_id uuid, profile_id uuid);
CREATE TABLE md_session_policies (tenant_id uuid PRIMARY KEY, access_minutes int DEFAULT 60,
  refresh_minutes int DEFAULT 43200, idle_minutes int DEFAULT 60, require_mfa boolean DEFAULT false);
CREATE TABLE md_tenant_mfa_policies (tenant_id uuid PRIMARY KEY, mode text DEFAULT 'Off');
CREATE TABLE md_user_mfa_secrets (tenant_id uuid, user_id uuid);
CREATE TABLE md_webauthn_credentials (tenant_id uuid, user_id uuid);
CREATE TABLE md_password_policies (tenant_id uuid PRIMARY KEY, max_age_days int DEFAULT 0);
CREATE TABLE md_sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid,
  user_id uuid, token_hash text, expires_at timestamptz, revoked_at timestamptz,
  mfa_verified boolean DEFAULT false, source_ip inet, family_id uuid, app_api text,
  last_seen_at timestamptz DEFAULT now());
CREATE TABLE md_refresh_sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid,
  user_id uuid, token_hash text, expires_at timestamptz, revoked_at timestamptz,
  mfa_verified boolean DEFAULT false, absolute_expires_at timestamptz, source_ip inet,
  family_id uuid, app_api text, app_signed_in_at timestamptz,
  last_seen_at timestamptz DEFAULT now());
CREATE TABLE md_security_events (tenant_id uuid, actor_user_id uuid, subject_user_id uuid,
  action text, details jsonb);
CREATE TABLE md_session_staff (tenant_id uuid, family_id uuid, staff_member_id uuid, staff_name text);
CREATE TABLE md_apps (id uuid PRIMARY KEY, api_name text, label text, enabled boolean DEFAULT true,
  app_type text DEFAULT 'Application', tenant_owner_id uuid);
CREATE TABLE md_app_installations (app_id uuid, tenant_id uuid);
CREATE TABLE md_app_entitlements (app_id uuid, tenant_id uuid, active boolean DEFAULT true, expires_at timestamptz);
CREATE TABLE md_tenant_app_metadata (app_id uuid, tenant_id uuid, api_name text, label text);
CREATE TABLE md_app_sign_in_settings (tenant_id uuid, app_api text, expires_after text DEFAULT '1d',
  PRIMARY KEY (tenant_id, app_api));
CREATE TABLE md_native_objects (tenant_id uuid, object_api text, table_name text,
  PRIMARY KEY (tenant_id, object_api));
CREATE TABLE md_native_fields (tenant_id uuid, object_api text, field_api text,
  column_name text, sql_type text, data_type text,
  PRIMARY KEY (tenant_id, object_api, field_api));
CREATE TABLE md_records (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid,
  object_api text, record_type_id text, owner_id uuid, owner_queue_id uuid,
  is_clone boolean DEFAULT false, is_deleted boolean DEFAULT false,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
  deleted_at timestamptz, deleted_by uuid, deletion_group_id uuid, deletion_root_id uuid);
CREATE TABLE md_object_0123456789abcdef0123456789abcdef (tenant_id uuid, id uuid,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
  owner_id uuid, owner_queue_id uuid, record_type_id text, is_clone boolean DEFAULT false,
  is_deleted boolean DEFAULT false, deleted_at timestamptz, deleted_by uuid,
  deletion_group_id uuid, deletion_root_id uuid, present_fields text[] DEFAULT '{}',
  extras jsonb DEFAULT '{}'::jsonb, f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa text,
  PRIMARY KEY (tenant_id, id));
CREATE TABLE md_app_domains (domain text PRIMARY KEY, tenant_id uuid, app_api text,
  allow_all_tenants boolean DEFAULT false, verified_at timestamptz);
CREATE TABLE md_tenant_domains (domain text PRIMARY KEY, tenant_id uuid);
CREATE INDEX ON md_sessions (token_hash);
CREATE INDEX ON md_refresh_sessions (token_hash);
CREATE INDEX ON md_refresh_sessions (tenant_id, family_id);
CREATE INDEX ON md_records (tenant_id, object_api);
CREATE INDEX ON md_users (tenant_id, id);
CREATE OR REPLACE FUNCTION md_user_licensed(uuid, uuid) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
CREATE OR REPLACE FUNCTION md_login_boundary_allowed(uuid, uuid, inet) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
CREATE OR REPLACE FUNCTION md_oauth_token_allowed(uuid, uuid, text, text, text) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
CREATE OR REPLACE FUNCTION md_oauth_refresh_allowed(text, uuid) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
CREATE OR REPLACE FUNCTION md_rbac_decision(uuid, uuid, text, text)
  RETURNS TABLE(allow_granted boolean, deny_granted boolean) AS $$ SELECT true, false $$ LANGUAGE sql;
CREATE OR REPLACE FUNCTION md_rbac_allowed(uuid, uuid, text, text) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
CREATE OR REPLACE FUNCTION md_object_access_fast(uuid, uuid, text, text) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
CREATE OR REPLACE FUNCTION md_record_access(uuid, uuid, uuid, text) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
`
	if _, err := pool.Exec(ctx, schema); err != nil {
		t.Fatalf("schema: %v", err)
	}
	seed := []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO md_tenants VALUES ($1,'ACTIVE','Bench')`, []any{tenantID}},
		{`INSERT INTO md_users (id,tenant_id,email,display_name,time_zone,locale,currency_iso_code)
		  VALUES ($1,$2,'cashier@example.test','Cashier','Europe/London','en-GB','GBP')`, []any{userID, tenantID}},
		{`INSERT INTO md_apps (id,api_name,label) VALUES ($1,'TILL','Till')`, []any{appID}},
		{`INSERT INTO md_app_installations VALUES ($1,$2)`, []any{appID, tenantID}},
		{`INSERT INTO md_app_entitlements (app_id,tenant_id) VALUES ($1,$2)`, []any{appID, tenantID}},
		{`INSERT INTO md_refresh_sessions (tenant_id,user_id,token_hash,expires_at,absolute_expires_at,family_id)
		  VALUES ($1,$2,$3,now()+interval '30 days',now()+interval '30 days',$4)`,
			[]any{tenantID, userID, tokenFingerprint(refreshToken), familyID}},
		{`INSERT INTO md_native_objects VALUES ($1,'Product','md_object_0123456789abcdef0123456789abcdef')`, []any{tenantID}},
		{`INSERT INTO md_native_fields VALUES ($1,'Product','Name','f_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','text','text'),
		  ($1,'Product','Price',NULL,'numeric','currency')`, []any{tenantID}},
	}
	for _, statement := range seed {
		if _, err := pool.Exec(ctx, statement.sql, statement.args...); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
	// 100 products, all Price > 0 so the preload filter matches.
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

	// A real platform database has planner statistics; without
	// ANALYZE the planner mis-estimates every join.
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
