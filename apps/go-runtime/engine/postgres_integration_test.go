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
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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
		"NamedDevice": {"Name", "DeviceId"},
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
		{"Security", "manage"}, {"ApprovalRequest", "approve"}, {"ApprovalRequest", "manage"},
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
		"Audit", "Store", "Appointment", "Schedule", "NamedDevice"}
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
			VALUES ($1,'Product','Double','Double','formula','Price * 2','currency')`, tenant)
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
			_, _ = writer.Write([]byte(`{"ok":true}`))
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
		if err != nil || len(apps) != 1 || apps[0].AppAPI != "TILL" {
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
		if err != nil || len(names) != 1 || names[0] != "Email" {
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
		// Connector registry is a known clear-unavailable on PG.
		if _, err := services.Credentials.Callout(ctx, session, "Email.Send", nil, "x"); err == nil ||
			!strings.Contains(err.Error(), "not ported") {
			t.Fatalf("callout registry err %v", err)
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

	t.Run("credential-load-validation", func(t *testing.T) {
		// A package naming a missing credential must not load.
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
		if bad.LoadError() == nil || !strings.Contains(bad.LoadError().Error(), "MissingCredential") {
			t.Fatalf("missing credential load error %v", bad.LoadError())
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
