package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
)

// Package load checks (steps 3-5): named credentials must exist by
// name before a version serves, index hints become real indexes in
// Postgres mode, and translations resolve by session locale.

// validatePackageCredentials checks every functions.json
// namedCredentials entry exists and is enabled for the tenant, by
// name only — secret columns are never read. A missing or disabled
// credential fails this app version at load (the loader keeps the
// last good version), matching the publish block.
func (core *engineCore) validatePackageCredentials(ctx context.Context, pkg *tenantPackage) error {
	for _, reference := range pkg.functions.NamedCredentials {
		if reference.Name == "" {
			continue
		}
		if core.postgres() {
			rows, err := core.database.query(ctx, `
SELECT name, enabled FROM md_named_credentials
WHERE tenant_id = $1 AND name = $2`, pkg.app.TenantID, reference.Name)
			if err != nil {
				return err
			}
			if len(rows) == 0 || !rowBool(rows[0], "enabled") {
				return fmt.Errorf("%s: named credential %q is missing or disabled for this tenant",
					pkg.dir, reference.Name)
			}
			continue
		}
		if core.memory == nil || !core.memory.hasCredential(pkg.app.TenantID, reference.Name) {
			return fmt.Errorf("%s: named credential %q is missing or disabled for this tenant",
				pkg.dir, reference.Name)
		}
	}
	return nil
}

// indexName is the deterministic name for one hint index.
func indexName(tableName, field string) string {
	sum := sha256.Sum256([]byte(tableName + "|" + field))
	return "go_idx_" + hex.EncodeToString(sum[:])[:24]
}

// indexStatement builds the CREATE INDEX for one hint against the
// native table metadata. Native column fields index
// (tenant_id, column); extras fields index the jsonb text value.
// Relationship hints index the first-hop field on the object, as
// the converter hints it. Unsafe names produce no statement.
func indexStatement(native *nativeObject, hint indexHint) (string, bool) {
	field := hint.Field
	if len(hint.RelationshipPath) > 1 {
		// Path ends with the field itself; the first hop is the
		// relationship field stored on this object.
		field = hint.RelationshipPath[0]
	}
	if !nativeTablePattern.MatchString(native.tableName) || !fieldNamePattern.MatchString(field) {
		return "", false
	}
	name := indexName(native.tableName, field)
	meta, known := native.fields[field]
	if known && meta.columnName != "" {
		if !nativeColumnPattern.MatchString(meta.columnName) {
			return "", false
		}
		return fmt.Sprintf("CREATE INDEX CONCURRENTLY IF NOT EXISTS %s ON %q (tenant_id, %q)",
			name, native.tableName, meta.columnName), true
	}
	// Extras jsonb field: expression index on the text value.
	return fmt.Sprintf("CREATE INDEX CONCURRENTLY IF NOT EXISTS %s ON %q (tenant_id, (extras->>'%s'))",
		name, native.tableName, field), true
}

// ensurePackageIndexes creates hint indexes for every loaded
// package. Failures never block serving: they are recorded as load
// warnings. CREATE INDEX CONCURRENTLY IF NOT EXISTS never locks
// the live table against writes; it cannot run inside a
// transaction, and this load path is not in one. Memory mode is a
// no-op.
func (core *engineCore) ensurePackageIndexes(ctx context.Context) []string {
	if !core.postgres() {
		return nil
	}
	var warnings []string
	seen := map[string]bool{}
	for _, pkg := range core.loader.all() {
		if pkg.indexed {
			continue // done for these files
		}
		before := len(warnings)
		for _, hint := range pkg.data.IndexHints {
			native, err := core.nativeMetadata(ctx, pkg.app.TenantID, hint.Object)
			if err != nil {
				warnings = append(warnings, fmt.Sprintf("index hint %s.%s: %v", hint.Object, hint.Field, err))
				continue
			}
			statement, ok := indexStatement(native, hint)
			if !ok || seen[statement] {
				continue
			}
			seen[statement] = true
			if _, err := core.database.exec(ctx, statement); err != nil {
				warnings = append(warnings, fmt.Sprintf("index hint %s.%s: %v", hint.Object, hint.Field, err))
			}
		}
		pkg.indexed = len(warnings) == before
	}
	return warnings
}

// resolveTranslations returns apiName -> value for one locale,
// copying main exactly: exact language match only, case-sensitive,
// no base-language or en fallback. A locale with no labels gets an
// empty map.
func resolveTranslations(translations []translation, locale string) map[string]string {
	locale = strings.TrimSpace(locale)
	resolved := map[string]string{}
	if locale == "" {
		return resolved
	}
	for _, entry := range translations {
		if entry.Language == locale {
			resolved[entry.APIName] = entry.Value
		}
	}
	return resolved
}
