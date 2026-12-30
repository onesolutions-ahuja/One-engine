package engine

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Every SQL statement touching a platform md_ table must scope to
// tenant_id in the same statement, except the documented
// platform-global lookups below. This guards the tenant-isolation
// rule statically; TestCrossTenantMemoryIsolation and the gated
// Postgres bench cover it at runtime.
var tenantScopeAllowlist = map[string]string{
	// Platform catalogue: app existence/owner checked in-query,
	// tenant comes from installation/entitlement joins.
	"md_apps": "platform app catalogue",
	// Domain is the primary key; resolution returns the tenant.
	"md_app_domains":    "domain primary-key lookup",
	"md_tenant_domains": "domain primary-key lookup",
	// Tenant row itself, looked up by its own id.
	"md_tenants": "tenant row by id",
	// Global value sets join through tenant-scoped assignment rows.
	"md_global_value_sets":       "joined via tenant-scoped md_field_global_value_sets",
	"md_global_value_set_values": "joined via tenant-scoped assignment",
	// Token hash is the lookup key; tenant is read from the row
	// and every later query scopes to it.
	"md_sessions":         "token-hash lookup derives tenant",
	"md_refresh_sessions": "token-hash lookup derives tenant",
	// Guest link id + secret hash lookup derives tenant.
	"md_guest_links": "link id+secret lookup derives tenant",
	// A function whose first argument is the tenant.
	"md_staff_signin": "tenant is its first argument",
	// Pairing code/poll/key hash lookup derives tenant; rows are
	// tenant-less until approved.
	"md_screen_pairings": "code/poll/key hash lookup derives tenant",
}

var (
	sqlStringPattern  = regexp.MustCompile("`[^`]*`")
	mdTablePattern    = regexp.MustCompile(`\b(?:FROM|JOIN|UPDATE|INSERT INTO|DELETE FROM)\s+(md_[a-z0-9_]+)`)
	tenantPredicateRe = regexp.MustCompile(`tenant_id`)
)

func TestSQLTenantScoping(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	var violations []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		content, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, literal := range sqlStringPattern.FindAllString(string(content), -1) {
			if tenantPredicateRe.MatchString(literal) {
				continue
			}
			for _, match := range mdTablePattern.FindAllStringSubmatch(literal, -1) {
				if _, allowed := tenantScopeAllowlist[match[1]]; allowed {
					continue
				}
				violations = append(violations, file+": "+match[1]+" without tenant_id in statement: "+
					strings.Join(strings.Fields(literal), " ")[:min(160, len(strings.Join(strings.Fields(literal), " ")))])
			}
		}
	}
	if len(violations) > 0 {
		t.Fatalf("unscoped SQL:\n%s", strings.Join(violations, "\n"))
	}
}
