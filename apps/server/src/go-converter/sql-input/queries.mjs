// Read-only, parameterized Postgres queries for the SQL input adapter.
// Table/column names are from docs/SQL-INPUT-research.md (One-engine
// baseline migrations + system-migrations DDL are authoritative; the
// fresh/test schema.sql is NOT fully current).
//
// Rules for every query here:
//   * $1 is always the tenant id and every query is tenant-scoped by it
//     (md_tenants by id, everything else by tenant_id; md_apps has no
//     tenant_id, so it is only reached through the tenant's installations).
//   * SELECT only. The reader runs them inside BEGIN; SET TRANSACTION
//     READ ONLY, so a write here would fail anyway.
//   * Never select password_hash / till_pin_hash / session or token hashes /
//     verification tokens. md_users is read with an explicit safe column
//     list for assignments only.

export const TENANT_QUERY = `
SELECT id, slug, name, description, status, created_at, updated_at
FROM md_tenants
WHERE id = $1`;

export const TENANT_SETTINGS_QUERY = `
SELECT setting_key, properties, revision, updated_at
FROM md_tenant_settings
WHERE tenant_id = $1
ORDER BY setting_key`;

// loadTenantApps pattern (app-runtime/TenantAppLoader.ts): installations +
// active entitlements + metadata override. The PUBLIC app api name is
// COALESCE(metadata.api_name, apps.api_name) -- tenant-authored apps have an
// internal catalogue name, so md_apps.api_name alone is never the public name.
// $2 = public app api name.
export const APP_QUERY = `
SELECT a.id AS app_id,
       COALESCE(m.api_name, a.api_name) AS api_name,
       COALESCE(m.label, a.label) AS label,
       m.description, m.brand_color, m.revision,
       (to_jsonb(m)->>'run_published_code')::boolean AS run_published_code,
       (to_jsonb(m)->>'lock_enabled')::boolean AS lock_enabled,
       (to_jsonb(m)->>'lock_idle_minutes')::int AS lock_idle_minutes,
       (to_jsonb(m)->>'guest_enabled')::boolean AS guest_enabled,
       to_jsonb(m)->>'guest_page' AS guest_page,
       to_jsonb(m)->>'guest_profile' AS guest_profile,
       to_jsonb(m)->>'guest_object' AS guest_object,
       a.app_type, a.enabled
FROM md_app_installations i
JOIN md_apps a ON a.id = i.app_id
JOIN md_app_entitlements e
  ON e.tenant_id = i.tenant_id AND e.app_id = i.app_id
 AND e.active AND (e.expires_at IS NULL OR e.expires_at > now())
LEFT JOIN md_tenant_app_metadata m
  ON m.tenant_id = i.tenant_id AND m.app_id = i.app_id
WHERE i.tenant_id = $1
  AND (a.tenant_owner_id IS NULL OR a.tenant_owner_id = $1)
  AND COALESCE(m.api_name, a.api_name) = $2`;

export const APP_NAVIGATION_QUERY = `
SELECT entry_type, api_name, sort_order
FROM md_tenant_app_navigation
WHERE tenant_id = $1 AND app_id = $2
ORDER BY sort_order, api_name`;

export const APP_UTILITIES_QUERY = `
SELECT utility_name, sort_order
FROM md_tenant_app_utilities
WHERE tenant_id = $1 AND app_id = $2
ORDER BY sort_order, utility_name`;

export const APP_HOME_PAGES_QUERY = `
SELECT h.form_factor, p.api_name AS page_api
FROM md_app_home_pages h
JOIN md_page_definitions p
  ON p.tenant_id = h.tenant_id AND p.id = h.page_id
WHERE h.tenant_id = $1 AND h.app_id = $2`;

export const APP_ROUTE_ALIASES_QUERY = `
SELECT slug, kind, target_api, status, version
FROM md_app_route_aliases
WHERE tenant_id = $1 AND app_api = $2
ORDER BY slug`;

// Only per-app sign-in setting; a missing row means the '1d' default
// (app-sign-in-service.ts). $2 = public app api name.
export const SIGN_IN_SETTINGS_QUERY = `
SELECT to_jsonb(md_app_sign_in_settings)->>'expires_after' AS expires_after, updated_at
FROM md_app_sign_in_settings
WHERE tenant_id = $1 AND app_api = $2`;

export const APP_CODE_MODULES_QUERY = `
SELECT name, code, version, updated_at
FROM md_app_code_modules
WHERE tenant_id = $1 AND app_api = $2
ORDER BY name`;

// Published app version (or $3 = explicit version). md_app_versions is the
// whole-app saved/live record; publish sets published on exactly one row.
export const APP_VERSION_QUERY = `
SELECT version, published,
       (to_jsonb(md_app_versions)->>'error_count')::int AS error_count,
       to_jsonb(md_app_versions)->>'error_text' AS error_text,
       to_jsonb(md_app_versions)->>'home_page' AS home_page,
       created_at,
       (to_jsonb(md_app_versions)->>'modified_at')::timestamptz AS modified_at
FROM md_app_versions
WHERE tenant_id = $1 AND app_api = $2
  AND ($3::int IS NULL AND published OR version = $3::int)
ORDER BY version DESC
LIMIT 1`;

export const APP_VERSION_PAGES_QUERY = `
SELECT page_api, layout_variant, page_version,
       (to_jsonb(md_app_version_pages)->>'menu_position')::int AS menu_position
FROM md_app_version_pages
WHERE tenant_id = $1 AND app_api = $2 AND version = $3
ORDER BY (to_jsonb(md_app_version_pages)->>'menu_position')::int NULLS LAST,
         page_api, layout_variant`;

// Fallback page membership when no app version exists: menu pages +
// activation rows for the app (popups belong via activation).
export const APP_PAGES_FALLBACK_QUERY = `
SELECT DISTINCT page_api FROM (
  SELECT n.api_name AS page_api
  FROM md_tenant_app_navigation n
  JOIN md_apps a ON a.id = n.app_id
  LEFT JOIN md_tenant_app_metadata m
    ON m.tenant_id = n.tenant_id AND m.app_id = n.app_id
  WHERE n.tenant_id = $1 AND n.entry_type = 'App Page'
    AND COALESCE(m.api_name, a.api_name) = $2
  UNION
  SELECT p.api_name
  FROM md_lightning_page_activation act
  JOIN md_page_definitions p
    ON p.tenant_id = act.tenant_id AND p.id = act.page_id
  WHERE act.tenant_id = $1 AND act.app_api = $2
) pages
ORDER BY page_api`;

// $2 = page api names (text[]).
export const PAGE_DEFINITIONS_QUERY = `
SELECT p.id, p.api_name, p.title, p.enabled,
       d.page_type, d.target_object, d.record_mode, d.layout_mode,
       d.template, d.canvas_width, d.canvas_height, d.canvas_fill_color,
       d.status, d.devices, d.revision
FROM md_page_definitions p
LEFT JOIN md_lightning_page_details d
  ON d.tenant_id = p.tenant_id AND d.page_id = p.id
WHERE p.tenant_id = $1 AND p.api_name = ANY($2::text[]) AND p.enabled = true`;

// Every Print Template of the tenant, by its saved type only, with how it
// belongs: assigned to this app, or to no app at all (then any app of the
// tenant may print it, as in the published app). $2 = app api name.
export const PRINT_TEMPLATES_QUERY = `
SELECT p.api_name, d.status,
       EXISTS(SELECT 1 FROM md_lightning_page_activation act
              WHERE act.tenant_id = p.tenant_id AND act.page_id = p.id
                AND act.app_api = $2) AS in_app,
       NOT EXISTS(SELECT 1 FROM md_lightning_page_activation act
              WHERE act.tenant_id = p.tenant_id AND act.page_id = p.id
                AND act.app_api IS NOT NULL) AS shared
FROM md_page_definitions p
JOIN md_lightning_page_details d
  ON d.tenant_id = p.tenant_id AND d.page_id = p.id
WHERE p.tenant_id = $1 AND p.enabled = true AND d.page_type = 'Print Template'
ORDER BY p.api_name`;

// Saved-vs-live pointers per variant (fallback path + Desktop base lookup).
// $2 = page ids (uuid[]).
export const LAYOUT_HEADS_QUERY = `
SELECT page_id, variant, draft_version, published_version, updated_at
FROM md_page_layout_heads
WHERE tenant_id = $1 AND page_id = ANY($2::uuid[])`;

// Exact layout snapshots. $2/$3/$4 = parallel arrays page_id/variant/version
// (one tuple per page variant in the app version, plus Desktop bases).
export const LAYOUT_VERSIONS_QUERY = `
SELECT v.page_id, v.variant, v.version, v.page_label, v.layout_mode,
       v.template, v.canvas_width, v.canvas_height, v.canvas_fill_color,
       (to_jsonb(v)->>'custom_target_enabled')::boolean AS custom_target_enabled,
       (to_jsonb(v)->>'custom_target_min_width')::int AS custom_target_min_width,
       (to_jsonb(v)->>'custom_target_max_width')::int AS custom_target_max_width,
       (to_jsonb(v)->>'inherits_desktop')::boolean AS inherits_desktop,
       (to_jsonb(v)->>'canvas_fill_override')::boolean AS canvas_fill_override,
       (to_jsonb(v)->>'desktop_base_version')::int AS desktop_base_version,
       (to_jsonb(v)->>'archived_at')::timestamptz AS archived_at, v.created_at
FROM md_page_layout_versions v
JOIN unnest($2::uuid[], $3::text[], $4::int[]) AS want(page_id, variant, version)
  ON want.page_id = v.page_id AND want.variant = v.variant AND want.version = v.version
WHERE v.tenant_id = $1`;

export const LAYOUT_NODES_QUERY = `
SELECT n.page_id, n.variant, n.version, n.component_key, n.component_type,
       n.label, n.region, n.visible, n.sort_order
FROM md_page_layout_version_nodes n
JOIN unnest($2::uuid[], $3::text[], $4::int[]) AS want(page_id, variant, version)
  ON want.page_id = n.page_id AND want.variant = n.variant AND want.version = n.version
WHERE n.tenant_id = $1
ORDER BY n.page_id, n.variant, n.version, n.sort_order, n.component_key`;

// EAV property rows: /props/... and /extra/... paths, ~0/~1 escaping,
// value_kind string/number/boolean/null/array/object (component-runtime.ts).
export const LAYOUT_PROPERTIES_QUERY = `
SELECT pr.page_id, pr.variant, pr.version, pr.component_key,
       pr.property_path, pr.value_kind, pr.value_text
FROM md_page_layout_version_properties pr
JOIN unnest($2::uuid[], $3::text[], $4::int[]) AS want(page_id, variant, version)
  ON want.page_id = pr.page_id AND want.variant = pr.variant AND want.version = pr.version
WHERE pr.tenant_id = $1
ORDER BY pr.page_id, pr.variant, pr.version, pr.component_key, pr.property_path`;

export const PAGE_ACTIVATION_QUERY = `
SELECT act.page_id, act.assignment_id, act.scope, act.app_api,
       act.profile_id, act.record_type_id,
       act.desktop, act.phone, act.tablet, act.custom, act.sort_order
FROM md_lightning_page_activation act
WHERE act.tenant_id = $1 AND act.page_id = ANY($2::uuid[])
ORDER BY act.page_id, act.sort_order`;

export const COMPONENT_DEFINITIONS_QUERY = `
SELECT id, api_name, renderer_key, enabled
FROM md_component_definitions
WHERE tenant_id = $1
ORDER BY api_name`;

// Published custom-component library versions (heads point at published).
export const COMPONENT_LIBRARY_QUERY = `
SELECT h.component_api, h.published_version, v.properties
FROM md_component_library_heads h
JOIN md_component_library_versions v
  ON v.tenant_id = h.tenant_id AND v.component_api = h.component_api
 AND v.version = h.published_version
WHERE h.tenant_id = $1 AND h.published_version IS NOT NULL
ORDER BY h.component_api`;

// ---- flows -------------------------------------------------------------------
// Live flow = the one active=true version per api_name. The real flow
// document is md_flow_editor_values (/builder/... EAV), not the legacy
// node/edge tables (deleted on every builder save).
export const FLOWS_ACTIVE_QUERY = `
SELECT id, api_name, label, flow_type, version, active, archived
FROM md_flow_definitions
WHERE tenant_id = $1 AND active = true AND archived = false
ORDER BY api_name`;

// $2 = flow ids (uuid[]).
export const FLOW_EDITOR_VALUES_QUERY = `
SELECT flow_id, property_path, value_kind, value_text
FROM md_flow_editor_values
WHERE tenant_id = $1 AND flow_id = ANY($2::uuid[])
ORDER BY flow_id, property_path`;

export const FLOW_TRIGGER_SUBSCRIPTIONS_QUERY = `
SELECT flow_id, flow_type, trigger_key, app_api_name, active
FROM md_flow_trigger_subscriptions
WHERE tenant_id = $1 AND active = true`;

// Named credentials: id + name + enabled ONLY. Secret/configuration
// ciphertext columns are never selected; existence is checked by name.
export const NAMED_CREDENTIALS_QUERY = `
SELECT id, name, enabled
FROM md_named_credentials
WHERE tenant_id = $1
ORDER BY name`;

// Translations: tenant custom labels per language.
export const CUSTOM_LABELS_QUERY = `
SELECT api_name, language, label, value
FROM md_custom_labels
WHERE tenant_id = $1
ORDER BY api_name, language`;

// ---- object schema -------------------------------------------------------------
export const OBJECTS_QUERY = `
SELECT o.id, o.api_name, o.label,
       (to_jsonb(o)->>'is_system')::boolean AS is_system, o.is_standard,
       s.plural_label, s.description, s.help_text, s.allow_reports,
       s.allow_activities, s.allow_search, s.deployment_status,
       s.record_name_type, s.record_name_format
FROM md_object_definitions o
LEFT JOIN md_object_manager_settings s
  ON s.tenant_id = o.tenant_id AND s.object_api = o.api_name
WHERE o.tenant_id = $1 AND o.deleted_at IS NULL
ORDER BY o.api_name`;

// SELECT * where the research does not pin every column name (field rollup
// columns, role/group key columns, value-set value keys): a wrong explicit
// column fails the whole publish against a real DB, while the reader maps
// the known names and tolerates aliases. No secrets live in these tables.
export const FIELDS_QUERY = `
SELECT *
FROM md_field_definitions
WHERE tenant_id = $1 AND deleted_at IS NULL`;

export const PICKLIST_VALUES_QUERY = `
SELECT object_api, field_api, value, sort_order
FROM md_field_picklist_values
WHERE tenant_id = $1
ORDER BY object_api, field_api, sort_order, value`;

export const GLOBAL_VALUE_SETS_QUERY = `
SELECT id, api_name, label, description
FROM md_global_value_sets
WHERE tenant_id = $1
ORDER BY api_name`;

export const GLOBAL_VALUE_SET_VALUES_QUERY = `
SELECT *
FROM md_global_value_set_values
WHERE tenant_id = $1`;

export const FIELD_GLOBAL_VALUE_SETS_QUERY = `
SELECT object_api, field_api, value_set_api
FROM md_field_global_value_sets
WHERE tenant_id = $1`;

export const FIELD_DEPENDENCIES_QUERY = `
SELECT object_api, field_api, controller_field_api
FROM md_field_dependencies
WHERE tenant_id = $1`;

export const FIELD_DEPENDENCY_VALUES_QUERY = `
SELECT *
FROM md_field_dependency_values
WHERE tenant_id = $1`;

export const RECORD_TYPES_QUERY = `
SELECT object_api, record_type_id, developer_name, label, active,
       is_default, sort_order
FROM md_object_record_types
WHERE tenant_id = $1
ORDER BY object_api, sort_order, developer_name`;

// Column list beyond the PK is not pinned in the research; SELECT * on this
// metadata table is the defensive read (no secrets live here).
export const RECORD_TYPE_VALUES_QUERY = `
SELECT *
FROM md_object_record_type_values
WHERE tenant_id = $1`;

export const VALIDATION_RULES_QUERY = `
SELECT object_api, api_name, label, expression, error_message,
       error_field_api, active, sort_order, revision
FROM md_validation_rules
WHERE tenant_id = $1
ORDER BY object_api, sort_order, api_name`;

export const FIELD_DEFAULT_FORMULAS_QUERY = `
SELECT object_api, field_api, expression, revision
FROM md_field_default_formulas
WHERE tenant_id = $1`;

export const ROLLUP_FILTERS_QUERY = `
SELECT object_api, rollup_field_api, sort_order, child_object,
       filter_field_api, operator, value_text
FROM md_field_rollup_filters
WHERE tenant_id = $1
ORDER BY object_api, rollup_field_api, sort_order`;

export const LOOKUP_FILTERS_QUERY = `
SELECT *
FROM md_object_lookup_filters
WHERE tenant_id = $1`;

// ---- permissions ---------------------------------------------------------------
// md_permission_rules is the only grant store: (resource, action, effect).
export const PERMISSION_SETS_QUERY = `
SELECT id, api_name, label, description, license, navigation_default_access
FROM md_permission_sets
WHERE tenant_id = $1
ORDER BY api_name`;

export const PERMISSION_RULES_QUERY = `
SELECT permission_set_id, resource, action, effect
FROM md_permission_rules
WHERE tenant_id = $1
ORDER BY permission_set_id, resource, action`;

export const PROFILES_QUERY = `
SELECT id, api_name, label, description, license, is_standard, editor_set_id
FROM md_profiles
WHERE tenant_id = $1
ORDER BY api_name`;

export const PROFILE_PERMISSION_SETS_QUERY = `
SELECT profile_id, permission_set_id
FROM md_profile_permission_sets
WHERE tenant_id = $1`;

export const ROLES_QUERY = `
SELECT *
FROM md_roles
WHERE tenant_id = $1`;

export const ROLE_PERMISSION_SETS_QUERY = `
SELECT role_id, permission_set_id
FROM md_role_permission_sets
WHERE tenant_id = $1`;

export const PERMISSION_GROUPS_QUERY = `
SELECT *
FROM md_permission_set_groups
WHERE tenant_id = $1`;

export const PERMISSION_GROUP_SETS_QUERY = `
SELECT *
FROM md_permission_group_sets
WHERE tenant_id = $1`;

// Muted (resource, action) rows remove group-sourced allows only.
export const PERMISSION_GROUP_MUTES_QUERY = `
SELECT *
FROM md_permission_group_mutes
WHERE tenant_id = $1`;

export const CUSTOM_PERMISSION_DEFINITIONS_QUERY = `
SELECT name
FROM md_custom_permission_definitions
WHERE tenant_id = $1
ORDER BY name`;

export const PERMISSION_DATA_SCOPES_QUERY = `
SELECT permission_set_id, object_api, scope
FROM md_permission_data_scopes
WHERE tenant_id = $1`;

export const SHARING_SETTINGS_QUERY = `
SELECT object_api, default_access, use_hierarchy, portal_enabled,
       portal_account_field
FROM md_sharing_settings
WHERE tenant_id = $1`;

// Assignments. md_users: explicit safe columns only -- never password_hash,
// till_pin_hash, or lockout internals.
export const USERS_QUERY = `
SELECT id, email, display_name, enabled, user_type, landing_app_api,
       reports_to_user_id, external_account_id
FROM md_users
WHERE tenant_id = $1
ORDER BY email`;

export const USER_PROFILES_QUERY = `
SELECT user_id, profile_id
FROM md_user_profiles
WHERE tenant_id = $1`;

export const USER_ROLES_QUERY = `
SELECT user_id, role_id
FROM md_user_roles
WHERE tenant_id = $1`;

export const PERMISSION_ASSIGNMENTS_QUERY = `
SELECT user_id, permission_set_id
FROM md_permission_assignments
WHERE tenant_id = $1`;

export const USER_PERMISSION_GROUPS_QUERY = `
SELECT user_id, group_id
FROM md_user_permission_groups
WHERE tenant_id = $1`;

// Licence gating (allow rules need a licence; deny applies regardless).
// Carried into the bundle raw; the current permissions package does not
// enforce licences yet (documented gap in docs/SQL-INPUT.md).
export const LICENCE_ENTITLEMENTS_QUERY = `
SELECT *
FROM md_license_entitlements
WHERE tenant_id = $1`;

export const PERMISSION_SET_LICENCE_REQUIREMENTS_QUERY = `
SELECT *
FROM md_permission_set_license_requirements
WHERE tenant_id = $1`;

// ---- assets ----------------------------------------------------------------------
// Referenced from metadata as the string asset:<uuid>. $2 = asset ids.
// The tenant's own files, else the pictures of an AppExchange app it has installed.
// content is bytea; the reader base64-encodes it into the bundle.
export const ASSETS_BY_ID_QUERY = `
SELECT id, name, content_type, byte_size, checksum, content
FROM md_tenant_media_assets
WHERE tenant_id = $1 AND id = ANY($2::uuid[])
UNION ALL
SELECT * FROM (SELECT DISTINCT ON (s.asset_id) s.asset_id, s.name, s.content_type, s.byte_size, s.checksum, s.content
 FROM md_app_package_assets s
 JOIN md_app_installations i ON i.app_id = s.app_id AND i.tenant_id = $1
 WHERE s.asset_id = ANY($2::uuid[]) AND NOT EXISTS (SELECT 1 FROM md_tenant_media_assets m WHERE m.tenant_id = $1 AND m.id = s.asset_id)
 ORDER BY s.asset_id, s.app_id) shared`;

/** Every query, by name -- tests assert $1 tenant scoping on all of them. */
export const QUERIES = {
  TENANT_QUERY,
  TENANT_SETTINGS_QUERY,
  APP_QUERY,
  APP_NAVIGATION_QUERY,
  APP_UTILITIES_QUERY,
  APP_HOME_PAGES_QUERY,
  APP_ROUTE_ALIASES_QUERY,
  SIGN_IN_SETTINGS_QUERY,
  APP_CODE_MODULES_QUERY,
  APP_VERSION_QUERY,
  APP_VERSION_PAGES_QUERY,
  APP_PAGES_FALLBACK_QUERY,
  PAGE_DEFINITIONS_QUERY,
  PRINT_TEMPLATES_QUERY,
  LAYOUT_HEADS_QUERY,
  LAYOUT_VERSIONS_QUERY,
  LAYOUT_NODES_QUERY,
  LAYOUT_PROPERTIES_QUERY,
  PAGE_ACTIVATION_QUERY,
  COMPONENT_DEFINITIONS_QUERY,
  COMPONENT_LIBRARY_QUERY,
  FLOWS_ACTIVE_QUERY,
  FLOW_EDITOR_VALUES_QUERY,
  FLOW_TRIGGER_SUBSCRIPTIONS_QUERY,
  NAMED_CREDENTIALS_QUERY,
  CUSTOM_LABELS_QUERY,
  OBJECTS_QUERY,
  FIELDS_QUERY,
  PICKLIST_VALUES_QUERY,
  GLOBAL_VALUE_SETS_QUERY,
  GLOBAL_VALUE_SET_VALUES_QUERY,
  FIELD_GLOBAL_VALUE_SETS_QUERY,
  FIELD_DEPENDENCIES_QUERY,
  FIELD_DEPENDENCY_VALUES_QUERY,
  RECORD_TYPES_QUERY,
  RECORD_TYPE_VALUES_QUERY,
  VALIDATION_RULES_QUERY,
  FIELD_DEFAULT_FORMULAS_QUERY,
  ROLLUP_FILTERS_QUERY,
  LOOKUP_FILTERS_QUERY,
  PERMISSION_SETS_QUERY,
  PERMISSION_RULES_QUERY,
  PROFILES_QUERY,
  PROFILE_PERMISSION_SETS_QUERY,
  ROLES_QUERY,
  ROLE_PERMISSION_SETS_QUERY,
  PERMISSION_GROUPS_QUERY,
  PERMISSION_GROUP_SETS_QUERY,
  PERMISSION_GROUP_MUTES_QUERY,
  CUSTOM_PERMISSION_DEFINITIONS_QUERY,
  PERMISSION_DATA_SCOPES_QUERY,
  SHARING_SETTINGS_QUERY,
  USERS_QUERY,
  USER_PROFILES_QUERY,
  USER_ROLES_QUERY,
  PERMISSION_ASSIGNMENTS_QUERY,
  USER_PERMISSION_GROUPS_QUERY,
  LICENCE_ENTITLEMENTS_QUERY,
  PERMISSION_SET_LICENCE_REQUIREMENTS_QUERY,
  ASSETS_BY_ID_QUERY,
};

export const QUERY_LIST = Object.entries(QUERIES).map(([name, sql]) => ({ name, sql }));
