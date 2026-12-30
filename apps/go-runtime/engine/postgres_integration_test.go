package engine

// Real-Postgres integration: every engine path against the real
// platform schema (schema.sql + native-storage-compat + core
// baseline, exactly as postgres_bench_test.go loads it), plus the
// applySystemMigrations DDL the bench does not need, copied or
// extracted verbatim from main source:
//   - md_object_access_fast (record-access-fast.ts, as bench)
//   - app sign-in + app domains (as bench)
//   - NATIVE_OBJECT_DDL (native-object-storage.ts, extracted)
//   - SCREEN_PAIRING_DDL (screen-pairing-service.ts, extracted)
//   - GUEST_ACCESS_DDL (guest-access-service.ts, extracted)
//   - TILL_LOGIN_DDL session groups (till-login-service.ts, extracted)
//   - REPORT_DDL + REPORT_ACCESS_DDL (report-definition.ts /
//     report-access.ts, extracted)
//   - md_tenant_app_metadata guest columns + md_users.custom_fields
//     (system-migrations.ts ALTERs, copied)
// Runs only with GO_PUBLISH_TEST_DATABASE_URL at a throwaway
// database; its public schema is dropped and rebuilt.

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	pgTenant1    = "11111111-1111-4111-8111-111111111111"
	pgTenant2    = "12121212-1212-4212-8212-121212121212"
	pgCashier    = "22222222-2222-4222-8222-222222222222"
	pgManager    = "23232323-2323-4232-8232-232323232323"
	pgApprover   = "24242424-2424-4242-8242-242424242424"
	pgAutomation = "25252525-2525-4252-8252-252525252525"
	pgTenant2Usr = "26262626-2626-4262-8262-262626262626"
	pgAppID      = "33333333-3333-4333-8333-333333333333"
	pgFamily     = "44444444-4444-4444-8444-444444444444"
	pgTeaID      = "77777777-7777-4777-8777-777777777701"
	pgCakeID     = "77777777-7777-4777-8777-777777777702"
	pgFreeID     = "77777777-7777-4777-8777-777777777703"
	pgTenant2Tea = "77777777-7777-4777-8777-777777777704"
	pgStoreID    = "88888888-8888-4888-8888-888888888801"
	pgStaffID    = "99999999-9999-4999-8999-999999999910"
	pgBossID     = "99999999-9999-4999-8999-999999999911"
	pgHelperID   = "99999999-9999-4999-8999-999999999912"
	pgNoRoleID   = "99999999-9999-4999-8999-999999999913"
	pgNoUserID   = "99999999-9999-4999-8999-999999999914"
)

type pgFixture struct {
	t       *testing.T
	ctx     context.Context
	pool    *pgxpool.Pool
	server  *Server
	handler http.Handler
	session Session
	token   string // app access token
	refresh string // platform refresh token

	providerHits   []string
	providerMu     sync.Mutex
	providerServer *httptest.Server
}

func (fixture *pgFixture) exec(sql string, args ...any) {
	fixture.t.Helper()
	if _, err := fixture.pool.Exec(fixture.ctx, sql, args...); err != nil {
		fixture.t.Fatalf("seed %.70s: %v", sql, err)
	}
}

func (fixture *pgFixture) scalar(sql string, args ...any) any {
	fixture.t.Helper()
	var value any
	if err := fixture.pool.QueryRow(fixture.ctx, sql, args...).Scan(&value); err != nil {
		fixture.t.Fatalf("scalar %.70s: %v", sql, err)
	}
	return value
}

// extractMainDDL pulls one exported DDL template literal out of a
// main-runtime TypeScript file, verbatim.
func extractMainDDL(t *testing.T, path, name string) string {
	t.Helper()
	content, err := os.ReadFile(filepath.Join("..", "..", "server", "src", path))
	if err != nil {
		t.Fatal(err)
	}
	text := string(content)
	start := strings.Index(text, name)
	if start < 0 {
		t.Fatalf("%s not in %s", name, path)
	}
	text = text[start:]
	open := strings.Index(text, "`")
	close := strings.Index(text[open+1:], "`")
	if open < 0 || close < 0 {
		t.Fatalf("%s literal not found in %s", name, path)
	}
	return text[open+1 : open+1+close]
}

func setupPostgresFixture(t *testing.T) *pgFixture {
	t.Helper()
	databaseURL := os.Getenv("GO_PUBLISH_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("GO_PUBLISH_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	objectRulesCache.Range(func(key, _ any) bool {
		objectRulesCache.Delete(key)
		return true
	})
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	fixture := &pgFixture{t: t, ctx: ctx, pool: pool,
		refresh: "integration-refresh-token-0123456789abcdef"}

	execScript := func(name, script string) {
		connection, err := pool.Acquire(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer connection.Release()
		if _, err := connection.Conn().PgConn().Exec(ctx, script).ReadAll(); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	execScript("reset", `DROP SCHEMA public CASCADE; CREATE SCHEMA public;`)
	for _, path := range []string{
		filepath.Join("..", "..", "server", "src", "system-files", "schema.sql"),
		filepath.Join("..", "..", "server", "src", "system-support", "migrations", "native-storage-compat.sql"),
		filepath.Join("..", "..", "server", "src", "system-support", "migrations", "20261107-core-baseline.sql"),
		filepath.Join("..", "..", "server", "src", "system-support", "migrations", "native-storage-cutover.sql"),
	} {
		script, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("platform SQL %s: %v", path, err)
		}
		execScript(path, string(script))
	}
	// Same copied DDL as the bench (record-access-fast.ts,
	// app-sign-in-service.ts, app-domain-service.ts).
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
	// applySystemMigrations DDL, extracted verbatim from main.
	execScript("native object DDL",
		extractMainDDL(t, "system-support/native-object-storage.ts", "NATIVE_OBJECT_DDL"))
	execScript("screen pairing DDL",
		extractMainDDL(t, "system-support/screen-pairing-service.ts", "SCREEN_PAIRING_DDL"))
	execScript("guest access DDL",
		extractMainDDL(t, "system-support/guest-access-service.ts", "GUEST_ACCESS_DDL"))
	execScript("till login DDL",
		extractMainDDL(t, "system-support/till-login-service.ts", "TILL_LOGIN_DDL"))
	execScript("report DDL",
		extractMainDDL(t, "system-support/report-definition.ts", "REPORT_DDL"))
	execScript("report access DDL",
		extractMainDDL(t, "system-support/report-access.ts", "REPORT_ACCESS_DDL"))
	execScript("staff permissions DDL",
		extractMainDDL(t, "system-support/staff-permissions.ts", "STAFF_PERMISSIONS_DDL"))
	execScript("save lock DDL",
		extractMainDDL(t, "system-files/object-save-setup.ts", "OBJECT_WRITE_LOCK_DDL"))
	execScript("auto numbers DDL",
		extractMainDDL(t, "field-engine/types/AutoNumberScope.ts", "AUTO_NUMBER_SCOPE_DDL"))
	execScript("live changes DDL",
		extractMainDDL(t, "system-support/live-changes.ts", "LIVE_CHANGES_DDL"))
	execScript("print jobs DDL",
		extractMainDDL(t, "system-support/cloudprnt-routes.ts", "DEVICE_JOB_DDL"))
	execScript("guest metadata columns", `
ALTER TABLE md_tenant_app_metadata
  ADD COLUMN IF NOT EXISTS guest_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS guest_page text,
  ADD COLUMN IF NOT EXISTS guest_profile text,
  ADD COLUMN IF NOT EXISTS guest_object text;
ALTER TABLE md_tenant_app_metadata
  ADD COLUMN IF NOT EXISTS lock_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lock_idle_minutes integer NOT NULL DEFAULT 5;
ALTER TABLE md_users
  ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb;`)

	fixture.seedIdentity()
	fixture.seedObjects()
	fixture.seedRecords()
	fixture.seedFlowsAndSettings()
	fixture.startServer(databaseURL)
	return fixture
}

func (fixture *pgFixture) seedIdentity() {
	cashierPIN, err := hashPIN("1234")
	if err != nil {
		fixture.t.Fatal(err)
	}
	managerPIN, err := hashPIN("9876")
	if err != nil {
		fixture.t.Fatal(err)
	}
	fixture.exec(`INSERT INTO md_tenants (id,slug,name,status) VALUES
		($1,'integration','Integration','ACTIVE'),($2,'other','Other','ACTIVE')`,
		pgTenant1, pgTenant2)
	fixture.exec(`INSERT INTO md_users
		(id,tenant_id,email,password_hash,display_name,time_zone,locale,currency_iso_code,till_pin_hash)
		VALUES ($1,$2,'cashier@example.test','x','Cashier','Europe/London','en-GB','GBP',$3),
		       ($4,$2,'manager@example.test','x','Manager','Europe/London','en-GB','GBP',$5),
		       ($6,$2,'approver@example.test','x','Approver','Europe/London','en-GB','GBP',NULL),
		       ($7,$2,'automation@example.test','x','Automation','Europe/London','en-GB','GBP',NULL)`,
		pgCashier, pgTenant1, cashierPIN, pgManager, managerPIN, pgApprover, pgAutomation)
	fixture.exec(`INSERT INTO md_users
		(id,tenant_id,email,password_hash,display_name,time_zone,locale,currency_iso_code)
		VALUES ($1,$2,'other@example.test','x','Other','Europe/London','en-GB','GBP')`,
		pgTenant2Usr, pgTenant2)

	roleID := "55555555-5555-4555-8555-555555555501"
	managerRoleID := "55555555-5555-4555-8555-555555555502"
	setID := "66666666-6666-4666-8666-666666666601"
	managerSetID := "66666666-6666-4666-8666-666666666602"
	fixture.exec(`INSERT INTO md_roles (id,tenant_id,api_name,label) VALUES
		($1,$3,'Cashier','Cashier'),($2,$3,'Manager','Manager')`, roleID, managerRoleID, pgTenant1)
	fixture.exec(`INSERT INTO md_user_roles (tenant_id,user_id,role_id) VALUES
		($1,$2,$5),($1,$3,$6),($1,$4,$5),($1,$7,$5)`,
		pgTenant1, pgCashier, pgManager, pgApprover, roleID, managerRoleID, pgAutomation)
	fixture.exec(`INSERT INTO md_permission_sets (id,tenant_id,api_name,label) VALUES
		($1,$3,'TillUser','Till User'),($2,$3,'ManagerSet','Manager')`, setID, managerSetID, pgTenant1)
	fixture.exec(`INSERT INTO md_role_permission_sets (tenant_id,role_id,permission_set_id) VALUES
		($1,$2,$4),($1,$3,$5)`, pgTenant1, roleID, managerRoleID, setID, managerSetID)

	// Full rights on every seeded object/field except Product.Secret
	// read (field stripping), plus app/flow/credential/security rights.
	objects := map[string][]string{
		"Product":     {"Name", "Price", "Category", "Secret", "Status", "Note", "Sku", "Double", "Tags"},
		"Customer":    {"Name"},
		"Cart":        {"Name", "Customer", "LineCount", "Total", "Smallest", "Largest"},
		"Line":        {"Name", "Amount", "Kind", "Cart"},
		"Note":        {"Name", "Product"},
		"Guard":       {"Name", "Product"},
		"Audit":       {"Name", "Message"},
		"Store":       {"Name"},
		"Appointment": {"Name", "StartsAt", "EndsAt", "StaffId"},
		"NamedDevice": {"Name", "DeviceId", "Connector", "DeviceType", "Active", "IsDefault", "Connection"},
		"StaffMember": {"Name", "User", "Active", "Role", "Pin", "PinSet"},
		"Schedule":    {"Name", "Staff", "Weekday", "StartTime", "EndTime", "Active"},
	}
	type rule struct{ resource, action string }
	var all []rule
	for object, fields := range objects {
		for _, action := range []string{"read", "create", "edit", "delete", "viewAll", "modifyAll"} {
			all = append(all, rule{object, action})
		}
		for _, field := range fields {
			for _, action := range []string{"read", "create", "edit", "delete"} {
				if object == "Product" && field == "Secret" && action == "read" {
					continue
				}
				all = append(all, rule{object + "." + field, action})
			}
		}
	}
	for _, extra := range []rule{
		{"App:TILL", "read"}, {"NamedCredential", "read"}, {"HTTPCallout", "execute"},
		{"Security", "manage"}, {"Files", "create"}, {"Files", "read"}, {"ApprovalRequest", "approve"}, {"ApprovalRequest", "manage"},
		{"PlatformEvent:OrderPlaced", "publish"},
		{"Flow:Calc", "execute"}, {"Flow:Nightly", "execute"}, {"Flow:OnOrder", "execute"},
		{"Flow:BeforeFix", "execute"}, {"Flow:AfterCreate", "execute"},
		{"Flow:AfterUpdate", "execute"}, {"Flow:AfterDelete", "execute"},
	} {
		all = append(all, extra)
	}
	for _, entry := range all {
		fixture.exec(`INSERT INTO md_permission_rules
			(tenant_id,permission_set_id,resource,action,effect) VALUES ($1,$2,$3,$4,'allow')`,
			pgTenant1, setID, entry.resource, entry.action)
	}
	// Manager: app read + override custom permission (VerifyPersonPIN).
	fixture.exec(`INSERT INTO md_permission_rules
		(tenant_id,permission_set_id,resource,action,effect) VALUES
		($1,$2,'App:TILL','read','allow'),
		($1,$2,'CustomPermission:Till_ManagerOverride','read','allow')`,
		pgTenant1, managerSetID)

	fixture.exec(`INSERT INTO md_apps (id,api_name,label) VALUES ($1,'TILL','Till')`, pgAppID)
	for _, tenant := range []string{pgTenant1, pgTenant2} {
		fixture.exec(`INSERT INTO md_app_installations (tenant_id,app_id) VALUES ($1,$2)`, tenant, pgAppID)
		fixture.exec(`INSERT INTO md_app_entitlements (tenant_id,app_id,active) VALUES ($1,$2,true)`, tenant, pgAppID)
	}
	fixture.exec(`INSERT INTO md_tenant_app_metadata
		(tenant_id,app_id,api_name,label,guest_enabled,guest_page,guest_object,guest_profile)
		VALUES ($1,$2,'TILL','Till',true,'home','Product','Guest')`, pgTenant1, pgAppID)
	fixture.exec(`INSERT INTO md_profiles (tenant_id,api_name,label) VALUES ($1,'Guest','Guest')`, pgTenant1)
	fixture.exec(`INSERT INTO md_app_domains
		(domain,tenant_id,app_api,allow_all_tenants,verification_token,verified_at)
		VALUES ('till.example.test',$1,'TILL',false,'verify-me',now())`, pgTenant1)
	fixture.exec(`INSERT INTO md_tenant_domains (domain,tenant_id)
		VALUES ('integration.example.test',$1)`, pgTenant1)
	fixture.exec(`INSERT INTO md_refresh_sessions
		(tenant_id,user_id,token_hash,expires_at,absolute_expires_at,family_id,last_seen_at)
		VALUES ($1,$2,$3,now()+interval '30 days',now()+interval '30 days',$4,now())`,
		pgTenant1, pgCashier, tokenFingerprint(fixture.refresh), pgFamily)
}

func (fixture *pgFixture) seedObjects() {
	// Object + field definitions; the native DDL triggers create the
	// typed tables and md_native_fields exactly as in production.
	type field struct {
		object, api, dataType string
		extra                 string // extra columns SQL fragment
		args                  []any
	}
	objects := []string{"Product", "Customer", "Cart", "Line", "Note", "Guard",
		"Audit", "Store", "Appointment", "Schedule", "NamedDevice", "StaffMember"}
	for _, tenant := range []string{pgTenant1, pgTenant2} {
		for _, object := range objects {
			fixture.exec(`INSERT INTO md_object_definitions (tenant_id,api_name,label)
				VALUES ($1,$2,$2)`, tenant, object)
		}
	}
	fields := []field{
		{"Product", "Name", "text", ", required, track_history", nil},
		{"Product", "Price", "currency", ", track_history", nil},
		{"Product", "Category", "picklist", "", nil},
		{"Product", "Secret", "text", "", nil},
		{"Product", "Status", "picklist", ", default_value", []any{"Active"}},
		{"Product", "Note", "text", "", nil},
		{"Product", "Sku", "text", "", nil},
		{"Product", "Tags", "multipicklist", "", nil},
		{"Customer", "Name", "text", "", nil},
		{"Cart", "Name", "text", "", nil},
		{"Line", "Name", "text", "", nil},
		{"Line", "Amount", "currency", "", nil},
		{"Line", "Kind", "text", "", nil},
		{"Note", "Name", "text", "", nil},
		{"Guard", "Name", "text", "", nil},
		{"Audit", "Name", "text", "", nil},
		{"Audit", "Message", "text", "", nil},
		{"Store", "Name", "text", "", nil},
		{"Appointment", "Name", "text", "", nil},
		{"Appointment", "StartsAt", "datetime", "", nil},
		{"Appointment", "EndsAt", "datetime", "", nil},
		{"Appointment", "StaffId", "text", "", nil},
		{"Schedule", "Name", "text", "", nil},
		{"Schedule", "Staff", "text", "", nil},
		{"Schedule", "Weekday", "text", "", nil},
		{"Schedule", "StartTime", "text", "", nil},
		{"Schedule", "EndTime", "text", "", nil},
		{"Schedule", "Active", "boolean", "", nil},
		{"NamedDevice", "Name", "text", "", nil},
		{"NamedDevice", "DeviceId", "text", "", nil},
		{"NamedDevice", "Connector", "text", "", nil},
		{"NamedDevice", "DeviceType", "text", "", nil},
		{"NamedDevice", "Active", "boolean", "", nil},
		{"NamedDevice", "IsDefault", "boolean", "", nil},
		{"NamedDevice", "Connection", "text", "", nil},
		{"StaffMember", "Name", "text", "", nil},
		{"StaffMember", "Active", "boolean", "", nil},
		{"StaffMember", "Role", "text", "", nil},
		{"StaffMember", "Pin", "text", "", nil},
		{"StaffMember", "PinSet", "boolean", "", nil},
	}
	// required/track_history/default_value need values; handle by name.
	for _, tenant := range []string{pgTenant1, pgTenant2} {
		for _, entry := range fields {
			switch {
			case entry.object == "Product" && entry.api == "Name":
				fixture.exec(`INSERT INTO md_field_definitions
					(tenant_id,object_api,api_name,label,data_type,required,track_history)
					VALUES ($1,$2,$3,$3,$4,true,true)`, tenant, entry.object, entry.api, entry.dataType)
			case entry.object == "Product" && entry.api == "Price":
				fixture.exec(`INSERT INTO md_field_definitions
					(tenant_id,object_api,api_name,label,data_type,track_history)
					VALUES ($1,$2,$3,$3,$4,true)`, tenant, entry.object, entry.api, entry.dataType)
			case entry.object == "Product" && entry.api == "Status":
				fixture.exec(`INSERT INTO md_field_definitions
					(tenant_id,object_api,api_name,label,data_type,default_value)
					VALUES ($1,$2,$3,$3,$4,'Active')`, tenant, entry.object, entry.api, entry.dataType)
			default:
				fixture.exec(`INSERT INTO md_field_definitions
					(tenant_id,object_api,api_name,label,data_type)
					VALUES ($1,$2,$3,$3,$4)`, tenant, entry.object, entry.api, entry.dataType)
			}
		}
		// Formula field: computed on read, never stored.
		fixture.exec(`INSERT INTO md_field_definitions
			(tenant_id,object_api,api_name,label,data_type,formula_expression,formula_return_type)
			VALUES ($1,'Product','Double','Double','formula','Product.Price * 2','currency')`, tenant)
		// References.
		fixture.exec(`INSERT INTO md_field_definitions
			(tenant_id,object_api,api_name,label,data_type,related_object,relationship_type,delete_behavior)
			VALUES ($1,'Cart','Customer','Customer','reference','Customer','Lookup','Clear'),
			       ($1,'Note','Product','Product','reference','Product','Lookup','Clear'),
			       ($1,'Guard','Product','Product','reference','Product','Lookup','Restrict')`, tenant)
		fixture.exec(`INSERT INTO md_field_definitions
			(tenant_id,object_api,api_name,label,data_type,related_object,relationship_type,allow_reparenting)
			VALUES ($1,'Line','Cart','Cart','reference','Cart','Master-Detail',true)`, tenant)
		// Rollups on Cart from Line.
		fixture.exec(`INSERT INTO md_field_definitions
			(tenant_id,object_api,api_name,label,data_type,rollup_child_object,
			 rollup_relationship_field,rollup_operation,rollup_source_field)
			VALUES ($1,'Cart','LineCount','LineCount','rollup','Line','Cart','COUNT',NULL),
			       ($1,'Cart','Total','Total','rollup','Line','Cart','SUM','Amount'),
			       ($1,'Cart','Smallest','Smallest','rollup','Line','Cart','MIN','Amount'),
			       ($1,'Cart','Largest','Largest','rollup','Line','Cart','MAX','Amount')`, tenant)
		fixture.exec(`INSERT INTO md_field_rollup_filters
			(tenant_id,object_api,child_object,rollup_field_api,filter_field_api,operator,value_text,sort_order)
			VALUES ($1,'Cart','Line','Largest','Kind','Equals','Food',1)`, tenant)
		// Picklist values.
		fixture.exec(`INSERT INTO md_field_picklist_values
			(tenant_id,object_api,field_api,value,sort_order) VALUES
			($1,'Product','Category','Tea',1),($1,'Product','Category','Cake',2),
			($1,'Product','Status','Active',1),($1,'Product','Status','Archived',2),
			($1,'Product','Tags','Hot',1),($1,'Product','Tags','Cold',2)`, tenant)
	}
	// Field-history tracking on Product, validation + default formula.
	fixture.exec(`INSERT INTO md_object_manager_settings
		(tenant_id,object_api,track_field_history) VALUES ($1,'Product',true)`, pgTenant1)
	fixture.exec(`INSERT INTO md_validation_rules
		(tenant_id,object_api,api_name,label,expression,error_message,error_field_api,active,sort_order)
		VALUES ($1,'Product','PriceNotNegative','Price not negative','Price < 0',
		        'Price cannot be negative','Price',true,1)`, pgTenant1)
	fixture.exec(`INSERT INTO md_field_default_formulas
		(tenant_id,object_api,field_api,expression)
		VALUES ($1,'Product','Sku',$$'SKU-' & Name$$)`, pgTenant1)
	fixture.exec(`INSERT INTO md_search_layout_fields (tenant_id,object_api,field_api,weight)
		VALUES ($1,'Product','Name','A') ON CONFLICT DO NOTHING`, pgTenant1)
	// Business context definition + platform event definition.
	fixture.exec(`INSERT INTO md_context_definitions (tenant_id,api_name,label,object_api)
		VALUES ($1,'Store','Store','Store')`, pgTenant1)
	fixture.exec(`INSERT INTO md_system_definitions (tenant_id,kind,api_name,label,properties,enabled)
		VALUES ($1,'platform-events','OrderPlaced','Order Placed','{}'::jsonb,true)`, pgTenant1)
	fixture.exec(`INSERT INTO md_platform_event_fields
		(tenant_id,event_api_name,field_api,label,data_type,required,sort_order)
		VALUES ($1,'OrderPlaced','Note','Note','Text(255)',true,1)`, pgTenant1)
	// Approval process resolving approvers (orchestration).
	fixture.exec(`INSERT INTO md_system_definitions (tenant_id,kind,api_name,label,properties,enabled)
		VALUES ($1,'approval-processes','ManagerProcess','Manager Process',$2::jsonb,true)`,
		pgTenant1, fmt.Sprintf(`{"active":true,"objectApiName":"Product","approverUserIds":[%q]}`, pgApprover))
	fixture.exec(`INSERT INTO md_object_definitions (tenant_id,api_name,label)
		VALUES ($1,'User','User') ON CONFLICT DO NOTHING`, pgTenant1)
	fixture.exec(`INSERT INTO md_field_definitions
		(tenant_id,object_api,api_name,label,data_type,related_object,relationship_type,delete_behavior)
		VALUES ($1,'StaffMember','User','User','reference','User','Lookup','Clear')`, pgTenant1)
	// Platform-event subscriber registration (main tables).
	flowID := "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
	fixture.exec(`INSERT INTO md_flow_definitions
		(id,tenant_id,api_name,label,flow_type,version,active)
		VALUES ($1,$2,'OnOrder','On Order','Platform Event-Triggered Flow',1,true)`, flowID, pgTenant1)
	fixture.exec(`INSERT INTO md_flow_trigger_subscriptions
		(tenant_id,flow_id,flow_type,trigger_key,app_api_name,active)
		VALUES ($1,$2,'Platform Event-Triggered Flow','OrderPlaced','TILL',true)`, pgTenant1, flowID)
	// Scheduled-flow automation user.
	fixture.exec(`INSERT INTO md_tenant_automation_settings
		(tenant_id,flow_service_user_id,updated_by) VALUES ($1,$2,$2)`, pgTenant1, pgAutomation)
	// Business calendar: every day 09:00-17:00, one holiday tomorrow.
	holiday := time.Now().AddDate(0, 0, 1).Format("2006-01-02")
	weekly := map[string]any{}
	for _, day := range []string{"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"} {
		weekly[day] = map[string]any{"open": "09:00", "close": "17:00"}
	}
	calendar, _ := json.Marshal(map[string]any{
		"timezone": "Europe/London", "weeklyHours": weekly,
		"holidays": []any{map[string]any{"date": holiday, "name": "Bank holiday"}},
	})
	fixture.exec(`INSERT INTO md_tenant_settings (tenant_id,setting_key,properties)
		VALUES ($1,'business-calendar',$2::jsonb)`, pgTenant1, string(calendar))
}

func (fixture *pgFixture) seedRecords() {
	insert := func(tenant, object, id, owner string, extras map[string]any, name string) {
		fixture.exec(`INSERT INTO md_records (id,tenant_id,object_api,owner_id)
			VALUES ($1,$2,$3,$4)`, id, tenant, object, owner)
		table := fixture.scalar(`SELECT table_name FROM md_native_objects
			WHERE tenant_id=$1 AND object_api=$2`, tenant, object).(string)
		encoded, _ := json.Marshal(extras)
		present := []string{}
		for key := range extras {
			present = append(present, key)
		}
		if name != "" {
			present = append(present, "Name")
			column := fixture.scalar(`SELECT column_name FROM md_native_fields
				WHERE tenant_id=$1 AND object_api=$2 AND field_api='Name'`, tenant, object)
			if column != nil {
				fixture.exec(fmt.Sprintf(`UPDATE %q SET extras=$3::jsonb, present_fields=$4, %q=$5
					WHERE tenant_id=$1 AND id=$2`, table, column.(string)),
					tenant, id, string(encoded), present, name)
				return
			}
		}
		fixture.exec(fmt.Sprintf(`UPDATE %q SET extras=$3::jsonb, present_fields=$4
			WHERE tenant_id=$1 AND id=$2`, table), tenant, id, string(encoded), present)
	}
	insert(pgTenant1, "Product", pgTeaID, pgCashier,
		map[string]any{"Price": 2.5, "Category": "Tea", "Secret": "hidden", "Status": "Active"}, "Tea")
	insert(pgTenant1, "Product", pgCakeID, pgCashier,
		map[string]any{"Price": 4.0, "Category": "Cake", "Status": "Active"}, "Cake")
	insert(pgTenant1, "Product", pgFreeID, pgCashier,
		map[string]any{"Price": 0.0, "Category": "Tea", "Status": "Active"}, "Free")
	insert(pgTenant2, "Product", pgTenant2Tea, pgTenant2Usr,
		map[string]any{"Price": 99.0, "Category": "Tea", "Status": "Active"}, "OtherTea")
	insert(pgTenant1, "Store", pgStoreID, pgCashier, map[string]any{}, "Main Store")
	insert(pgTenant1, "NamedDevice", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1", pgCashier,
		map[string]any{"DeviceId": "pg-till-key-0123456789abcd"}, "Till 1")
	insert(pgTenant1, "NamedDevice", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2", pgCashier,
		map[string]any{"DeviceId": "reader-9", "Connector": "SumUpConnector",
			"DeviceType": "Card Reader", "Active": true, "IsDefault": true}, "Reader 1")
	insert(pgTenant1, "StaffMember", pgStaffID, pgCashier,
		map[string]any{"User": pgCashier, "Active": true, "Role": "Admin"}, "Sam Staff")
	insert(pgTenant1, "StaffMember", pgBossID, pgCashier,
		map[string]any{"User": pgManager, "Active": true, "Role": "Admin"}, "Bo Boss")
	insert(pgTenant1, "StaffMember", pgHelperID, pgCashier,
		map[string]any{"User": pgCashier, "Active": true, "Role": "Cashier"}, "Hal Helper")
	insert(pgTenant1, "StaffMember", pgNoRoleID, pgCashier,
		map[string]any{"User": pgCashier, "Active": true}, "Nora")
	insert(pgTenant1, "StaffMember", pgNoUserID, pgCashier,
		map[string]any{"Active": true, "Role": "Cashier"}, "Nick")
	for index, day := range []string{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"} {
		id := fmt.Sprintf("99999999-9999-4999-8999-9999999999%02d", index+1)
		insert(pgTenant1, "Schedule", id, pgCashier, map[string]any{
			"Staff": pgCashier, "Weekday": day, "StartTime": "09:00",
			"EndTime": "17:00", "Active": true,
		}, "Shift "+day)
	}
	fixture.exec(`ANALYZE`)
}

func (fixture *pgFixture) seedFlowsAndSettings() {
	fixture.providerServer = httptest.NewServer(http.HandlerFunc(
		func(writer http.ResponseWriter, request *http.Request) {
			fixture.providerMu.Lock()
			fixture.providerHits = append(fixture.providerHits,
				request.Method+" "+request.URL.Path+" auth="+request.Header.Get("Authorization"))
			fixture.providerMu.Unlock()
			writer.Header().Set("Content-Type", "application/json")
			switch {
			case strings.Contains(request.URL.Path, "oauth2/token"):
				_, _ = writer.Write([]byte(`{"access_token":"pp-token","token_type":"Bearer"}`))
			case strings.Contains(request.URL.Path, "readers") && strings.Contains(request.URL.Path, "checkout"):
				_, _ = writer.Write([]byte(`{"data":{"client_transaction_id":"pay-1"}}`))
			case strings.Contains(request.URL.Path, "transactions"):
				_, _ = writer.Write([]byte(`{"status":"SUCCESSFUL","transaction_code":"TX1"}`))
			case strings.Contains(request.URL.Path, "v2/checkout/orders"):
				_, _ = writer.Write([]byte(`{"id":"order-1","status":"CREATED"}`))
			default:
				_, _ = writer.Write([]byte(`{"ok":true}`))
			}
		}))
	fixture.t.Cleanup(fixture.providerServer.Close)
	key := []byte("0123456789abcdef0123456789abcdef")
	encrypt := func(plain string) []byte {
		block, err := aes.NewCipher(key)
		if err != nil {
			fixture.t.Fatal(err)
		}
		gcm, err := cipher.NewGCM(block)
		if err != nil {
			fixture.t.Fatal(err)
		}
		iv := make([]byte, 12)
		if _, err := rand.Read(iv); err != nil {
			fixture.t.Fatal(err)
		}
		sealed := gcm.Seal(nil, iv, []byte(plain), nil)
		return append(append([]byte{}, iv...), sealed...)
	}
	configuration, _ := json.Marshal(map[string]string{
		"public_emailPath": "send", "public_emailBody": `{"to":"{!to}","subject":"{!subject}","body":"{!body}"}`,
		"public_smsPath": "sms", "public_smsBody": `{"to":"{!to}","message":"{!message}"}`,
	})
	fixture.exec(`INSERT INTO md_named_credentials
		(tenant_id,name,label,protocol,base_url,auth_type,secret_ciphertext,configuration_ciphertext,enabled,encryption_key_id)
		VALUES ($1,'Email','Email','HTTPS',$2,'Bearer',$3,$4,true,'legacy')`,
		pgTenant1, fixture.providerServer.URL+"/", encrypt("provider-secret"), encrypt(string(configuration)))
	// Payment connectors: SumUp (Bearer) + PayPal (OAuth client
	// credentials), provider definitions as the install scripts seed.
	sumupConfig, _ := json.Marshal(map[string]string{
		"public_merchantCode": "M123", "public_currency": "GBP"})
	fixture.exec(`INSERT INTO md_named_credentials
		(tenant_id,name,label,protocol,base_url,auth_type,secret_ciphertext,configuration_ciphertext,enabled,encryption_key_id)
		VALUES ($1,'SumUp_API','SumUp','HTTPS',$2,'Bearer',$3,$4,true,'legacy')`,
		pgTenant1, fixture.providerServer.URL+"/", encrypt("sumup-secret"), encrypt(string(sumupConfig)))
	paypalConfig, _ := json.Marshal(map[string]string{
		"clientId": "client-1", "tokenPath": "v1/oauth2/token"})
	fixture.exec(`INSERT INTO md_named_credentials
		(tenant_id,name,label,protocol,base_url,auth_type,secret_ciphertext,configuration_ciphertext,enabled,encryption_key_id)
		VALUES ($1,'PayPal_API','PayPal','HTTPS',$2,'OAuth Client Credentials',$3,$4,true,'legacy')`,
		pgTenant1, fixture.providerServer.URL+"/", encrypt("pp-secret"), encrypt(string(paypalConfig)))
	fixture.exec(`INSERT INTO md_system_definitions (tenant_id,kind,api_name,label,properties,enabled)
		VALUES ($1,'connector-providers','SumUpConnector','SumUp Connector',$2::jsonb,true),
		       ($1,'connector-providers','PayPalConnector','PayPal Connector',$3::jsonb,true)`,
		pgTenant1,
		`{"credentialName":"SumUp_API","providerType":"Card Terminal","operations":{
		  "StartPayment":{"method":"POST","path":"v0.1/merchants/{!public_merchantCode}/readers/{!DeviceId}/checkout",
		   "body":"{\"total_amount\":{\"currency\":\"{!public_currency}\",\"minor_unit\":2,\"value\":\"{!AmountMinor}\"},\"description\":\"{!Reference}\"}",
		   "outputs":{"PaymentId":"data.client_transaction_id"}},
		  "CheckStatus":{"method":"GET","path":"v2.1/merchants/{!public_merchantCode}/transactions?client_transaction_id={!PaymentId}",
		   "outputs":{"Status":"status"},"results":{"Paid":["SUCCESSFUL"],"Failed":["FAILED"]}}}}`,
		`{"credentialName":"PayPal_API","providerType":"QR Payment","operations":{
		  "CreateOrder":{"method":"POST","path":"v2/checkout/orders",
		   "headers":"PayPal-Request-Id: {!CalloutKey}",
		   "body":"{\"intent\":\"CAPTURE\",\"purchase_units\":[{\"amount\":{\"currency_code\":\"GBP\",\"value\":\"{!AmountDecimal}\"}}]}",
		   "outputs":{"Id":"id","Status":"status"}}}}`)
	// Staff PIN for SignInPerson (hash only, as production).
	staffPIN, err := hashPIN("4321")
	if err != nil {
		fixture.t.Fatal(err)
	}
	fixture.exec(`INSERT INTO md_staff_pins (tenant_id,staff_member_id,pin_hash)
		VALUES ($1,$2,$3)`, pgTenant1, pgStaffID, staffPIN)
}

func pgFlows() []map[string]any {
	audit := func(message string) map[string]any {
		return element(0, "Create Records", map[string]any{
			"object":      "Audit",
			"fieldValues": []any{map[string]any{"field": "Message", "value": message}},
		})
	}
	calc := map[string]any{
		"apiName": "Calc", "flowType": "Autolaunched Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", nil),
			element(2, "Get Records", map[string]any{
				"object": "Product", "recordLimit": "all", "outputVariable": "Products",
				"conditions": []any{map[string]any{"field": "Price", "operator": "Greater Than", "value": 0}},
			}),
			element(3, "Assignment", map[string]any{"variable": "Count", "value": 0}),
			element(4, "Loop", map[string]any{"collection": "Products", "loopVariable": "Item"}),
			element(5, "Assignment", map[string]any{"variable": "Count", "value": 1, "operator": "Add"}),
			element(6, "Decision", map[string]any{"outcomes": []any{
				map[string]any{"name": "Big", "label": "Big", "conditions": []any{
					map[string]any{"field": "{!Count}", "operator": "Greater Than", "value": 1},
				}},
				map[string]any{"name": "Default", "label": "Default"},
			}}),
			element(7, "Assignment", map[string]any{"variable": "Label", "value": "big"}),
			element(8, "Assignment", map[string]any{"variable": "Label", "value": "small"}),
			element(9, "Create Records", map[string]any{
				"object":      "Audit",
				"fieldValues": []any{map[string]any{"field": "Message", "value": "calc"}},
			}),
			element(10, "End", nil),
		},
		"connectors": []any{
			connector(1, 2, ""), connector(2, 3, ""), connector(3, 4, ""),
			connector(4, 5, "For Each"), connector(5, 4, ""),
			connector(4, 6, "After Last"), connector(6, 7, "Big"),
			connector(6, 8, "Default"), connector(7, 9, ""), connector(8, 9, ""),
			connector(9, 10, ""),
		},
		"resources": []any{
			map[string]any{"name": "Products", "type": "Record Collection", "dataType": "Product", "isCollection": true},
			map[string]any{"name": "Count", "type": "Variable", "dataType": "Number", "availableForOutput": true},
			map[string]any{"name": "Label", "type": "Variable", "dataType": "Text", "availableForOutput": true},
		},
	}
	before := recordTriggerFlow("BeforeFix",
		map[string]any{"object": "Product", "runWhen": "before-save", "trigger": "created-or-updated"},
		element(0, "Assignment", map[string]any{"variable": "$Record.Note", "value": "touched"}))
	afterCreate := recordTriggerFlow("AfterCreate",
		map[string]any{"object": "Product", "trigger": "created"}, audit("created"))
	afterUpdate := recordTriggerFlow("AfterUpdate",
		map[string]any{"object": "Product", "trigger": "updated"}, audit("updated"))
	afterDelete := recordTriggerFlow("AfterDelete",
		map[string]any{"object": "Product", "trigger": "deleted"}, audit("deleted"))
	onOrder := map[string]any{
		"apiName": "OnOrder", "flowType": "Platform Event-Triggered Flow",
		"version": 1, "active": true,
		"startConfig": map[string]any{"eventName": "OrderPlaced"},
		"resources":   []any{},
		"elements": []any{
			element(1, "Start", map[string]any{"eventName": "OrderPlaced"}),
			element(2, "Create Records", map[string]any{
				"object": "Product",
				"fieldValues": []any{
					map[string]any{"field": "Name", "value": "{!$Record.Note}"},
					map[string]any{"field": "Price", "value": 9.0},
				},
			}),
			element(3, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, "")},
		"triggerSubscriptions": []any{
			map[string]any{"flowType": "Platform Event-Triggered Flow", "triggerKey": "OrderPlaced"},
		},
	}
	nightly := map[string]any{
		"apiName": "Nightly", "flowType": "Schedule-Triggered Flow", "version": 1, "active": true,
		"elements": []any{
			element(1, "Start", map[string]any{
				"object": "Product", "startDate": "2026-12-20", "startTime": "02:00",
				"timeZone": "UTC", "frequency": "Daily",
				"entryConditions": []any{map[string]any{"field": "Name", "operator": "Equals", "value": "ScheduledTea"}},
			}),
			element(2, "Update Records", map[string]any{
				"object": "Product", "recordId": "{!$Record.Id}",
				"fieldValues": []any{map[string]any{"field": "Price", "value": 7.77}},
			}),
			element(3, "End", nil),
		},
		"connectors": []any{connector(1, 2, ""), connector(2, 3, "")},
		"resources":  []any{},
	}
	return []map[string]any{calc, before, afterCreate, afterUpdate, afterDelete, onOrder, nightly}
}

func (fixture *pgFixture) startServer(databaseURL string) {
	t := fixture.t
	root := t.TempDir()
	versionDir := filepath.Join(root, "tenants", pgTenant1, "apps", pgAppID, "versions", "1")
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
		decoded["tenantId"] = pgTenant1
		decoded["appId"] = pgAppID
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
							"textSource": "Receipt for {!Product.Name}"}},
				},
			})
			decoded["translations"] = []any{
				map[string]any{"apiName": "Hello", "language": "en", "label": "Hello", "value": "Hello"},
				map[string]any{"apiName": "Hello", "language": "fr", "label": "Hello", "value": "Bonjour"},
			}
		case "functions.json":
			decoded["flows"] = pgFlows()
			decoded["scheduledJobs"] = []any{map[string]any{
				"flowApiName": "Nightly", "object": "Product", "startDate": "2026-12-20",
				"startTime": "02:00", "timeZone": "UTC", "frequency": "Daily",
			}}
			decoded["namedCredentials"] = []any{
				map[string]any{"name": "Email", "usedBy": []any{"EMAIL"}},
			}
			bindings, _ := decoded["bindings"].(map[string]any)
			literal := func(value any) map[string]any {
				return map[string]any{"kind": "literal", "value": value}
			}
			action := func(steps ...any) map[string]any {
				return map[string]any{"kind": "action-flows", "events": map[string]any{
					"click": map[string]any{"actionType": "Formula", "steps": steps}}}
			}
			// WAIT 1s then create an Audit record (durable resume).
			bindings["home/wait/actionFlows"] = action(
				map[string]any{"name": "WAIT", "values": []any{literal(0.0), literal(1.0)}},
				map[string]any{"name": "CREATERECORD", "object": "Audit",
					"fields": []any{map[string]any{"field": "Message", "value": literal("wait-resumed")}}},
			)
			// CREATEPDF device step, then WAIT, then server render.
			bindings["home/pdf/actionFlows"] = action(
				map[string]any{"name": "CREATEPDF", "object": "Receipt", "alias": "pdf",
					"values": []any{literal(pgTeaID)}},
			)
			bindings["home/waitpdf/actionFlows"] = action(
				map[string]any{"name": "WAIT", "values": []any{literal(0.0), literal(1.0)}},
				map[string]any{"name": "CREATEPDF", "object": "Receipt", "alias": "pdf",
					"values": []any{literal(pgTeaID)}},
			)
		case "data.json":
			decoded["indexHints"] = []any{
				map[string]any{"object": "Product", "field": "Name", "uses": []any{"filter"}, "count": 1},
				map[string]any{"object": "Product", "field": "Price", "uses": []any{"sort"}, "count": 1},
			}
		}
		encoded, _ := json.Marshal(decoded)
		if err := os.WriteFile(filepath.Join(versionDir, name), encoded, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server, err := NewServer(fixture.ctx, Config{
		TenantRoot: root, DatabaseURL: databaseURL,
		CredentialKeys: map[string][]byte{"legacy": []byte("0123456789abcdef0123456789abcdef")},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(server.Close)
	if server.LoadError() != nil {
		t.Fatalf("package load: %v", server.LoadError())
	}
	server.core.allowInsecureCallouts = true
	fixture.server = server
	fixture.handler = server.Handler()
	result, err := server.Services().Sessions.SignInToApp(fixture.ctx, AppSignInRequest{
		PlatformRefreshToken: fixture.refresh, AppAPI: "TILL",
	})
	if err != nil {
		t.Fatalf("app sign-in: %v", err)
	}
	fixture.session = result.Session
	fixture.token = result.Tokens.AccessToken
}

func (fixture *pgFixture) services() Services { return fixture.server.Services() }

func (fixture *pgFixture) auditCount(message string) int64 {
	result, err := fixture.services().Data.Query(fixture.ctx, fixture.session, Query{
		Object: "Audit", AllFields: true, Limit: 100,
		Filter: &Filter{Operator: FilterEqual, Field: "Message", Value: message},
	})
	if err != nil {
		fixture.t.Fatalf("audit query: %v", err)
	}
	return result.Total
}

func TestPostgresIntegration(t *testing.T) {
	fixture := setupPostgresFixture(t)
	ctx := fixture.ctx
	services := fixture.services()
	session := fixture.session

	t.Run("session", func(t *testing.T) {
		validated, err := services.Sessions.ValidateAccessToken(ctx, fixture.token)
		if err != nil || validated.UserID() != pgCashier || validated.AppAPI() != "TILL" {
			t.Fatalf("validate %v %+v", err, validated)
		}
		if _, err := services.Sessions.VerifyPlatformRefreshToken(ctx, fixture.refresh); err != nil {
			t.Fatalf("verify platform refresh: %v", err)
		}
		binding, err := services.Sessions.ResolveHost(ctx, "till.example.test")
		if err != nil || binding.AppAPI != "TILL" || binding.TenantID != pgTenant1 {
			t.Fatalf("resolve app host %v %+v", err, binding)
		}
		tenantBinding, err := services.Sessions.ResolveHost(ctx, "integration.example.test")
		if err != nil || tenantBinding.TenantID != pgTenant1 {
			t.Fatalf("resolve tenant host %v %+v", err, tenantBinding)
		}
		platform, err := services.Sessions.ResolveHost(ctx, "unesolutions.co.uk")
		if err != nil || platform.AppAPI != "" {
			t.Fatalf("resolve platform host %v %+v", err, platform)
		}
		if _, err := services.Sessions.SignInToApp(ctx, AppSignInRequest{
			PlatformRefreshToken: fixture.refresh, AppAPI: "TILL", Host: "till.example.test",
		}); err != nil {
			t.Fatalf("sign in on bound domain: %v", err)
		}
		apps, err := services.Sessions.ListApps(ctx, session)
		// The app and its GO version.
		if err != nil || len(apps) != 2 || apps[0].AppAPI != "TILL" || !apps[1].Go {
			t.Fatalf("list apps %v %+v", err, apps)
		}
		_, tokens, err := services.Sessions.RefreshPlatformSession(ctx, fixture.refresh)
		if err != nil || tokens.RefreshToken == "" || tokens.RefreshToken == fixture.refresh {
			t.Fatalf("platform refresh %v", err)
		}
		result, err := services.Sessions.SignInToApp(ctx, AppSignInRequest{
			PlatformRefreshToken: tokens.RefreshToken, AppAPI: "TILL"})
		if err != nil {
			t.Fatalf("re-sign-in: %v", err)
		}
		_, appTokens, err := services.Sessions.RefreshAppSession(ctx, "TILL", result.Tokens.RefreshToken)
		if err != nil || appTokens.AccessToken == "" {
			t.Fatalf("app refresh %v", err)
		}
		fixture.exec(`INSERT INTO md_refresh_sessions
			(tenant_id,user_id,token_hash,expires_at,absolute_expires_at,family_id,last_seen_at)
			VALUES ($1,$2,$3,now()+interval '30 days',now()+interval '30 days',
			        '44444444-4444-4444-8444-444444444499',now())`,
			pgTenant1, pgCashier, tokenFingerprint("throwaway-refresh-token-0123456789abcdef"))
		throwaway, err := services.Sessions.SignInToApp(ctx, AppSignInRequest{
			PlatformRefreshToken: "throwaway-refresh-token-0123456789abcdef", AppAPI: "TILL"})
		if err != nil {
			t.Fatalf("throwaway sign-in: %v", err)
		}
		if err := services.Sessions.SignOut(ctx, throwaway.Session); err != nil {
			t.Fatalf("sign out: %v", err)
		}
		if _, err := services.Sessions.ValidateAccessToken(ctx, throwaway.Tokens.AccessToken); err == nil {
			t.Fatal("signed-out token still validates")
		}
	})

	t.Run("data", func(t *testing.T) {
		result, err := services.Data.Query(ctx, session, Query{
			ID: "q1", Object: "Product", AllFields: true,
			Filter: &Filter{Operator: FilterGreater, Field: "Price", Value: 0.0},
			Sort:   []SortField{{Field: "Price", Descending: true}},
		})
		if err != nil || result.Total != 2 || result.Records[0]["Name"] != "Cake" ||
			result.Records[0]["Price"] != 4.0 {
			t.Fatalf("query %v total=%d records=%v", err, result.Total, result.Records)
		}
		if _, present := result.Records[0]["Secret"]; present {
			t.Fatalf("Secret leaked: %v", result.Records[0])
		}
		if result.Records[0]["Double"] != 8.0 {
			t.Fatalf("formula Double = %v", result.Records[0]["Double"])
		}
		many, err := services.Data.QueryMany(ctx, session, []NamedQuery{
			{Name: "a", Query: Query{ID: "q1", Object: "Product", AllFields: true,
				Filter: &Filter{Operator: FilterGreater, Field: "Price", Value: 0.0}}},
			{Name: "b", Query: Query{ID: "q1", Object: "Product", AllFields: true,
				Filter: &Filter{Operator: FilterGreater, Field: "Price", Value: 0.0}}},
		})
		if err != nil || many["a"].Total != 2 || many["b"].Total != 2 {
			t.Fatalf("queryMany %v %v", err, many)
		}
		// A value the field cannot hold matches no record; it is no database error.
		for _, odd := range []struct {
			filter *Filter
			total  int64
		}{
			{&Filter{Operator: FilterEqual, Field: "Id", Value: "none"}, 0},
			{&Filter{Operator: FilterIn, Field: "Id", Values: []any{"x", pgTeaID}}, 1},
			{&Filter{Operator: FilterGreater, Field: "Price", Value: "abc"}, 0},
			{&Filter{Operator: FilterAnd, Children: []*Filter{
				{Operator: FilterGreater, Field: "Price", Value: 0.0},
				{Operator: FilterNotEqual, Field: "Id", Value: "none"}}}, 2},
		} {
			result, err := services.Data.Query(ctx, session, Query{Object: "Product", AllFields: true, Filter: odd.filter})
			if err != nil || result.Total != odd.total {
				t.Fatalf("odd value %+v: total %d err %v", odd.filter, result.Total, err)
			}
		}
		// One bad query of a page never takes the others with it.
		each, failed := services.Data.QueryEach(ctx, session, []NamedQuery{
			{Name: "good", Query: Query{ID: "q1", Object: "Product", AllFields: true}},
			{Name: "bad", Query: Query{ID: "q2", Object: "Product", AllFields: true,
				Filter: &Filter{Operator: FilterEqual, Field: "NoSuchField", Value: "a"}}},
		})
		if each["good"].Total == 0 || len(failed) != 1 || failed["bad"] == nil {
			t.Fatalf("queryEach %v failed %v", each, failed)
		}
		first, found, err := services.Data.First(ctx, session, "Product",
			[]Criterion{{Field: "Name", Value: "Tea"}})
		if err != nil || !found || first["Id"] != pgTeaID {
			t.Fatalf("first %v %v %v", err, found, first)
		}
		if _, found, err := services.Data.First(ctx, session, "Product",
			[]Criterion{{Field: "Name", Value: "Nope"}}); err != nil || found {
			t.Fatalf("first miss %v %v", err, found)
		}
		sum, err := services.Data.Aggregate(ctx, session, AggregateQuery{
			Object: "Product", Function: AggregateSum, ValueField: FieldRef{Field: "Price"},
			Criteria: []Criterion{{Field: "Price", Operator: FilterGreater, Value: 0.0}},
		})
		if err != nil || sum != 6.5 {
			t.Fatalf("aggregate sum %v %v", err, sum)
		}
		count, err := services.Data.Aggregate(ctx, session, AggregateQuery{
			Object: "Product", Function: AggregateCount})
		if err != nil || count != 3 {
			t.Fatalf("aggregate count %v %v", err, count)
		}
		values, err := services.Data.PicklistValues(ctx, session, "Product", "Category")
		if err != nil || len(values) != 2 || values[0] != "Cake" || values[1] != "Tea" {
			t.Fatalf("picklist %v %v", err, values)
		}
		requestCtx := withRequestCache(ctx)
		for run := 0; run < 2; run++ {
			cached, err := services.Data.Query(requestCtx, session, Query{
				ID: "q1", Object: "Product", AllFields: true,
				Filter: &Filter{Operator: FilterGreater, Field: "Price", Value: 0.0},
			})
			if err != nil || cached.Total != 2 {
				t.Fatalf("shared query run %d: %v %d", run, err, cached.Total)
			}
		}
	})

	t.Run("records", func(t *testing.T) {
		created, err := services.Records.Create(ctx, session, "Product",
			map[string]Value{"Name": "Muffin", "Price": 3.5, "Category": "Cake", "Tags": "Hot;Cold"})
		if err != nil {
			t.Fatalf("create: %v", err)
		}
		if created["Status"] != "Active" || created["Sku"] != "SKU-Muffin" ||
			created["Note"] != "touched" || created["Double"] != 7.0 {
			t.Fatalf("defaults/trigger/formula: %v", created)
		}
		id := created["Id"].(string)
		got, err := services.Records.Get(ctx, session, "Product", id)
		if err != nil || got["Name"] != "Muffin" || got["Tags"] != "Hot;Cold" {
			t.Fatalf("get %v %v", err, got)
		}
		if _, present := got["Secret"]; present {
			t.Fatalf("Secret leaked on get: %v", got)
		}
		updated, err := services.Records.Update(ctx, session, "Product", id,
			map[string]Value{"Price": 4.5}, UpdateOptions{})
		if err != nil || updated["Price"] != 4.5 || updated["Double"] != 9.0 {
			t.Fatalf("update %v %v", err, updated)
		}
		if _, err := services.Records.Create(ctx, session, "Product",
			map[string]Value{"Name": "Bad", "Price": -1.0}); err == nil ||
			!strings.Contains(err.Error(), "Price cannot be negative") {
			t.Fatalf("validation rule err %v", err)
		}
		if _, err := services.Records.Create(ctx, session, "Product",
			map[string]Value{"Name": "Bad", "Price": 1.0, "Category": "Soup"}); err == nil {
			t.Fatal("restricted picklist accepted Soup")
		}
		if _, err := services.Records.Create(ctx, session, "Product",
			map[string]Value{"Price": 1.0}); err == nil {
			t.Fatal("required Name missing accepted")
		}
		bulk, err := services.Records.CreateMany(ctx, session, "Product", []map[string]Value{
			{"Name": "Bulk1", "Price": 1.0}, {"Name": "Bulk2", "Price": 2.0},
		})
		if err != nil || len(bulk) != 2 {
			t.Fatalf("createMany %v %v", err, bulk)
		}
		if _, err := services.Records.UpdateMany(ctx, session, "Product", []RecordUpdate{
			{ID: bulk[0]["Id"].(string), Values: map[string]Value{"Price": 1.5}},
			{ID: bulk[1]["Id"].(string), Values: map[string]Value{"Price": 2.5}},
		}); err != nil {
			t.Fatalf("updateMany: %v", err)
		}
		if err := services.Records.DeleteMany(ctx, session, "Product",
			[]string{bulk[0]["Id"].(string), bulk[1]["Id"].(string)}); err != nil {
			t.Fatalf("deleteMany: %v", err)
		}
		if err := services.Records.Delete(ctx, session, "Product", id); err != nil {
			t.Fatalf("delete: %v", err)
		}
		if _, err := services.Records.Get(ctx, session, "Product", id); err == nil {
			t.Fatal("deleted record still readable")
		}
		for _, message := range []string{"created", "updated", "deleted"} {
			if fixture.auditCount(message) == 0 {
				t.Fatalf("no %q trigger audit", message)
			}
		}
		history := fixture.scalar(`SELECT count(*) FROM md_record_history
			WHERE tenant_id=$1 AND record_id=$2 AND field_api='Price'`, pgTenant1, id).(int64)
		if history == 0 {
			t.Fatal("no Price history row")
		}
		lifecycle := fixture.scalar(`SELECT count(*) FROM md_record_lifecycle_audit
			WHERE tenant_id=$1 AND record_id=$2`, pgTenant1, id).(int64)
		if lifecycle == 0 {
			t.Fatal("no lifecycle audit row")
		}
	})

	t.Run("permissions-and-pin", func(t *testing.T) {
		allowed, err := services.Permissions.Allowed(ctx, session, "Product", PermissionRead)
		if err != nil || !allowed {
			t.Fatalf("allowed %v %v", err, allowed)
		}
		denied, err := services.Permissions.Allowed(ctx, session, "Product.Secret", PermissionRead)
		if err != nil || denied {
			t.Fatalf("secret allowed %v %v", err, denied)
		}
		many, err := services.Permissions.AllowedMany(ctx, session, []PermissionCheck{
			{Resource: "Product", Action: PermissionRead},
			{Resource: "Product.Secret", Action: PermissionRead},
			{Resource: "App:TILL", Action: PermissionRead},
		})
		if err != nil || !many[PermissionCheck{"Product", PermissionRead}] ||
			many[PermissionCheck{"Product.Secret", PermissionRead}] {
			t.Fatalf("allowedMany %v %v", err, many)
		}
		if err := services.Permissions.Require(ctx, session, "Product.Secret", PermissionRead); err == nil {
			t.Fatal("Require secret passed")
		}
		if err := services.Permissions.RequireRecord(ctx, session, "Product", pgTeaID, PermissionRead); err != nil {
			t.Fatalf("requireRecord: %v", err)
		}
		if ok, err := services.Permissions.VerifyPIN(ctx, session, "", "1234"); err != nil || !ok {
			t.Fatalf("verifyPIN correct %v %v", err, ok)
		}
		for attempt := 0; attempt < 5; attempt++ {
			if ok, _ := services.Permissions.VerifyPIN(ctx, session, "", "0000"); ok {
				t.Fatal("wrong PIN accepted")
			}
		}
		if ok, _ := services.Permissions.VerifyPIN(ctx, session, "", "1234"); ok {
			t.Fatal("locked PIN accepted correct PIN")
		}
		fixture.exec(`UPDATE md_users SET till_pin_failures=0, till_pin_locked_until=NULL
			WHERE tenant_id=$1 AND id=$2`, pgTenant1, pgCashier)
		if ok, err := services.Permissions.VerifyPersonPIN(ctx, session, "9876", "Manager"); err != nil || !ok {
			t.Fatalf("verifyPersonPIN role %v %v", err, ok)
		}
		if ok, err := services.Permissions.VerifyPersonPIN(ctx, session, "9876", "Till_ManagerOverride"); err != nil || !ok {
			t.Fatalf("verifyPersonPIN permission %v %v", err, ok)
		}
		if ok, _ := services.Permissions.VerifyPersonPIN(ctx, session, "1111", "Manager"); ok {
			t.Fatal("wrong manager PIN accepted")
		}
	})

	t.Run("rollups-cascade-restore", func(t *testing.T) {
		customer, err := services.Records.Create(ctx, session, "Customer",
			map[string]Value{"Name": "Jo"})
		if err != nil {
			t.Fatal(err)
		}
		cart, err := services.Records.Create(ctx, session, "Cart",
			map[string]Value{"Name": "Cart1", "Customer": customer["Id"]})
		if err != nil {
			t.Fatal(err)
		}
		if cart["LineCount"] != 0.0 || cart["Total"] != 0.0 {
			t.Fatalf("new cart rollups %v", cart)
		}
		cartID := cart["Id"].(string)
		line := func(name string, amount float64, kind string) Record {
			record, err := services.Records.Create(ctx, session, "Line",
				map[string]Value{"Name": name, "Amount": amount, "Kind": kind, "Cart": cartID})
			if err != nil {
				cartNow, cartErr := services.Records.Get(ctx, session, "Cart", cartID)
				t.Fatalf("line create %v (cart get %v %v)", err, cartErr, cartNow)
			}
			return record
		}
		first := line("A", 10, "Food")
		line("B", 30, "Drink")
		stored, err := services.Records.Get(ctx, session, "Cart", cartID)
		if err != nil || stored["LineCount"] != 2.0 || stored["Total"] != 40.0 ||
			stored["Smallest"] != 10.0 || stored["Largest"] != 10.0 {
			t.Fatalf("rollups %v %v", err, stored)
		}
		// SUMIFS/COUNTIFS on a field of the linked record.
		criteria := []Criterion{{Field: "Name", RelationshipPath: []string{"Cart"},
			Operator: FilterEqual, Value: toText(stored["Name"])}}
		sum, err := services.Data.Aggregate(ctx, session, AggregateQuery{Object: "Line",
			Function: AggregateSum, ValueField: FieldRef{Field: "Amount"}, Criteria: criteria})
		if err != nil || sum != 40 {
			t.Fatalf("sum by linked field %v %v", sum, err)
		}
		// Cascade: note clears, guard restricts, line cascades.
		note, err := services.Records.Create(ctx, session, "Note",
			map[string]Value{"Name": "Hi", "Product": pgCakeID})
		if err != nil {
			t.Fatal(err)
		}
		guard, err := services.Records.Create(ctx, session, "Guard",
			map[string]Value{"Name": "Deal", "Product": pgCakeID})
		if err != nil {
			t.Fatal(err)
		}
		if err := services.Records.Delete(ctx, session, "Product", pgCakeID); err == nil ||
			!strings.Contains(err.Error(), "restricted") {
			t.Fatalf("restrict err %v", err)
		}
		if err := services.Records.Delete(ctx, session, "Guard", guard["Id"].(string)); err != nil {
			t.Fatal(err)
		}
		if err := services.Records.Delete(ctx, session, "Product", pgCakeID); err != nil {
			t.Fatal(err)
		}
		cleared, err := services.Records.Get(ctx, session, "Note", note["Id"].(string))
		if err != nil {
			t.Fatal(err)
		}
		if _, occupied := cleared["Product"]; occupied {
			t.Fatalf("lookup not cleared: %v", cleared)
		}
		// Restore the deletion group: product back, lookup restored.
		group := fixture.scalar(`SELECT deletion_group_id::text FROM md_records
			WHERE tenant_id=$1 AND id=$2`, pgTenant1, pgCakeID).(string)
		if err := fixture.server.core.restoreRecordTree(ctx, session, group); err != nil {
			t.Fatalf("restore: %v", err)
		}
		if _, err := services.Records.Get(ctx, session, "Product", pgCakeID); err != nil {
			t.Fatalf("product not restored: %v", err)
		}
		restored, err := services.Records.Get(ctx, session, "Note", note["Id"].(string))
		if err != nil || restored["Product"] != pgCakeID {
			t.Fatalf("lookup not restored %v %v", err, restored)
		}
		// Master-detail cascade + restore.
		if err := services.Records.Delete(ctx, session, "Cart", cartID); err != nil {
			t.Fatal(err)
		}
		if _, err := services.Records.Get(ctx, session, "Line", first["Id"].(string)); err == nil {
			t.Fatal("line not cascaded")
		}
		group = fixture.scalar(`SELECT deletion_group_id::text FROM md_records
			WHERE tenant_id=$1 AND id=$2`, pgTenant1, cartID).(string)
		if err := fixture.server.core.restoreRecordTree(ctx, session, group); err != nil {
			t.Fatalf("cart restore: %v", err)
		}
		if _, err := services.Records.Get(ctx, session, "Line", first["Id"].(string)); err != nil {
			t.Fatalf("line not restored: %v", err)
		}
	})

	t.Run("flows-scheduled-event", func(t *testing.T) {
		outputs, err := services.Flows.RunFlow(ctx, session, "Calc", nil)
		if err != nil {
			t.Fatalf("runFlow: %v", err)
		}
		if outputs["Label"] != "big" {
			t.Fatalf("calc outputs %v", outputs)
		}
		if fixture.auditCount("calc") == 0 {
			t.Fatal("calc flow did not create audit")
		}
		// Scheduled dispatch over records, deduped.
		seeded, err := services.Records.Create(ctx, session, "Product",
			map[string]Value{"Name": "ScheduledTea", "Price": 1.0})
		if err != nil {
			t.Fatal(err)
		}
		now := time.Date(2026, 12, 21, 3, 0, 0, 0, time.UTC)
		fixture.server.core.dispatchScheduledJobs(ctx, now)
		stored, err := services.Records.Get(ctx, session, "Product", seeded["Id"].(string))
		if err != nil || stored["Price"] != 7.77 {
			t.Fatalf("scheduled price %v %v", err, stored)
		}
		if _, err := services.Records.Update(ctx, session, "Product", seeded["Id"].(string),
			map[string]Value{"Price": 1.0}, UpdateOptions{}); err != nil {
			t.Fatal(err)
		}
		fixture.server.core.dispatchScheduledJobs(ctx, now)
		stored, _ = services.Records.Get(ctx, session, "Product", seeded["Id"].(string))
		if stored["Price"] != 1.0 {
			t.Fatalf("scheduled dedup failed: %v", stored)
		}
		// Platform event: async delivery, not same transaction.
		if err := services.Flows.PublishEvent(ctx, session, "OrderPlaced",
			map[string]Value{"Note": "FromEventPG"}); err != nil {
			t.Fatalf("publish: %v", err)
		}
		before, err := services.Data.Query(ctx, session, Query{
			Object: "Product", AllFields: true,
			Filter: &Filter{Operator: FilterEqual, Field: "Name", Value: "FromEventPG"},
		})
		if err != nil || before.Total != 0 {
			t.Fatalf("subscriber ran in publish tx: %v %d", err, before.Total)
		}
		// Worker tick: enqueue pending, then run queued deliveries.
		fixture.server.core.dispatchPlatformEvents(ctx)
		fixture.server.core.dispatchPlatformEvents(ctx)
		after, err := services.Data.Query(ctx, session, Query{
			Object: "Product", AllFields: true,
			Filter: &Filter{Operator: FilterEqual, Field: "Name", Value: "FromEventPG"},
		})
		if err != nil || after.Total != 1 {
			status := fixture.scalar(`SELECT COALESCE(string_agg(status||':'||COALESCE(error_code,''),','),'none')
				FROM md_platform_event_deliveries WHERE tenant_id=$1`, pgTenant1)
			messageStatus := fixture.scalar(`SELECT COALESCE(string_agg(status||':'||COALESCE(error_code,''),','),'none')
				FROM md_platform_event_messages WHERE tenant_id=$1`, pgTenant1)
			subs := fixture.scalar(`SELECT count(*) FROM md_flow_trigger_subscriptions s
				JOIN md_flow_definitions f ON f.tenant_id=s.tenant_id AND f.id=s.flow_id
				WHERE s.tenant_id=$1 AND s.flow_type='Platform Event-Triggered Flow'
				  AND s.trigger_key='OrderPlaced' AND s.active=true AND f.active=true AND f.archived=false`, pgTenant1)
			actors := fixture.scalar(`SELECT count(*) FROM md_tenant_automation_settings s
				JOIN md_users u ON u.tenant_id=s.tenant_id AND u.id=s.flow_service_user_id AND u.enabled=true
				WHERE s.tenant_id=$1`, pgTenant1)
			jobs := fixture.scalar(`SELECT COALESCE(string_agg(id||':'||COALESCE(error,''),','),'none')
				FROM go_publish_scheduled_actions`)
			t.Fatalf("subscriber records %v %d deliveries=%v messages=%v subs=%v actors=%v jobs=%v",
				err, after.Total, status, messageStatus, subs, actors, jobs)
		}
		messages := fixture.scalar(`SELECT count(*) FROM md_platform_event_messages
			WHERE tenant_id=$1 AND event_api_name='OrderPlaced'`, pgTenant1).(int64)
		if messages == 0 {
			t.Fatal("no platform event message row")
		}
	})

	t.Run("context-slots-orchestration-rollback", func(t *testing.T) {
		if _, err := services.Flows.BusinessContext(ctx, session, "set", "Store", pgStoreID); err != nil {
			t.Fatalf("context set: %v", err)
		}
		got, err := services.Flows.BusinessContext(ctx, session, "get", "Store", "")
		if err != nil || got != pgStoreID {
			t.Fatalf("context get %q %v", got, err)
		}
		if _, err := services.Flows.BusinessContext(ctx, session, "clear", "Store", ""); err != nil {
			t.Fatalf("context clear: %v", err)
		}
		if got, _ := services.Flows.BusinessContext(ctx, session, "get", "Store", ""); got != "" {
			t.Fatalf("context after clear %q", got)
		}

		config := map[string]Value{
			"mode": "list", "appointmentObject": "Appointment", "scheduleObject": "Schedule",
			"startField": "StartsAt", "endField": "EndsAt", "staffField": "StaffId",
			"durationMinutes": 30.0, "maximumSlots": 12.0,
			"businessCalendarGuard": map[string]Value{"startInput": "StartsAt", "endInput": "EndsAt"},
			"availabilityGuard": map[string]Value{"schedule": map[string]Value{
				"staff": "Staff", "weekday": "Weekday", "start": "StartTime",
				"end": "EndTime", "active": "Active",
			}},
		}
		openDay := time.Now().AddDate(0, 0, 2).Format("2006-01-02")
		slots, err := services.Flows.AvailableSlots(ctx, session, config,
			map[string]Value{"date": openDay, "staffId": pgCashier, "timeZone": "Europe/London"})
		if err != nil || len(slots) == 0 {
			t.Fatalf("open day slots %v %v", err, slots)
		}
		holiday := time.Now().AddDate(0, 0, 1).Format("2006-01-02")
		slots, err = services.Flows.AvailableSlots(ctx, session, config,
			map[string]Value{"date": holiday, "staffId": pgCashier, "timeZone": "Europe/London"})
		if err != nil || len(slots) != 0 {
			t.Fatalf("holiday slots %v %v", err, slots)
		}

		values := map[string]Value{
			"approvalMode": "ANY", "object": "Product", "recordId": pgTeaID,
			"approvalProcessApiName": "ManagerProcess",
		}
		if _, err := services.Flows.OrchestrationStage(ctx, session, "ManagerApproval", values); err != errOrchestrationWaiting {
			t.Fatalf("orchestration first err %v", err)
		}
		requests := fixture.scalar(`SELECT count(*) FROM md_approval_requests
			WHERE tenant_id=$1 AND approver_id=$2 AND status='Pending'`, pgTenant1, pgApprover).(int64)
		if requests != 1 {
			t.Fatalf("pending approval requests %d", requests)
		}
		// On a till the platform hears of it: what the till tells makes the same request there.
		till, group := &tillSync{}, fixture.scalar(`SELECT group_id::text FROM md_approval_requests
			WHERE tenant_id=$1 AND approver_id=$2 AND status='Pending'`, pgTenant1, pgApprover).(string)
		fixture.exec(tillTellDDL)
		if err := till.askApproval(ctx, fixture.server.core.database, session, group); err != nil {
			t.Fatalf("the till's request: %v", err)
		}
		var news tillNews
		if err := json.Unmarshal([]byte(fixture.scalar(`SELECT body::text FROM till_tell WHERE kind='approval-ask'`).(string)), &news); err != nil || news.Record != pgTeaID {
			t.Fatalf("told %v %+v", err, news)
		}
		const whole = `SELECT (to_jsonb(a) - 'created_at')::text FROM md_approval_requests a WHERE group_id=$1`
		asked := fixture.scalar(whole, group)
		fixture.exec(`DELETE FROM md_approval_requests WHERE group_id=$1`, group)
		for range 2 { // told twice: once is enough
			if err := fixture.server.core.tillApprovalAsked(ctx, tillLink{tenantID: pgTenant1}, news); err != nil {
				t.Fatalf("the platform's request: %v", err)
			}
		}
		if there := fixture.scalar(whole, group); there != asked {
			t.Fatalf("the platform has %v, the till %v", there, asked)
		}
		fixture.exec(`UPDATE md_approval_requests SET status='Approved',
			decided_at=now(), decided_by=$2
			WHERE tenant_id=$1 AND approver_id=$2 AND status='Pending'`, pgTenant1, pgApprover)
		outcome, err := services.Flows.OrchestrationStage(ctx, session, "ManagerApproval", values)
		if err != nil || outcome != "Approved" {
			t.Fatalf("orchestration outcome %q %v", outcome, err)
		}

		if err := services.Transactions.Rollback(ctx, session); err == nil {
			t.Fatal("rollback outside transaction passed")
		}
		err = services.Transactions.InTransaction(ctx, session, TransactionOptions{},
			func(tx Services) error {
				if _, err := tx.Records.Create(ctx, session, "Product",
					map[string]Value{"Name": "RolledBackPG", "Price": 1.0}); err != nil {
					return err
				}
				if err := tx.Transactions.Rollback(ctx, session); err != nil {
					return err
				}
				_, err := tx.Records.Create(ctx, session, "Product",
					map[string]Value{"Name": "KeptPG", "Price": 2.0})
				return err
			})
		if err != nil {
			t.Fatalf("transaction rollback: %v", err)
		}
		for name, want := range map[string]int64{"RolledBackPG": 0, "KeptPG": 1} {
			result, err := services.Data.Query(ctx, session, Query{
				Object: "Product", AllFields: true,
				Filter: &Filter{Operator: FilterEqual, Field: "Name", Value: name},
			})
			if err != nil || result.Total != want {
				t.Fatalf("%s total %d want %d (%v)", name, result.Total, want, err)
			}
		}
	})

	t.Run("credentials-index", func(t *testing.T) {
		names, err := services.Credentials.ConnectedNames(ctx, session)
		if err != nil || len(names) != 3 || names[0] != "Email" {
			t.Fatalf("connected names %v %v", err, names)
		}
		status, err := services.Credentials.SendMessage(ctx, session, ChannelEmail, "Email",
			[]string{"buyer@example.test", "Receipt", "Thanks"}, "pg-test-1")
		if err != nil || status != 200 {
			t.Fatalf("sendMessage %d %v", status, err)
		}
		// Queued inside a transaction: sent after commit.
		before := len(fixture.providerHits)
		err = services.Transactions.InTransaction(ctx, session, TransactionOptions{},
			func(tx Services) error {
				_, err := tx.Credentials.SendMessage(ctx, session, ChannelSMS, "Email",
					[]string{"07000000000", "Ready"}, "pg-test-2")
				return err
			})
		if err != nil {
			t.Fatalf("queued send: %v", err)
		}
		fixture.providerMu.Lock()
		hits := append([]string{}, fixture.providerHits...)
		fixture.providerMu.Unlock()
		if len(hits) != before+1 || !strings.Contains(hits[len(hits)-1], "/sms") ||
			!strings.Contains(hits[len(hits)-1], "Bearer provider-secret") {
			t.Fatalf("provider hits %v", hits)
		}
		// Connector registry on PG: SumUp on the machine given,
		// CheckStatus Paid, PayPal OAuth order.
		payment, err := services.Credentials.Callout(ctx, session, "SumUpConnector.StartPayment",
			map[string]Value{"Amount": 12.5, "Reference": "Sale 1", "DeviceId": "reader-9"}, "pg-pay-key-1")
		if err != nil {
			t.Fatalf("card callout: %v", err)
		}
		output, _ := payment.Body.(Record)
		if output["PaymentId"] != "pay-1" || output["DeviceId"] != "reader-9" {
			t.Fatalf("card output %v", output)
		}
		checked, err := services.Credentials.Callout(ctx, session, "SumUp.CheckStatus",
			map[string]Value{"PaymentId": "pay-1"}, "pg-pay-key-2")
		if err != nil {
			t.Fatalf("check callout: %v", err)
		}
		output, _ = checked.Body.(Record)
		if output["Result"] != "Paid" {
			t.Fatalf("check output %v", output)
		}
		order, err := services.Credentials.Callout(ctx, session, "PayPal.CreateOrder",
			map[string]Value{"Amount": 9.99, "Reference": "Sale"}, "pg-qr-key-1")
		if err != nil {
			t.Fatalf("qr callout: %v", err)
		}
		output, _ = order.Body.(Record)
		if output["Id"] != "order-1" || output["Status"] != "CREATED" {
			t.Fatalf("qr output %v", output)
		}
		fixture.providerMu.Lock()
		payHits := append([]string{}, fixture.providerHits...)
		fixture.providerMu.Unlock()
		joined := strings.Join(payHits, "\n")
		if !strings.Contains(joined, "/v0.1/merchants/M123/readers/reader-9/checkout") ||
			strings.Count(joined, "auth=Bearer ") < 4 ||
			!strings.Contains(joined, "/v1/oauth2/token") {
			t.Fatalf("provider hits %v", payHits)
		}
		// Index hints created concurrently at load.
		indexes := fixture.scalar(`SELECT count(*) FROM pg_indexes
			WHERE indexname LIKE 'go_idx_%'`).(int64)
		if indexes < 2 {
			t.Fatalf("go_idx indexes %d, warnings %v", indexes, fixture.server.LoadWarnings())
		}
	})

	t.Run("guest-pairing-mirror", func(t *testing.T) {
		link, err := services.Guests.GuestLink(ctx, session, "TILL", pgTeaID)
		if err != nil {
			t.Fatalf("guest link: %v", err)
		}
		token := link[strings.LastIndex(link, "/")+1:]
		status, body := requestJSON(t, fixture.handler, "POST", "/api/go/auth/guest/open", "",
			map[string]any{"token": token})
		if status != http.StatusOK || body["recordId"] != pgTeaID || body["access_token"] == "" {
			t.Fatalf("guest open %d %v", status, body)
		}
		status, _ = requestJSON(t, fixture.handler, "POST", "/api/go/auth/guest/open", "",
			map[string]any{"token": "00000000000000000000000000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"})
		if status != http.StatusGone {
			t.Fatalf("guest open invalid status %d", status)
		}
		// Pairing + mirror.
		_, start := requestJSON(t, fixture.handler, "POST", "/api/go/auth/screen/start", "",
			map[string]any{"screenKey": "pg-screen-key-0123456789abcd"})
		status, screen := requestJSON(t, fixture.handler, "POST", "/api/go/screens/approve", fixture.token,
			map[string]any{"code": start["code"], "deviceKey": "pg-till-key-0123456789abcd",
				"appId": "TILL", "pageApiName": "home", "name": "Counter"})
		if status != http.StatusOK {
			t.Fatalf("approve %d %v", status, screen)
		}
		_, paired := requestJSON(t, fixture.handler, "POST", "/api/go/auth/screen/poll", "",
			map[string]any{"poll": start["poll"]})
		if paired["status"] != "paired" || paired["key"] == "" {
			t.Fatalf("paired %v", paired)
		}
		status, resumed := requestJSON(t, fixture.handler, "POST", "/api/go/auth/screen/resume", "",
			map[string]any{"key": paired["key"]})
		if status != http.StatusOK || resumed["access_token"] == "" {
			t.Fatalf("resume %d %v", status, resumed)
		}
		mirrorKey := "pg-till-key-0123456789abcd"
		sale := "77777777-7777-4777-8777-777777777799"
		status, answer := requestJSON(t, fixture.handler, "POST", "/api/go/screens/session", fixture.token,
			map[string]any{"deviceKey": mirrorKey, "sessionId": sale})
		if status != http.StatusOK || answer["ok"] != true {
			t.Fatalf("mirror session %d %v", status, answer)
		}
		status, answer = requestJSON(t, fixture.handler, "POST", "/api/go/screens/tab", fixture.token,
			map[string]any{"deviceKey": mirrorKey, "page": "home", "multiPage": "Main", "tab": 2})
		if status != http.StatusOK || answer["screens"] != float64(1) {
			t.Fatalf("mirror tab %d %v", status, answer)
		}
		status, answer = requestJSON(t, fixture.handler, "POST", "/api/go/screens/value", fixture.token,
			map[string]any{"deviceKey": mirrorKey, "page": "home",
				"component": "Cart", "property": "Value", "value": 12.5})
		if status != http.StatusOK || answer["screens"] != float64(1) {
			t.Fatalf("mirror value %d %v", status, answer)
		}
		status, answer = requestJSON(t, fixture.handler, "POST", "/api/go/screens/run", fixture.token,
			map[string]any{"deviceKey": mirrorKey, "page": "home", "sub": "PlayLoop"})
		if status != http.StatusOK || answer["screens"] != float64(1) {
			t.Fatalf("mirror run %d %v", status, answer)
		}
		status, answer = requestJSON(t, fixture.handler, "POST", "/api/go/screens/current-session", fixture.token,
			map[string]any{"mirrorKey": mirrorKey})
		if status != http.StatusOK || answer["sessionId"] != sale {
			t.Fatalf("mirror current %d %v", status, answer)
		}
		status, answer = requestJSON(t, fixture.handler, "POST", "/api/go/screens/corner", fixture.token,
			map[string]any{"screenKey": "pg-screen-key-0123456789abcd", "mirrorKey": mirrorKey})
		if status != http.StatusOK || len(answer["code"].(string)) != 4 {
			t.Fatalf("mirror corner %d %v", status, answer)
		}
	})

	t.Run("signin-person", func(t *testing.T) {
		// Staff PIN: same token, staff identity on the family.
		staffSession, tokens, err := services.Sessions.SignInPerson(ctx, session, pgStaffID, "4321")
		if err != nil {
			t.Fatalf("staff sign-in: %v", err)
		}
		if staffSession.StaffID() != pgStaffID || staffSession.StaffName() != "Sam Staff" ||
			tokens.AccessToken != "" {
			t.Fatalf("staff session %q %q tokens %+v",
				staffSession.StaffID(), staffSession.StaffName(), tokens)
		}
		rows := fixture.scalar(`SELECT count(*) FROM md_session_staff
			WHERE tenant_id=$1 AND staff_member_id=$2`, pgTenant1, pgStaffID).(int64)
		if rows != 1 {
			t.Fatalf("md_session_staff rows %d", rows)
		}
		// Wrong staff PIN x5 locks; correct PIN then refused Locked.
		for attempt := 0; attempt < 5; attempt++ {
			if _, _, err := services.Sessions.SignInPerson(ctx, session, pgStaffID, "0000"); err == nil {
				t.Fatal("wrong staff PIN accepted")
			}
		}
		if _, _, err := services.Sessions.SignInPerson(ctx, session, pgStaffID, "4321"); err == nil ||
			!strings.Contains(err.Error(), "Locked") {
			t.Fatalf("locked staff PIN err %v", err)
		}
		fixture.exec(`UPDATE md_staff_pins SET failures=0, locked_until=NULL
			WHERE tenant_id=$1 AND staff_member_id=$2`, pgTenant1, pgStaffID)
		// User PIN: new session + tokens for the manager.
		managerSession, tokens, err := services.Sessions.SignInPerson(ctx, session, pgManager, "9876")
		if err != nil {
			t.Fatalf("user PIN sign-in: %v", err)
		}
		if managerSession.UserID() != pgManager || tokens.AccessToken == "" {
			t.Fatalf("manager session %q tokens empty=%v", managerSession.UserID(), tokens.AccessToken == "")
		}
		validated, err := services.Sessions.ValidateAccessToken(ctx, tokens.AccessToken)
		if err != nil || validated.UserID() != pgManager {
			t.Fatalf("validate manager token %v %q", err, validated.UserID())
		}
		// Wrong user PIN x5 locks the manager PIN (5th wrong is
		// wrong-PIN, next is Locked, as main).
		for attempt := 0; attempt < 5; attempt++ {
			if _, _, err := services.Sessions.SignInPerson(ctx, session, pgManager, "0000"); err == nil ||
				!strings.Contains(err.Error(), "Wrong PIN") {
				t.Fatalf("wrong user PIN %d err %v", attempt, err)
			}
		}
		if _, _, err := services.Sessions.SignInPerson(ctx, session, pgManager, "9876"); err == nil ||
			!strings.Contains(err.Error(), "Locked") {
			t.Fatalf("locked user PIN err %v", err)
		}
		fixture.exec(`UPDATE md_users SET till_pin_failures=0, till_pin_locked_until=NULL
			WHERE tenant_id=$1 AND id=$2`, pgTenant1, pgManager)
	})

	// A till PIN works under any login of the shop; the person works as their own user.
	t.Run("staff-pin-any-login", func(t *testing.T) {
		// The PIN 8642 as the main server's StaffPinService keeps it: changed in Records there, used here.
		const mainHash = "scrypt:ff5051ee7bae75a687a567db1e601094:b3b6ad4d24b0ace97e804a36da4e2290ec03f47691ef57f2d468e5a0df3b600a182e0be808dbd6557d7e8c888ebe83d30c5109abc9b5edbb8d71b20af80735a2"
		for _, id := range []string{pgBossID, pgHelperID, pgNoRoleID, pgNoUserID} {
			fixture.exec(`INSERT INTO md_staff_pins (tenant_id,staff_member_id,pin_hash) VALUES ($1,$2,$3)`, pgTenant1, id, mainHash)
		}
		defer fixture.exec(`DELETE FROM md_session_staff WHERE tenant_id=$1`, pgTenant1)
		signIn := func(id, pin string) error {
			_, _, err := services.Sessions.SignInPerson(ctx, session, id, pin)
			return err
		}
		refused := func(err error, words string) {
			t.Helper()
			if err == nil || !strings.Contains(err.Error(), words) {
				t.Fatalf("wanted %q, got %v", words, err)
			}
		}
		permission := func(err error) {
			t.Helper()
			var known *Error
			if !errors.As(err, &known) || known.Code != CodePermissionDenied {
				t.Fatalf("wanted a permission refusal, got %v", err)
			}
		}
		working := func() Session {
			t.Helper()
			validated, err := services.Sessions.ValidateAccessToken(ctx, fixture.token)
			if err != nil {
				t.Fatal(err)
			}
			return validated
		}
		update := func(as Session, id string, values map[string]Value) error {
			_, err := services.Records.Update(ctx, as, "StaffMember", id, values, UpdateOptions{})
			return err
		}
		status := func(as Session, id string) pinState {
			t.Helper()
			state, err := fixture.server.core.pinStatus(ctx, as, id)
			if err != nil {
				t.Fatal(err)
			}
			return state
		}
		// Bo works for the manager's user, on the cashier's sign-in.
		if err := signIn(pgBossID, "8642"); err != nil {
			t.Fatalf("a PIN under another login: %v", err)
		}
		if bo := working(); bo.UserID() != pgManager || bo.StaffID() != pgBossID {
			t.Fatalf("Bo works as %s, staff %s", bo.UserID(), bo.StaffID())
		}
		refused(signIn(pgNoRoleID, "8642"), "no role")
		refused(signIn(pgNoUserID, "8642"), "no user")
		stranger := session
		stranger.tenantID, stranger.userID = pgTenant2, pgTenant2Usr
		if _, _, err := services.Sessions.SignInPerson(ctx, stranger, pgBossID, "8642"); err == nil || status(stranger, pgBossID).reason != "" {
			t.Fatalf("another shop: %v", err)
		}
		guest := session
		guest.guest = true
		if _, _, err := services.Sessions.SignInPerson(ctx, guest, pgBossID, "8642"); err == nil || status(guest, pgBossID).reason != "" {
			t.Fatalf("a guest: %v", err)
		}
		if ok, err := services.Permissions.VerifyPIN(ctx, session, pgBossID, "8642"); err != nil || !ok {
			t.Fatalf("a manager's approval: %v %v", ok, err)
		}

		// The till Admin changes a PIN in Records: the old one stops.
		if err := signIn(pgStaffID, "4321"); err != nil {
			t.Fatal(err)
		}
		admin := working()
		if err := update(admin, pgHelperID, map[string]Value{"Pin": "1212"}); err != nil {
			t.Fatalf("an Admin changes a PIN: %v", err)
		}
		refused(signIn(pgHelperID, "8642"), "Wrong PIN")
		if state := status(session, pgHelperID); state.reason != "wrong" || state.message() != "Wrong PIN. 4 tries left" {
			t.Fatalf("status %+v", state)
		}
		for range 4 {
			_ = signIn(pgHelperID, "0000")
		}
		refused(signIn(pgHelperID, "1212"), "Locked")
		if state := status(session, pgHelperID); state.reason != "locked" || state.lockedMinutes != 15 {
			t.Fatalf("status %+v", state)
		}
		if err := update(admin, pgHelperID, map[string]Value{"Pin": "1313"}); err != nil {
			t.Fatal(err)
		}
		if err := signIn(pgHelperID, "1313"); err != nil {
			t.Fatalf("a new PIN unlocks: %v", err)
		}
		// Hal is a Cashier with no set: never the user's full rights, and no way to more.
		helper := working()
		if ok, err := services.Permissions.Allowed(ctx, helper, "Security", "manage"); err != nil || ok {
			t.Fatalf("a Cashier without a set has everything: %v %v", ok, err)
		}
		permission(update(helper, pgStaffID, map[string]Value{"Pin": "9999"}))
		permission(update(helper, pgBossID, map[string]Value{"PinSet": false}))
		permission(update(helper, pgHelperID, map[string]Value{"Role": "Admin"}))
		permission(update(session, pgHelperID, map[string]Value{"User": pgManager}))
		permission(update(session, pgBossID, map[string]Value{"Pin": "9999"}))
		// An Admin of one user is no way into another.
		permission(update(admin, pgBossID, map[string]Value{"Pin": "9999"}))
		permission(update(admin, pgHelperID, map[string]Value{"User": pgManager}))
		if err := update(helper, pgHelperID, map[string]Value{"Role": "Cashier", "User": pgCashier}); err != nil {
			t.Fatalf("the same values are no change: %v", err)
		}
		// One's own PIN: with the PIN one has (CHANGEPIN), never on the record.
		permission(update(helper, pgHelperID, map[string]Value{"Pin": "1414"}))
		permission(update(helper, pgHelperID, map[string]Value{"PinSet": false}))
		change := func(as Session, old, next string) string {
			t.Helper()
			state, err := fixture.server.core.changeOwnPIN(ctx, as, old, next)
			if err != nil {
				t.Fatal(err)
			}
			return state.reason
		}
		if got := []string{change(session, "1313", "1414"), change(helper, "1313", "12"), change(helper, "0000", "1414"), change(helper, "1313", "1414")}; !slices.Equal(got, []string{"nostaff", "badpin", "wrong", "ok"}) {
			t.Fatalf("CHANGEPIN %v", got)
		}
		refused(signIn(pgHelperID, "1313"), "Wrong PIN")
		if err := signIn(pgHelperID, "1414"); err != nil {
			t.Fatal(err)
		}
		for range 5 {
			_ = change(helper, "0000", "1515")
		}
		if got := change(helper, "1414", "1515"); got != "locked" {
			t.Fatalf("five wrong tries lock CHANGEPIN too: %s", got)
		}
		// A first PIN, also after a reset, is an Admin's to set.
		if err := update(admin, pgHelperID, map[string]Value{"PinSet": false}); err != nil {
			t.Fatalf("an Admin resets: %v", err)
		}
		if state := status(session, pgHelperID); state.message() != "No PIN yet. Ask your admin to set it" {
			t.Fatalf("status %+v", state)
		}
		permission(update(helper, pgHelperID, map[string]Value{"Pin": "1414"}))
		permission(update(session, pgHelperID, map[string]Value{"Pin": "1414"}))
		if err := update(admin, pgHelperID, map[string]Value{"Pin": "1414"}); err != nil {
			t.Fatalf("an Admin sets a first PIN: %v", err)
		}
		if err := update(admin, pgStaffID, map[string]Value{"Pin": "4321"}); err != nil {
			t.Fatalf("an Admin's own PIN: %v", err)
		}
		// New staff need a PIN by the end of the action that adds them.
		person := map[string]Value{"Name": "Nell", "User": pgCashier, "Role": "Cashier", "Active": true}
		_, err := services.Records.Create(ctx, admin, "StaffMember", person)
		refused(err, "New staff need a PIN")
		err = services.Transactions.InTransaction(ctx, admin, TransactionOptions{}, func(tx Services) error {
			made, err := tx.Records.Create(ctx, admin, "StaffMember", person)
			if err != nil {
				return err
			}
			_, err = tx.Records.Update(ctx, admin, "StaffMember", toText(made["Id"]), map[string]Value{"Pin": "1616"}, UpdateOptions{})
			return err
		})
		if err != nil {
			t.Fatalf("the PIN in the action's next step: %v", err)
		}
		person["Active"] = false
		if _, err := services.Records.Create(ctx, admin, "StaffMember", person); err != nil {
			t.Fatalf("not active, no PIN: %v", err)
		}
		if err := update(admin, pgHelperID, map[string]Value{"Active": false}); err != nil {
			t.Fatal(err)
		}
		refused(signIn(pgHelperID, "1414"), "Wrong PIN")
		if state := status(session, pgHelperID); state.reason != "inactive" {
			t.Fatalf("status %+v", state)
		}

		// A new shop: nobody has a PIN. Its Admin makes the first one at the till, on a login that may
		// manage users; of two at once, one is first.
		fixture.exec(`DELETE FROM md_staff_pins WHERE tenant_id=$1`, pgTenant1)
		permission(update(session, pgStaffID, map[string]Value{"Pin": "4321"}))
		fixture.exec(`INSERT INTO md_permission_sets (tenant_id,api_name) VALUES ($1,'FirstPin')`, pgTenant1)
		fixture.exec(`INSERT INTO md_permission_rules (tenant_id,permission_set_id,resource,action,effect)
			SELECT $1,id,'SystemPermission:ManageUsers','read','allow' FROM md_permission_sets WHERE tenant_id=$1 AND api_name='FirstPin'`, pgTenant1)
		fixture.exec(`INSERT INTO md_permission_assignments (tenant_id,user_id,permission_set_id)
			SELECT $1,$2,id FROM md_permission_sets WHERE tenant_id=$1 AND api_name='FirstPin'`, pgTenant1, pgCashier)
		fixture.server.core.forgetDecisions()
		permission(update(session, pgNoRoleID, map[string]Value{"Pin": "4321"}))
		answers := make(chan error, 2)
		for _, id := range []string{pgStaffID, pgBossID} {
			go func() { answers <- update(session, id, map[string]Value{"Pin": "4321"}) }()
		}
		first, second := <-answers, <-answers
		if first != nil {
			first, second = second, first
		}
		if first != nil {
			t.Fatalf("nobody could make the first PIN: %v / %v", first, second)
		}
		permission(second)
		fixture.exec(`DELETE FROM md_permission_assignments WHERE tenant_id=$1 AND permission_set_id IN (SELECT id FROM md_permission_sets WHERE tenant_id=$1 AND api_name='FirstPin')`, pgTenant1)
		fixture.server.core.forgetDecisions()
	})

	t.Run("wait-createpdf", func(t *testing.T) {
		app := App{TenantID: pgTenant1, AppID: pgAppID, AppAPI: "TILL", Version: 1}
		// CREATEPDF immediate: browser device step, answer resumes.
		result, err := services.Flows.ExecuteAction(ctx, session, app,
			"home/pdf/actionFlows", "click", ActionInputs{})
		if err != nil {
			t.Fatalf("createpdf action: %v", err)
		}
		if result.Needs == nil || result.Needs.Kind != NeedsCreatePDF ||
			result.Needs.Template != "Receipt" || result.Needs.RecordID != pgTeaID {
			t.Fatalf("createpdf needs %+v", result.Needs)
		}
		result, err = services.Flows.ExecuteAction(ctx, session, app,
			"home/pdf/actionFlows", "click", ActionInputs{
				Answers: map[string]Value{"createPdf": Record{"FileId": "asset:pg1"}},
			})
		if err != nil {
			t.Fatalf("createpdf answer: %v", err)
		}
		if pdf, _ := result.Values["pdf"].(Record); pdf["FileId"] != "asset:pg1" {
			t.Fatalf("pdf alias %v", result.Values["pdf"])
		}
		// Documents server render: real PDF stored in
		// md_tenant_media_assets, main FileId asset:<uuid>.
		fileID, err := services.Documents.CreatePDF(ctx, session, "Receipt", pgTeaID)
		if err != nil || !strings.HasPrefix(fileID, "asset:") {
			t.Fatalf("documents render %q %v", fileID, err)
		}
		storedName := fixture.scalar(`SELECT name FROM md_tenant_media_assets
			WHERE tenant_id=$1 AND id=$2`, pgTenant1, strings.TrimPrefix(fileID, "asset:"))
		if storedName != "Receipt-"+pgTeaID+".pdf" {
			t.Fatalf("stored pdf name %v", storedName)
		}
		head := fixture.scalar(`SELECT convert_from(substring(content from 1 for 5),'UTF8')
			FROM md_tenant_media_assets WHERE tenant_id=$1 AND id=$2`,
			pgTenant1, strings.TrimPrefix(fileID, "asset:"))
		if head != "%PDF-" {
			t.Fatalf("stored pdf head %v", head)
		}
		merged := fixture.scalar(`SELECT position(convert_to('Receipt for Tea','UTF8') in content) > 0
			FROM md_tenant_media_assets
			WHERE tenant_id=$1 AND id=$2`, pgTenant1, strings.TrimPrefix(fileID, "asset:"))
		if merged != true {
			t.Fatal("stored pdf missing merged record value")
		}
		if _, err := services.Documents.CreatePDF(ctx, session, "Nope", pgTeaID); err == nil ||
			!strings.Contains(err.Error(), "Published Print Template unavailable") {
			t.Fatalf("missing template err %v", err)
		}
		// WAIT interpreter: durable job resumes and creates the record.
		before := fixture.auditCount("wait-resumed")
		result, err = services.Flows.ExecuteAction(ctx, session, app,
			"home/wait/actionFlows", "click", ActionInputs{})
		if err != nil {
			t.Fatalf("wait action: %v", err)
		}
		if result.Wait == nil || result.Wait.Seconds != 1 {
			t.Fatalf("wait result %+v", result.Wait)
		}
		deadline := time.Now().Add(15 * time.Second)
		for fixture.auditCount("wait-resumed") != before+1 {
			if time.Now().After(deadline) {
				jobs := fixture.scalar(`SELECT count(*) FROM go_publish_scheduled_actions
					WHERE done_at IS NULL AND error IS NULL`).(int64)
				t.Fatalf("WAIT did not resume; pending jobs %d", jobs)
			}
			time.Sleep(250 * time.Millisecond)
		}
		// WAIT then CREATEPDF: continuation renders server-side and
		// the durable job completes.
		result, err = services.Flows.ExecuteAction(ctx, session, app,
			"home/waitpdf/actionFlows", "click", ActionInputs{})
		if err != nil || result.Wait == nil {
			t.Fatalf("waitpdf %v %+v", err, result.Wait)
		}
		deadline = time.Now().Add(15 * time.Second)
		for {
			status := fixture.scalar(`SELECT CASE WHEN error IS NOT NULL THEN 'error'
				WHEN done_at IS NOT NULL THEN 'done' ELSE 'pending' END
				FROM go_publish_scheduled_actions
				WHERE id LIKE 'wait:%' ORDER BY created_at DESC LIMIT 1`)
			if status == "done" {
				break
			}
			if status == "error" {
				t.Fatal("waitpdf job ended in error")
			}
			if time.Now().After(deadline) {
				t.Fatalf("waitpdf job status %v", status)
			}
			time.Sleep(250 * time.Millisecond)
		}
		// WAIT registered action: durable job resumes generated code.
		resumed := make(chan string, 1)
		err = services.Flows.RegisterAction(app, "home/registered/actionFlows", "click",
			func(_ context.Context, _ Services, _ Session, inputs ActionInputs) (ActionResult, error) {
				if inputs.Continuation == "" {
					return ActionResult{Wait: &WaitRequest{Seconds: 1, ResumeStep: "step-2"}}, nil
				}
				resumed <- inputs.Continuation
				return ActionResult{}, nil
			})
		if err != nil {
			t.Fatal(err)
		}
		result, err = services.Flows.ExecuteAction(ctx, session, app,
			"home/registered/actionFlows", "click", ActionInputs{})
		if err != nil || result.Wait == nil || result.Wait.ResumeStep != "step-2" {
			t.Fatalf("registered wait %v %+v", err, result.Wait)
		}
		select {
		case continuation := <-resumed:
			if continuation != "step-2" {
				t.Fatalf("continuation %q", continuation)
			}
		case <-time.After(15 * time.Second):
			t.Fatal("registered action did not resume after WAIT on PG")
		}
	})

	t.Run("guest-pairing-screens", func(t *testing.T) {
		// Guest-pairing approve: screen paired to the guest record.
		_, start := requestJSON(t, fixture.handler, "POST", "/api/go/auth/screen/start", "",
			map[string]any{"screenKey": "pg-guest-screen-key-0123456789"})
		status, screen := requestJSON(t, fixture.handler, "POST", "/api/go/screens/approve", fixture.token,
			map[string]any{"code": start["code"], "guestRecordId": pgTeaID,
				"appId": "TILL", "name": "Guest Counter"})
		if status != http.StatusOK {
			t.Fatalf("guest approve %d %v", status, screen)
		}
		_, paired := requestJSON(t, fixture.handler, "POST", "/api/go/auth/screen/poll", "",
			map[string]any{"poll": start["poll"]})
		if paired["status"] != "paired" || paired["key"] == "" {
			t.Fatalf("guest paired %v", paired)
		}
		status, resumed := requestJSON(t, fixture.handler, "POST", "/api/go/auth/screen/resume", "",
			map[string]any{"key": paired["key"]})
		if status != http.StatusOK || resumed["access_token"] == "" {
			t.Fatalf("guest resume %d %v", status, resumed)
		}
		// List by guest record, rename, revoke, list again.
		status, listed := requestJSON(t, fixture.handler, "POST", "/api/go/screens/list", fixture.token,
			map[string]any{"guestRecordId": pgTeaID})
		if status != http.StatusOK {
			t.Fatalf("guest list %d %v", status, listed)
		}
		screens, _ := listed["screens"].([]any)
		if len(screens) != 1 {
			t.Fatalf("guest screens %v", listed)
		}
		first, _ := screens[0].(map[string]any)
		screenID, _ := first["id"].(string)
		if screenID == "" || first["name"] != "Guest Counter" {
			t.Fatalf("guest screen %v", first)
		}
		status, renamed := requestJSON(t, fixture.handler, "POST", "/api/go/screens/rename", fixture.token,
			map[string]any{"id": screenID, "name": "Renamed Counter", "deviceKey": ""})
		if status != http.StatusOK || renamed["renamed"] != true {
			t.Fatalf("rename %d %v", status, renamed)
		}
		// List by till device (paired in guest-pairing-mirror).
		status, listed = requestJSON(t, fixture.handler, "POST", "/api/go/screens/list", fixture.token,
			map[string]any{"deviceKey": "pg-till-key-0123456789abcd"})
		if status != http.StatusOK {
			t.Fatalf("till list %d %v", status, listed)
		}
		if screens, _ := listed["screens"].([]any); len(screens) != 1 {
			t.Fatalf("till screens %v", listed)
		}
		status, revoked := requestJSON(t, fixture.handler, "POST", "/api/go/screens/revoke", fixture.token,
			map[string]any{"id": screenID, "deviceKey": ""})
		if status != http.StatusOK || revoked["revoked"] != true {
			t.Fatalf("revoke %d %v", status, revoked)
		}
		status, listed = requestJSON(t, fixture.handler, "POST", "/api/go/screens/list", fixture.token,
			map[string]any{"guestRecordId": pgTeaID})
		if status != http.StatusOK {
			t.Fatalf("guest list after revoke %d %v", status, listed)
		}
		if screens, _ := listed["screens"].([]any); len(screens) != 0 {
			t.Fatalf("screens after revoke %v", listed)
		}
		// Revoked screen key no longer resumes.
		status, _ = requestJSON(t, fixture.handler, "POST", "/api/go/auth/screen/resume", "",
			map[string]any{"key": paired["key"]})
		if status == http.StatusOK {
			t.Fatal("revoked guest screen resumed")
		}
	})

	t.Run("credential-load-validation", func(t *testing.T) {
		// A package naming a missing credential still loads (like main).
		root := t.TempDir()
		versionDir := filepath.Join(root, "tenants", pgTenant1, "apps", pgAppID, "versions", "1")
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
			decoded["tenantId"] = pgTenant1
			decoded["appId"] = pgAppID
			if name == "functions.json" {
				decoded["namedCredentials"] = []any{
					map[string]any{"name": "MissingCredential", "usedBy": []any{"EMAIL"}},
				}
			}
			encoded, _ := json.Marshal(decoded)
			if err := os.WriteFile(filepath.Join(versionDir, name), encoded, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		bad, err := NewServer(ctx, Config{
			TenantRoot:  root,
			DatabaseURL: os.Getenv("GO_PUBLISH_TEST_DATABASE_URL"),
		})
		if err != nil {
			t.Fatal(err)
		}
		defer bad.Close()
		if bad.LoadError() != nil {
			t.Fatalf("missing credential must not block load: %v", bad.LoadError())
		}
		if bad.loader.current(pgTenant1, pgAppID) == nil {
			t.Fatal("package with missing credential must still serve")
		}
	})

	t.Run("reports", func(t *testing.T) {
		// Seed saved reports in the main tables (REPORT_DDL +
		// REPORT_ACCESS_DDL above): one app-visible owned by the
		// cashier, one private to the manager, one private shared
		// with the Cashier role, plus a folder.
		fixture.exec(`INSERT INTO md_app_report_folders (tenant_id,app_api,name,created_by)
			VALUES ($1,'TILL','Sales',$2)`, pgTenant1, pgCashier)
		fixture.exec(`INSERT INTO md_app_reports
			(tenant_id,app_api,name,label,kind,owner_id,folder,visibility,updated_by)
			VALUES ($1,'TILL','ProductsByCategory','Products by Category','summary',$2,'Sales','app',$2),
			       ($1,'TILL','PrivateProducts','Private Products','summary',$3,'','private',$3),
			       ($1,'TILL','SharedProducts','Shared Products','summary',$3,'','private',$3),
			       ($1,'TILL','ProductsTable','Products Table','table',$2,'','app',$2)`,
			pgTenant1, pgCashier, pgManager)
		fixture.exec(`UPDATE md_app_reports SET sort_by='c1',sort_dir='desc'
			WHERE tenant_id=$1 AND name='ProductsTable'`, pgTenant1)
		fixture.exec(`INSERT INTO md_app_report_blocks
			(tenant_id,app_api,report_name,block_no,object_api,group_by)
			VALUES ($1,'TILL','ProductsByCategory',0,'Product','Category'),
			       ($1,'TILL','PrivateProducts',0,'Product',''),
			       ($1,'TILL','SharedProducts',0,'Product',''),
			       ($1,'TILL','ProductsTable',0,'Product','')`, pgTenant1)
		fixture.exec(`INSERT INTO md_app_report_columns
			(tenant_id,app_api,report_name,block_no,position,field_path,summary)
			VALUES ($1,'TILL','ProductsByCategory',0,0,'','COUNT'),
			       ($1,'TILL','ProductsByCategory',0,1,'Price','SUM'),
			       ($1,'TILL','PrivateProducts',0,0,'','COUNT'),
			       ($1,'TILL','SharedProducts',0,0,'','COUNT'),
			       ($1,'TILL','ProductsTable',0,0,'Name',''),
			       ($1,'TILL','ProductsTable',0,1,'Price',''),
			       ($1,'TILL','ProductsTable',0,2,'Category','')`, pgTenant1)
		fixture.exec(`INSERT INTO md_app_report_filters
			(tenant_id,app_api,report_name,block_no,position,field_path,operator,value,input_name)
			VALUES ($1,'TILL','ProductsByCategory',0,0,'Status','eq','Active','Status')`, pgTenant1)
		fixture.exec(`INSERT INTO md_app_report_shares
			(tenant_id,app_api,report_name,principal_type,principal,access)
			VALUES ($1,'TILL','SharedProducts','role','Cashier','read')`, pgTenant1)

		status, body := requestJSON(t, fixture.handler, "GET", "/api/go/apps/TILL/reports", fixture.token, nil)
		if status != http.StatusOK {
			t.Fatalf("reports list %d %v", status, body)
		}
		names := strings.Join(reportNames(body), ",")
		if !strings.Contains(names, "ProductsByCategory") ||
			!strings.Contains(names, "SharedProducts") ||
			strings.Contains(names, "PrivateProducts") {
			t.Fatalf("reports list names %s", names)
		}
		if body["canManage"] != false || body["canCreate"] != false || body["canBuild"] != true {
			t.Fatalf("cashier report rights %v", body)
		}
		status, body = requestJSON(t, fixture.handler, "GET",
			"/api/go/apps/TILL/reports/ProductsByCategory", fixture.token, nil)
		if status != http.StatusOK || body["canEdit"] != true {
			t.Fatalf("report get %d %v", status, body)
		}
		status, body = requestJSON(t, fixture.handler, "GET",
			"/api/go/apps/TILL/reports/PrivateProducts", fixture.token, nil)
		if status != http.StatusNotFound {
			t.Fatalf("private report get %d %v", status, body)
		}
		status, body = requestJSON(t, fixture.handler, "GET",
			"/api/go/apps/TILL/report-folders", fixture.token, nil)
		if status != http.StatusOK || !strings.Contains(fmt.Sprint(body["folders"]), "Sales") {
			t.Fatalf("report folders %d %v", status, body)
		}

		result := runReport(t, fixture.handler, fixture.token, "ProductsByCategory", map[string]any{})
		rows := resultRows(result)
		totals, _ := result["totals"].(map[string]any)
		counted := 0.0
		tea := false
		for _, row := range rows {
			counted += row["b0_c0"].(float64)
			if row["group"] == "Tea" {
				tea = true
			}
		}
		if !tea || counted != totals["b0_c0"] || totals["b0_c1"].(float64) <= 0 {
			t.Fatalf("summary run rows %v totals %v", rows, totals)
		}
		result = runReport(t, fixture.handler, fixture.token, "ProductsTable", map[string]any{})
		rows = resultRows(result)
		if len(rows) < 3 || rows[0]["c1"].(float64) < rows[1]["c1"].(float64) {
			t.Fatalf("table run rows %v", rows)
		}
		totals, _ = result["totals"].(map[string]any)
		if totals["c1"].(float64) <= 0 {
			t.Fatalf("table totals %v", totals)
		}
		status, body = requestJSON(t, fixture.handler, "POST",
			"/api/go/apps/TILL/reports/ProductsByCategory/export", fixture.token,
			map[string]any{"inputs": map[string]any{}, "format": "csv"})
		if status != http.StatusOK || body["fileName"] != "Products by Category.csv" {
			t.Fatalf("report export %d %v", status, body)
		}

		// ManageReports makes the manager a report manager.
		fixture.exec(`INSERT INTO md_permission_rules
			(tenant_id,permission_set_id,resource,action,effect)
			VALUES ($1,'66666666-6666-4666-8666-666666666602',
			        'CustomPermission:ManageReports','read','allow')`, pgTenant1)
		managerSession := Session{tenantID: pgTenant1, userID: pgManager, appAPI: "TILL"}
		rights, err := fixture.server.reportRightsOf(ctx, managerSession, "TILL")
		if err != nil || !rights.manager || !rights.creator {
			t.Fatalf("manager rights %+v %v", rights, err)
		}
		if !rights.principals["role:Manager"] ||
			!rights.principals["permission_set:ManagerSet"] {
			t.Fatalf("manager principals %v", rights.principals)
		}

		// Write routes: no CreateReports yet, so a new report is 403.
		draft := map[string]any{
			"label": "Cashier Products", "kind": "summary", "folder": "Sales",
			"blocks": []any{map[string]any{
				"object": "Product",
				"columns": []any{
					map[string]any{"summary": "COUNT"},
					map[string]any{"field": "Price", "summary": "SUM"},
				},
				"filters": []any{map[string]any{
					"field": "Status", "operator": "eq", "value": "Active", "input": "Status",
				}},
			}},
		}
		status, body = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts", fixture.token, draft)
		if status != http.StatusForbidden {
			t.Fatalf("save without CreateReports %d %v", status, body)
		}
		fixture.exec(`INSERT INTO md_permission_rules
			(tenant_id,permission_set_id,resource,action,effect)
			VALUES ($1,'66666666-6666-4666-8666-666666666601',
			        'CustomPermission:CreateReports','read','allow')`, pgTenant1)
		fixture.server.core.forgetDecisions() // 2s RBAC decision cache
		status, body = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts", fixture.token, draft)
		report, _ := body["report"].(map[string]any)
		if status != http.StatusOK || report["version"] != float64(1) ||
			report["ownerId"] != pgCashier || report["folder"] != "Sales" {
			t.Fatalf("save new report %d %v", status, body)
		}
		result = runReport(t, fixture.handler, fixture.token, "CashierProducts", map[string]any{})
		totals, _ = result["totals"].(map[string]any)
		if totals["b0_c0"] == float64(0) || totals["b0_c1"] == float64(0) {
			t.Fatalf("saved report run totals %v", totals)
		}
		// Update with expectedVersion, stale save refused.
		draft["label"] = "Cashier Products v2"
		draft["expectedVersion"] = 1
		status, body = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts", fixture.token, draft)
		report, _ = body["report"].(map[string]any)
		if status != http.StatusOK || report["version"] != float64(2) {
			t.Fatalf("update report %d %v", status, body)
		}
		status, _ = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts", fixture.token, draft)
		if status != http.StatusBadRequest {
			t.Fatalf("stale save %d", status)
		}
		// Validation at save: unknown field.
		bad := map[string]any{"kind": "summary", "blocks": []any{map[string]any{
			"object":  "Product",
			"columns": []any{map[string]any{"field": "Nope", "summary": "SUM"}},
		}}}
		status, _ = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/BadProducts", fixture.token, bad)
		if status != http.StatusBadRequest {
			t.Fatalf("bad field save %d", status)
		}

		// Share private with the Manager role + a user; access reads back.
		status, body = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts/access", fixture.token,
			map[string]any{"visibility": "private", "shares": []any{
				map[string]any{"type": "role", "principal": "Manager", "access": "edit"},
				map[string]any{"type": "user", "principal": pgApprover, "access": "read"},
				map[string]any{"type": "permission_set", "principal": "ManagerSet", "access": "read"},
			}})
		if status != http.StatusOK || body["visibility"] != "private" {
			t.Fatalf("set sharing %d %v", status, body)
		}
		if shares, _ := body["shares"].([]any); len(shares) != 3 {
			t.Fatalf("sharing shares %v", body)
		}
		status, body = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts/access", fixture.token,
			map[string]any{"visibility": "private", "shares": []any{
				map[string]any{"type": "role", "principal": "Nope", "access": "read"},
			}})
		if status != http.StatusBadRequest {
			t.Fatalf("share unknown role %d %v", status, body)
		}
		// Owner change to the manager, then back (manager rights via
		// session check only; HTTP owner is the cashier owner here).
		status, body = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts/owner", fixture.token,
			map[string]any{"ownerId": pgManager})
		if status != http.StatusOK || body["ownerId"] != pgManager {
			t.Fatalf("set owner %d %v", status, body)
		}
		fixture.exec(`UPDATE md_app_reports SET owner_id=$2
			WHERE tenant_id=$1 AND name='CashierProducts'`, pgTenant1, pgCashier)

		// Folders: create, move, delete unfiles (delete needs manager,
		// so grant ManageReports to the cashier set for this check).
		status, body = requestJSON(t, fixture.handler, "POST",
			"/api/go/apps/TILL/report-folders", fixture.token, map[string]any{"name": "Archive"})
		if status != http.StatusOK || body["folder"] != "Archive" {
			t.Fatalf("folder create %d %v", status, body)
		}
		status, body = requestJSON(t, fixture.handler, "PUT",
			"/api/go/apps/TILL/reports/CashierProducts/folder", fixture.token,
			map[string]any{"folder": "Archive"})
		if status != http.StatusOK || body["folder"] != "Archive" {
			t.Fatalf("folder move %d %v", status, body)
		}
		status, _ = requestJSON(t, fixture.handler, "DELETE",
			"/api/go/apps/TILL/report-folders/Archive", fixture.token, nil)
		if status != http.StatusForbidden {
			t.Fatalf("folder delete without manager %d", status)
		}
		fixture.exec(`INSERT INTO md_permission_rules
			(tenant_id,permission_set_id,resource,action,effect)
			VALUES ($1,'66666666-6666-4666-8666-666666666601',
			        'CustomPermission:ManageReports','read','allow')`, pgTenant1)
		fixture.server.core.forgetDecisions()
		status, body = requestJSON(t, fixture.handler, "DELETE",
			"/api/go/apps/TILL/report-folders/Archive", fixture.token, nil)
		if status != http.StatusOK || body["deleted"] != true {
			t.Fatalf("folder delete %d %v", status, body)
		}
		if folder := fixture.scalar(`SELECT folder FROM md_app_reports
			WHERE tenant_id=$1 AND name='CashierProducts'`, pgTenant1); folder != "" {
			t.Fatalf("report folder after delete %v", folder)
		}

		// Principals, preview, catalog.
		status, body = requestJSON(t, fixture.handler, "GET",
			"/api/go/apps/TILL/report-principals", fixture.token, nil)
		if status != http.StatusOK || !strings.Contains(fmt.Sprint(body["roles"]), "Manager") ||
			!strings.Contains(fmt.Sprint(body["permissionSets"]), "ManagerSet") {
			t.Fatalf("principals %d %v", status, body)
		}
		status, body = requestJSON(t, fixture.handler, "POST",
			"/api/go/apps/TILL/report-preview", fixture.token,
			map[string]any{"name": "DraftProducts", "report": draft, "inputs": map[string]any{}})
		if status != http.StatusOK || body["result"] == nil {
			t.Fatalf("preview %d %v", status, body)
		}
		status, body = requestJSON(t, fixture.handler, "GET",
			"/api/go/apps/TILL/report-catalog", fixture.token, nil)
		if status != http.StatusOK || !strings.Contains(fmt.Sprint(body["objects"]), "Product") ||
			strings.Contains(fmt.Sprint(body["objects"]), "Secret") {
			t.Fatalf("catalog %d %v", status, body)
		}

		// Delete removes the report and its blocks/shares (cascade).
		status, body = requestJSON(t, fixture.handler, "DELETE",
			"/api/go/apps/TILL/reports/CashierProducts", fixture.token, nil)
		if status != http.StatusOK || body["deleted"] != true {
			t.Fatalf("delete report %d %v", status, body)
		}
		if left := fixture.scalar(`SELECT count(*) FROM md_app_report_blocks
			WHERE tenant_id=$1 AND report_name='CashierProducts'`, pgTenant1); fmt.Sprint(left) != "0" {
			t.Fatalf("blocks left after delete %v", left)
		}
	})

	t.Run("device-till", func(t *testing.T) {
		const till, key = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1", "pg-till-key-0123456789abcd"
		core := fixture.server.core
		if found, _ := core.tillOfDevice(ctx, session, key); found["Id"] != "" {
			t.Fatalf("not a POS Terminal yet: %v", found)
		}
		if _, err := services.Records.Update(ctx, session, "NamedDevice", till, map[string]Value{
			"DeviceType": "POS Terminal", "Active": true, "DeviceId": key}, UpdateOptions{}); err != nil {
			t.Fatal(err)
		}
		found, mirror := core.tillOfDevice(ctx, session, key)
		if found["Id"] != till || found["Name"] != "Till 1" || mirror != key {
			t.Fatalf("till %v mirror %q", found, mirror)
		}
		// Another sign-in with a copied key gets nothing while this one lives.
		copied := session
		copied.familyID = "abababab-abab-4bab-8bab-abababababab"
		if other, _ := core.tillOfDevice(ctx, copied, key); other["Id"] != "" {
			t.Fatalf("copied key got the till: %v", other)
		}
		// Picking the till moves it to that sign-in.
		if _, err := services.Records.Update(ctx, copied, "NamedDevice", till,
			map[string]Value{"DeviceId": key}, UpdateOptions{}); err != nil {
			t.Fatal(err)
		}
		if other, _ := core.tillOfDevice(ctx, copied, key); other["Id"] != till {
			t.Fatalf("picked till: %v", other)
		}
	})

	t.Run("devices-and-live", func(t *testing.T) {
		const till, printer = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2"
		device := map[string]any{"ThisPage": map[string]any{
			"Device": map[string]any{"Key": "pg-second-till-0123456789"}}}
		post := func(path string, body map[string]any) (int, map[string]any) {
			body["values"] = device
			return requestJSON(t, fixture.handler, "POST", "/api/go/apps/TILL/"+path, fixture.token, body)
		}
		status, answer := post("till", map[string]any{})
		if status != http.StatusOK || answer["till"] != nil || len(answer["tills"].([]any)) != 1 {
			t.Fatalf("which till %d %v", status, answer)
		}
		// In use on another open device: only its display's code gives it.
		status, answer = post("till/assign", map[string]any{"tillId": till})
		if status != http.StatusConflict || !strings.Contains(fmt.Sprint(answer), "in use on another device") {
			t.Fatalf("taken without a code %d %v", status, answer)
		}
		secret := fmt.Sprint(fixture.scalar(`SELECT corner_secret FROM md_screen_devices
			WHERE tenant_id=$1 AND device_key='pg-till-key-0123456789abcd'`, pgTenant1))
		status, answer = post("till/assign", map[string]any{"tillId": till,
			"code": cornerCodeFor(secret, time.Now().Unix()/60)})
		if chosen, _ := answer["till"].(map[string]any); status != http.StatusOK || chosen["Id"] != till {
			t.Fatalf("assign %d %v", status, answer)
		}
		if _, err := services.Records.Update(ctx, session, "NamedDevice", printer, map[string]Value{
			"DeviceType": "Receipt Printer", "Active": true, "Connection": "Network",
			"DeviceId": "pg-printer-key-0123456789abcdef"}, UpdateOptions{}); err != nil {
			t.Fatal(err)
		}
		// The printer chosen in the settings; a drawer hanging off it opens too.
		status, answer = post("device", map[string]any{"device": printer, "command": "Open"})
		if status != http.StatusOK || answer["queued"] != true {
			t.Fatalf("drawer %d %v", status, answer)
		}
		if jobs := fixture.scalar(`SELECT count(*) FROM md_device_print_jobs WHERE tenant_id=$1 AND drawer`,
			pgTenant1); fmt.Sprint(jobs) != "1" {
			t.Fatalf("queued %v", jobs)
		}
		if status, answer = post("device", map[string]any{"device": "Label Printer", "command": "Print"}); status != http.StatusBadRequest {
			t.Fatalf("no such device %d %v", status, answer)
		}

		live := func(since any, client string) map[string]any {
			status, news := requestJSON(t, fixture.handler, "POST", "/api/go/apps/TILL/live", fixture.token,
				map[string]any{"since": since, "client": client})
			if status != http.StatusOK {
				t.Fatalf("live %d %v", status, news)
			}
			return news
		}
		first := live(0, "pg-client-one-0123456789")
		// Listening starts with the first question.
		ready := live(first["number"], "pg-client-one-0123456789")
		if ready["again"] != true {
			t.Fatalf("ready %v", ready)
		}
		if _, err := services.Records.Update(withClientID(ctx, "pg-client-two-0123456789"), session,
			"Product", pgTeaID, map[string]Value{"Note": "live"}, UpdateOptions{}); err != nil {
			t.Fatal(err)
		}
		if news := live(ready["number"], "pg-client-one-0123456789"); !strings.Contains(fmt.Sprint(news["objects"]), "Product") {
			t.Fatalf("another till's change %v", news)
		}
		if news, _ := fixture.server.core.live.since(int64(ready["number"].(float64)), pgTenant1,
			"pg-client-two-0123456789"); len(news.Objects) != 0 {
			t.Fatalf("own change came back: %v", news)
		}
	})

	t.Run("http-and-cross-tenant", func(t *testing.T) {
		status, body := requestJSON(t, fixture.handler, "GET", "/api/go/apps/TILL/layout", fixture.token, nil)
		if status != http.StatusOK || body["homePageApiName"] != "home" {
			t.Fatalf("layout %d %v", status, body)
		}
		status, body = requestJSON(t, fixture.handler, "POST", "/api/go/apps/TILL/pages/home/data",
			fixture.token, map[string]any{"values": map[string]any{}})
		if status != http.StatusOK {
			t.Fatalf("preload %d %v", status, body)
		}
		data, _ := body["data"].(map[string]any)
		grid, _ := data["home/grid"].(map[string]any)
		if grid == nil || grid["Total"] == float64(0) {
			t.Fatalf("preload grid %v", body)
		}
		status, body = requestJSON(t, fixture.handler, "POST", "/api/go/apps/TILL/actions",
			fixture.token, map[string]any{"bindingKey": "home/pay/actionFlows", "event": "click",
				"values": map[string]any{}})
		if status != http.StatusOK {
			t.Fatalf("action %d %v", status, body)
		}
		status, body = requestJSON(t, fixture.handler, "GET", "/api/go/apps/TILL/translations", fixture.token, nil)
		if status != http.StatusOK {
			t.Fatalf("translations %d %v", status, body)
		}
		translations, _ := body["translations"].(map[string]any)
		// Session locale en-GB, exact-only: no en fallback.
		if len(translations) != 0 {
			t.Fatalf("translations exact-only %v", translations)
		}
		// Cross-tenant: tenant 2's product is invisible. (Same record
		// id in two tenants is impossible: md_records PK is id alone.)
		if _, err := services.Records.Get(ctx, session, "Product", pgTenant2Tea); err == nil {
			t.Fatal("cross-tenant Get succeeded")
		}
		result, err := services.Data.Query(ctx, session, Query{
			Object: "Product", AllFields: true, Limit: 100,
			Filter: &Filter{Operator: FilterEqual, Field: "Name", Value: "OtherTea"},
		})
		if err != nil || result.Total != 0 {
			t.Fatalf("cross-tenant query %v %d", err, result.Total)
		}
		sum, err := services.Data.Aggregate(ctx, session, AggregateQuery{
			Object: "Product", Function: AggregateSum, ValueField: FieldRef{Field: "Price"},
			Criteria: []Criterion{{Field: "Name", Value: "OtherTea"}},
		})
		if err != nil || sum != 0 {
			t.Fatalf("cross-tenant aggregate %v %v", err, sum)
		}
	})
}
