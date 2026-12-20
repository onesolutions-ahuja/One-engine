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
		return fmt.Sprintf("CREATE INDEX IF NOT EXISTS %s ON %q (tenant_id, %q)",
			name, native.tableName, meta.columnName), true
	}
	// Extras jsonb field: expression index on the text value.
	return fmt.Sprintf("CREATE INDEX IF NOT EXISTS %s ON %q (tenant_id, (extras->>'%s'))",
		name, native.tableName, field), true
}

// ensurePackageIndexes creates hint indexes for every loaded
// package. Failures never block serving: they are recorded as load
// warnings. CREATE INDEX IF NOT EXISTS is idempotent; it takes a
// write lock on the native table while building, so on a large
// table a first publish can pause writes briefly — the same trade
// the platform makes for its own indexes. Memory mode is a no-op.
func (core *engineCore) ensurePackageIndexes(ctx context.Context) []string {
	if !core.postgres() {
		return nil
	}
	var warnings []string
	seen := map[string]bool{}
	for _, pkg := range core.loader.all() {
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
	}
	return warnings
}

// resolveTranslations returns apiName -> value for one locale:
// exact language first, then its base language (en-GB -> en), then
// en. Main custom labels are exact-only with no fallback and are
// not applied in the page runtime; the owner asked for locale
// serving with fallback here, so this deliberately diverges.
func resolveTranslations(translations []translation, locale string) map[string]string {
	locale = strings.TrimSpace(locale)
	base := locale
	if cut := strings.IndexAny(base, "-_"); cut > 0 {
		base = base[:cut]
	}
	resolved := map[string]string{}
	for _, wanted := range []string{"en", base, locale} {
		if wanted == "" {
			continue
		}
		for _, entry := range translations {
			if strings.EqualFold(entry.Language, wanted) {
				resolved[entry.APIName] = entry.Value
			}
		}
	}
	return resolved
}
